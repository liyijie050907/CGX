import { Ajv } from 'ajv';
import type { CreateRunRequest, DecisionRequest, RetryRequest, RelayIntent } from '@cgx/shared';
import { createBody, decisionBody, retryBody, object } from '../schema.js';
import type { Engine } from '../engine.js';
import { HttpError } from '../store.js';

type Action =
  | { kind: 'start_run'; payload: CreateRunRequest }
  | { kind: 'decision'; payload: { runId: string; nodeId: string; decision: DecisionRequest } }
  | { kind: 'retry'; payload: { runId: string; nodeId: string; retry: RetryRequest } }
  | { kind: 'cancel'; payload: { runId: string } };

const strict = (schema: ReturnType<typeof object>) => ({ ...schema, additionalProperties: false });
const id = { type: 'string', minLength: 1 };
const ajv = new Ajv();
const schemas = {
  start_run: strict(createBody),
  decision: strict(object({ runId: id, nodeId: id, decision: strict(decisionBody) }, ['runId','nodeId','decision'])),
  retry: strict(object({ runId: id, nodeId: id, retry: strict(retryBody) }, ['runId','nodeId','retry'])),
  cancel: strict(object({ runId: id }, ['runId']))
};
const validators = Object.fromEntries(Object.entries(schemas).map(([kind, schema]) => [kind, ajv.compile(schema)]));
export const actionInstructions =
  '只输出 JSON {"reply":"给用户的答复","intent":{"kind":"...","summary":"我理解为：具体操作","payload":{...}}}。' +
  '纯对话或信息不足时省略 intent。不要猜测 ID。各操作的 payload JSON Schema：' + JSON.stringify(schemas);

// Return a synchronous command after checking the same engine preconditions as the HTTP routes.
// Proposal and confirmation both resolve it against the current checkpoint.
export function command(engine: Engine, intent: Pick<RelayIntent, 'kind' | 'payload'>) {
  if (!Object.hasOwn(validators, intent.kind) || !validators[intent.kind](intent.payload))
    throw new HttpError(400, '操作参数无效');
  const action = intent as Action;
  switch (action.kind) {
    case 'start_run': {
      const req = action.payload;
      const workflow = engine.store.workflow(req.workflowId);
      engine.checkCreate(workflow, req);
      return () => engine.create(workflow, req);
    }
    case 'decision': {
      const { runId, nodeId, decision } = action.payload;
      const run = engine.get(runId);
      engine.checkDecision(run, nodeId, decision);
      return () => engine.decide(run, nodeId, decision);
    }
    case 'retry': {
      const { runId, nodeId, retry } = action.payload;
      const run = engine.get(runId);
      engine.checkRetry(run, nodeId);
      return () => engine.retry(run, nodeId, retry);
    }
    case 'cancel': {
      const run = engine.get(action.payload.runId);
      engine.checkCancel(run);
      if (run.status === 'cancelled') throw new HttpError(409, '运行已取消');
      return () => engine.cancel(run);
    }
  }
}

// Providers may return fenced JSON or prose. Respect quoted braces and escaped quotes.
export function firstObject(text: string) {
  const start = text.indexOf('{');
  let depth = 0, quoted = false, escaped = false;
  for (let i = start; start >= 0 && i < text.length; i++) {
    const ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (quoted && ch === '\\') { escaped = true; continue; }
    if (ch === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (ch === '{') depth++;
    if (ch === '}' && --depth === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw new HttpError(502, '传话员返回的 JSON 无效');
}
