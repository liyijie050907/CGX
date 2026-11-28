import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { CardNode as CardModel, NodeRunState, Role } from '@cgx/shared';
import { isAgent, isShell, TYPE_META } from '../lib/model';
import { ADAPTER_LABEL, EFFORT_LABEL, shortModel, STATUS_LABEL, VERDICT_LABEL } from '../lib/labels';

export type CardData = {
  card: CardModel;
  role?: Role;
  state?: NodeRunState;
  issue?: 'error' | 'warning';
};

export type CardFlowNode = Node<CardData, 'card'>;

const TYPE_COLOR: Record<CardModel['type'], string> = {
  start: '#E4E4E7',
  agent: '#71717A',
  gate: '#F5A524',
  shell: '#64748B',
};

function CardNodeView({ data, selected }: NodeProps<CardFlowNode>) {
  const { card, role, state, issue } = data;
  const color = (isAgent(card) && role?.color) || TYPE_COLOR[card.type];
  const meta = TYPE_META[card.type];

  // agent 卡片：解析出实际生效的 adapter / model / effort（卡片覆盖 > 角色）
  let modelLine = '';
  if (isAgent(card)) {
    const c = card.config;
    const adapter = c.adapter || role?.adapter;
    const model = c.model || role?.model;
    const effort = c.effort || role?.effort;
    modelLine = [adapter ? ADAPTER_LABEL[adapter].replace(/（.*）/, '') : '', shortModel(model), effort ? EFFORT_LABEL[effort] ?? effort : '']
      .filter(Boolean).join(' · ');
  }

  const status = state?.status;
  const cls = [
    'card',
    `card--${card.type}`,
    status ? `is-${status}` : '',
    selected ? 'is-selected' : '',
    issue ? `has-${issue}` : '',
  ].join(' ');

  return (
    <div className={cls} style={{ ['--accent' as string]: color }}>
      <Handle type="target" position={Position.Top} />
      <div className="card__head">
        <span className="card__icon">{meta.icon}</span>
        <span className="card__lane">{isAgent(card) ? role?.label ?? '未指定角色' : meta.label}</span>
        {status && <span className={`card__status st-${status}`}>{STATUS_LABEL[status]}</span>}
      </div>
      <div className="card__title">{card.title}</div>
      {modelLine && <div className="card__meta">{modelLine}</div>}
      {isShell(card) && <div className="card__meta mono">{card.config.command}</div>}
      <div className="card__tags">
        {isAgent(card) && card.config.mode === 'workspace_write' && <span className="tag tag--warn">可写仓库</span>}
        {isAgent(card) && card.config.mode === 'full_access' && <span className="tag tag--danger">完全权限</span>}
        {isAgent(card) && card.config.verdict && <span className="tag">判定</span>}
        {isShell(card) && card.config.confirm && <span className="tag tag--warn">需确认</span>}
        {state?.verdict && <span className={`tag tag--v-${state.verdict}`}>{VERDICT_LABEL[state.verdict]}</span>}
        {state && state.attempts > 1 && <span className="tag">第 {state.attempts} 次</span>}
        {state && state.outputVersion > 0 && <span className="tag">v{state.outputVersion}</span>}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export default memo(CardNodeView);
