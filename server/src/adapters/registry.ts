import { codex } from './codex.js';
import { Antigravity } from './antigravity.js';
import { stub } from './stub.js';
import type { AgentAdapter } from './types.js';

export function defaultAdapters(): AgentAdapter[] {
  return [codex, new Antigravity(), stub('claude_code','Claude Code'), stub('gemini_app','Gemini App')];
}
