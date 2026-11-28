import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GateConfig, RelayMessage, RelayChatRequest, RelayIntent, SettingsUpdate, Run } from '@cgx/shared';
import { atomic, HttpError, type Store } from '../store.js';
import type { Engine } from '../engine.js';
import { object } from '../schema.js';
import { downstream } from '../validate.js';
import { SettingsStore } from './settings.js';
import { RelayClient } from './client.js';
import { Messages } from './messages.js';
import { actionInstructions, command, firstObject } from './intents.js';
import { subscribeReports } from './reports.js';

const str = { type: 'string' };
const bool = { type: 'boolean' };
const fields = (props: Record<string, unknown>, required: string[] = []) =>
  ({ ...object(props, required), additionalProperties: false });
const provider = fields({ id: str, name: str, baseUrl: str, model: str, apiKey: str }, ['id','name','baseUrl','model']);
const settingsBody = fields({ relay: fields({
  activeProviderId: str, enabled: bool, providers: { type: 'array', items: provider },
  reportOn: fields({ nodeDone: bool, waiting: bool, failed: bool, runFinished: bool })
}) });

export class RelayService {
  readonly settings: SettingsStore;
  readonly client: RelayClient;
  constructor(private store: Store) {
    this.settings = new SettingsStore(store.dataDir);
    this.client = new RelayClient(this.settings);
  }
  async brief(source: string, target: string, raw: string, run: Run) {
    if (!this.settings.get().relay.enabled) return null;
    const file = this.store.briefPath(run, source, target);
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
    const brief = await this.client.complete('生成交接说明，只转述上游已经写下的内容，不新增观点；保留所有数字、接口、路径、验收标准。', raw);
    atomic(file, brief);
    return brief;
  }
}

function context(run: Run) {
  const nodes = run.workflow.nodes.map(({ id, title, type, config }) => {
    const state = run.nodes[id];
    const targets = type === 'gate' && state.status === 'waiting'
      ? run.workflow.nodes.filter(n => n.id !== id && downstream(run.workflow, n.id).has(id))
          .map(n => ({ id: n.id, title: n.title })) : undefined;
    return { id, title, status: state.status, waitingReason: state.waitingReason, rejectTargets: targets,
      gate: targets && config as GateConfig };
  });
  return { id: run.id, name: run.workflowName, status: run.status, input: run.input, nodes };
}

export function registerRelay(app: FastifyInstance, engine: Engine, service: RelayService) {
  const { client, settings } = service;
  const messages = new Messages(engine.store.dataDir, engine.events);
  const stopReports = subscribeReports(engine, client, messages);
  app.get('/api/settings', async () => settings.get());
  app.put<{ Body: SettingsUpdate }>('/api/settings', { schema: { body: settingsBody } }, req => settings.update(req.body));
  app.post<{ Body: { providerId: string } }>('/api/settings/relay/test',
    { schema: { body: fields({ providerId: str }, ['providerId']) } }, req => client.test(req.body.providerId));
  app.get<{ Querystring: { runId?: string } }>('/api/relay/messages', async req => messages.list(req.query.runId));
  app.post<{ Body: RelayChatRequest }>('/api/relay/chat',
    { schema: { body: fields({ text: { type: 'string', pattern: '\\S' }, runId: str }, ['text']) } }, async req => {
      const { text, runId } = req.body;
      const run = runId ? context(engine.get(runId)) : undefined;
      const history = messages.list().slice(-20);
      const me = messages.add({ from: 'me', text, runId });
      let answer: Omit<RelayMessage, 'id' | 'ts'>;
      try {
        const workflows = engine.store.workflows().map(({ id, name }) => ({ id, name }));
        const response = firstObject(await client.complete(actionInstructions, JSON.stringify({ text, run, workflows, history }), true));
        if (typeof response.reply !== 'string' || !response.reply.trim()) throw new Error('无效答复');
        let intent: RelayIntent | undefined;
        const proposal = response.intent;
        if (proposal && typeof proposal.summary === 'string' && proposal.summary.trim()) {
          try {
            command(engine, proposal);
            intent = { id: randomUUID(), kind: proposal.kind, summary: proposal.summary, payload: proposal.payload, status: 'pending' };
          } catch { /* Invalid proposals have no executable intent. */ }
        }
        answer = { from: 'relay', text: response.reply, runId, intent };
      } catch (e) {
        answer = { from: 'system', text: e instanceof HttpError ? e.message : '传话员未能生成答复，请检查服务商设置后重试。', runId };
      }
      return [me, messages.add(answer)];
    });

  function resolve(id: string, confirm: boolean) {
    const original = messages.forIntent(id);
    if (!original?.intent) throw new HttpError(404, '操作不存在');
    const intent = { ...original.intent };
    if (intent.status !== 'pending') throw new HttpError(409, '操作已处理');
    let runId = original.runId;
    let text = '已放弃：' + intent.summary;
    if (confirm) {
      // Reserve before the side effect so a crash cannot replay the same approval.
      messages.save({ ...original, intent: { ...intent, status: 'failed', error: '执行期间中断，请核对运行状态' } }, false);
      try {
        const run = command(engine, intent)();
        runId = run.id;
        intent.status = 'confirmed';
        text = '已执行：' + intent.summary;
      } catch (e) {
        intent.status = 'failed';
        intent.error = e instanceof HttpError ? e.message : '执行失败，请检查运行状态';
        text = '操作失败：' + intent.error;
      }
    } else intent.status = 'dismissed';
    messages.save({ ...original, intent });
    return messages.add({ from: 'system', text, runId });
  }
  for (const action of ['confirm', 'dismiss']) {
    app.post<{ Params: { id: string } }>('/api/relay/intents/:id/' + action,
      async req => resolve(req.params.id, action === 'confirm'));
  }
  return async () => { client.close(); await stopReports(); };
}
