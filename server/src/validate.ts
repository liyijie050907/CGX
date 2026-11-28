import type { AdapterInfo, AgentConfig, GateConfig, ShellConfig, ValidationResult, Workflow } from '@cgx/shared';
import { validId } from './store.js';
import { outputVariable } from './template.js';

export function downstream(w: Workflow, target: string): Set<string> {
  const seen = new Set<string>();
  const pending = [target];
  while (pending.length) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of w.edges) if (e.kind === 'next' && e.source === id) pending.push(e.target);
  }
  return seen;
}
export function validate(w: Workflow, adapters: AdapterInfo[] = [], workspace = w.workspace): ValidationResult {
  const result: ValidationResult = { errors: [], warnings: [] };
  const { errors, warnings } = result;
  for (const items of [w.nodes, w.roles, w.edges]) {
    const seen = new Set<string>();
    for (const { id } of items) {
      if (!validId(id) || seen.has(id.toLowerCase())) errors.push({ message: '无效或重复的 ID：' + id });
      seen.add(id.toLowerCase());
    }
  }
  const starts = w.nodes.filter(n => n.type === 'start');
  if (starts.length !== 1) errors.push({ message: '必须恰好有一张 start 卡片' });
  const ids = new Set(w.nodes.map(n => n.id));
  const descendants = new Map<string, Set<string>>();
  function reaches(a: string, b: string) {
    if (!descendants.has(a)) descendants.set(a, downstream(w, a));
    return descendants.get(a)!.has(b);
  }
  for (const edge of w.edges) {
    const { id: edgeId, source, target } = edge;
    if (!ids.has(source) || !ids.has(target)) errors.push({ edgeId, message: '边引用了不存在的卡片' });
    else if (edge.kind === 'next' && reaches(target, source)) errors.push({ edgeId, message: 'next 边成环' });
    else if (edge.kind === 'loop' && (source === target || !reaches(target, source))) errors.push({ edgeId, message: 'loop 边必须指向上游' });
  }
  for (const card of w.nodes) {
    const nodeId = card.id;
    if (starts.length && !reaches(starts[0].id, nodeId)) warnings.push({ nodeId, message: '从 start 不可达' });
    if (card.type === 'gate') {
      const c = card.config as GateConfig;
      for (const id of [...c.showNodeIds, c.editableNodeId, c.defaultRejectTarget])
        if (id !== undefined && !ids.has(id)) errors.push({ nodeId, message: '拍板引用了不存在的卡片：' + id });
    }
    if (card.type === 'shell') {
      const c = card.config as ShellConfig;
      if (!c.confirm && /\b(?:npm\s+publish|pnpm\s+publish|yarn\s+(?:npm\s+)?publish|docker\s+push|gh\s+release\s+create|(?:npm\s+run|pnpm|yarn|wrangler|firebase|netlify)\s+deploy|vercel\b[^\r\n]*--prod)\b/i.test(c.command))
        errors.push({ nodeId, message: '发布命令必须开启执行前确认' });
    }
    if (card.type !== 'agent') continue;
    const c = card.config as AgentConfig;
    const role = w.roles.find(r => r.id === c.roleId);
    if (!role) errors.push({ nodeId, message: '角色不存在：' + c.roleId });
    const adapter = adapters.find(a => a.id === (c.adapter || role?.adapter));
    if (adapter && !adapter.available) warnings.push({ nodeId, message: '适配器不可用：' + adapter.id });
    if (c.mode !== 'read_only' && !workspace) warnings.push({ nodeId, message: '写入卡片未设置 workspace' });
    for (const [,id] of c.prompt.matchAll(outputVariable)) {
      if (!ids.has(id)) errors.push({ nodeId, message: '提示词引用了不存在的卡片：' + id });
      else if (id === nodeId || !reaches(id, nodeId)) warnings.push({ nodeId, message: '提示词引用的卡片不是上游：' + id });
    }
  }
  return result;
}
