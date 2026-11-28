import { useEffect, useRef, useState } from 'react';
import type { RelayMessage } from '@cgx/shared';
import { api, ApiError } from '../lib/api';
import { timeAgo } from '../lib/labels';

interface Props {
  runId?: string;
  incoming: RelayMessage[];   // 全局 SSE 推来的新消息
  onOpenSettings: () => void;
  onError: (msg: string) => void;
}

/** 传话对话框：我 ↔ 传话员。传话员只负责听懂、转达、汇报，不干活 */
export default function RelayChat({ runId, incoming, onOpenSettings, onError }: Props) {
  const [messages, setMessages] = useState<RelayMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.relayMessages()
      .then((ms) => { setMessages(ms); setUnavailable(false); })
      .catch((e) => { if (e instanceof ApiError && e.status === 404) setUnavailable(true); });
  }, []);

  // 合并 SSE 推送（按 id 去重）
  useEffect(() => {
    if (!incoming.length) return;
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      return [...prev, ...incoming.filter((m) => !seen.has(m.id))];
    });
  }, [incoming]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const upsert = (ms: RelayMessage[]) => setMessages((prev) => {
    const map = new Map(prev.map((m) => [m.id, m]));
    ms.forEach((m) => map.set(m.id, m));
    return [...map.values()].sort((a, b) => a.ts.localeCompare(b.ts));
  });

  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    setText('');
    try {
      upsert(await api.relayChat({ text: t, runId }));
    } catch (e) {
      setText(t);
      onError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const act = async (m: RelayMessage, ok: boolean) => {
    if (!m.intent) return;
    try {
      const res = ok ? await api.confirmIntent(m.intent.id) : await api.dismissIntent(m.intent.id);
      upsert([res]);
      // 以后端记录的最终 intent 状态为准（执行时状态已变化会记为 failed）
      upsert(await api.relayMessages());
    } catch (e) { onError((e as Error).message); }
  };

  if (unavailable) {
    return (
      <div className="relay relay--empty">
        <p className="hint">传话员的后端还没接入（等待后端派活单 002 完成）。</p>
      </div>
    );
  }

  return (
    <div className="relay">
      <div className="relay__list" ref={listRef}>
        {messages.length === 0 && (
          <div className="relay__welcome">
            <b>传话员</b>
            <p>直接用大白话跟我说，比如：</p>
            <ul>
              <li>「用标准流程做一个登录页」</li>
              <li>「方案 B 的缓存思路加进去，其他通过」</li>
              <li>「现在进行到哪一步了？」</li>
            </ul>
            <p className="muted">我只负责听懂和传话，不会自己出方案或写代码。要执行的操作都会先给你确认。</p>
            <button className="btn btn--sm" onClick={onOpenSettings}>⚙ 配置传话员的 API</button>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`bubble bubble--${m.from}`}>
            <div className="bubble__text">{m.text}</div>
            {m.intent && (
              <div className={`intent intent--${m.intent.status}`}>
                <div className="intent__summary">{m.intent.summary}</div>
                {m.intent.status === 'pending' ? (
                  <div className="intent__actions">
                    <button className="btn btn--sm btn--primary" onClick={() => act(m, true)}>确认执行</button>
                    <button className="btn btn--sm btn--ghost" onClick={() => act(m, false)}>不对，算了</button>
                  </div>
                ) : (
                  <div className="intent__state">
                    {{ confirmed: '✓ 已执行', dismissed: '已放弃', failed: `✕ 失败：${m.intent.error ?? ''}`, pending: '' }[m.intent.status]}
                  </div>
                )}
              </div>
            )}
            <div className="bubble__time">{timeAgo(m.ts)}</div>
          </div>
        ))}
      </div>
      <div className="relay__input">
        <textarea rows={2} value={text} placeholder="跟传话员说…（Enter 发送，Shift+Enter 换行）"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button className="btn btn--primary" disabled={!text.trim() || sending} onClick={send}>{sending ? '…' : '发送'}</button>
      </div>
    </div>
  );
}
