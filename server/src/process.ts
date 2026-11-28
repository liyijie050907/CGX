import { execa } from 'execa';
import treeKill from 'tree-kill';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';

interface ProcessOptions {
  cwd?: string; input?: string; shell?: boolean; signal: AbortSignal; timeoutSec: number;
  stdout(line: string): void; stderr(line: string): void;
}

// stdin 由 execa 写完即关闭。实时逐行解码，保留跨 chunk 的 UTF-8 和最后一个无换行的片段。
export async function runProcess(file: string, args: string[], opts: ProcessOptions) {
  opts.signal.throwIfAborted();
  const child = execa(file, args, { cwd: opts.cwd, input: opts.input ?? '', shell: opts.shell ?? false,
    buffer: false, reject: false, windowsHide: true });
  const watch = (stream: Readable, callback: (line: string) => void) => {
    const reader = createInterface({ input: stream, crlfDelay: Infinity });
    reader.on('line', callback);
  };
  watch(child.stdout!, opts.stdout);
  watch(child.stderr!, opts.stderr);
  let reason: string | undefined;
  function stop(message: string) {
    if (reason) return;
    reason = message;
    if (child.pid && child.exitCode === null && child.signalCode === null)
      treeKill(child.pid, 'SIGKILL', err => { if (err && child.exitCode === null) child.kill('SIGKILL'); });
  }
  const abort = () => stop('执行已取消');
  opts.signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => stop('执行超时'), opts.timeoutSec * 1000);
  try {
    const result = await child;
    if (reason) throw new Error(reason);
    if (result.exitCode === undefined || result.signal || result.isMaxBuffer)
      throw new Error(result.shortMessage ?? '子进程无法启动');
    return result.exitCode;
  } finally {
    clearTimeout(timer);
    opts.signal.removeEventListener('abort', abort);
  }
}
export async function probe(file: string, args: string[], timeout = 10_000) {
  const r = await execa(file, args, { timeout, windowsHide: true, stdin: 'ignore' });
  return r.stdout;
}
