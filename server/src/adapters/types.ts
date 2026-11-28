import type { AdapterId, AdapterInfo, AgentConfig } from '@cgx/shared';

export interface AgentRequest extends Pick<AgentConfig,'model'|'effort'|'speed'|'mode'|'timeoutSec'|'prompt'> {
  runId: string;
  nodeId: string;
  title: string;
  cwd?: string;
  signal: AbortSignal;
  onLog(line: string): void;
}
export interface AgentAdapter {
  id: AdapterId;
  info(): Promise<AdapterInfo>;
  run(req: AgentRequest): Promise<{ text: string; externalRef?: string; resolvedModel: string }>;
}
export function resolved(id: AdapterId, req: AgentRequest) {
  return [id, req.model || 'default', req.effort || 'default'].join(':');
}
