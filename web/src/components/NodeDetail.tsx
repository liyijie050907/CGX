import { useEffect, useRef, useState } from 'react';
import type { AdapterInfo, ArtifactVersion, Run } from '@cgx/shared';
import { api } from '../lib/api';
import { isAgent } from '../lib/model';
import { renderMarkdown } from '../lib/markdown';
import { duration, effortsFor, EFFORT_LABEL, STATUS_LABEL, VERDICT_LABEL } from '../lib/labels';

interface Props {
  run: Run;
  nodeId: string;
  adapters: AdapterInfo[];
  logLines?: string[];
  artifactTick: number;
  onLoadLogs: (nodeId: string, lines: string[]) => void;
  onOpenGate: (nodeId: string) => void;
  onRunUpdated: (run: Run) => void;
  onError: (msg: string) => void;
}

export default function NodeDetail({ run, nodeId, adapters, logLines, artifactTick, onLoadLogs, onOpenGate, onRunUpdated, onError }: Props) {
  const card = run.workflow.nodes.find((n) => n.id === nodeId);
  const st = run.nodes[nodeId];
  const [tab, setTab] = useState<'output' | 'log'>('output');
  const [versions, setVersions] = useState<ArtifactVersion[]>([]);
  const [vIdx, setVIdx] = useState(-1);
  const [retryModel, setRetryModel] = useState('');
  const [retryEffort, setRetryEffort] = useState('');
  const logRef = useRef<HTMLPreElement>(null);

  // 产出版本：节点切换或有新版本时重新拉取
  useEffect(() => {
    let alive = true;
    api.artifacts(run.id, nodeId).then((vs) => {
      if (!alive) return;
      setVersions(vs);
      setVIdx(vs.length - 1);
    }).catch(() => alive && setVersions([]));
    return () => { alive = false; };
  }, [run.id, nodeId, artifactTick, st?.outputVersion]);

  // 日志：切换节点时拉一次完整日志，之后靠 SSE 追加
  useEffect(() => {
    api.logs(run.id, nodeId)
      .then((t) => onLoadLogs(nodeId, String(t).split(/\r?\n/).filter(Boolean)))
      .catch(() => onLoadLogs(nodeId, []));
  }, [run.id, nodeId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab === 'log' && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logLines, tab]);

  if (!card || !st) return <div className="inspector"><p className="hint">找不到这张卡片。</p></div>;

  const role = isAgent(card) ? run.workflow.roles.find((r) => r.id === card.config.roleId) : undefined;
  const adapterId = isAgent(card) ? card.config.adapter || role?.adapter : undefined;
  const modelOpts = adapters.find((a) => a.id === adapterId)?.models ?? [];
  const current = versions[vIdx];

  const retry = async () => {
    try {
      onRunUpdated(await api.retry(run.id, nodeId, { model: retryModel || undefined, effort: retryEffort || undefined }));
    } catch (e) { onError((e as Error).message); }
  };

  return (
    <div className="inspector node-detail">
      <div className="inspector__head">
        <span className={`card__status st-${st.status}`}>{STATUS_LABEL[st.status]}</span>
        <b className="node-detail__title">{card.title}</b>
      </div>
      <dl className="kv">
        {role && <><dt>角色</dt><dd><i className="role-dot" style={{ background: role.color }} /> {role.label}</dd></>}
        {st.resolvedModel && <><dt>实际模型</dt><dd className="mono">{st.resolvedModel}</dd></>}
        {st.verdict && <><dt>判定</dt><dd><span className={`tag tag--v-${st.verdict}`}>{VERDICT_LABEL[st.verdict]}</span></dd></>}
        {st.startedAt && <><dt>耗时</dt><dd>{duration(st.startedAt, st.finishedAt)}</dd></>}
        {st.attempts > 0 && <><dt>执行次数</dt><dd>{st.attempts}</dd></>}
        {st.externalRef && <><dt>原应用编号</dt><dd className="mono selectable" title="可在 Antigravity / Codex 中按此编号查找">{st.externalRef}</dd></>}
      </dl>

      {st.error && <div className="alert alert--err">{st.error}</div>}
      {st.feedback.length > 0 && (
        <details className="fold">
          <summary>收到的打回意见（{st.feedback.length}）</summary>
          <ol className="feedback-list">{st.feedback.map((f, i) => <li key={i}>{f}</li>)}</ol>
        </details>
      )}

      {st.status === 'waiting' && (
        <button className="btn btn--gate btn--block" onClick={() => onOpenGate(nodeId)}>
          ⚑ {st.waitingReason === 'confirm' ? '确认是否执行' : st.waitingReason === 'loop_exceeded' ? '回环超过上限，等你决定' : '去拍板'}
        </button>
      )}

      {st.status === 'failed' && (
        <div className="retry-box">
          <div className="field-row">
            {isAgent(card) && (
              <label className="field">
                <span>换个模型重试（可选）</span>
                <input list="retry-models" value={retryModel} placeholder="不换" onChange={(e) => setRetryModel(e.target.value)} />
                <datalist id="retry-models">{modelOpts.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</datalist>
              </label>
            )}
            {isAgent(card) && (
              <label className="field">
                <span>思考强度</span>
                <select value={retryEffort} onChange={(e) => setRetryEffort(e.target.value)}>
                  <option value="">不换</option>
                  {effortsFor(adapters, adapterId, retryModel || card.config.model || role?.model).map((ef) => (
                    <option key={ef} value={ef}>{EFFORT_LABEL[ef] ?? ef}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <button className="btn btn--primary btn--block" onClick={retry}>↻ 重试这一步</button>
        </div>
      )}

      <div className="tabs">
        <button className={tab === 'output' ? 'is-on' : ''} onClick={() => setTab('output')}>产出{versions.length ? `（${versions.length} 版）` : ''}</button>
        <button className={tab === 'log' ? 'is-on' : ''} onClick={() => setTab('log')}>实时日志</button>
      </div>

      {tab === 'output' && (
        <div className="output">
          {versions.length > 1 && (
            <div className="version-bar">
              {versions.map((v, i) => (
                <button key={v.version} className={`chip ${i === vIdx ? 'is-on' : ''}`} onClick={() => setVIdx(i)}>
                  v{v.version}{v.source === 'human_edit' ? '（我改的）' : ''}
                </button>
              ))}
            </div>
          )}
          {current
            ? <article className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(current.content) }} />
            : <p className="hint">{st.status === 'running' ? '正在生成…可以切到「实时日志」看进度。' : '还没有产出。'}</p>}
        </div>
      )}
      {tab === 'log' && (
        <pre ref={logRef} className="log">{(logLines ?? []).join('\n') || '（暂无日志）'}</pre>
      )}
    </div>
  );
}
