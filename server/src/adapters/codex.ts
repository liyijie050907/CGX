import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelOption } from '@cgx/shared';
import type { AgentAdapter, AgentRequest } from './types.js';
import { resolved } from './types.js';
import { probe, runProcess } from '../process.js';

export function codexParser(log: AgentRequest['onLog']) {
  let externalRef: string | undefined;
  let sandboxError = false;
  function line(raw: string, stdout: boolean) {
    log(raw);
    if (raw.includes('app runtime provisioning service is unavailable')) sandboxError = true;
    if (!stdout) return;
    try {
      const e = JSON.parse(raw);
      if (e?.type === 'thread.started' && typeof e.thread_id === 'string') externalRef = e.thread_id;
      if (e?.type === 'item.completed' && e.item?.type === 'agent_message')
        log('[agent_message] ' + String(e.item.text ?? '').replace(/\s+/g,' ').slice(0,200));
    } catch { /* 普通诊断行已经写入日志。 */ }
  }
  return { line, get externalRef() { return externalRef; }, get sandboxError() { return sandboxError; } };
}
interface CachedModel {
  slug: string; display_name?: string; visibility: string;
  supported_reasoning_levels?: { effort: string }[]; service_tiers?: unknown[];
}
export async function codexModels(file = path.join(os.homedir(), '.codex', 'models_cache.json')): Promise<ModelOption[]> {
  try {
    const models: CachedModel[] = JSON.parse(await fs.readFile(file,'utf8')).models;
    return models.filter(m => m.visibility === 'list' && m.slug).map(m => ({
      id: m.slug, label: m.display_name || m.slug, efforts: m.supported_reasoning_levels?.map(l => l.effort),
      speeds: m.service_tiers?.length ? ['standard','fast'] : undefined
    }));
  } catch { return []; }
}
async function codexFile() {
  try {
    await probe('codex', ['--version']);
    return 'codex';
  } catch {
    if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
      const file = path.join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');
      await probe(file, ['--version']);
      return file;
    }
    throw new Error('找不到可用的 codex CLI');
  }
}
export const codex: AgentAdapter = {
  id: 'codex',
  async info() {
    const base = { id: this.id, label: 'Codex', canWriteWorkspace: true, models: await codexModels() };
    try { await codexFile(); return { ...base, available: true }; }
    catch { return { ...base, available: false, reason: '找不到可用的 codex CLI' }; }
  },
  async run(req) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cgx-codex-'));
    const output = path.join(dir, 'reply.md');
    const args = ['exec','--json','--skip-git-repo-check','--ephemeral'];
    if (req.mode === 'full_access') args.push('--dangerously-bypass-approvals-and-sandbox');
    else args.push('-s', req.mode === 'read_only' ? 'read-only' : 'workspace-write');
    if (req.model) args.push('-m', req.model);
    if (req.effort) args.push('-c', 'model_reasoning_effort=' + JSON.stringify(req.effort));
    if (req.speed === 'fast') args.push('-c', 'service_tier="priority"');
    if (req.cwd) args.push('-C', req.cwd);
    args.push('-o', output, '-');
    const parser = codexParser(req.onLog);
    const tail: string[] = [];
    try {
      const code = await runProcess(await codexFile(), args, { ...req, input: req.prompt,
        stdout: l => parser.line(l,true), stderr: l => { parser.line(l,false); tail.push(l); if (tail.length > 20) tail.shift(); } });
      if (code !== 0) throw new Error('Codex 退出码 ' + code);
      const text = await fs.readFile(output,'utf8');
      return { text, externalRef: parser.externalRef, resolvedModel: resolved(this.id,req) };
    } catch (e) {
      if (parser.sandboxError) tail.push('Codex 沙箱不可用，请把这张卡片的权限改为『完全权限』');
      throw new Error([e instanceof Error ? e.message : String(e), ...tail].join('\n'));
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
}
