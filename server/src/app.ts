import path from 'node:path';
import { existsSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import Fastify, { type FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { CreateRunRequest, DecisionRequest, GlobalEvent, RetryRequest, RunEvent, Workflow, WorkflowSummary } from '@cgx/shared';
import { Engine } from './engine.js';
import { registerRelay, RelayService } from './relay/api.js';
import { defaultAdapters } from './adapters/registry.js';
import type { AgentAdapter } from './adapters/types.js';
import { Store, HttpError, rootDir } from './store.js';
import type { Relay } from './template.js';
import { validate } from './validate.js';
import { workflowBody, createBody, decisionBody, retryBody } from './schema.js';

export interface AppOptions { dataDir?: string; webDist?: string; templatesDir?: string; adapters?: AgentAdapter[]; relay?: Relay; maxConcurrency?: number }
type Id = { Params: { id: string } };
type NodeId = { Params: { id: string; nodeId: string } };
export function buildApp(opts: AppOptions = {}) {
  const app = Fastify({ ajv: { customOptions: { coerceTypes: false } } });
  const store = new Store(path.resolve(opts.dataDir ?? process.env.CGX_DATA_DIR ?? path.join(rootDir,'data')),opts.templatesDir);
  const adapters = opts.adapters ?? defaultAdapters();
  const infos = () => Promise.all(adapters.map(a => a.info()));
  const service = new RelayService(store);
  const engine = new Engine(store,adapters,opts.relay ?? service,opts.maxConcurrency);
  const stopRelay = registerRelay(app,engine,service);
  const streams = new Set<ServerResponse>();
  app.addHook('preClose', async () => {
    for (const stream of streams) stream.end();
    await stopRelay();
    await engine.close();
  });
  app.setErrorHandler((err: Error & { statusCode?: number },_req,reply) =>
    reply.code(err.statusCode ?? 500).send({ error: err.message }));
  app.addHook('onRequest', async req => {
    // 桌面本地服务只接受回环 Host，阻止外部网页通过 DNS 重绑定操作流程。
    if (!['localhost','127.0.0.1','[::1]'].includes(req.hostname)) throw new HttpError(403,'仅允许本机访问');
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin))
      throw new HttpError(403,'拒绝外部来源');
  });
  app.get('/api/health',async () => ({ ok:true, version:'0.1.0' }));
  app.get('/api/adapters',infos);
  app.get('/api/workflows',async (): Promise<WorkflowSummary[]> => store.workflows().map(w => ({
    id:w.id, name:w.name, description:w.description, updatedAt:w.updatedAt, nodeCount:w.nodes.length
  })));
  app.get<Id>('/api/workflows/:id',async req => store.workflow(req.params.id));
  app.put<Id & { Body: Workflow }>('/api/workflows/:id',{ schema:{ body:workflowBody } },async req => {
    if (req.body.id !== req.params.id) throw new HttpError(400,'流程 ID 与路径不一致');
    const workflow = { ...req.body, updatedAt:new Date().toISOString() };
    store.saveWorkflow(workflow);
    return workflow;
  });
  app.delete<Id>('/api/workflows/:id',async req => { store.deleteWorkflow(req.params.id); return { ok:true }; });
  app.post<{ Body: Workflow }>('/api/workflows/validate',{ attachValidation:true, schema:{ body:workflowBody } },async req => {
    if (req.validationError) return { errors:[{ message:req.validationError.message }], warnings:[] };
    return validate(req.body,await infos());
  });
  app.get('/api/runs',async () => engine.list());
  app.post<{ Body: CreateRunRequest }>('/api/runs',{ schema:{ body:createBody } },async req =>
    engine.create(store.workflow(req.body.workflowId),req.body));
  app.get<Id>('/api/runs/:id',async req => engine.get(req.params.id));
  app.get<NodeId>('/api/runs/:id/artifacts/:nodeId',async req => {
    const { id,nodeId } = req.params;
    const run = engine.get(id);
    engine.node(run,nodeId);
    return store.artifacts(run,nodeId);
  });
  app.get<NodeId>('/api/runs/:id/logs/:nodeId',async (req,reply) => {
    const { id,nodeId } = req.params;
    const run = engine.get(id);
    engine.node(run,nodeId);
    return reply.type('text/plain; charset=utf-8').send(store.log(run,nodeId));
  });
  app.post<NodeId & { Body: DecisionRequest }>('/api/runs/:id/nodes/:nodeId/decision',{ schema:{ body:decisionBody } },async req =>
    engine.decide(engine.get(req.params.id),req.params.nodeId,req.body));
  app.post<NodeId & { Body: RetryRequest }>('/api/runs/:id/nodes/:nodeId/retry',{ schema:{ body:retryBody } },async req =>
    engine.retry(engine.get(req.params.id),req.params.nodeId,req.body ?? {}));
  app.post<Id>('/api/runs/:id/cancel',async req => engine.cancel(engine.get(req.params.id)));

  function stream<T extends RunEvent | GlobalEvent>(reply: FastifyReply, subscribe: (send: (e:T) => void) => () => void, first?: T) {
    reply.hijack();
    const socket = reply.raw;
    socket.writeHead(200,{ 'Content-Type':'text/event-stream; charset=utf-8', 'Cache-Control':'no-cache, no-transform',
      Connection:'keep-alive', 'X-Accel-Buffering':'no' });
    socket.flushHeaders();
    const send = (event:T) => {
      if (socket.writableLength > 2 * 1024 * 1024) { socket.destroy(); return; }
      socket.write('data: ' + JSON.stringify(event) + '\n\n');
    };
    // 首帧和订阅之间没有 await，不会遗漏中间的状态变化。
    if (first) send(first);
    const unsubscribe = subscribe(send);
    streams.add(socket);
    const timer = setInterval(() => socket.write(': heartbeat\n\n'),15000).unref();
    socket.once('close',() => { clearInterval(timer); unsubscribe(); streams.delete(socket); });
  }
  app.get<Id>('/api/runs/:id/events',(req,reply) => {
    const run = engine.get(req.params.id);
    stream<RunEvent>(reply,fn => engine.events.onRun(run.id,fn),{ type:'run',run });
  });
  app.get('/api/events',(_req,reply) => stream<GlobalEvent>(reply,fn => engine.events.onGlobal(fn)));
  const dist = path.resolve(opts.webDist ?? path.join(rootDir,'web','dist'));
  const hasWeb = existsSync(path.join(dist,'index.html'));
  if (hasWeb) app.register(fastifyStatic,{ root:dist });
  app.setNotFoundHandler((req,reply) => {
    const url = req.url.split('?')[0];
    if (hasWeb && ['GET','HEAD'].includes(req.method) && url !== '/api' && !url.startsWith('/api/')) return reply.sendFile('index.html');
    return reply.code(404).send({ error:'路径不存在' });
  });
  return app;
}
