import { expect,it } from 'vitest';
import { validate } from '../src/validate.js';
import { Store } from '../src/store.js';
import { agent,gate,flow,edge,directory,shell,start } from './fixtures.js';

it('内置标准研发模板可导入且零错误',() => {
  const w = new Store(directory()).workflow('standard-dev-v1');
  expect(w.nodes.length).toBeGreaterThan(15);
  expect(validate(w).errors).toEqual([]);
});
it.each([0,2])('start 数量 %i 报错',count => {
  const w = flow([]);
  w.nodes = Array.from({length:count},(_,i) => ({ ...start,id:'s'+i }));
  expect(validate(w).errors[0].message).toContain('start');
});
it('next 成环与回到下游的 loop 分别报错',() => {
  const w = flow([agent('a'),agent('b')]);
  w.edges.push(edge('b','a'));
  expect(validate(w).errors.some(e => e.message.includes('成环'))).toBe(true);
  w.edges.pop();
  w.edges.push(edge('a','b','fail','loop'));
  expect(validate(w).errors.some(e => e.message.includes('必须指向上游'))).toBe(true);
});
it('边、角色、变量和 gate 的三个引用分别检查',() => {
  const w = flow([agent('a',{roleId:'missing',prompt:'{{nodes.none.output}}'}),
    gate({showNodeIds:['ghost'],editableNodeId:'e',defaultRejectTarget:'r'})]);
  w.edges.push(edge('unknown','a'));
  expect(validate(w).errors).toHaveLength(6);
});
it('不可达、不可用、无 workspace、非上游均为警告',() => {
  const w = flow([agent('a',{mode:'full_access',prompt:'{{nodes.b.output}}'}),agent('b')],[edge('start','a')]);
  const r = validate(w,[{ id:'codex',label:'Codex',available:false,models:[],canWriteWorkspace:true }]);
  expect(r.errors).toEqual([]);
  expect(r.warnings).toHaveLength(5);
});
it('发布命令必须确认，非法路径 ID 被拒绝',() => {
  const w = flow([shell({command:'npm publish',confirm:false}), agent('../escape')]);
  expect(validate(w).errors.map(e => e.message).join('\n')).toMatch(/发布命令/);
  expect(validate(w).errors.some(e => e.message.includes('ID'))).toBe(true);
});
