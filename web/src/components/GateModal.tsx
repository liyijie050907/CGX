import { useEffect, useMemo, useState } from 'react';
import type { ArtifactVersion, DecisionRequest, Run } from '@cgx/shared';
import { api } from '../lib/api';
import { isGate, isShell } from '../lib/model';
import { renderMarkdown } from '../lib/markdown';

interface Props {
  run: Run;
  nodeId: string;
  onClose: () => void;
  onDecided: (run: Run) => void;
  onError: (msg: string) => void;
}

/** 拍板 / 执行确认 / 回环超限 三种等待，都在这里处理 */
export default function GateModal({ run, nodeId, onClose, onDecided, onError }: Props) {
  const card = run.workflow.nodes.find((n) => n.id === nodeId);
  const st = run.nodes[nodeId];
  const reason = st?.waitingReason ?? 'gate';
  const titleOf = (id: string) => run.workflow.nodes.find((n) => n.id === id)?.title ?? id;

  // 需要展示哪些产出
  const showIds = useMemo(() => {
    if (!card) return [];
    if (reason === 'gate' && isGate(card)) return card.config.showNodeIds;
    if (reason === 'loop_exceeded') return [nodeId];
    return [];
  }, [card, reason, nodeId]);

  const editableId = card && isGate(card) ? card.config.editableNodeId : undefined;
  const [docs, setDocs] = useState<Record<string, ArtifactVersion | undefined>>({});
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [comment, setComment] = useState('');
  const [target, setTarget] = useState(card && isGate(card) ? card.config.defaultRejectTarget ?? '' : '');
  const [busy, setBusy] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all(showIds.map((id) => api.artifacts(run.id, id).then((vs) => [id, vs[vs.length - 1]] as const).catch(() => [id, undefined] as const)))
      .then((pairs) => {
        if (!alive) return;
        const m = Object.fromEntries(pairs);
        setDocs(m);
        if (editableId) setDraft(m[editableId]?.content ?? '');
      });
    return () => { alive = false; };
  }, [run.id, showIds, editableId]);

  // 打回目标候选：流程里在本卡片之前（纵向位置更靠上）的 agent 卡片
  const rejectTargets = useMemo(() => {
    const y = card?.position.y ?? Infinity;
    return run.workflow.nodes.filter((n) => n.type === 'agent' && n.position.y < y);
  }, [run.workflow.nodes, card]);

  if (!card || !st) return null;

  const decide = async (body: DecisionRequest) => {
    setBusy(true);
    try {
      onDecided(await api.decide(run.id, nodeId, body));
      onClose();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const edited = editableId && draft !== (docs[editableId]?.content ?? '');

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal gate-modal ${showIds.length > 1 ? 'gate-modal--wide' : ''}`}>
        <header className="modal__head">
          <div>
            <div className="gate-kicker">⚑ {reason === 'gate' ? '拍板' : reason === 'confirm' ? '执行前确认' : '回环超过上限'}</div>
            <h2>{card.title}</h2>
            {isGate(card) && card.config.message && <p className="muted">{card.config.message}</p>}
            {reason === 'loop_exceeded' && <p className="muted">「{card.title}」已经打回重做到上限，仍未通过。你可以忽略问题继续往下走，或者终止本次运行。</p>}
          </div>
          <button className="icon-btn" onClick={onClose} title="关闭">✕</button>
        </header>

        {reason === 'confirm' && isShell(card) && (
          <div className="confirm-cmd">
            <div className="muted">即将在仓库目录执行：</div>
            <pre className="log">{card.config.command}</pre>
          </div>
        )}

        {showIds.length > 0 && (
          <div className="gate-cols" style={{ gridTemplateColumns: focusId ? '1fr' : `repeat(${Math.min(showIds.length, 3)}, minmax(0, 1fr))` }}>
            {showIds.filter((id) => !focusId || id === focusId).map((id) => {
              const doc = docs[id];
              const isEditable = id === editableId;
              return (
                <section key={id} className={`gate-col ${isEditable ? 'gate-col--main' : ''}`}>
                  <div className="gate-col__head">
                    <b>{titleOf(id)}</b>
                    {doc && <span className="muted">v{doc.version}{doc.source === 'human_edit' ? '（我改的）' : ''}</span>}
                    <span className="spacer" />
                    {isEditable && (
                      <button className="btn btn--sm" onClick={() => setEditing((v) => !v)}>{editing ? '预览' : '✎ 直接修改'}</button>
                    )}
                    <button className="btn btn--sm btn--ghost" onClick={() => setFocusId(focusId ? null : id)}>{focusId ? '并排' : '放大'}</button>
                  </div>
                  {isEditable && editing
                    ? <textarea className="gate-editor" value={draft} onChange={(e) => setDraft(e.target.value)} />
                    : doc
                      ? <article className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(isEditable ? draft : doc.content) }} />
                      : <p className="hint">（没有产出）</p>}
                </section>
              );
            })}
          </div>
        )}

        <footer className="modal__foot">
          {reason === 'gate' && (
            <div className="reject-box">
              <textarea rows={2} value={comment} placeholder="打回意见（打回时必填），例如：缓存方案用 B 的，第 3 条去掉"
                onChange={(e) => setComment(e.target.value)} />
              <label className="field field--inline">
                <span>打回到</span>
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">请选择</option>
                  {rejectTargets.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}
                </select>
              </label>
            </div>
          )}
          <div className="gate-actions">
            <button className="btn btn--ghost" disabled={busy} onClick={() => confirm('确定终止本次运行？') && decide({ action: 'stop' })}>终止运行</button>
            <span className="spacer" />
            {reason === 'gate' && (
              <button className="btn btn--danger" disabled={busy || !comment.trim() || !target}
                onClick={() => decide({ action: 'reject', comment: comment.trim(), targetNodeId: target })}>↩ 打回</button>
            )}
            {reason === 'confirm' && (
              <button className="btn btn--danger" disabled={busy} onClick={() => decide({ action: 'reject', comment: comment || '跳过执行' })}>跳过不执行</button>
            )}
            {reason === 'gate' && edited
              ? <button className="btn btn--primary" disabled={busy} onClick={() => decide({ action: 'edit_approve', editedNodeId: editableId, editedContent: draft })}>✓ 按我改的通过</button>
              : <button className="btn btn--primary" disabled={busy} onClick={() => decide({ action: 'approve' })}>
                  {reason === 'confirm' ? '▶ 确认执行' : reason === 'loop_exceeded' ? '忽略问题，继续' : '✓ 通过'}
                </button>}
          </div>
        </footer>
      </div>
    </div>
  );
}
