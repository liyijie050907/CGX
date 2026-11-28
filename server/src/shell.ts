import type { ShellConfig } from '@cgx/shared';
import { runProcess } from './process.js';

export async function runShell(config: ShellConfig, cwd: string | undefined, signal: AbortSignal, log: (line: string) => void) {
  const lines: string[] = [];
  const append = (line: string) => { lines.push(line); log(line); };
  const code = await runProcess(config.command, [], { shell: true, cwd, signal, timeoutSec: config.timeoutSec ?? 1800,
    stdout: append, stderr: append });
  return { text: lines.join('\n'), verdict: code === 0 ? 'pass' as const : 'fail' as const };
}
