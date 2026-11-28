import type {
  AdapterInfo, ArtifactVersion, CreateRunRequest, DecisionRequest, GlobalEvent, RelayChatRequest,
  RelayMessage, RelayTestResult, RetryRequest, Run, RunEvent, RunSummary, Settings, SettingsUpdate,
  ValidationResult, Workflow, WorkflowSummary,
} from '@cgx/shared';

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('连不上 CGX 后台服务', 0);
  }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const j = await res.json();
      if (j?.error) msg = j.error;
    } catch { /* 非 JSON 错误体 */ }
    throw new ApiError(msg, res.status);
  }
  const ct = res.headers.get('content-type') || '';
  return (ct.includes('application/json') ? res.json() : res.text()) as Promise<T>;
}

const enc = encodeURIComponent;

/** 带自动重连的 SSE 订阅；返回取消函数 */
function sse<T>(url: string, onEvent: (e: T) => void): () => void {
  let es: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  const open = () => {
    if (closed) return;
    es = new EventSource(url);
    es.onmessage = (m) => {
      try { onEvent(JSON.parse(m.data) as T); } catch { /* 忽略坏数据 */ }
    };
    es.onerror = () => {
      es?.close();
      if (!closed) timer = setTimeout(open, 3000);
    };
  };
  open();
  return () => {
    closed = true;
    if (timer) clearTimeout(timer);
    es?.close();
  };
}

export const api = {
  health: () => req<{ ok: boolean; version?: string }>('GET', '/health'),
  adapters: () => req<AdapterInfo[]>('GET', '/adapters'),

  listWorkflows: () => req<WorkflowSummary[]>('GET', '/workflows'),
  getWorkflow: (id: string) => req<Workflow>('GET', `/workflows/${enc(id)}`),
  saveWorkflow: (wf: Workflow) => req<Workflow>('PUT', `/workflows/${enc(wf.id)}`, wf),
  deleteWorkflow: (id: string) => req<{ ok: boolean }>('DELETE', `/workflows/${enc(id)}`),
  validate: (wf: Workflow) => req<ValidationResult>('POST', '/workflows/validate', wf),

  listRuns: () => req<RunSummary[]>('GET', '/runs'),
  createRun: (body: CreateRunRequest) => req<Run>('POST', '/runs', body),
  getRun: (id: string) => req<Run>('GET', `/runs/${enc(id)}`),
  artifacts: (runId: string, nodeId: string) =>
    req<ArtifactVersion[]>('GET', `/runs/${enc(runId)}/artifacts/${enc(nodeId)}`),
  logs: (runId: string, nodeId: string) => req<string>('GET', `/runs/${enc(runId)}/logs/${enc(nodeId)}`),
  decide: (runId: string, nodeId: string, body: DecisionRequest) =>
    req<Run>('POST', `/runs/${enc(runId)}/nodes/${enc(nodeId)}/decision`, body),
  retry: (runId: string, nodeId: string, body: RetryRequest) =>
    req<Run>('POST', `/runs/${enc(runId)}/nodes/${enc(nodeId)}/retry`, body),
  cancel: (runId: string) => req<Run>('POST', `/runs/${enc(runId)}/cancel`, {}),

  getSettings: () => req<Settings>('GET', '/settings'),
  saveSettings: (body: SettingsUpdate) => req<Settings>('PUT', '/settings', body),
  testRelay: (providerId: string) => req<RelayTestResult>('POST', '/settings/relay/test', { providerId }),

  relayMessages: (runId?: string) =>
    req<RelayMessage[]>('GET', `/relay/messages${runId ? `?runId=${enc(runId)}` : ''}`),
  relayChat: (body: RelayChatRequest) => req<RelayMessage[]>('POST', '/relay/chat', body),
  confirmIntent: (id: string) => req<RelayMessage>('POST', `/relay/intents/${enc(id)}/confirm`, {}),
  dismissIntent: (id: string) => req<RelayMessage>('POST', `/relay/intents/${enc(id)}/dismiss`, {}),

  subscribeRun: (runId: string, onEvent: (e: RunEvent) => void) =>
    sse<RunEvent>(`/api/runs/${enc(runId)}/events`, onEvent),
  subscribeGlobal: (onEvent: (e: GlobalEvent) => void) => sse<GlobalEvent>('/api/events', onEvent),
};
