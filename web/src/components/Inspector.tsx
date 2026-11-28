import { useRef } from 'react';
import type {
  AdapterId, AdapterInfo, AgentConfig, CardEdge, CardNode, GateConfig, Role, ShellConfig, StartConfig, Workflow,
} from '@cgx/shared';
import { ancestors, CONDITION_LABEL, isAgent, isGate, isShell, isStart, uid } from '../lib/model';
import { ADAPTER_LABEL, effortsFor, EFFORT_LABEL } from '../lib/labels';

const ADAPTERS: AdapterId[] = ['antigravity', 'codex', 'claude_code', 'gemini_app'];

// ───────────── 通用：模型选择 ─────────────

interface ModelPickerProps {
  adapters: AdapterInfo[];
  adapter?: AdapterId;
  model?: string;
  effort?: string;
  speed?: 'standard' | 'fast';
  allowInherit?: boolean;
  onChange: (patch: { adapter?: AdapterId; model?: string; effort?: string; speed?: 'standard' | 'fast' }) => void;
}

export function ModelPicker({ adapters, adapter, model, effort, speed, allowInherit, onChange }: ModelPickerProps) {
  const info = adapters.find((a) => a.id === adapter);
  const efforts = effortsFor(adapters, adapter, model);
  const listId = `models-${adapter}-${Math.random().toString(36).slice(2, 6)}`;
  const modelOpt = info?.models.find((m) => m.id === model);
  return (
    <div className="model-picker">
      <label className="field">
        <span>Agent 应用</span>
        <select value={adapter ?? ''} onChange={(e) => onChange({ adapter: (e.target.value || undefined) as AdapterId | undefined })}>
          {allowInherit && <option value="">沿用角色设置</option>}
          {ADAPTERS.map((a) => {
            const inf = adapters.find((x) => x.id === a);
            return (
              <option key={a} value={a}>
                {ADAPTER_LABEL[a]}{inf && !inf.available ? '（不可用）' : ''}
              </option>
            );
          })}
        </select>
      </label>
      {info && !info.available && <div className="hint hint--warn">{info.reason || '本机不可用'}</div>}
      <label className="field">
        <span>模型</span>
        <input list={listId} value={model ?? ''} placeholder={allowInherit ? '沿用角色设置' : '留空 = 默认模型'}
          onChange={(e) => onChange({ model: e.target.value || undefined })} />
        <datalist id={listId}>
          {info?.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </datalist>
      </label>
      <div className="field-row">
        <label className="field">
          <span>思考强度</span>
          <select value={effort ?? ''} onChange={(e) => onChange({ effort: e.target.value || undefined })}>
            <option value="">{allowInherit ? '沿用' : '默认'}</option>
            {efforts.map((ef) => <option key={ef} value={ef}>{EFFORT_LABEL[ef] ?? ef}（{ef}）</option>)}
          </select>
        </label>
        {adapter === 'codex' && (
          <label className="field">
            <span>速度</span>
            <select value={speed ?? ''} onChange={(e) => onChange({ speed: (e.target.value || undefined) as 'standard' | 'fast' | undefined })}>
              <option value="">{allowInherit ? '沿用' : '默认'}</option>
              <option value="standard">标准</option>
              {(!modelOpt || modelOpt.speeds?.includes('fast')) && <option value="fast">快速（耗额度更多）</option>}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}

// ───────────── 卡片属性 ─────────────

interface NodeInspectorProps {
  wf: Workflow;
  node: CardNode;
  adapters: AdapterInfo[];
  onChange: (n: CardNode) => void;
  onDelete: () => void;
}

export function NodeInspector({ wf, node, adapters, onChange, onDelete }: NodeInspectorProps) {
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const setConfig = <T extends CardNode['config']>(patch: Partial<T>) =>
    onChange({ ...node, config: { ...(node.config as T), ...patch } });
  const ups = ancestors(wf, node.id);
  const titleOf = (id: string) => wf.nodes.find((n) => n.id === id)?.title ?? id;

  const insertVar = (v: string) => {
    if (!isAgent(node)) return;
    const el = promptRef.current;
    const text = node.config.prompt;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    setConfig<AgentConfig>({ prompt: text.slice(0, start) + v + text.slice(end) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + v.length, start + v.length);
    });
  };

  return (
    <div className="inspector">
      <div className="inspector__head">
        <span className={`type-pill type-pill--${node.type}`}>{{ start: '需求', agent: 'Agent 任务', gate: '拍板', shell: '命令' }[node.type]}</span>
        <code className="muted">{node.id}</code>
      </div>
      <label className="field">
        <span>标题</span>
        <input value={node.title} onChange={(e) => onChange({ ...node, title: e.target.value })} />
      </label>

      {isStart(node) && (
        <label className="field">
          <span>输入框提示语</span>
          <input value={node.config.placeholder ?? ''} onChange={(e) => setConfig<StartConfig>({ placeholder: e.target.value })} />
        </label>
      )}

      {isAgent(node) && (() => {
        const c = node.config;
        const role = wf.roles.find((r) => r.id === c.roleId);
        const overridden = !!(c.adapter || c.model || c.effort || c.speed);
        return (
          <>
            <label className="field">
              <span>角色（泳道）</span>
              <select value={c.roleId} onChange={(e) => setConfig<AgentConfig>({ roleId: e.target.value })}>
                {!role && <option value={c.roleId}>（角色不存在）</option>}
                {wf.roles.map((r) => <option key={r.id} value={r.id}>{r.label} · {ADAPTER_LABEL[r.adapter]} · {r.model || '默认模型'}</option>)}
              </select>
            </label>
            <details className="fold" open={overridden}>
              <summary>单独指定模型（覆盖角色设置）{overridden && <b className="dot-on">已覆盖</b>}</summary>
              <ModelPicker adapters={adapters} allowInherit adapter={c.adapter} model={c.model} effort={c.effort} speed={c.speed}
                onChange={(p) => setConfig<AgentConfig>(p)} />
            </details>
            <div className="field-row">
              <label className="field">
                <span>权限</span>
                <select value={c.mode} onChange={(e) => setConfig<AgentConfig>({ mode: e.target.value as AgentConfig['mode'] })}>
                  <option value="read_only">只读（出方案 / 审查）</option>
                  <option value="workspace_write">可改仓库（走应用沙箱）</option>
                  <option value="full_access">完全权限（关闭沙箱）</option>
                </select>
              </label>
              <label className="field">
                <span>超时（分钟）</span>
                <input type="number" min={1} value={Math.round(c.timeoutSec / 60)}
                  onChange={(e) => setConfig<AgentConfig>({ timeoutSec: Math.max(1, Number(e.target.value) || 30) * 60 })} />
              </label>
            </div>
            <label className="check">
              <input type="checkbox" checked={c.verdict} onChange={(e) => setConfig<AgentConfig>({ verdict: e.target.checked })} />
              <span>要求给出「通过 / 不通过」判定（用于条件连线、回环）</span>
            </label>
            <label className="field">
              <span>提示词</span>
              <textarea ref={promptRef} className="prompt" rows={14} value={c.prompt}
                onChange={(e) => setConfig<AgentConfig>({ prompt: e.target.value })} />
            </label>
            <div className="var-chips">
              <span className="muted">插入：</span>
              <button className="chip" onClick={() => insertVar('{{input}}')}>需求</button>
              <button className="chip" onClick={() => insertVar('{{workspace}}')}>仓库路径</button>
              {ups.filter((id) => id !== 'start').map((id) => (
                <button key={id} className="chip" onClick={() => insertVar(`{{nodes.${id}.output}}`)}>「{titleOf(id)}」产出</button>
              ))}
            </div>
            <p className="hint">只会把提示词里引用到的内容交给这个 agent，每次都会开一个全新的对话，所以"独立出方案"不会看到别人的方案。</p>
          </>
        );
      })()}

      {isGate(node) && (() => {
        const c = node.config;
        const candidates = wf.nodes.filter((n) => n.type === 'agent' || n.type === 'shell');
        return (
          <>
            <label className="field">
              <span>给拍板人的说明</span>
              <textarea rows={3} value={c.message ?? ''} onChange={(e) => setConfig<GateConfig>({ message: e.target.value })} />
            </label>
            <div className="field">
              <span>拍板时并排展示</span>
              <div className="check-list">
                {candidates.map((n) => (
                  <label key={n.id} className="check">
                    <input type="checkbox" checked={c.showNodeIds.includes(n.id)}
                      onChange={(e) => setConfig<GateConfig>({
                        showNodeIds: e.target.checked ? [...c.showNodeIds, n.id] : c.showNodeIds.filter((x) => x !== n.id),
                      })} />
                    <span>{n.title}</span>
                  </label>
                ))}
              </div>
            </div>
            <label className="field">
              <span>允许直接修改的产出</span>
              <select value={c.editableNodeId ?? ''} onChange={(e) => setConfig<GateConfig>({ editableNodeId: e.target.value || undefined })}>
                <option value="">不允许修改</option>
                {c.showNodeIds.map((id) => <option key={id} value={id}>{titleOf(id)}</option>)}
              </select>
            </label>
            <label className="field">
              <span>打回时默认回到</span>
              <select value={c.defaultRejectTarget ?? ''} onChange={(e) => setConfig<GateConfig>({ defaultRejectTarget: e.target.value || undefined })}>
                <option value="">（打回时再选）</option>
                {ups.filter((id) => id !== 'start').map((id) => <option key={id} value={id}>{titleOf(id)}</option>)}
              </select>
            </label>
          </>
        );
      })()}

      {isShell(node) && (() => {
        const c = node.config;
        return (
          <>
            <label className="field">
              <span>命令（在仓库目录下执行）</span>
              <textarea className="mono" rows={4} value={c.command} onChange={(e) => setConfig<ShellConfig>({ command: e.target.value })} />
            </label>
            <label className="check">
              <input type="checkbox" checked={c.confirm} onChange={(e) => setConfig<ShellConfig>({ confirm: e.target.checked })} />
              <span>执行前停下来等我确认（发布类命令务必勾选）</span>
            </label>
            <label className="field">
              <span>超时（分钟）</span>
              <input type="number" min={1} value={Math.round(c.timeoutSec / 60)}
                onChange={(e) => setConfig<ShellConfig>({ timeoutSec: Math.max(1, Number(e.target.value) || 30) * 60 })} />
            </label>
            <p className="hint">退出码为 0 算「通过」，否则算「不通过」，可以用条件连线分别处理。</p>
          </>
        );
      })()}

      {node.type !== 'start' && <button className="btn btn--danger btn--block" onClick={onDelete}>删除这张卡片</button>}
    </div>
  );
}

// ───────────── 连线属性 ─────────────

interface EdgeInspectorProps {
  wf: Workflow;
  edge: CardEdge;
  onChange: (e: CardEdge) => void;
  onDelete: () => void;
}

export function EdgeInspector({ wf, edge, onChange, onDelete }: EdgeInspectorProps) {
  const titleOf = (id: string) => wf.nodes.find((n) => n.id === id)?.title ?? id;
  return (
    <div className="inspector">
      <div className="inspector__head">
        <span className="type-pill">连线</span>
        <span className="muted">「{titleOf(edge.source)}」→「{titleOf(edge.target)}」</span>
      </div>
      <label className="field">
        <span>类型</span>
        <select value={edge.kind} onChange={(e) => onChange({ ...edge, kind: e.target.value as CardEdge['kind'], maxRounds: e.target.value === 'loop' ? edge.maxRounds ?? 2 : undefined })}>
          <option value="next">向下流转</option>
          <option value="loop">回环（打回上游重做）</option>
        </select>
      </label>
      <label className="field">
        <span>什么时候走这条线</span>
        <select value={edge.condition} onChange={(e) => onChange({ ...edge, condition: e.target.value as CardEdge['condition'] })}>
          {(Object.keys(CONDITION_LABEL) as CardEdge['condition'][]).map((c) => (
            <option key={c} value={c}>{CONDITION_LABEL[c]}</option>
          ))}
        </select>
      </label>
      {edge.kind === 'loop' && (
        <label className="field">
          <span>最多回环几轮（超过就停下来问我）</span>
          <input type="number" min={1} max={10} value={edge.maxRounds ?? 2}
            onChange={(e) => onChange({ ...edge, maxRounds: Math.max(1, Number(e.target.value) || 2) })} />
        </label>
      )}
      <label className="field">
        <span>传话方式</span>
        <select value={edge.relayMode ?? 'raw'} onChange={(e) => onChange({ ...edge, relayMode: e.target.value as CardEdge['relayMode'] })}>
          <option value="raw">原文（推荐）</option>
          <option value="relay">传话员转述</option>
          <option value="raw_plus_brief">原文 + 传话员要点</option>
        </select>
      </label>
      <label className="field">
        <span>线上的文字</span>
        <input value={edge.label ?? ''} placeholder="可选，例如「派活单」" onChange={(e) => onChange({ ...edge, label: e.target.value || undefined })} />
      </label>
      <button className="btn btn--danger btn--block" onClick={onDelete}>删除这条连线</button>
    </div>
  );
}

// ───────────── 流程设置 + 角色（泳道） ─────────────

interface WorkflowPanelProps {
  wf: Workflow;
  adapters: AdapterInfo[];
  onChange: (wf: Workflow) => void;
}

const ROLE_COLORS = ['#D97757', '#4C8BF5', '#10A37F', '#14B8A6', '#7C5CFF', '#E5484D', '#F5A524', '#EC4899'];

export function WorkflowPanel({ wf, adapters, onChange }: WorkflowPanelProps) {
  const setRole = (id: string, patch: Partial<Role>) =>
    onChange({ ...wf, roles: wf.roles.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  const usage = (id: string) => wf.nodes.filter((n) => isAgent(n) && n.config.roleId === id).length;

  return (
    <div className="inspector">
      <div className="panel__title">流程设置</div>
      <label className="field">
        <span>名称</span>
        <input value={wf.name} onChange={(e) => onChange({ ...wf, name: e.target.value })} />
      </label>
      <label className="field">
        <span>说明</span>
        <textarea rows={3} value={wf.description ?? ''} onChange={(e) => onChange({ ...wf, description: e.target.value })} />
      </label>
      <label className="field">
        <span>默认仓库路径</span>
        <input className="mono" value={wf.workspace ?? ''} placeholder="例如 D:\\code\\my-project" onChange={(e) => onChange({ ...wf, workspace: e.target.value })} />
      </label>

      <div className="panel__title panel__title--row">
        <span>角色（泳道）</span>
        <button className="btn btn--sm" onClick={() => onChange({
          ...wf,
          roles: [...wf.roles, { id: uid('role'), label: '新角色', color: ROLE_COLORS[wf.roles.length % ROLE_COLORS.length], adapter: 'codex' }],
        })}>+ 添加角色</button>
      </div>
      <p className="hint">改角色的应用、模型、思考强度，所有用到这个角色的卡片会一起变。</p>
      {wf.roles.map((r) => (
        <details key={r.id} className="role-card" style={{ ['--accent' as string]: r.color }}>
          <summary>
            <i className="role-dot" />
            <b>{r.label}</b>
            <span className="muted">{ADAPTER_LABEL[r.adapter].replace(/（.*）/, '')} · {r.model || '默认模型'}{r.effort ? ` · ${EFFORT_LABEL[r.effort] ?? r.effort}` : ''}</span>
            <span className="muted role-usage">{usage(r.id)} 张卡片</span>
          </summary>
          <div className="field-row">
            <label className="field">
              <span>名称</span>
              <input value={r.label} onChange={(e) => setRole(r.id, { label: e.target.value })} />
            </label>
            <label className="field field--color">
              <span>颜色</span>
              <input type="color" value={r.color} onChange={(e) => setRole(r.id, { color: e.target.value })} />
            </label>
          </div>
          <ModelPicker adapters={adapters} adapter={r.adapter} model={r.model} effort={r.effort} speed={r.speed}
            onChange={(p) => setRole(r.id, { ...p, adapter: p.adapter ?? r.adapter })} />
          <button className="btn btn--danger btn--sm" disabled={usage(r.id) > 0}
            title={usage(r.id) > 0 ? '还有卡片在用这个角色' : ''}
            onClick={() => onChange({ ...wf, roles: wf.roles.filter((x) => x.id !== r.id) })}>删除角色</button>
        </details>
      ))}
    </div>
  );
}
