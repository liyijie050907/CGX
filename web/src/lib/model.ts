import type {
  AgentConfig, CardEdge, CardNode, CardType, GateConfig, Role, ShellConfig, StartConfig, Workflow,
} from '@cgx/shared';

export const uid = (prefix: string) =>
  `${prefix}_${Math.random().toString(36).slice(2, 7)}`;

export const isAgent = (n: CardNode): n is CardNode & { config: AgentConfig } => n.type === 'agent';
export const isGate = (n: CardNode): n is CardNode & { config: GateConfig } => n.type === 'gate';
export const isShell = (n: CardNode): n is CardNode & { config: ShellConfig } => n.type === 'shell';
export const isStart = (n: CardNode): n is CardNode & { config: StartConfig } => n.type === 'start';

export const TYPE_META: Record<CardType, { label: string; icon: string }> = {
  start: { label: '我 · 需求', icon: '✦' },
  agent: { label: 'Agent', icon: '◆' },
  gate: { label: '我 · 拍板', icon: '⚑' },
  shell: { label: '命令', icon: '›_' },
};

export const CONDITION_LABEL: Record<CardEdge['condition'], string> = {
  always: '总是',
  pass: '通过',
  fail: '不通过',
  approved: '已批准',
  rejected: '已打回',
};

/** 经 next 边可达的上游卡片（用于提示词变量提示、打回目标） */
export function ancestors(wf: Workflow, nodeId: string): string[] {
  const parents = new Map<string, string[]>();
  for (const e of wf.edges) {
    if (e.kind !== 'next') continue;
    parents.set(e.target, [...(parents.get(e.target) || []), e.source]);
  }
  const seen = new Set<string>();
  const stack = [...(parents.get(nodeId) || [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(parents.get(id) || []));
  }
  // 按画布纵向位置排序，读起来更自然
  const pos = new Map(wf.nodes.map((n) => [n.id, n.position.y]));
  return [...seen].sort((a, b) => (pos.get(a) ?? 0) - (pos.get(b) ?? 0));
}

// ───────────── 卡片库：基础卡片 + 预设 ─────────────

export interface PaletteItem {
  key: string;
  group: '基础' | '预设';
  type: CardType;
  title: string;
  hint: string;
  config: (roles: Role[]) => CardNode['config'];
}

const firstRole = (roles: Role[], prefer?: string) =>
  (prefer && roles.find((r) => r.id === prefer)?.id) || roles[0]?.id || '';

const agent = (roleId: string, prompt: string, extra: Partial<AgentConfig> = {}): AgentConfig => ({
  roleId, prompt, mode: 'read_only', verdict: false, timeoutSec: 1800, ...extra,
});

export const PALETTE: PaletteItem[] = [
  { key: 'start', group: '基础', type: 'start', title: '说出需求', hint: '流程入口，填入本次需求',
    config: () => ({ placeholder: '描述你要做什么…' }) },
  { key: 'agent', group: '基础', type: 'agent', title: 'Agent 任务', hint: '交给某个角色执行一段提示词',
    config: (r) => agent(firstRole(r), '{{input}}') },
  { key: 'gate', group: '基础', type: 'gate', title: '拍板', hint: '暂停，等我通过 / 修改 / 打回',
    config: () => ({ showNodeIds: [], message: '' }) },
  { key: 'shell', group: '基础', type: 'shell', title: '执行命令', hint: '在仓库里跑命令：测试、构建、git…',
    config: () => ({ command: 'npm test', confirm: false, timeoutSec: 1800 }) },

  { key: 'plan', group: '预设', type: 'agent', title: '独立出方案', hint: '只看需求，不看别人的方案',
    config: (r) => agent(firstRole(r, 'gemini'), '基于以下需求，独立给出一份完整方案（目标、设计、关键取舍、步骤、风险）。\n\n{{input}}') },
  { key: 'merge', group: '预设', type: 'agent', title: '逐条对比合成', hint: '多份方案合成一份，标注采纳来源',
    config: (r) => agent(firstRole(r, 'lead'), '逐条对比以下方案并合成一份，附《采纳对照表》：每条写明采纳自谁、没采纳的原因。\n\n') },
  { key: 'critique', group: '预设', type: 'agent', title: '评审找茬', hint: '强制列出至少 5 个问题',
    config: (r) => agent(firstRole(r, 'gemini'), '以挑剔的专家视角审查以下内容，至少指出 5 个问题并按优先级给出修改建议。\n\n') },
  { key: 'order', group: '预设', type: 'agent', title: '派活单', hint: '接口 + 验收标准 + 改动范围',
    config: (r) => agent(firstRole(r, 'lead'), '输出《派活单》：接口契约、数据结构、可执行的验收标准、允许改动的范围、回执格式。\n\n') },
  { key: 'review', group: '预设', type: 'agent', title: '代码审查', hint: '输出 VERDICT，可接回环',
    config: (r) => agent(firstRole(r, 'reviewer'), '审查仓库 {{workspace}} 当前分支相对 main 的改动，只指出 P0/P1 级问题。没有阻塞问题则判 PASS。', { verdict: true }) },
  { key: 'verify', group: '预设', type: 'agent', title: '核实线上', hint: '按验收标准只读核查',
    config: (r) => agent(firstRole(r, 'lead'), '按验收标准核实线上是否正常（只读），输出《上线核实报告》。', { verdict: true }) },
  { key: 'deploy', group: '预设', type: 'shell', title: '发布（需确认）', hint: '执行前一定停下来问我',
    config: () => ({ command: 'echo 在此填写发布命令', confirm: true, timeoutSec: 1800 }) },
];

export function blankWorkflow(): Workflow {
  return {
    id: uid('wf'),
    name: '新流程',
    description: '',
    workspace: '',
    updatedAt: new Date().toISOString(),
    roles: [
      { id: 'lead', label: '主控', color: '#D97757', adapter: 'antigravity', model: 'claude-opus-5-5-high' },
      { id: 'gemini', label: '方案官', color: '#4C8BF5', adapter: 'antigravity', model: 'gemini-4-neon-high' },
      { id: 'backend', label: '后端工', color: '#10A37F', adapter: 'codex', model: 'gpt-6.2-astra', effort: 'high' },
    ],
    nodes: [{ id: 'start', type: 'start', title: '说出需求', position: { x: 0, y: 0 }, config: { placeholder: '描述你要做什么…' } }],
    edges: [],
  };
}
