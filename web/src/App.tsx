import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import type {
  AdapterInfo, CardEdge, CardNode, RelayMessage, Run, RunSummary, ValidationResult, Workflow, WorkflowSummary,
} from '@cgx/shared';
import { api } from './lib/api';
import { blankWorkflow, PALETTE, uid } from './lib/model';
import { RUN_STATUS_LABEL } from './lib/labels';
import FlowCanvas, { type Selection } from './components/FlowCanvas';
import Palette from './components/Palette';
import { EdgeInspector, NodeInspector, WorkflowPanel } from './components/Inspector';
import RunSidebar from './components/RunSidebar';
import NodeDetail from './components/NodeDetail';
import GateModal from './components/GateModal';
import RelayChat from './components/RelayChat';
import SettingsModal from './components/SettingsModal';

type Mode = 'edit' | 'run';
type Toast = { kind: 'ok' | 'err'; text: string } | null;

const LAST_WF_KEY = 'cgx.lastWorkflow';

export default function App() {
  const [backend, setBackend] = useState<'checking' | 'ok' | 'down'>('checking');
  const [adapters, setAdapters] = useState<AdapterInfo[]>([]);
  const [wfList, setWfList] = useState<WorkflowSummary[]>([]);
  const [wf, setWf] = useState<Workflow | null>(null);
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<Mode>('edit');
  const [sel, setSel] = useState<Selection>(null);
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [showIssues, setShowIssues] = useState(false);

  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [activeRun, setActiveRun] = useState<Run | null>(null);
  const [logs, setLogs] = useState<Record<string, string[]>>({});
  const [artifactTick, setArtifactTick] = useState(0);
  const [starting, setStarting] = useState(false);
  const [gateNodeId, setGateNodeId] = useState<string | null>(null);

  const [rightTab, setRightTab] = useState<'detail' | 'relay'>('detail');
  const [relayIncoming, setRelayIncoming] = useState<RelayMessage[]>([]);
  const [relayUnread, setRelayUnread] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), kind === 'err' ? 6000 : 2600);
  }, []);
  const onError = useCallback((m: string) => notify('err', m), [notify]);

  // ───────────── 初始化 ─────────────
  const loadWorkflow = useCallback(async (id: string) => {
    const w = await api.getWorkflow(id);
    setWf(w);
    setDirty(false);
    setSel(null);
    setValidation(null);
    localStorage.setItem(LAST_WF_KEY, id);
    api.validate(w).then(setValidation).catch(() => {});
  }, []);

  const refreshRuns = useCallback(() => api.listRuns().then(setRuns).catch(() => {}), []);

  useEffect(() => {
    (async () => {
      try {
        await api.health();
        setBackend('ok');
      } catch {
        setBackend('down');
        return;
      }
      api.adapters().then(setAdapters).catch(() => {});
      refreshRuns();
      const list = await api.listWorkflows();
      setWfList(list);
      const last = localStorage.getItem(LAST_WF_KEY);
      const pick = list.find((w) => w.id === last) ?? list[0];
      if (pick) await loadWorkflow(pick.id);
      else setWf(blankWorkflow());
    })().catch((e) => onError(e.message));
  }, [loadWorkflow, refreshRuns, onError]);

  // 后台掉线时每 3 秒重试
  useEffect(() => {
    if (backend !== 'down') return;
    const t = setInterval(() => api.health().then(() => location.reload()).catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [backend]);

  // ───────────── 全局事件：传话员消息、系统通知、运行列表 ─────────────
  useEffect(() => {
    if (backend !== 'ok') return;
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    return api.subscribeGlobal((e) => {
      if (e.type === 'run_summary') {
        setRuns((rs) => [e.run, ...rs.filter((r) => r.id !== e.run.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      } else if (e.type === 'relay') {
        setRelayIncoming((ms) => [...ms.slice(-50), e.message]);
        setRelayUnread((n) => n + 1);
      } else if (e.type === 'notify') {
        if ('Notification' in window && Notification.permission === 'granted') {
          const n = new Notification(`CGX · ${e.title}`, { body: e.body });
          n.onclick = () => { window.focus(); if (e.runId) openRun(e.runId); };
        }
      }
    });
  }, [backend]); // eslint-disable-line react-hooks/exhaustive-deps

  // ───────────── 当前运行的实时事件 ─────────────
  const activeRunId = activeRun?.id;
  useEffect(() => {
    if (!activeRunId) return;
    return api.subscribeRun(activeRunId, (e) => {
      if (e.type === 'run') setActiveRun(e.run);
      else if (e.type === 'log') {
        setLogs((l) => (l[e.nodeId] ? { ...l, [e.nodeId]: [...l[e.nodeId].slice(-3000), e.line] } : l));
      } else if (e.type === 'artifact') setArtifactTick((t) => t + 1);
    });
  }, [activeRunId]);

  useEffect(() => { if (rightTab === 'relay') setRelayUnread(0); }, [rightTab, relayIncoming]);

  // ───────────── 编辑操作 ─────────────
  const update = useCallback((fn: (w: Workflow) => Workflow) => {
    setWf((w) => (w ? fn(w) : w));
    setDirty(true);
  }, []);

  const addCard = useCallback((key: string, pos?: { x: number; y: number }) => {
    const item = PALETTE.find((p) => p.key === key);
    if (!item || !wf) return;
    if (item.type === 'start' && wf.nodes.some((n) => n.type === 'start')) {
      notify('err', '每个流程只能有一张「说出需求」卡片');
      return;
    }
    const maxY = Math.max(0, ...wf.nodes.map((n) => n.position.y));
    const node: CardNode = {
      id: uid(item.type),
      type: item.type,
      title: item.title,
      position: pos ?? { x: 340, y: maxY + 150 },
      config: item.config(wf.roles),
    };
    update((w) => ({ ...w, nodes: [...w.nodes, node] }));
    setSel({ kind: 'node', id: node.id });
  }, [wf, update, notify]);

  const connect = useCallback((source: string, target: string) => {
    update((w) => {
      if (w.edges.some((e) => e.source === source && e.target === target)) return w;
      const src = w.nodes.find((n) => n.id === source);
      const condition: CardEdge['condition'] = src?.type === 'gate' ? 'approved' : 'always';
      return { ...w, edges: [...w.edges, { id: uid('e'), source, target, kind: 'next', condition }] };
    });
  }, [update]);

  const removeElements = useCallback((nodeIds: string[], edgeIds: string[]) => {
    if (!nodeIds.length && !edgeIds.length) return;
    update((w) => ({
      ...w,
      nodes: w.nodes.filter((n) => !nodeIds.includes(n.id)),
      edges: w.edges.filter((e) => !edgeIds.includes(e.id) && !nodeIds.includes(e.source) && !nodeIds.includes(e.target)),
    }));
    setSel(null);
  }, [update]);

  const save = useCallback(async (silent = false): Promise<Workflow | null> => {
    if (!wf) return null;
    try {
      const v = await api.validate(wf);
      setValidation(v);
      const saved = await api.saveWorkflow(wf);
      setWf(saved);
      setDirty(false);
      setWfList(await api.listWorkflows());
      localStorage.setItem(LAST_WF_KEY, saved.id);
      if (!silent) {
        if (v.errors.length) { notify('err', `已保存，但有 ${v.errors.length} 个错误，运行前需要修正`); setShowIssues(true); }
        else notify('ok', v.warnings.length ? `已保存（${v.warnings.length} 条提醒）` : '已保存');
      }
      return saved;
    } catch (e) {
      onError((e as Error).message);
      return null;
    }
  }, [wf, notify, onError]);

  // Ctrl+S 保存
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (mode === 'edit') save(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [save, mode]);

  const switchWorkflow = async (id: string) => {
    if (dirty && !confirm('当前流程有未保存的修改，确定切换吗？')) return;
    if (id === '__new') { setWf(blankWorkflow()); setDirty(true); setSel(null); setValidation(null); setMode('edit'); return; }
    await loadWorkflow(id).catch((e) => onError(e.message));
  };

  const duplicate = () => {
    if (!wf) return;
    setWf({ ...structuredClone(wf), id: uid('wf'), name: `${wf.name}（副本）` });
    setDirty(true);
    notify('ok', '已复制，保存后生效');
  };

  const removeWorkflow = async () => {
    if (!wf || !confirm(`确定删除流程「${wf.name}」？`)) return;
    try {
      await api.deleteWorkflow(wf.id);
      const list = await api.listWorkflows();
      setWfList(list);
      if (list[0]) await loadWorkflow(list[0].id); else setWf(blankWorkflow());
    } catch (e) { onError((e as Error).message); }
  };

  // ───────────── 运行操作 ─────────────
  const openRun = useCallback(async (id: string) => {
    try {
      const r = await api.getRun(id);
      setActiveRun(r);
      setLogs({});
      setMode('run');
      const waiting = Object.entries(r.nodes).find(([, s]) => s.status === 'waiting');
      setSel(waiting ? { kind: 'node', id: waiting[0] } : null);
      setRightTab('detail');
    } catch (e) { onError((e as Error).message); }
  }, [onError]);

  const startRun = async (input: string, workspace: string) => {
    if (!wf) return;
    setStarting(true);
    try {
      const saved = dirty || !wfList.some((w) => w.id === wf.id) ? await save(true) : wf;
      if (!saved) return;
      const run = await api.createRun({ workflowId: saved.id, input, workspace: workspace || undefined });
      setActiveRun(run);
      setLogs({});
      setSel(null);
      refreshRuns();
      notify('ok', '已启动，各个 agent 开始接力');
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };

  const cancelRun = async () => {
    if (!activeRun || !confirm('确定取消本次运行？正在运行的 agent 会被终止。')) return;
    try { setActiveRun(await api.cancel(activeRun.id)); } catch (e) { onError((e as Error).message); }
  };

  // ───────────── 派生数据 ─────────────
  const canvasWf = mode === 'run' && activeRun ? activeRun.workflow : wf;
  const waitingNodes = useMemo(() => (activeRun
    ? Object.entries(activeRun.nodes).filter(([, s]) => s.status === 'waiting').map(([id]) => id)
    : []), [activeRun]);
  const selNode = sel?.kind === 'node' ? canvasWf?.nodes.find((n) => n.id === sel.id) : undefined;
  const selEdge = sel?.kind === 'edge' ? canvasWf?.edges.find((e) => e.id === sel.id) : undefined;
  const runningCount = runs.filter((r) => r.status === 'running' || r.status === 'waiting_human').length;

  if (backend === 'down') {
    return (
      <div className="splash">
        <div className="logo logo--big">CGX</div>
        <h2>连不上 CGX 后台服务</h2>
        <p className="muted">请先启动后台：在项目目录运行 <code>npm start</code>。连上后页面会自动刷新。</p>
      </div>
    );
  }
  if (!wf || !canvasWf) return <div className="splash"><div className="logo logo--big">CGX</div><p className="muted">加载中…</p></div>;

  return (
    <div className="app">
      <header className="topbar">
        <div className="logo">CGX</div>
        <select className="wf-select" value={wf.id} onChange={(e) => switchWorkflow(e.target.value)}>
          {!wfList.some((w) => w.id === wf.id) && <option value={wf.id}>{wf.name}（未保存）</option>}
          {wfList.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          <option value="__new">＋ 新建空白流程</option>
        </select>
        <div className="seg">
          <button className={mode === 'edit' ? 'is-on' : ''} onClick={() => { setMode('edit'); setSel(null); }}>✎ 编排</button>
          <button className={mode === 'run' ? 'is-on' : ''} onClick={() => { setMode('run'); setSel(null); }}>
            ▶ 运行{runningCount > 0 && <span className="badge">{runningCount}</span>}
          </button>
        </div>
        {mode === 'edit' && (
          <div className="topbar__actions">
            <button className="btn btn--sm" onClick={() => { api.validate(wf).then((v) => { setValidation(v); setShowIssues(true); }).catch((e) => onError(e.message)); }}>校验</button>
            <button className="btn btn--sm" onClick={duplicate}>复制</button>
            <button className="btn btn--sm btn--ghost" onClick={removeWorkflow}>删除</button>
            <button className={`btn btn--sm btn--primary ${dirty ? 'is-dirty' : ''}`} onClick={() => save()}>{dirty ? '● 保存' : '已保存'}</button>
          </div>
        )}
        {mode === 'run' && activeRun && (
          <div className="topbar__actions">
            <span className={`run-pill rs-${activeRun.status}`}>{RUN_STATUS_LABEL[activeRun.status]}</span>
            {activeRun.workflowId !== wf.id && <span className="tag">流程：{activeRun.workflowName}</span>}
            <span className="muted run-input" title={activeRun.input}>{activeRun.input}</span>
            {(activeRun.status === 'running' || activeRun.status === 'waiting_human') && (
              <button className="btn btn--sm btn--ghost" onClick={cancelRun}>取消运行</button>
            )}
          </div>
        )}
        <span className="spacer" />
        <div className="adapter-dots" title="本机 Agent 应用状态">
          {adapters.filter((a) => a.id === 'antigravity' || a.id === 'codex').map((a) => (
            <span key={a.id} className={`adapter-dot ${a.available ? 'is-ok' : ''}`} title={a.available ? `${a.label} 可用` : `${a.label}：${a.reason ?? '不可用'}`}>
              {a.id === 'antigravity' ? 'AGY' : 'CODEX'}
            </span>
          ))}
        </div>
        <button className="icon-btn" title="设置" onClick={() => setShowSettings(true)}>⚙</button>
      </header>

      <main className="workspace">
        {mode === 'edit'
          ? <Palette onAdd={(k) => addCard(k)} />
          : <RunSidebar wf={wf} runs={runs} activeRunId={activeRun?.id} busy={starting} onStart={startRun} onOpenRun={openRun} />}

        <section className="stage">
          {mode === 'run' && waitingNodes.length > 0 && (
            <div className="gate-banner">
              <span>⚑ 有 {waitingNodes.length} 处等你处理：</span>
              {waitingNodes.map((id) => (
                <button key={id} className="btn btn--sm btn--gate" onClick={() => setGateNodeId(id)}>
                  {activeRun?.workflow.nodes.find((n) => n.id === id)?.title}
                </button>
              ))}
            </div>
          )}
          {mode === 'run' && !activeRun && (
            <div className="stage-hint">在左边输入一句需求并启动，或者打开一条运行记录。</div>
          )}
          <ReactFlowProvider>
            <FlowCanvas
              workflow={canvasWf}
              editable={mode === 'edit'}
              runStates={mode === 'run' ? activeRun?.nodes : undefined}
              validation={mode === 'edit' ? validation : null}
              selection={sel}
              onSelect={(s) => { setSel(s); if (s) setRightTab('detail'); }}
              onMoveNodes={(moves) => update((w) => ({
                ...w,
                nodes: w.nodes.map((n) => { const m = moves.find((x) => x.id === n.id); return m ? { ...n, position: { x: m.x, y: m.y } } : n; }),
              }))}
              onConnect={connect}
              onDelete={removeElements}
              onDropCard={(k, p) => addCard(k, p)}
            />
          </ReactFlowProvider>
          {mode === 'edit' && validation && (validation.errors.length > 0 || validation.warnings.length > 0) && (
            <div className={`issues ${showIssues ? 'is-open' : ''}`}>
              <button className="issues__toggle" onClick={() => setShowIssues((v) => !v)}>
                {validation.errors.length > 0 && <span className="err">✕ {validation.errors.length} 个错误</span>}
                {validation.warnings.length > 0 && <span className="warn">! {validation.warnings.length} 条提醒</span>}
                <span className="muted">{showIssues ? '收起' : '展开'}</span>
              </button>
              {showIssues && (
                <ul>
                  {validation.errors.map((x, i) => (
                    <li key={`e${i}`} className="err" onClick={() => x.nodeId ? setSel({ kind: 'node', id: x.nodeId }) : x.edgeId && setSel({ kind: 'edge', id: x.edgeId })}>✕ {x.message}</li>
                  ))}
                  {validation.warnings.map((x, i) => (
                    <li key={`w${i}`} className="warn" onClick={() => x.nodeId ? setSel({ kind: 'node', id: x.nodeId }) : x.edgeId && setSel({ kind: 'edge', id: x.edgeId })}>! {x.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        <aside className="panel right-panel">
          <div className="tabs tabs--top">
            <button className={rightTab === 'detail' ? 'is-on' : ''} onClick={() => setRightTab('detail')}>{mode === 'edit' ? '属性' : '详情'}</button>
            <button className={rightTab === 'relay' ? 'is-on' : ''} onClick={() => setRightTab('relay')}>
              传话员{relayUnread > 0 && rightTab !== 'relay' && <span className="badge">{relayUnread}</span>}
            </button>
          </div>
          <div className="right-panel__body">
            {rightTab === 'relay' && (
              <RelayChat runId={activeRun?.id} incoming={relayIncoming} onOpenSettings={() => setShowSettings(true)} onError={onError} />
            )}
            {rightTab === 'detail' && mode === 'edit' && (
              selNode ? (
                <NodeInspector key={selNode.id} wf={wf} node={selNode} adapters={adapters}
                  onChange={(n) => update((w) => ({ ...w, nodes: w.nodes.map((x) => (x.id === n.id ? n : x)) }))}
                  onDelete={() => removeElements([selNode.id], [])} />
              ) : selEdge ? (
                <EdgeInspector key={selEdge.id} wf={wf} edge={selEdge}
                  onChange={(e) => update((w) => ({ ...w, edges: w.edges.map((x) => (x.id === e.id ? e : x)) }))}
                  onDelete={() => removeElements([], [selEdge.id])} />
              ) : (
                <WorkflowPanel wf={wf} adapters={adapters} onChange={(w) => update(() => w)} />
              )
            )}
            {rightTab === 'detail' && mode === 'run' && (
              activeRun && selNode ? (
                <NodeDetail key={`${activeRun.id}-${selNode.id}`} run={activeRun} nodeId={selNode.id} adapters={adapters}
                  logLines={logs[selNode.id]} artifactTick={artifactTick}
                  onLoadLogs={(id, lines) => setLogs((l) => ({ ...l, [id]: lines }))}
                  onOpenGate={setGateNodeId} onRunUpdated={setActiveRun} onError={onError} />
              ) : (
                <div className="inspector">
                  <p className="hint">{activeRun ? '点击画布上的卡片，查看它的产出、实时日志和执行情况。' : '还没有选中运行。'}</p>
                  {activeRun && (
                    <dl className="kv">
                      <dt>需求</dt><dd>{activeRun.input}</dd>
                      <dt>流程</dt><dd>{activeRun.workflowName}</dd>
                      {activeRun.workspace && <><dt>仓库</dt><dd className="mono">{activeRun.workspace}</dd></>}
                      <dt>状态</dt><dd>{RUN_STATUS_LABEL[activeRun.status]}</dd>
                    </dl>
                  )}
                </div>
              )
            )}
          </div>
        </aside>
      </main>

      {gateNodeId && activeRun && (
        <GateModal run={activeRun} nodeId={gateNodeId} onClose={() => setGateNodeId(null)}
          onDecided={(r) => { setActiveRun(r); notify('ok', '已提交'); }} onError={onError} />
      )}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} onSaved={(m) => notify('ok', m)} onError={onError} />}
      {toast && <div className={`toast toast--${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
