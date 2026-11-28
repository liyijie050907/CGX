import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import type { RelayMessage, Run, Workflow } from '@cgx/shared';
import { buildApp } from '../src/app.js';
import { startServer } from '../src/server.js';
import { agent, directory, fake, flow, gate, until } from './fixtures.js';

type ChatInput = { response_format?: object; messages: { role: string; content: string }[] };
async function fixture() {
  const key = 'local-test-key-only-123';
  const auth: (string | undefined)[] = [];
  const calls: ChatInput[] = [];
  const provider = { modelsStatus: 200, reply: (_body: ChatInput) => ({ status: 200, content: '交接说明' }) };
  const http = createServer(async (req, res) => {
    auth.push(req.headers.authorization);
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/models' && req.method === 'GET') {
      res.statusCode = provider.modelsStatus;
      return res.end(JSON.stringify(res.statusCode === 200 ? { data: [{ id: 'local-model' }] } : { error: key }));
    }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    calls.push(body);
    const result = provider.reply(body);
    res.statusCode = result.status;
    res.end(JSON.stringify({ choices: [{ message: { content: result.content } }] }));
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const dataDir = directory();
  const prompts: string[] = [];
  const opts = { dataDir, adapters: [fake(r => { prompts.push(r.prompt); return '上游原文'; })] };
  let app = buildApp(opts);
  const base = 'http://127.0.0.1:' + (http.address() as AddressInfo).port + '/v1';
  const p = { id: 'local', name: '本地', model: 'local-model', baseUrl: base + '///' };
  const flags = { nodeDone: false, waiting: false, failed: false, runFinished: false };
  const put = (relay: object) => app.inject({ method: 'PUT', url: '/api/settings', payload: { relay } });
  const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, payload });
  async function create(w: Workflow) {
    expect((await app.inject({ method: 'PUT', url: '/api/workflows/wf', payload: w })).statusCode).toBe(200);
    const response = await post('/api/runs', { workflowId: 'wf', input: '用户原文' });
    expect(response.statusCode).toBe(200);
    return response.json<Run>().id;
  }
  async function waitStatus(id: string, status: Run['status']) {
    await until(async () => expect((await app.inject('/api/runs/' + id)).json().status).toBe(status));
  }
  return { key, auth, calls, provider, dataDir, prompts, p, put, post, create, waitStatus,
    listen: () => app.listen({ host: '127.0.0.1', port: 0 }),
    get: (url: string) => app.inject(url),
    configure: () => put({ activeProviderId: p.id, enabled: true, providers: [p], reportOn: flags }),
    restart: async () => { await app.close(); app = buildApp(opts); },
    close: async () => { await app.close(); await new Promise<void>(resolve => http.close(() => resolve())); }
  };
}

it('设置预置、持久化、模型列表、Key 保留与清除；上游错误不泄露 Key', async () => {
  const f = await fixture();
  try {
    const initial = (await f.get('/api/settings')).json().relay;
    expect(initial.enabled).toBe(false);
    expect(initial.providers.map((p: { name: string }) => p.name)).toEqual(['DeepSeek', 'OpenCode Go', '自定义']);
    const saved = await f.put({ activeProviderId: 'local', providers: [{ ...f.p, apiKey: f.key }] });
    expect(saved.json().relay.providers[0]).toMatchObject({ hasKey: true, baseUrl: f.p.baseUrl.slice(0, -3) });
    for (const content of [saved.body, (await f.get('/api/settings')).body,
      ...['settings.json','secrets.json'].map(name => fs.readFileSync(path.join(f.dataDir, name), 'utf8'))]) {
      expect(content).not.toContain(f.key);
      expect(content).not.toContain('apiKey');
    }
    await f.restart();
    await f.put({ providers: [f.p] });
    const test = () => f.post('/api/settings/relay/test', { providerId: 'local' });
    expect((await test()).json()).toEqual({ ok: true, models: ['local-model'] });
    expect(f.auth.at(-1)).toBe('Bearer ' + f.key);
    f.provider.modelsStatus = 401;
    const failure = await test();
    expect(failure.json()).toMatchObject({ ok: false, error: expect.stringContaining('401') });
    expect(failure.body).not.toContain(f.key);
    await f.put({ providers: [{ ...f.p, apiKey: '' }] });
    expect((await f.get('/api/settings')).json().relay.providers[0].hasKey).toBe(false);
    await test();
    expect(f.auth.at(-1)).toBeUndefined();
  } finally { await f.close(); }
}, 15000);

