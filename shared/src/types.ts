/**
 * CGX 前后端共享契约（唯一事实来源）
 * 前端（web/）与后端（server/）都必须以本文件为准；改动契约需双方同步。
 */

// ───────────────────────── 适配器（被调度的 Agent 应用） ─────────────────────────

/** antigravity = Antigravity 账号，经官方 agy 命令行无头模式调用（内含 Claude / Gemini 模型）
 *  codex       = 本机 Codex（ChatGPT 订阅登录的 codex CLI）
 *  claude_code = 预留接口（v1 未接入）
 *  gemini_app  = 预留接口（v1 未接入） */
export type AdapterId = 'antigravity' | 'codex' | 'claude_code' | 'gemini_app';

export interface ModelOption {
  id: string;          // 传给适配器的模型 ID（agy 用 `agy models` 列出的值；codex 如 "gpt-6.2-sol"）
  label: string;       // 展示名
  efforts?: string[];  // 该模型支持的思考强度，如 ["low","medium","high","xhigh","max"]
  speeds?: string[];   // 支持的速度档，如 ["standard","fast"]
}

export interface AdapterInfo {
  id: AdapterId;
  label: string;
  available: boolean;   // 本机是否可用
  reason?: string;      // 不可用原因
  models: ModelOption[];
  canWriteWorkspace: boolean; // 是否能改目标仓库代码
}

// ───────────────────────── 流程（画布） ─────────────────────────

export type CardType = 'start' | 'agent' | 'gate' | 'shell';

/** 角色 = 泳道。改角色的模型，所有引用该角色的卡片一起变。 */
export interface Role {
  id: string;
  label: string;       // 如 "主控"、"方案官"、"后端工"
  color: string;       // 卡片主题色 #RRGGBB
  adapter: AdapterId;
  model?: string;      // 空 = 适配器默认
  effort?: string;     // 思考强度：low|medium|high|xhigh|max…（以模型支持为准）
  speed?: 'standard' | 'fast'; // 仅 codex 生效
}

export interface StartConfig {
  placeholder?: string;
}

export interface AgentConfig {
  roleId: string;
  /** 以下字段非空时覆盖角色设置 */
  adapter?: AdapterId;
  model?: string;
  effort?: string;
  speed?: 'standard' | 'fast';
  /** 提示词模板，支持变量：
   *  {{input}}                用户本次需求
   *  {{workspace}}            目标仓库路径
   *  {{nodes.<nodeId>.output}} 某卡片最新产出 */
  prompt: string;
  /** read_only = 只读；workspace_write = 可改工作区（走应用自带沙箱）；
   *  full_access = 完全权限（关闭应用沙箱、自动批准所有操作） */
  mode: 'read_only' | 'workspace_write' | 'full_access';
  /** true：要求产出最后一行为 "VERDICT: PASS" 或 "VERDICT: FAIL"，用于条件连线 */
  verdict: boolean;
  timeoutSec: number;  // 默认 1800
}

export interface GateConfig {
  message?: string;          // 给拍板人的说明
  showNodeIds: string[];     // 拍板时并排展示哪些卡片的产出
  editableNodeId?: string;   // 允许在线修改哪个卡片的产出（改完存为新版本）
  defaultRejectTarget?: string; // 打回时默认回到哪张卡片
}

export interface ShellConfig {
  command: string;      // 在 workspace 下执行（Windows 用 cmd.exe）
  confirm: boolean;     // true：执行前暂停等我确认（发布类命令必须开）
  timeoutSec: number;   // 默认 1800
}

export interface CardNode {
  id: string;
  type: CardType;
  title: string;
  position: { x: number; y: number };
  config: StartConfig | AgentConfig | GateConfig | ShellConfig;
}

/** always = 无条件；pass/fail = 上游 VERDICT 或命令退出码；approved/rejected = 拍板结果 */
export type EdgeCondition = 'always' | 'pass' | 'fail' | 'approved' | 'rejected';

export interface CardEdge {
  id: string;
  source: string;
  target: string;
  /** next = 正常向下流转；loop = 回到上游重做（必须有 maxRounds） */
  kind: 'next' | 'loop';
  condition: EdgeCondition;
  maxRounds?: number;   // loop 专用，默认 2
  label?: string;
  /** 下游提示词引用本边源卡片产出时的传话方式（默认 raw）：
   *  raw            = 原文
   *  relay          = 传话员转述后的交接说明
   *  raw_plus_brief = 传话员要点 + 原文
   *  传话员不可用时一律退回 raw */
  relayMode?: 'raw' | 'relay' | 'raw_plus_brief';
}

export interface Workflow {
  id: string;
  name: string;
  description?: string;
  workspace?: string;   // 默认目标仓库路径
  roles: Role[];
  nodes: CardNode[];
  edges: CardEdge[];
  updatedAt: string;    // ISO
}

export interface WorkflowSummary {
  id: string;
  name: string;
  description?: string;
  updatedAt: string;
  nodeCount: number;
}

export interface ValidationResult {
  errors: { nodeId?: string; edgeId?: string; message: string }[];
  warnings: { nodeId?: string; edgeId?: string; message: string }[];
}

// ───────────────────────── 运行 ─────────────────────────

export type RunStatus = 'running' | 'waiting_human' | 'completed' | 'failed' | 'cancelled';
export type NodeStatus = 'pending' | 'running' | 'waiting' | 'done' | 'failed' | 'skipped';
export type Verdict = 'pass' | 'fail' | 'approved' | 'rejected';

