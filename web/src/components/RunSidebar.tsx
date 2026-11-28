import { useState } from 'react';
import type { RunSummary, Workflow } from '@cgx/shared';
import { isStart } from '../lib/model';
import { RUN_STATUS_LABEL, timeAgo } from '../lib/labels';

interface Props {
  wf: Workflow;
  runs: RunSummary[];
  activeRunId?: string;
  busy: boolean;
  onStart: (input: string, workspace: string) => void;
  onOpenRun: (id: string) => void;
}

export default function RunSidebar({ wf, runs, activeRunId, busy, onStart, onOpenRun }: Props) {
  const [input, setInput] = useState('');
  const [workspace, setWorkspace] = useState(wf.workspace ?? '');
  const start = wf.nodes.find(isStart);
  const mine = runs.filter((r) => r.workflowId === wf.id);
  const others = runs.filter((r) => r.workflowId !== wf.id);

  const submit = () => {
    if (!input.trim() || busy) return;
    onStart(input.trim(), workspace.trim());
    setInput('');
  };

  return (
    <aside className="panel run-sidebar">
      <div className="panel__title">发一条需求</div>
      <textarea
        className="composer"
        rows={6}
        value={input}
        placeholder={start?.config.placeholder || '描述你要做什么…'}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(); }}
      />
      <label className="field">
        <span>目标仓库路径</span>
        <input className="mono" value={workspace} placeholder="留空 = 流程默认" onChange={(e) => setWorkspace(e.target.value)} />
      </label>
      <button className="btn btn--primary btn--block" disabled={!input.trim() || busy} onClick={submit}>
        {busy ? '启动中…' : `▶ 按「${wf.name}」启动`}
      </button>
      <p className="hint">Ctrl + Enter 快速启动。启动后各个 agent 会按画布上的流程自动接力。</p>

      <div className="panel__title">运行记录</div>
      {mine.length === 0 && <p className="hint">这个流程还没有运行过。</p>}
      <RunList runs={mine} activeRunId={activeRunId} onOpenRun={onOpenRun} />
      {others.length > 0 && (
        <details className="fold">
          <summary>其他流程的运行（{others.length}）</summary>
          <RunList runs={others} activeRunId={activeRunId} onOpenRun={onOpenRun} showWf />
        </details>
      )}
    </aside>
  );
}

function RunList({ runs, activeRunId, onOpenRun, showWf }: { runs: RunSummary[]; activeRunId?: string; onOpenRun: (id: string) => void; showWf?: boolean }) {
  return (
    <ul className="run-list">
      {runs.map((r) => (
        <li key={r.id}>
          <button className={`run-item ${r.id === activeRunId ? 'is-active' : ''}`} onClick={() => onOpenRun(r.id)}>
            <span className={`run-dot rs-${r.status}`} />
            <span className="run-item__body">
              <span className="run-item__input">{r.input}</span>
              <span className="run-item__meta">
                {RUN_STATUS_LABEL[r.status]} · {timeAgo(r.updatedAt)}{showWf ? ` · ${r.workflowName}` : ''}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
