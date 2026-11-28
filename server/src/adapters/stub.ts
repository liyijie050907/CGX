import type { AdapterId } from '@cgx/shared';
import type { AgentAdapter } from './types.js';

export function stub(id: AdapterId, label: string): AgentAdapter {
  const reason = 'v1 未接入，接口已预留';
  return { id, async info() { return { id, label, reason, available: false, models: [], canWriteWorkspace: false }; },
    async run() { throw new Error(reason); } };
}
