import { expect, it } from 'vitest';
import type { GlobalEvent, Run, RunEvent } from '@cgx/shared';
import { buildApp } from '../src/app.js';
import { agent, directory, fake, flow, gate, until } from './fixtures.js';

it('流程草稿可以保存和读回，运行前重新校验图', async () => {
  const app = buildApp({ dataDir: directory(), adapters: [fake()] });
  try {
    const workflow = flow([agent('a')]);
    workflow.updatedAt = '2000-01-01T00:00:00.000Z';
    const url = '/api/workflows/' + workflow.id;
    const saved = await app.inject({ method: 'PUT', url, payload: workflow });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().updatedAt).not.toBe(workflow.updatedAt);
    const loaded = await app.inject({ method: 'GET', url });
    expect(loaded.statusCode).toBe(200);
    expect(loaded.json()).toEqual({ ...workflow, updatedAt: saved.json().updatedAt });

    workflow.nodes.shift();
    const draft = await app.inject({ method: 'PUT', url, payload: workflow });
    expect(draft.statusCode).toBe(200);
    const invalid = await app.inject({
      method: 'POST', url: '/api/runs', payload: { workflowId: workflow.id, input: '需求' }
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toEqual({ error: expect.stringContaining('start') });
    expect((await app.inject('/api/runs')).json()).toEqual([]);
  } finally {
    await app.close();
  }
});

// 按 SSE 帧边界而非网络分包解析。保留 reader 以便先订阅，再触发状态变化。
async function subscribe<T>(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return async (): Promise<T> => {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end >= 0) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (frame.startsWith('data:')) return JSON.parse(frame.slice(5));
        continue;
      }
      const chunk = await reader.read();
      if (chunk.done) throw new Error('未收到预期的 SSE 事件');
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  };
}

it('真实 SSE 连接的首帧为当前运行快照，拍板后推送新状态和全局摘要', async () => {
  const app = buildApp({ dataDir: directory(), adapters: [fake()] });
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]);
  try {
    const base = await app.listen({ host: '127.0.0.1', port: 0 });
    const workflow = flow([agent('a'), gate()]);
    expect((await app.inject({
      method: 'PUT', url: '/api/workflows/wf', payload: workflow
    })).statusCode).toBe(200);
    const created = await app.inject({
      method: 'POST', url: '/api/runs', payload: { workflowId: workflow.id, input: '需求' }
    });
    expect(created.statusCode).toBe(200);
    const runUrl = '/api/runs/' + created.json<Run>().id;
    await until(async () => {
      expect((await app.inject(runUrl)).json<Run>().status).toBe('waiting_human');
    });
    const snapshot = (await app.inject(runUrl)).json<Run>();
    const nextRun = await subscribe<RunEvent>(base + runUrl + '/events', signal);
    expect(await nextRun()).toEqual({ type: 'run', run: snapshot });
    const nextGlobal = await subscribe<GlobalEvent>(base + '/api/events', signal);
    const approved = await app.inject({
      method: 'POST', url: runUrl + '/nodes/gate/decision', payload: { action: 'approve' }
    });
    expect(approved.statusCode).toBe(200);
    expect(await nextRun()).toMatchObject({ type: 'run', run: { nodes: { gate: { verdict: 'approved' } } } });
    expect(await nextGlobal()).toMatchObject({ type: 'run_summary', run: { id: snapshot.id } });
    expect(await nextRun()).toMatchObject({ type: 'run', run: { status: 'completed' } });
    expect(await nextGlobal()).toMatchObject({ type: 'run_summary', run: { status: 'completed' } });
  } finally {
    controller.abort();
    await app.close();
  }
});
