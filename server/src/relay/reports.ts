import type { Run } from '@cgx/shared';
import type { Engine } from '../engine.js';
import type { RelayClient } from './client.js';
import type { Messages } from './messages.js';

const statusLabels = { completed: '已完成', failed: '失败，可查看日志后重试', cancelled: '已取消' };
const waitingLabels = { gate: '等待你拍板', confirm: '等待你确认执行命令', loop_exceeded: '已到回环上限，等待你决定是否继续' };
function snapshot(run: Run) {
  return { status: run.status, nodes: Object.fromEntries(Object.entries(run.nodes).map(([id,s]) => [id, s.status])) };
}
export function subscribeReports(engine: Engine, client: RelayClient, messages: Messages) {
  const previous = new Map(engine.list().map(s => [s.id, snapshot(engine.get(s.id))]));
  let queue = Promise.resolve();
  function report(runId: string, text: string, nodeId?: string, notify = false, detail?: string) {
    if (notify) engine.events.global({ type: 'notify', title: 'CGX', body: text, runId, nodeId });
    const enabled = client.settings.get().relay.enabled;
    queue = queue.then(async () => {
      let body = text;
      let from = 'system' as 'relay' | 'system';
      if (enabled) {
        try {
          const result = await client.complete('用不超过150字的大白话汇报发生了什么、需要用户做什么。只依据事件和摘录。', JSON.stringify({ event: text, detail }));
          body = [...result].slice(0, 150).join('');
          from = 'relay';
        } catch { /* Keep the event template when the provider is unavailable. */ }
      }
      messages.add({ from, text: body, runId, nodeId });
    }).catch(() => { console.error('传话员汇报未能写入对话记录'); });
  }
  const unsubscribe = engine.events.onGlobal(event => {
    if (event.type !== 'run_summary') return;
    const run = engine.get(event.run.id);
    const prev = previous.get(run.id);
    previous.set(run.id, snapshot(run));
    const flags = client.settings.get().relay.reportOn;
    for (const card of run.workflow.nodes) {
      const state = run.nodes[card.id];
      if (state.status === prev?.nodes[card.id]) continue;
      const title = '「' + card.title + '」';
      if (flags.waiting && state.status === 'waiting')
        report(run.id, title + waitingLabels[state.waitingReason!], card.id, true);
      if (flags.failed && state.status === 'failed')
        report(run.id, title + '失败，请查看日志。', card.id, true, state.error?.slice(0, 2000));
      if (flags.nodeDone && state.status === 'done' && card.type === 'agent')
        report(run.id, title + '已完成。', card.id, false, engine.store.latest(run, card.id)?.slice(0, 2000));
    }
    if (flags.runFinished && run.status !== prev?.status && Object.hasOwn(statusLabels, run.status))
      report(run.id, '流程「' + run.workflowName + '」' + statusLabels[run.status as keyof typeof statusLabels] + '。');
  });
  return async () => { unsubscribe(); await queue; };
}
