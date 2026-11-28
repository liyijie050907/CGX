import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import type { Settings, SettingsUpdate, RelayProvider } from '@cgx/shared';
import { atomic, HttpError, validId } from '../store.js';

const defaults: Settings = { relay: {
  enabled: false, activeProviderId: 'deepseek',
  providers: [
    { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: '', hasKey: false },
    { id: 'opencode-go', name: 'OpenCode Go', baseUrl: 'https://opencode.ai/zen/go/v1', model: '', hasKey: false },
    { id: 'custom', name: '自定义', baseUrl: '', model: '', hasKey: false }
  ],
  reportOn: { nodeDone: true, waiting: true, failed: true, runFinished: true }
} };

async function transformKey(value: string, encrypt: boolean): Promise<string> {
  if (process.platform !== 'win32') {
    return encrypt ? Buffer.from(value).toString('base64') : Buffer.from(value, 'base64').toString();
  }
  // Both pipes carry ASCII base64. Unicode and whitespace in a key survive PowerShell's code page.
  const command = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; " +
    "$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); " +
    "[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::" +
    (encrypt ? 'Protect' : 'Unprotect') + "($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))";
  return new Promise((resolve, reject) => {
    const fail = () => reject(new HttpError(500, 'Windows 密钥保护操作失败'));
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, timeout: 15000 }, (error, stdout) => {
        if (error) return fail();
        resolve(encrypt ? stdout : Buffer.from(stdout, 'base64').toString());
      });
    child.stdin!.on('error', fail);
    child.stdin!.end(encrypt ? Buffer.from(value).toString('base64') : value);
  });
}

export function normalizeUrl(value: string) {
  const base = value.trim().replace(/\/+$/, '');
  if (!base) return '';
  let url: URL;
  try { url = new URL(base); } catch { throw new HttpError(400, '无效的服务商地址'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new HttpError(400, '服务商地址须为 HTTP(S) 地址，且不含凭据、查询或片段');
  return base;
}

// settings.json publishes the references to a generation of encrypted keys atomically.
// A crash between the two renames leaves the previously committed keys readable.
export class SettingsStore {
  private settingsFile: string;
  private secretsFile: string;
  private state: Settings;
  private refs: Record<string, string>;
  private secrets: Record<string, string>;
  private queue = Promise.resolve();
  constructor(dir: string) {
    this.settingsFile = path.join(dir, 'settings.json');
    this.secretsFile = path.join(dir, 'secrets.json');
    const saved = fs.existsSync(this.settingsFile) ? JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')) : {};
    this.state = { relay: saved.relay ?? structuredClone(defaults.relay) };
    this.refs = saved.keyRefs ?? {};
    this.secrets = fs.existsSync(this.secretsFile) ? JSON.parse(fs.readFileSync(this.secretsFile, 'utf8')) : {};
    if (!saved.relay) this.save(this.state, this.refs);
    if (process.platform !== 'win32') console.warn('传话员密钥使用 base64 存储，secrets.json 权限为 0600。');
  }
  private save(settings: Settings, refs: Record<string, string>) {
    atomic(this.settingsFile, JSON.stringify({ ...settings, keyRefs: refs }, null, 2));
  }
  get() { return structuredClone(this.state); }
  async connection(id = this.state.relay.activeProviderId) {
    const provider = this.state.relay.providers.find(p => p.id === id);
    if (!provider?.baseUrl) throw new HttpError(400, '请配置服务商地址');
    const encrypted = this.secrets[this.refs[provider.id]];
    return { ...provider, key: encrypted ? await transformKey(encrypted, false) : '' };
  }
  update(request: SettingsUpdate) {
    const task = this.queue.then(() => this.apply(request));
    this.queue = task.then(() => {}, () => {});
    return task;
  }
  private async apply({ relay = {} }: SettingsUpdate) {
    const previous = this.state.relay;
    const refs: Record<string, string> = {};
    const secrets: Record<string, string> = {};
    const providers: RelayProvider[] = [];
    const ids = new Set<string>();
    for (const item of relay.providers ?? previous.providers) {
      const { id, name, model } = item;
      if (!validId(id) || ids.has(id)) throw new HttpError(400, '无效或重复的服务商 ID');
      ids.add(id);
      const baseUrl = normalizeUrl(item.baseUrl);
      let ref = this.refs[id];
      if ('apiKey' in item && item.apiKey !== undefined) {
        if (item.apiKey) {
          ref = randomUUID();
          secrets[ref] = await transformKey(item.apiKey, true);
        } else ref = '';
      }
      if (ref) { refs[id] = ref; secrets[ref] ??= this.secrets[ref]; }
      providers.push({ id, name, baseUrl, model, hasKey: Boolean(ref) });
    }
    let activeProviderId = relay.activeProviderId ?? previous.activeProviderId;
    if (activeProviderId && !ids.has(activeProviderId)) {
      if (relay.activeProviderId && !previous.providers.some(p => p.id === activeProviderId))
        throw new HttpError(400, '服务商不存在');
      activeProviderId = providers[0]?.id;
    }
    const settings = { relay: { enabled: relay.enabled ?? previous.enabled, activeProviderId, providers,
      reportOn: { ...previous.reportOn, ...relay.reportOn } } };
    atomic(this.secretsFile, JSON.stringify({ ...this.secrets, ...secrets }), 0o600);
    this.save(settings, refs);
    this.state = settings;
    this.refs = refs;
    this.secrets = secrets;
    atomic(this.secretsFile, JSON.stringify(secrets), 0o600);
    return this.get();
  }
}
