import { it,expect } from 'vitest';
import { renderPrompt } from '../src/template.js';
import { flow,agent,setup,until } from './fixtures.js';

it('单次变量替换，缺失产出、角色、步骤和 VERDICT 说明',async () => {
  const { create,calls } = setup(() => 'VERDICT: PASS');
  const w = flow([agent('a',{prompt:'{{workspace}} {{input}} {{nodes.b.output}}',verdict:true}),agent('b')]);
  w.workspace = '{{input}}';
  const run = create(w);
  await until(() => expect(run.status).toBe('completed'));
  expect(calls[0].prompt).toContain('{{input}} 用户的需求 （b 尚无产出）');
  expect(calls[0].prompt).toContain('「开发」，当前步骤「a」');
  expect(calls[0].prompt).toContain('VERDICT: FAIL');
});
it('按 relayMode 转述；null 与异常均回原文',async () => {
  const { create } = setup();
  const w = flow([agent('a',{prompt:'{{nodes.start.output}}'})]);
  const run = create(w);
  const card = w.nodes[1];
  const render = (brief:() => Promise<string|null>) => renderPrompt(run,card,() => '原文',{brief});
  run.workflow.edges[0].relayMode = 'relay';
  expect(await render(async () => '转述')).toMatch(/^转述\n/);
  expect(await render(async () => null)).toMatch(/^原文\n/);
  expect(await render(async () => { throw new Error(); })).toMatch(/^原文\n/);
  run.workflow.edges[0].relayMode = 'raw_plus_brief';
  expect(await render(async () => '要点')).toMatch(/^要点\n\n---\n\n原文/);
});
