import { randomUUID } from 'node:crypto';
import type { AgentConfig, CardEdge, CardNode, CreateRunRequest, DecisionRequest, GateConfig,
  NodeRunState, RetryRequest, Run, ShellConfig, Verdict, Workflow } from '@cgx/shared';
import { Store, HttpError, type Dispatch } from './store.js';
import { Events, summary } from './events.js';
import { downstream, validate } from './validate.js';
import { renderPrompt, type Relay } from './template.js';
import type { AgentAdapter } from './adapters/types.js';
import { runShell } from './shell.js';

const now = () => new Date().toISOString();
const pending = (s?: NodeRunState): NodeRunState => ({
  status: 'pending', attempts: s?.attempts ?? 0, outputVersion: s?.outputVersion ?? 0, feedback: s?.feedback ?? []
});
function active(edge: CardEdge, run: Run) {
  const src = run.nodes[edge.source];
  return src.status === 'done' && (edge.condition === 'always' || edge.condition === src.verdict);
}
interface Job { controller: AbortController; settled: Promise<void> }
export class Engine {
  private runs = new Map<string, Run>();
  private dispatch = new Map<string, Dispatch>();
  private jobs = new Map<string, Job>();
  private queued = false;
  private closing = false;
  readonly events = new Events();
  readonly limit: number;
  constructor(readonly store: Store, readonly adapters: AgentAdapter[], private relay?: Relay,
    limit = Number(process.env.CGX_MAX_CONCURRENCY ?? 4)) {
    this.limit = Number.isSafeInteger(limit) && limit > 0 ? limit : 4;
    for (const { run, dispatch } of store.checkpoints()) {
      this.runs.set(run.id, run);
      this.dispatch.set(run.id, dispatch);
      let changed = false;
      for (const state of Object.values(run.nodes)) {
        if (state.status !== 'running') continue;
        Object.assign(state, { status: 'failed', error: '服务重启中断，可重试', finishedAt: now() });
        changed = true;
      }
      if (changed) this.checkpoint(run);
    }
    this.wake();
  }
  get(id: string) {
    const r = this.runs.get(id);
    if (!r) throw new HttpError(404, '运行不存在');
    return r;
  }
  node(run: Run, id: string) {
    if (!Object.hasOwn(run.nodes,id)) throw new HttpError(404, '卡片不存在');
    return run.nodes[id];
  }
  list() { return [...this.runs.values()].reverse().map(summary).sort((a,b) => b.createdAt.localeCompare(a.createdAt)); }
  checkCreate(workflow: Workflow, req: CreateRunRequest) {
    const workspace = req.workspace ?? workflow.workspace;
    const { errors } = validate(workflow, [], workspace);
    if (errors.length) throw new HttpError(400, errors.map(e => e.message).join('；'));
    return workspace;
  }
  create(workflow: Workflow, req: CreateRunRequest) {
    const workspace = this.checkCreate(workflow, req);
    const run: Run = { id: randomUUID(), workflowId: workflow.id, workflowName: workflow.name, workflow: structuredClone(workflow),
      input: req.input, workspace, status: 'running', createdAt: now(), updatedAt: now(), loopCounters: {},
      nodes: Object.fromEntries(workflow.nodes.map(n => [n.id, pending()])) };
    const start = workflow.nodes.find(n => n.type === 'start')!;
    Object.assign(run.nodes[start.id], { status: 'done', verdict: 'pass', attempts: 1, startedAt: now(), finishedAt: now() });
    this.store.saveArtifact(run, start.id, run.input, 'human_edit');
    this.runs.set(run.id,run);
    this.dispatch.set(run.id,{});
    this.checkpoint(run, start.id);
    this.wake();
    return run;
  }
  private checkpoint(run: Run, artifactId?: string) {
    // 先提交检查点，再广播。收到 artifact 时即可按版本号读回文件。
    run.updatedAt = now();
    this.store.saveRun(run,this.dispatch.get(run.id)!);
    this.events.run(run.id, { type: 'run', run });
    this.events.global({ type: 'run_summary', run: summary(run) });
    if (artifactId) this.events.run(run.id,{ type: 'artifact', nodeId: artifactId, version: run.nodes[artifactId].outputVersion });
  }
  private wake() {
    if (this.queued || this.closing) return;
    this.queued = true;
    setImmediate(() => {
      this.queued = false;
      if (this.closing) return;
      for (const run of this.runs.values())
        if (run.status === 'running' || run.status === 'waiting_human') this.schedule(run);
    });
  }
  private schedule(run: Run) {
    // 执行异步；就绪判定、占位和检查点同步。同一轮可启动多个并行分支。
    let changed: boolean;
    let queuedWork: boolean;
    do {
      changed = false;
      queuedWork = false;
      for (const card of run.workflow.nodes) {
        const state = run.nodes[card.id];
        if (state.status !== 'pending') continue;
        const edges = run.workflow.edges.filter(e => e.kind === 'next' && e.target === card.id);
        if (card.type !== 'start' && !edges.every(e => ['done','skipped'].includes(run.nodes[e.source].status))) continue;
        const options = this.dispatch.get(run.id)![card.id];
        if (card.type === 'start') {
          Object.assign(state, { status: 'done', verdict: 'pass', attempts: state.attempts + 1, finishedAt: now() });
        } else if (!edges.some(e => active(e,run))) {
          Object.assign(state,{ status: 'skipped', finishedAt: now() });
        } else if (card.type === 'gate' || (card.type === 'shell' && (card.config as ShellConfig).confirm && !options?.confirmed)) {
          Object.assign(state, { status: 'waiting', waitingReason: card.type === 'gate' ? 'gate' : 'confirm',
            startedAt: now(), attempts: state.attempts + (options ? 0 : 1) });
          run.status = 'waiting_human';
        } else {
          if (this.jobs.size >= this.limit || this.jobs.has(this.key(run,card.id))) { queuedWork = true; continue; }
          this.launch(run,card);
          changed = true;
          continue;
        }
        this.checkpoint(run);
        changed = true;
      }
    } while (changed);
    const states = Object.values(run.nodes);
    let status: Run['status'];
    if (states.some(s => s.status === 'waiting')) status = 'waiting_human';
    else if (queuedWork || states.some(s => s.status === 'running')) status = 'running';
    else status = states.some(s => s.status === 'failed') ? 'failed' : 'completed';
    if (run.status !== status) { run.status = status; this.checkpoint(run); }
  }
  private key(run: Run,id: string) { return run.id + '/' + id; }
  private launch(run: Run,card: CardNode) {
    const state = run.nodes[card.id];
    const overrides = this.dispatch.get(run.id)![card.id];
    delete this.dispatch.get(run.id)![card.id];
    // retry 或命令确认排队时已计次；回环和打回在再次启动时计次。
    if (!overrides) state.attempts++;
    state.status = 'running';
    state.startedAt = now();
    const key = this.key(run,card.id);
    const controller = new AbortController();
    const signal = controller.signal;
    const log = (line: string) => {
      if (signal.aborted || this.closing) return;
      this.store.appendLog(run,card.id,line);
      this.events.run(run.id,{ type: 'log', nodeId: card.id, line, ts: now() });
    };
    const execute = async () => {
      let text: string;
      let verdict: Verdict | undefined;
      if (card.type === 'agent') {
        const c = card.config as AgentConfig;
        const role = run.workflow.roles.find(r => r.id === c.roleId)!;
        const adapter = this.adapters.find(a => a.id === (c.adapter || role.adapter));
        if (!adapter) throw new Error('适配器未注册');
        const prompt = await renderPrompt(run,card,id => this.store.latest(run,id),this.relay,log);
        signal.throwIfAborted();
        const result = await adapter.run({ runId: run.id, nodeId: card.id, title: card.title, prompt, mode: c.mode,
          model: overrides?.model || c.model || role.model || undefined, effort: overrides?.effort || c.effort || role.effort || undefined,
          speed: c.speed || role.speed, cwd: run.workspace || undefined, timeoutSec: c.timeoutSec ?? 1800, signal, onLog: log });
        signal.throwIfAborted();
        state.externalRef = result.externalRef;
        state.resolvedModel = result.resolvedModel;
        text = result.text;
        const last = text.trimEnd().split(/\r?\n/).at(-1)?.trim();
        verdict = !c.verdict || last === 'VERDICT: PASS' ? 'pass' : last === 'VERDICT: FAIL' ? 'fail' : undefined;
      } else {
        const result = await runShell(card.config as ShellConfig,run.workspace || undefined,signal,log);
        signal.throwIfAborted();
        ({ text, verdict } = result);
      }
      this.store.saveArtifact(run,card.id,text,card.type === 'agent' ? 'agent' : 'shell');
      if (verdict) this.finish(run,card,verdict);
      else Object.assign(state, { status: 'failed', error: '未给出 VERDICT', finishedAt: now() });
      this.checkpoint(run,card.id);
    };
    const settled = Promise.resolve().then(execute).catch(err => {
      if (signal.aborted) return;
      Object.assign(state, { status: 'failed', error: err instanceof Error ? err.message : String(err), finishedAt: now() });
      this.checkpoint(run);
    }).finally(() => { this.jobs.delete(key); this.wake(); });
    this.jobs.set(key,{ controller, settled });
    this.checkpoint(run);
  }
  private finish(run: Run, card: CardNode, verdict: Verdict) {
    const state = run.nodes[card.id];
    delete state.waitingReason;
    Object.assign(state,{ status: 'done', verdict, finishedAt: now() });
    // 回环优先。整组重置一次提交，下游不能观察到中间的 done 而提前执行。
    const loop = run.workflow.edges.find(e => e.kind === 'loop' && e.source === card.id && active(e,run));
    if (!loop) return;
    const round = run.loopCounters[loop.id] ?? 0;
    if (round >= (loop.maxRounds ?? 2)) {
      state.status = 'waiting';
      state.waitingReason = 'loop_exceeded';
      delete state.finishedAt;
      run.status = 'waiting_human';
      return;
    }
    run.loopCounters[loop.id] = round + 1;
    run.nodes[loop.target].feedback.push('来自 ' + card.title + ' 的第 ' + (round+1) + ' 轮意见\n' + (this.store.latest(run,card.id) ?? ''));
    this.reset(run,loop.target);
  }
  private reset(run: Run, target: string) {
    for (const id of downstream(run.workflow,target)) {
      // 同步撤销旧任务。即使它延迟返回，signal 检查也会丢弃过期结果。
      this.jobs.get(this.key(run,id))?.controller.abort();
      run.nodes[id] = pending(run.nodes[id]);
      delete this.dispatch.get(run.id)![id];
    }
  }
  checkRetry(run: Run,id: string) {
    const state = this.node(run,id);
    if (run.status === 'cancelled' || state.status !== 'failed') throw new HttpError(409,'只能重试失败的卡片');
    return state;
  }
  retry(run: Run,id: string,req: RetryRequest) {
    const state = this.checkRetry(run,id);
    run.nodes[id] = pending(state);
    run.nodes[id].attempts++;
    this.dispatch.get(run.id)![id] = { model: req.model, effort: req.effort };
    run.status = 'running';
    this.checkpoint(run);
    this.wake();
    return run;
  }
  checkDecision(run: Run,id: string,req: DecisionRequest) {
    const state = this.node(run,id);
    if (run.status === 'cancelled' || state.status !== 'waiting') throw new HttpError(409,'只能决定正在等待的卡片');
    const card = run.workflow.nodes.find(n => n.id === id)!;
    const invalid = () => new HttpError(400,'该决定或目标不适用于当前卡片');
    if (req.action === 'stop' || req.action === 'approve') return card;
    if (state.waitingReason === 'loop_exceeded') throw invalid();
    if (state.waitingReason === 'confirm') {
      if (req.action !== 'reject') throw invalid();
    } else {
      const config = card.config as GateConfig;
      if (req.action === 'reject') {
        const target = req.targetNodeId || config.defaultRejectTarget;
        if (!target || target === id || !Object.hasOwn(run.nodes,target) || !downstream(run.workflow,target).has(id)) throw invalid();
      } else if (req.action !== 'edit_approve' || !req.editedNodeId || req.editedNodeId !== config.editableNodeId
        || typeof req.editedContent !== 'string') throw invalid();
    }
    return card;
  }
  decide(run: Run,id: string,req: DecisionRequest) {
    const card = this.checkDecision(run,id,req);
    const state = run.nodes[id];
    if (req.action === 'stop') return this.cancel(run);
    let edited: string | undefined;
    if (state.waitingReason === 'loop_exceeded') {
      const inverse: Record<Verdict,Verdict> = { pass:'fail', fail:'pass', approved:'rejected', rejected:'approved' };
      Object.assign(state,{ status:'done', verdict: inverse[state.verdict!], finishedAt:now() });
      delete state.waitingReason;
    } else if (state.waitingReason === 'confirm') {
      if (req.action === 'approve') {
        this.dispatch.get(run.id)![id] = { confirmed: true };
        run.nodes[id] = pending(state);
      } else if (req.action === 'reject') {
        Object.assign(state,{ status:'skipped', finishedAt:now() });
        delete state.waitingReason;
      }
    } else {
      const config = card.config as GateConfig;
      if (req.action === 'reject') {
        const target = (req.targetNodeId || config.defaultRejectTarget)!;
        if (req.comment) run.nodes[target].feedback.push(req.comment);
        Object.assign(state,{ status:'done', verdict:'rejected', finishedAt:now() });
        delete state.waitingReason;
        this.reset(run,target);
      } else {
        if (req.action === 'edit_approve') {
          edited = req.editedNodeId!;
          this.store.saveArtifact(run,edited,req.editedContent!,'human_edit');
        }
        this.finish(run,card,'approved');
      }
    }
    if (!Object.values(run.nodes).some(s => s.status === 'waiting')) run.status = 'running';
    this.checkpoint(run,edited);
    this.wake();
    return run;
  }
  checkCancel(run: Run) {
    if (run.status === 'completed') throw new HttpError(409,'运行已经完成');
  }
  cancel(run: Run) {
    this.checkCancel(run);
    if (run.status === 'cancelled') return run;
    for (const [id,state] of Object.entries(run.nodes)) {
      this.jobs.get(this.key(run,id))?.controller.abort();
      if (state.status === 'running') Object.assign(state,{ status:'failed', error:'运行已取消', finishedAt:now() });
    }
    run.status = 'cancelled';
    this.checkpoint(run);
    this.wake();
    return run;
  }
  async close() {
    this.closing = true;
    // 保留 running 检查点，下一次启动采用与异常退出相同的恢复路径。
    for (const job of this.jobs.values()) job.controller.abort();
    await Promise.all([...this.jobs.values()].map(j => j.settled));
  }
}
