import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import {
  Background, BackgroundVariant, Controls, MarkerType, MiniMap, Panel, ReactFlow, applyNodeChanges, useReactFlow,
  type Connection, type Edge, type NodeChange, type OnBeforeDelete,
} from '@xyflow/react';
import type { CardEdge, NodeRunState, ValidationResult, Workflow } from '@cgx/shared';
import CardNodeView, { type CardFlowNode } from './CardNode';
import { CONDITION_LABEL, isAgent } from '../lib/model';

export type Selection = { kind: 'node'; id: string } | { kind: 'edge'; id: string } | null;

interface Props {
  workflow: Workflow;
  editable: boolean;
  runStates?: Record<string, NodeRunState>;
  validation?: ValidationResult | null;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onMoveNodes?: (moves: { id: string; x: number; y: number }[]) => void;
  onConnect?: (source: string, target: string) => void;
  onDelete?: (nodeIds: string[], edgeIds: string[]) => void;
  onDropCard?: (paletteKey: string, pos: { x: number; y: number }) => void;
}

const nodeTypes = { card: CardNodeView };

const EDGE_COLOR: Record<CardEdge['condition'], string> = {
  always: '#52525B',
  pass: '#22C55E',
  approved: '#22C55E',
  fail: '#EF4444',
  rejected: '#EF4444',
};

export default function FlowCanvas(props: Props) {
  const { workflow: wf, editable, runStates, validation, selection, onSelect } = props;
  const { screenToFlowPosition } = useReactFlow();
  const [rfNodes, setRfNodes] = useState<CardFlowNode[]>([]);

  // 每张卡片的校验问题（错误优先）
  const issues = useMemo(() => {
    const m = new Map<string, 'error' | 'warning'>();
    validation?.warnings.forEach((w) => w.nodeId && m.set(w.nodeId, 'warning'));
    validation?.errors.forEach((e) => e.nodeId && m.set(e.nodeId, 'error'));
    return m;
  }, [validation]);

  // 由流程数据重建 React Flow 节点；保留已测量的尺寸，避免闪烁
  useEffect(() => {
    const roles = new Map(wf.roles.map((r) => [r.id, r]));
    setRfNodes((prev) => {
      const prevMap = new Map(prev.map((n) => [n.id, n]));
      return wf.nodes.map((card) => ({
        id: card.id,
        type: 'card' as const,
        position: card.position,
        measured: prevMap.get(card.id)?.measured,
        selected: selection?.kind === 'node' && selection.id === card.id,
        draggable: editable,
        deletable: editable && card.type !== 'start',
        data: {
          card,
          role: isAgent(card) ? roles.get(card.config.roleId) : undefined,
          state: runStates?.[card.id],
          issue: issues.get(card.id),
        },
      }));
    });
  }, [wf, runStates, selection, editable, issues]);

  const edges: Edge[] = useMemo(() => wf.edges.map((e) => {
    const isLoop = e.kind === 'loop';
    const color = isLoop ? '#A78BFA' : EDGE_COLOR[e.condition];
    const condText = e.condition === 'always' ? '' : CONDITION_LABEL[e.condition];
    const label = [e.label, condText && !e.label?.includes(condText) ? condText : '', isLoop ? `≤${e.maxRounds ?? 2}轮` : '']
      .filter(Boolean).join(' · ');
    const srcState = runStates?.[e.source];
    const active = !!runStates && srcState?.status === 'done' &&
      (e.condition === 'always' || srcState.verdict === e.condition);
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      type: isLoop ? 'smoothstep' : 'default',
      animated: isLoop || (active && runStates?.[e.target]?.status === 'running'),
      selected: selection?.kind === 'edge' && selection.id === e.id,
      deletable: editable,
      label: label || undefined,
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 6,
      labelStyle: { fill: '#E4E4E7', fontSize: 11 },
      labelBgStyle: { fill: '#18181B', stroke: color, strokeWidth: 1 },
      style: {
        stroke: color,
        strokeWidth: active ? 2.5 : 1.6,
        strokeDasharray: isLoop ? '6 4' : undefined,
        opacity: runStates && !active && srcState?.status !== 'running' ? 0.45 : 1,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 18, height: 18 },
    };
  }), [wf.edges, runStates, selection, editable]);

  const onNodesChange = useCallback((changes: NodeChange<CardFlowNode>[]) => {
    setRfNodes((ns) => applyNodeChanges(changes, ns));
  }, []);

  const onBeforeDelete: OnBeforeDelete<CardFlowNode, Edge> = useCallback(async ({ nodes, edges: es }) => {
    if (!editable) return false;
    return { nodes: nodes.filter((n) => n.data.card.type !== 'start'), edges: es };
  }, [editable]);

  const onDrop = useCallback((e: DragEvent) => {
    e.preventDefault();
    const key = e.dataTransfer.getData('application/cgx-card');
    if (!key || !props.onDropCard) return;
    const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    props.onDropCard(key, { x: Math.round(pos.x - 110), y: Math.round(pos.y - 30) });
  }, [props, screenToFlowPosition]);

  return (
    <div className="canvas" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }} onDrop={onDrop}>
      <ReactFlow<CardFlowNode, Edge>
        key={`${wf.id}-${editable ? 'e' : 'r'}`}
        nodes={rfNodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => onSelect({ kind: 'node', id: n.id })}
        onEdgeClick={(_, e) => onSelect({ kind: 'edge', id: e.id })}
        onPaneClick={() => onSelect(null)}
        onNodeDragStop={(_, __, nodes) => props.onMoveNodes?.(nodes.map((n) => ({ id: n.id, x: Math.round(n.position.x), y: Math.round(n.position.y) })))}
        onConnect={(c: Connection) => c.source && c.target && c.source !== c.target && props.onConnect?.(c.source, c.target)}
        onBeforeDelete={onBeforeDelete}
        onDelete={({ nodes, edges: es }) => props.onDelete?.(nodes.map((n) => n.id), es.map((e) => e.id))}
        nodesConnectable={editable}
        nodesDraggable={editable}
        deleteKeyCode={editable ? ['Delete', 'Backspace'] : null}
        fitView
        fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
        minZoom={0.2}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
        colorMode="dark"
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="#2a2a30" />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap pannable zoomable position="bottom-right" nodeColor={(n) => (n as CardFlowNode).data.role?.color ?? '#3f3f46'} maskColor="rgba(9,9,11,0.7)" />
        <Panel position="top-left" className="lane-legend">
          <span className="lane-legend__item"><i style={{ background: '#E4E4E7' }} />我</span>
          {wf.roles.map((r) => (
            <span key={r.id} className="lane-legend__item"><i style={{ background: r.color }} />{r.label}</span>
          ))}
        </Panel>
      </ReactFlow>
    </div>
  );
}
