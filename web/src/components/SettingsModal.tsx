import { useEffect, useState } from 'react';
import type { RelayProvider, Settings } from '@cgx/shared';
import { api, ApiError } from '../lib/api';
import { uid } from '../lib/model';

interface Props {
  onClose: () => void;
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
}

type Draft = RelayProvider & { apiKey?: string };

const PRESETS: { name: string; baseUrl: string }[] = [
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com' },
  { name: 'OpenCode Go', baseUrl: 'https://opencode.ai/zen/go/v1' },
  { name: '自定义', baseUrl: '' },
];

export default function SettingsModal({ onClose, onSaved, onError }: Props) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [providers, setProviders] = useState<Draft[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [models, setModels] = useState<Record<string, string[]>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.getSettings()
      .then((s) => { setSettings(s); setProviders(s.relay.providers); })
      .catch((e) => { if (e instanceof ApiError && e.status === 404) setUnavailable(true); else onError(e.message); });
  }, [onError]);

  const setP = (id: string, patch: Partial<Draft>) => setProviders((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  const save = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const s = await api.saveSettings({
        relay: {
          enabled: settings.relay.enabled,
          activeProviderId: settings.relay.activeProviderId,
          reportOn: settings.relay.reportOn,
          providers: providers.map(({ hasKey: _h, ...p }) => p),
        },
      });
      setSettings(s);
      setProviders(s.relay.providers);
      onSaved('设置已保存');
    } catch (e) { onError((e as Error).message); } finally { setSaving(false); }
  };

  const test = async (p: Draft) => {
    setTesting(p.id);
    try {
      await save();
      const r = await api.testRelay(p.id);
      if (r.ok) {
        setModels((m) => ({ ...m, [p.id]: r.models ?? [] }));
        onSaved(`连接成功，获取到 ${r.models?.length ?? 0} 个模型`);
      } else onError(`连接失败：${r.error ?? '未知错误'}`);
    } catch (e) { onError((e as Error).message); } finally { setTesting(null); }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal settings-modal">
        <header className="modal__head">
          <div>
            <h2>设置 · 传话员</h2>
            <p className="muted">传话员只负责听懂你的话、汇报进展、按需转述，不干活。支持任意 OpenAI 兼容接口，Key 只保存在本机并加密。</p>
          </div>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </header>

        {unavailable && <div className="alert">传话员后端还没接入（等待后端派活单 002），暂时无法保存设置。</div>}

        {settings && (
          <div className="settings-body">
            <label className="check">
              <input type="checkbox" checked={settings.relay.enabled}
                onChange={(e) => setSettings({ ...settings, relay: { ...settings.relay, enabled: e.target.checked } })} />
              <span>启用传话员（关闭时只用模板文字汇报，所有交接一律原文）</span>
            </label>

            <div className="panel__title panel__title--row">
              <span>服务商</span>
              <span className="spacer" />
              {PRESETS.map((pr) => (
                <button key={pr.name} className="btn btn--sm" onClick={() => setProviders((ps) => [...ps, { id: uid('prov'), name: pr.name, baseUrl: pr.baseUrl, model: '', hasKey: false }])}>
                  + {pr.name}
                </button>
              ))}
            </div>

            {providers.map((p) => (
              <div key={p.id} className={`provider ${settings.relay.activeProviderId === p.id ? 'is-active' : ''}`}>
                <div className="provider__head">
                  <label className="check">
                    <input type="radio" name="activeProvider" checked={settings.relay.activeProviderId === p.id}
                      onChange={() => setSettings({ ...settings, relay: { ...settings.relay, activeProviderId: p.id } })} />
                    <span>使用这个</span>
                  </label>
                  <input className="provider__name" value={p.name} onChange={(e) => setP(p.id, { name: e.target.value })} />
                  <span className="spacer" />
                  <button className="btn btn--sm btn--ghost" onClick={() => setProviders((ps) => ps.filter((x) => x.id !== p.id))}>删除</button>
                </div>
                <label className="field">
                  <span>接口地址（OpenAI 兼容）</span>
                  <input className="mono" value={p.baseUrl} placeholder="https://…/v1" onChange={(e) => setP(p.id, { baseUrl: e.target.value })} />
                </label>
                <div className="field-row">
                  <label className="field">
                    <span>API Key {p.hasKey && <b className="dot-on">已保存</b>}</span>
                    <input type="password" value={p.apiKey ?? ''} placeholder={p.hasKey ? '已保存（留空不修改）' : '粘贴你的 Key'}
                      onChange={(e) => setP(p.id, { apiKey: e.target.value })} />
                  </label>
                  <label className="field">
                    <span>模型</span>
                    <input list={`m-${p.id}`} value={p.model} placeholder="先点「测试连接」获取列表" onChange={(e) => setP(p.id, { model: e.target.value })} />
                    <datalist id={`m-${p.id}`}>{(models[p.id] ?? []).map((m) => <option key={m} value={m} />)}</datalist>
                  </label>
                </div>
                <button className="btn btn--sm" disabled={testing === p.id} onClick={() => test(p)}>
                  {testing === p.id ? '测试中…' : '测试连接 / 获取模型'}
                </button>
              </div>
            ))}

            <div className="panel__title">什么时候主动汇报给我</div>
            <div className="check-list check-list--row">
              {([
                ['waiting', '需要我处理时'],
                ['failed', '出错时'],
                ['runFinished', '运行结束时'],
                ['nodeDone', '每一步完成时'],
              ] as const).map(([k, label]) => (
                <label key={k} className="check">
                  <input type="checkbox" checked={settings.relay.reportOn[k]}
                    onChange={(e) => setSettings({ ...settings, relay: { ...settings.relay, reportOn: { ...settings.relay.reportOn, [k]: e.target.checked } } })} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        <footer className="modal__foot">
          <div className="gate-actions">
            <span className="spacer" />
            <button className="btn btn--ghost" onClick={onClose}>关闭</button>
            <button className="btn btn--primary" disabled={!settings || saving} onClick={save}>{saving ? '保存中…' : '保存'}</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
