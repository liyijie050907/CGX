import type { AdapterInfo, AdapterId, ModelOption, NodeStatus, Verdict } from '@cgx/shared';

export const ADAPTER_LABEL: Record<AdapterId, string> = {
  antigravity: 'Antigravity（agy）',
  codex: 'Codex',
  claude_code: 'Claude Code（预留）',
  gemini_app: 'Gemini 应用（预留）',
};

export const DEFAULT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

export const EFFORT_LABEL: Record<string, string> = {
  low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高', ultra: '极限',
};

export const STATUS_LABEL: Record<NodeStatus, string> = {
  pending: '等待中',
  running: '运行中',
  waiting: '等你处理',
  done: '完成',
  failed: '失败',
  skipped: '已跳过',
};

export const VERDICT_LABEL: Record<Verdict, string> = {
  pass: '通过',
  fail: '不通过',
  approved: '已批准',
  rejected: '已打回',
};

export const RUN_STATUS_LABEL = {
  running: '运行中',
  waiting_human: '等你处理',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
} as const;

export function findModel(adapters: AdapterInfo[], adapter?: AdapterId, model?: string): ModelOption | undefined {
  return adapters.find((a) => a.id === adapter)?.models.find((m) => m.id === model);
}

export function effortsFor(adapters: AdapterInfo[], adapter?: AdapterId, model?: string): string[] {
  return findModel(adapters, adapter, model)?.efforts ?? DEFAULT_EFFORTS;
}

export function shortModel(model?: string): string {
  if (!model) return '默认模型';
  return model.length > 22 ? model.slice(0, 21) + '…' : model;
}

export function timeAgo(iso?: string): string {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function duration(start?: string, end?: string): string {
  if (!start) return '';
  const ms = (end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime();
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分 ${s % 60} 秒`;
  return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}
