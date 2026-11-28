import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { stripVTControlCharacters } from 'node:util';
import type { AdapterInfo, ModelOption } from '@cgx/shared';
import type { AgentAdapter, AgentRequest } from './types.js';
import { resolved } from './types.js';
import { probe, runProcess } from '../process.js';

export function agyParser(log: AgentRequest['onLog']) {
  let externalRef: string | undefined;
  let text: string | undefined;
  let error: string | undefined;
  let model: string | undefined;
  function line(raw: string) {
    let e;
    try { e = JSON.parse(raw); } catch { log(raw); return; }
    if (e?.event === 'init') {
      externalRef = e.conversation_id ?? e.init?.conversation_id;
      model = e.init?.model;
    } else if (e?.event === 'step_update' && e.step_update) {
      const s = e.step_update;
      log('[' + s.step_type + '/' + s.state + '] ' + String(s.tool_name || s.text_delta || '').slice(0,200));
    } else if (e?.event === 'result') {
      if (e.result?.status === 'SUCCESS' && typeof e.result.response === 'string') text = e.result.response;
      else error = e.result?.error || e.result?.status || '无效的 result';
    }
  }
  function finish() {
    if (error || text === undefined) throw new Error(error || 'agy 未输出 result');
    return { text, externalRef, model };
  }
  return { line, finish };
}
export function parseAgyModels(output: string): ModelOption[] {
  const models = new Map<string, ModelOption>();
  function add(id: string, label = id) {
    models.set(id, { id, label });
  }
  const clean = stripVTControlCharacters(output).trim();
  try {
    const json = JSON.parse(clean);
    for (const m of Array.isArray(json) ? json : json.models) {
      const id = typeof m === 'string' ? m : m.slug || m.id || m.name;
      if (typeof id === 'string') add(id, m.display_name || m.label || id);
    }
    return [...models.values()];
  } catch { /* 常见 CLI 版本输出纯文本。 */ }
  for (const row of clean.split(/\r?\n/)) {
    const line = row.trim().replace(/^[-*•]\s+/, '');
    const columns = line.split(/\t+/);
    if (columns.length === 2 && /^[\w./:-]+$/.test(columns[0]) && columns[1].trim()) {
      add(columns[0], columns[1].trim());
      continue;
    }
    const match = /^([\w][\w./:-]*-[\w./:-]+)(?:\s+(?:[-–—]\s+)?(.+))?$/.exec(line);
    if (match) add(match[1], match[2]?.trim() || match[1]);
  }
  return [...models.values()];
}
const effortSuffix = /-(low|medium|high|xhigh|max)$/i;

export function agyArgs(req: Pick<AgentRequest, 'model' | 'effort' | 'mode'>) {
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json'];
  if (req.model) args.push('--model', req.model);
  if (req.effort && !effortSuffix.test(req.model ?? '')) args.push('--effort', req.effort);
  if (req.mode === 'workspace_write') args.push('--mode', 'accept-edits');
  if (req.mode === 'full_access') args.push('--dangerously-skip-permissions');
  return args;
}
export class Antigravity implements AgentAdapter {
  readonly id = 'antigravity' as const;
  private cache?: { expires: number; value: Promise<AdapterInfo> };
  private file?: string;
  info() {
    if (!this.cache || this.cache.expires <= Date.now())
      this.cache = { expires: Date.now() + 600_000, value: this.detect() };
    return this.cache.value;
  }
  private async detect(): Promise<AdapterInfo> {
    const candidates = [process.env.CGX_AGY_PATH, 'agy'];
    if (process.env.LOCALAPPDATA)
      candidates.push(path.join(process.env.LOCALAPPDATA, 'antigravity','bin','agy.exe'), path.join(process.env.LOCALAPPDATA,'agy','bin','agy.exe'));
    // Orca 独立安装的 CLI 不一定在 PATH。升级后优先探测版本号最大的正式版本。
    if (process.platform === 'win32' && process.env.APPDATA) {
      const dir = path.join(process.env.APPDATA, 'orca', 'agent-runtimes', 'agy');
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      const versions = entries.filter(entry => entry.isDirectory() && /^\d+\.\d+\.\d+$/.test(entry.name))
        .map(entry => entry.name).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
      for (const version of versions) candidates.push(path.join(dir, version, 'agy.exe'));
    }
    const base = { id: this.id, label: 'Antigravity', canWriteWorkspace: true };
    this.file = undefined;
    for (const candidate of candidates) {
      if (!candidate) continue;
      try { await probe(candidate,['--version']); } catch { continue; }
      this.file = candidate;
      let models: ModelOption[] = [];
      try { models = parseAgyModels(await probe(candidate,['models'], 30_000)); } catch { /* 允许手填模型。 */ }
      return { ...base, available: true, models };
    }
    return { ...base, available: false, models: [], reason: '找不到可用的 agy CLI' };
  }
  async run(req: AgentRequest) {
    await this.info();
    if (!this.file) throw new Error('找不到可用的 agy CLI');
    const args = agyArgs(req);
    const parser = agyParser(req.onLog);
    const tail: string[] = [];
    const code = await runProcess(this.file,args,{ ...req,
      input: JSON.stringify({ event: 'user', message: { content: req.prompt } }) + '\n',
      stdout: parser.line, stderr: l => { req.onLog(l); tail.push(l); if (tail.length > 20) tail.shift(); } });
    try {
      const { text, externalRef, model } = parser.finish();
      if (code !== 0) throw new Error('agy 退出码 ' + code);
      const actualModel = model || req.model;
      const effort = effortSuffix.exec(actualModel ?? '')?.[1] ?? effortSuffix.exec(req.model ?? '')?.[1] ?? req.effort;
      return { text, externalRef, resolvedModel: resolved(this.id, { ...req, model: actualModel, effort }) };
    } catch (e) { throw new Error([e instanceof Error ? e.message : String(e), ...tail].join('\n')); }
  }
}