it('chat 回退文本 JSON、待确认和重启恢复，确认一次真正放行 gate', async () => {
  const f = await fixture();
  try {
    await f.configure();
    const id = await f.create(flow([agent('a'), gate()]));
    await f.waitStatus(id, 'waiting_human');
    const payload = { runId: id, nodeId: 'gate', decision: { action: 'approve' } };
    f.provider.reply = body => body.response_format ? { status: 400, content: '' } : {
      status: 200, content: '说明\n' + JSON.stringify({ reply: '收到 {通过}', intent: { kind: 'decision', summary: '通过拍板', payload } }) + '\n结束'
    };
    const res = (await f.post('/api/relay/chat', { text: '通过', runId: id })).json<RelayMessage[]>();
    expect(res.map(m => m.from)).toEqual(['me', 'relay']);
    expect(res[1].intent?.status).toBe('pending');
    expect(JSON.parse(f.calls.at(-1)!.messages[1].content).run.nodes.at(-1)).toMatchObject({
      id: 'gate', waitingReason: 'gate', rejectTargets: expect.arrayContaining([{ id: 'a', title: 'a' }])
    });
    await f.restart();
    await f.waitStatus(id, 'waiting_human');
    const url = '/api/relay/intents/' + res[1].intent!.id + '/confirm';
    const results = await Promise.all([f.post(url), f.post(url)]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
    await f.waitStatus(id, 'completed');
    expect((await f.get('/api/runs/' + id)).json().nodes.gate.verdict).toBe('approved');
    expect((await f.get('/api/relay/messages?runId=' + id)).json<RelayMessage[]>().find(m => m.intent)?.intent?.status).toBe('confirmed');
  } finally { await f.close(); }
});

it('非法 payload、未知或非 waiting 卡片只回复；dismiss 不执行', async () => {
  const f = await fixture();
  try {
    await f.configure();
    const id = await f.create(flow([agent('a'), gate()]));
    await f.waitStatus(id, 'waiting_human');
    async function proposal(nodeId: string, decision: object) {
      const intent = { kind: 'decision', summary: '操作', payload: { runId: id, nodeId, decision } };
      f.provider.reply = () => ({ status: 200, content: JSON.stringify({ reply: '收到', intent }) });
      return (await f.post('/api/relay/chat', { text: '操作', runId: id })).json<RelayMessage[]>()[1];
    }
    for (const [node, action] of [['missing','approve'], ['a','approve'], ['gate',false], ['gate','unknown']] as const)
      expect((await proposal(node, { action })).intent).toBeUndefined();
    expect((await proposal('gate', { action: 'approve', extra: 3 })).intent).toBeUndefined();
    expect((await proposal('gate', { action: 'reject', targetNodeId: 'missing' })).intent).toBeUndefined();
    const pending = (await proposal('gate', { action: 'approve' })).intent!;
    const url = '/api/relay/intents/' + pending.id;
    expect((await f.post(url + '/dismiss')).json().from).toBe('system');
    expect((await f.post(url + '/confirm')).statusCode).toBe(409);
    await f.waitStatus(id, 'waiting_human');
  } finally { await f.close(); }
});

it('交接按来源版本与目标缓存，服务商失败时下游获得原文和回退日志', async () => {
  const f = await fixture();
  try {
    await f.configure();
    const w = flow([agent('a', { prompt: '{{nodes.start.output}}' }), gate()]);
    w.edges[0].relayMode = 'relay';
    const id = await f.create(w);
    await f.waitStatus(id, 'waiting_human');
    expect(f.prompts[0]).toMatch(/^交接说明\n/);
    expect(fs.readFileSync(path.join(f.dataDir, 'runs', id, 'artifacts/start.v1.brief-a.md'), 'utf8')).toBe('交接说明');
    await f.post('/api/runs/' + id + '/nodes/gate/decision', { action: 'reject', targetNodeId: 'a' });
    await f.waitStatus(id, 'waiting_human');
    expect(f.calls).toHaveLength(1);
    f.provider.reply = () => ({ status: 503, content: '' });
    const failedId = await f.create(w);
    await f.waitStatus(failedId, 'waiting_human');
    expect(f.prompts.at(-1)).toMatch(/^用户原文\n/);
    expect((await f.get('/api/runs/' + failedId + '/logs/a')).body).toContain('使用 start 的原文');
  } finally { await f.close(); }
});

it('确认 start_run、retry、cancel 分别进入 001 的执行路径', async () => {
  const f = await fixture();
  try {
    await f.configure();
    const initial = await f.create(flow([agent('a', { verdict: true })]));
    await f.waitStatus(initial, 'failed');
    async function execute(kind: string, payload: object) {
      f.provider.reply = () => ({ status: 200, content: JSON.stringify({
        reply: '请确认', intent: { kind, payload, summary: kind }
      }) });
      const chat = (await f.post('/api/relay/chat', { text: kind })).json<RelayMessage[]>();
      const intent = chat[1].intent!;
      expect(intent.status).toBe('pending');
      const result = (await f.post('/api/relay/intents/' + intent.id + '/confirm')).json<RelayMessage>();
      expect(result.text).toContain('已执行');
      return result.runId!;
    }
    const created = await execute('start_run', { workflowId: 'wf', input: '另一次需求' });
    expect(created).not.toEqual(initial);
    await f.waitStatus(created, 'failed');
    await execute('retry', { runId: created, nodeId: 'a', retry: { model: 'alternate' } });
    await f.waitStatus(created, 'failed');
    expect((await f.get('/api/runs/' + created)).json().nodes.a.attempts).toBe(2);
    await execute('cancel', { runId: created });
    await f.waitStatus(created, 'cancelled');
  } finally { await f.close(); }
});

it('按 reportOn 汇报，停用服务商时使用模板，重启不重复汇报', async () => {
  const f = await fixture();
  try {
    await f.put({ reportOn: { nodeDone: false, waiting: true, failed: true, runFinished: true } });
    const id = await f.create(flow([agent('a'), gate()]));
    await f.waitStatus(id, 'waiting_human');
    await f.post('/api/runs/' + id + '/nodes/gate/decision', { action: 'approve' });
    await f.waitStatus(id, 'completed');
    await f.restart();
    const records = (await f.get('/api/relay/messages?runId=' + id)).json<RelayMessage[]>();
    expect(records.map(m => m.from)).toEqual(['system', 'system']);
    expect(records[0]).toMatchObject({ nodeId: 'gate', text: expect.stringContaining('拍板') });
    expect(records[1].text).toContain('已完成');
    expect(f.calls).toHaveLength(0);
  } finally { await f.close(); }
});

it('全局 SSE 推送失败 notify 和不超过 150 字的模型汇报', async () => {
  const f = await fixture();
  const abort = new AbortController();
  try {
    await f.configure();
    await f.put({ reportOn: { failed: true } });
    f.provider.reply = () => ({ status: 200, content: '结果'.repeat(100) });
    const base = await f.listen();
    const stream = await fetch(base + '/api/events', { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(4000)]) });
    const reader = stream.body!.getReader();
    const decoder = new TextDecoder();
    const id = await f.create(flow([agent('a', { verdict: true })]));
    let frames = '';
    while (!frames.includes('"type":"relay"')) {
      const chunk = await reader.read();
      expect(chunk.done).toBe(false);
      frames += decoder.decode(chunk.value, { stream: true });
    }
    const events = frames.split('\n\n').filter(f => f.startsWith('data:')).map(f => JSON.parse(f.slice(5)));
    expect(events).toContainEqual(expect.objectContaining({ type: 'notify', runId: id, nodeId: 'a' }));
    const message = events.find(e => e.type === 'relay').message;
    expect(message).toMatchObject({ from: 'relay', nodeId: 'a', runId: id });
    expect([...message.text]).toHaveLength(150);
  } finally { abort.abort(); await f.close(); }
});

it('桌面首选端口被占用时监听系统分配的回环端口', async () => {
  const blocker = createServer().listen(0, '127.0.0.1');
  await once(blocker, 'listening');
  try {
    const port = (blocker.address() as AddressInfo).port;
    const server = await startServer({ port, fallbackPort: true, dataDir: directory() });
    try {
      expect(server.port).not.toBe(port);
      expect(await fetch('http://127.0.0.1:' + server.port + '/api/health').then(r => r.json())).toMatchObject({ ok: true });
    } finally { await server.close(); }
  } finally { blocker.close(); }
});
