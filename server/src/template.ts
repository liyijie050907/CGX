import type { AgentConfig, CardNode, Run } from '@cgx/shared';

export const outputVariable = /\{\{nodes\.([^{}\s]+?)\.output\}\}/g;
export interface Relay {
  brief(sourceNodeId: string, targetNodeId: string, rawText: string, run: Run): Promise<string | null>;
}
export async function renderPrompt(run: Run, card: CardNode, latest: (id: string) => string | undefined,
  relay?: Relay, log?: (line: string) => void) {
  const config = card.config as AgentConfig;
  const role = run.workflow.roles.find(r => r.id === config.roleId)!;
  const values = new Map<string, string>([['{{input}}', run.input], ['{{workspace}}', run.workspace ?? '']]);
  for (const [variable, id] of config.prompt.matchAll(outputVariable)) {
    if (values.has(variable)) continue;
    const raw = latest(id);
    let value = raw ?? '（' + id + ' 尚无产出）';
    const mode = run.workflow.edges.find(e => e.source === id && e.target === card.id)?.relayMode;
    if (raw !== undefined && (mode === 'relay' || mode === 'raw_plus_brief')) {
      let brief: string | null | undefined;
      try { brief = await relay?.brief(id, card.id, raw, run); } catch { /* 转述失败时继续使用原文。 */ }
      if (brief) value = mode === 'relay' ? brief : brief + '\n\n---\n\n' + raw;
      else log?.('传话员未返回转述，使用 ' + id + ' 的原文');
    }
    values.set(variable, value);
  }
  // 只扫描模板一次，输入与旧产出中的花括号按原文保留。
  let prompt = config.prompt.replace(/\{\{(?:input|workspace|nodes\.[^{}\s]+?\.output)\}\}/g, match => values.get(match)!);
  const feedback = run.nodes[card.id].feedback;
  if (feedback.length) prompt += '\n\n## 上一版产出\n' + (latest(card.id) ?? '') +
    '\n\n## 打回意见（必须逐条处理）\n' + feedback.map(f => '- ' + f).join('\n');
  prompt += '\n\n---\n你是 CGX 协作流水线中的「' + role.label + '」，当前步骤「' + card.title +
    '」。\n你的最终回复会被原样作为本步骤的产出物交给下游，请把完整产出写在最终回复中，不要只回复"已完成"。';
  if (config.verdict) prompt += '\n最终回复的最后一行必须是 `VERDICT: PASS` 或 `VERDICT: FAIL`。';
  return prompt;
}
