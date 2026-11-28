import type { RelayTestResult } from '@cgx/shared';
import { HttpError } from '../store.js';
import type { SettingsStore } from './settings.js';

export const boundaries = '你是 CGX 传话员。只理解用户指令、汇报进展、转述上游产出。不出方案、不写代码、不做技术判断、不新增观点。遇到技术问题回复“这个需要交给 agent 来做”，并建议合适的操作。';

class ProviderError extends Error {
  constructor(readonly status: number) { super('服务商返回 HTTP ' + status); }
}

export class RelayClient {
  private shutdown = new AbortController();
  constructor(readonly settings: SettingsStore) {}
  close() { this.shutdown.abort(); }
  private async request(connection: Awaited<ReturnType<SettingsStore['connection']>>, route: string, signal: AbortSignal, body?: object) {
    const headers: Record<string, string> = {};
    if (connection.key) headers.Authorization = 'Bearer ' + connection.key;
    if (body) headers['Content-Type'] = 'application/json';
    try {
      const response = await fetch(connection.baseUrl + route, {
        method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body), signal, redirect: 'error'
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ProviderError(response.status);
      }
      const data = await response.json() as {
        data?: { id: string }[]; choices?: { message?: { content?: string } }[]
      };
      if (connection.key && JSON.stringify(data).includes(connection.key))
        throw new HttpError(502, '服务商响应包含凭据');
      return data;
    } catch (err) {
      if (err instanceof ProviderError || err instanceof HttpError) throw err;
      throw new HttpError(502, signal.aborted ? '服务商请求超时或中止' : '服务商连接或响应异常');
    }
  }
  private signal() { return AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(60_000)]); }
  async test(id: string): Promise<RelayTestResult> {
    try {
      const connection = await this.settings.connection(id);
      const data = await this.request(connection, '/models', this.signal());
      if (!Array.isArray(data?.data) || data.data.some((m: { id?: string } | null) => typeof m?.id !== 'string'))
        throw new Error('服务商模型列表格式有误');
      return { ok: true, models: data.data.map((m: { id: string }) => m.id) };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : '连接失败' }; }
  }
  async complete(instructions: string, content: string, json = false): Promise<string> {
    if (!this.settings.get().relay.enabled) throw new HttpError(409, '传话员未启用');
    const connection = await this.settings.connection();
    if (!connection.model) throw new HttpError(400, '请配置传话员模型');
    const body = { model: connection.model, messages: [
      { role: 'system', content: boundaries + '\n' + instructions }, { role: 'user', content }
    ] };
    const signal = this.signal();
    const send = (formatted: boolean) => this.request(connection, '/chat/completions', signal,
      formatted ? { ...body, response_format: { type: 'json_object' } } : body);
    let response;
    try { response = await send(json); }
    catch (e) {
      if (!json || !(e instanceof ProviderError) || ![400, 415, 422, 501].includes(e.status)) throw e;
      response = await send(false);
    }
    const reply = response?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply.trim()) throw new HttpError(502, '服务商没有返回文本');
    return reply.trim();
  }
}
