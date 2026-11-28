import fs from 'node:fs';
import path from 'node:path';
import { expect,it } from 'vitest';
import { codexParser,codexModels } from '../src/adapters/codex.js';
import { agyArgs,agyParser,parseAgyModels } from '../src/adapters/antigravity.js';
import { runProcess } from '../src/process.js';
import { directory,until } from './fixtures.js';

it('Codex JSONL 保留每行、thread_id、消息摘要及沙箱报错',() => {
  const log:string[] = [];
  const p = codexParser(l => log.push(l));
  const lines = ['{"type":"thread.started","thread_id":"thread-1"}',
    '{"type":"item.completed","item":{"type":"agent_message","text":"完成排版"}}'];
  for (const line of lines) p.line(line,true);
  p.line('app runtime provisioning service is unavailable',false);
  expect(p.externalRef).toBe('thread-1');
  expect(p.sandboxError).toBe(true);
  expect(log).toEqual([...lines,'[agent_message] 完成排版','app runtime provisioning service is unavailable']);
});
it('Codex 模型缓存仅返回可见项及实际速度档',async () => {
  const file = path.join(directory(),'models.json');
  expect(await codexModels(file)).toEqual([]);
  fs.writeFileSync(file,JSON.stringify({ models:[{slug:'one',visibility:'list',display_name:'一',
    supported_reasoning_levels:[{effort:'low'}],service_tiers:['priority']},{slug:'two',visibility:'hidden'}] }),'utf8');
  expect(await codexModels(file)).toEqual([{ id:'one',label:'一',efforts:['low'],speeds:['standard','fast'] }]);
});
it('agy NDJSON 从嵌套事件读出会话、进度和最终回复',() => {
  const log:string[] = [];
  const p = agyParser(l => log.push(l));
  for (const line of [
    '{"event":"init","init":{"conversation_id":"c-7","model":"gemini"}}',
    '{"event":"step_update","step_update":{"step_type":"tool_call","state":"DONE","tool_name":"ls"}}',
    '{"event":"step_update","step_update":{"step_type":"agent_response","state":"DONE","text_delta":"正文"}}',
    '{"event":"result","result":{"status":"SUCCESS","response":"完整回复"}}'
  ]) p.line(line);
  expect(log).toEqual(['[tool_call/DONE] ls','[agent_response/DONE] 正文']);
  expect(p.finish()).toEqual({text:'完整回复',externalRef:'c-7',model:'gemini'});
});
it('agy init 优先读取顶层 conversation_id', () => {
  const parser = agyParser(() => {});
  parser.line('{"event":"init","conversation_id":"current","init":{"model":"gemini","conversation_id":"old"}}');
  parser.line('{"event":"result","result":{"status":"SUCCESS","response":"完成"}}');
  expect(parser.finish().externalRef).toBe('current');
});
it('agy 的失败 result 透传其错误',() => {
  const p = agyParser(() => {});
  p.line('{"event":"result","result":{"status":"ERROR","error":"授权过期"}}');
  expect(() => p.finish()).toThrow('授权过期');
});
it('agy 模型文本与 JSON 解析',() => {
  expect(parseAgyModels('Fetching available models...\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\nsolo\tSolo'))
    .toEqual([{ id:'claude-opus-5-5-high',label:'Claude Opus 5.5 (High)' }, { id:'solo',label:'Solo' }]);
  expect(parseAgyModels('Available models:\n  gemini-3-pro\n  claude-test - Claude Test').map(m => m.id))
    .toEqual(['gemini-3-pro','claude-test']);
  expect(parseAgyModels('{"models":[{"slug":"gemini-3-pro","label":"Pro"}]}')[0]).toEqual({
    id:'gemini-3-pro',label:'Pro' });
});
it('agy 仅在模型未指定强度时单独传 --effort', () => {
  const base = { mode:'read_only' as const, effort:'low' };
  for (const suffix of ['low','medium','high','xhigh','max']) {
    const model = 'gemini-4-neon-' + suffix;
    expect(agyArgs({ ...base, model })).toEqual([
      '--input-format','stream-json','--output-format','stream-json','--model',model
    ]);
  }
  for (const model of [undefined, 'gemini-pro-orchestrator']) {
    expect(agyArgs({ ...base, model }).slice(-2)).toEqual(['--effort','low']);
  }
});
it('提示词通过 stdin，包含多行、引号、中文且能等到 EOF',async () => {
  const prompt = '中文 " & | $ \n第二行';
  const output:string[] = [];
  const code = await runProcess(process.execPath,['-e',
    "let s='';process.stdin.setEncoding('utf8').on('data',c=>s+=c).on('end',()=>console.log(JSON.stringify([s,process.argv.slice(1)])))"],
    {signal:new AbortController().signal,timeoutSec:3,input:prompt,stdout:l => output.push(l),stderr:() => {}});
  expect(code).toBe(0);
  expect(JSON.parse(output[0])).toEqual([prompt,[]]);
});
it('执行超时会中止子进程',async () => {
  await expect(runProcess(process.execPath,['-e','setInterval(()=>{},1000)'],{signal:new AbortController().signal,
    timeoutSec:0.25,stdout:() => {},stderr:() => {}})).rejects.toThrow('超时');
});
it('取消真实进程树后父子 PID 都退出',async () => {
  const controller = new AbortController();
  const pids:number[] = [];
  const command = "const c=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)']);console.log(process.pid,c.pid)";
  const task = runProcess(process.execPath,['-e',command],{signal:controller.signal,timeoutSec:8,
    stdout:l => pids.push(...l.split(' ').map(Number)),stderr:() => {}});
  try { await until(() => expect(pids).toHaveLength(2)); } finally { controller.abort(); }
  await expect(task).rejects.toThrow('取消');
  await until(() => { for (const pid of pids) expect(() => process.kill(pid,0)).toThrow(); });
});