/** waiting 的原因：拍板 / 命令执行前确认 / 循环超过上限 */
export type WaitingReason = 'gate' | 'confirm' | 'loop_exceeded';

export interface NodeRunState {
  status: NodeStatus;
  attempts: number;          // 已执行次数（重做、打回都会 +1）
  startedAt?: string;
  finishedAt?: string;
  verdict?: Verdict;
  outputVersion: number;     // 最新产出版本号，0 = 尚无产出
  error?: string;
  waitingReason?: WaitingReason;
  feedback: string[];        // 历次打回意见（按时间顺序）
  externalRef?: string;      // Antigravity 对话 ID / Codex thread ID，便于到原应用里查看
  resolvedModel?: string;    // 实际使用的适配器:模型:强度，如 "codex:gpt-6.2-sol:high"
}

export interface Run {
  id: string;
  workflowId: string;
  workflowName: string;
  workflow: Workflow;        // 启动时的流程快照，运行中改模板不影响本次
  input: string;
  workspace?: string;
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  nodes: Record<string, NodeRunState>;
  loopCounters: Record<string, number>; // edgeId -> 已回环次数
}

export interface RunSummary {
  id: string;
  workflowId: string;
  workflowName: string;
  input: string;
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactVersion {
  nodeId: string;
  version: number;
  content: string;
  createdAt: string;
  source: 'agent' | 'shell' | 'human_edit';
}

// ───────────────────────── 请求体 ─────────────────────────

export interface CreateRunRequest {
  workflowId: string;
  input: string;
  workspace?: string;   // 覆盖流程默认 workspace
}

export interface DecisionRequest {
  /** approve      = 通过
   *  edit_approve = 修改 editedNodeId 的产出（存为新版本）后通过
   *  reject       = 打回到 targetNodeId（附 comment），该卡片及其下游重置重做
   *  stop         = 终止本次运行 */
  action: 'approve' | 'edit_approve' | 'reject' | 'stop';
  comment?: string;
  targetNodeId?: string;
  editedNodeId?: string;
  editedContent?: string;
}

export interface RetryRequest {
  model?: string;   // 临时换模型重试
  effort?: string;
}

// ───────────────────────── 实时事件（SSE: GET /api/runs/:id/events） ─────────────────────────

export type RunEvent =
  | { type: 'run'; run: Run }                                  // 运行状态有任何变化时推送完整快照
  | { type: 'log'; nodeId: string; line: string; ts: string }  // 节点实时日志（一行一条）
  | { type: 'artifact'; nodeId: string; version: number };     // 新产出版本已写入

/** 全局事件（SSE: GET /api/events）：用于传话对话框和系统通知 */
export type GlobalEvent =
  | { type: 'run_summary'; run: RunSummary }   // 任一运行状态变化
  | { type: 'relay'; message: RelayMessage }   // 传话员新消息（含系统自动汇报）
  | { type: 'notify'; title: string; body: string; runId?: string; nodeId?: string }; // 需要弹系统通知

// ───────────────────────── 传话员（任意 OpenAI 兼容服务商，不写死） ─────────────────────────

/** 服务商配置。apiKey 只写不读：GET 时只返回 hasKey */
export interface RelayProvider {
  id: string;
  name: string;          // 如 "DeepSeek"、"OpenCode Go"、"自定义"
  baseUrl: string;       // OpenAI 兼容地址，如 https://api.deepseek.com 、https://opencode.ai/zen/go/v1
  model: string;         // 从 GET {baseUrl}/models 获取后选择，也可手填
  hasKey: boolean;
}

export interface RelaySettings {
  enabled: boolean;
  activeProviderId?: string;
  providers: RelayProvider[];
  /** 自动汇报给我的时机 */
  reportOn: { nodeDone: boolean; waiting: boolean; failed: boolean; runFinished: boolean };
}

export interface Settings {
  relay: RelaySettings;
}

/** PUT /api/settings 的请求体：providers 中可带 apiKey（仅写入；传空字符串表示清除，不传表示不改） */
export interface SettingsUpdate {
  relay?: Partial<Omit<RelaySettings, 'providers'>> & {
    providers?: (Omit<RelayProvider, 'hasKey'> & { apiKey?: string })[];
  };
}

/** 传话员从我的话里听出来的操作，必须我确认后才执行 */
export interface RelayIntent {
  id: string;
  kind: 'start_run' | 'decision' | 'retry' | 'cancel';
  summary: string;       // "我理解为：……"
  /** start_run → CreateRunRequest；decision → { runId, nodeId, decision: DecisionRequest }；
   *  retry → { runId, nodeId, retry: RetryRequest }；cancel → { runId } */
  payload: unknown;
  status: 'pending' | 'confirmed' | 'dismissed' | 'failed';
  error?: string;
}

export interface RelayMessage {
  id: string;
  from: 'me' | 'relay' | 'system';  // system = 传话员不可用时的模板化自动汇报
  text: string;
  ts: string;
  runId?: string;
  nodeId?: string;
  intent?: RelayIntent;
}

export interface RelayChatRequest {
  text: string;
  runId?: string;       // 当前在看的运行（帮助传话员理解"它""这个方案"指什么）
}

export interface RelayTestResult {
  ok: boolean;
  models?: string[];
  error?: string;
}
