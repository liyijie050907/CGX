import { expect,it } from 'vitest';
import { Engine } from '../src/engine.js';
import { start,agent,edge,gate,shell,flow,setup,until } from './fixtures.js';

it('线性执行；运行冻结模板，起点和卡片产出按版本落盘',async () => {
  const { create,store,calls } = setup();
  const wf = flow([agent('a',{ prompt:'{{nodes.start.output}}' }),agent('b')]);
  const run = create(wf);
  wf.nodes.length = 0;
  expect(run.nodes.start).toMatchObject({ status:'done',verdict:'pass',outputVersion:1 });
  expect(run.nodes.a.status).toBe('pending');
  await until(() => expect(run.status).toBe('completed'));
  expect(calls.map(c => c.nodeId)).toEqual(['a','b']);
  expect(calls[0].prompt).toContain('用户的需求');
  expect(store.latest(run,'start')).toBe(run.input);
  expect(store.artifacts(run,'a')[0]).toMatchObject({ version:1,source:'agent',content:'a' });
});

it('并行分支重叠，汇合点等到两条分支都结束',async () => {
  const a = Promise.withResolvers<string>(), b = Promise.withResolvers<string>();
  const { create,calls } = setup(r => r.nodeId === 'a' ? a.promise : r.nodeId === 'b' ? b.promise : '合并');
  const run = create(flow([agent('a'),agent('b'),agent('join')],[
    edge('start','a'),edge('start','b'),edge('a','join'),edge('b','join')]));
  await until(() => expect(calls).toHaveLength(2));
  try {
    expect(run.nodes.a.status).toBe('running');
    expect(run.nodes.b.status).toBe('running');
    a.resolve('A');
    await until(() => expect(run.nodes.a.status).toBe('done'));
    expect(run.nodes.join.status).toBe('pending');
  } finally { a.resolve('A'); b.resolve('B'); }
  await until(() => expect(run.status).toBe('completed'));
  expect(calls.at(-1)?.nodeId).toBe('join');
});

it('所有运行共享并发上限，排队期间保持 running',async () => {
  const release = Promise.withResolvers<string>();
  const { create,calls } = setup(() => release.promise,1);
  const wf = flow([agent('a')]);
  const one = create(wf), two = create(wf);
  try {
    await until(() => expect(calls).toHaveLength(1));
    expect(two.status).toBe('running');
    expect(two.nodes.a.status).toBe('pending');
  } finally { release.resolve('ok'); }
  await until(() => expect([one.status,two.status]).toEqual(['completed','completed']));
});

it.each(['pass','fail'])('条件 %s 和 skipped 传播',async verdict => {
  const { create } = setup(() => '评审\nVERDICT: '+verdict.toUpperCase()+'\n\n');
  const run = create(flow([agent('review',{ verdict:true }),agent('p'),agent('f'),agent('pp'),agent('join')],[
    edge('start','review'),edge('review','p','pass'),edge('review','f','fail'),edge('p','pp'),edge('pp','join'),edge('f','join')]));
  await until(() => expect(run.status).toBe('completed'));
  expect(run.nodes.p.status).toBe(verdict === 'pass' ? 'done' : 'skipped');
  expect(run.nodes.pp.status).toBe(run.nodes.p.status);
  expect(run.nodes.f.status).toBe(verdict === 'fail' ? 'done' : 'skipped');
  expect(run.nodes.join.status).toBe('done');
});

const gated = () => flow([agent('a'),gate(),agent('after',{ prompt:'{{nodes.a.output}}' })],[
  edge('start','a'),edge('a','gate'),edge('gate','after','approved')]);
it.each(['approve','edit_approve'] as const)('gate %s；下游拿到最新版本',async action => {
  const { create,engine,calls,store } = setup();
  const run = create(gated());
  await until(() => expect(run.status).toBe('waiting_human'));
  expect(run.nodes.gate.waitingReason).toBe('gate');
  engine.decide(run,'gate',{ action,editedNodeId:'a',editedContent:'人工定稿' });
  await until(() => expect(run.status).toBe('completed'));
  expect(run.nodes.gate.verdict).toBe('approved');
  if (action === 'edit_approve') {
    expect(store.artifacts(run,'a').map(v => [v.version,v.source])).toEqual([[1,'agent'],[2,'human_edit']]);
    expect(calls.at(-1)?.prompt).toContain('人工定稿');
  }
});

it('gate 打回保留历史，反馈与上一版进入重做提示词',async () => {
  const { create,engine,calls } = setup(() => '上一版正文');
  const run = create(gated());
  await until(() => expect(run.nodes.gate.status).toBe('waiting'));
  engine.decide(run,'gate',{ action:'reject',comment:'补上接口' });
  for (const id of ['a','gate','after']) expect(run.nodes[id].status).toBe('pending');
  await until(() => expect(run.nodes.gate.status).toBe('waiting'));
  expect(run.nodes.a).toMatchObject({ outputVersion:2,attempts:2 });
  expect(calls[1].prompt).toContain('## 上一版产出\n上一版正文\n\n## 打回意见（必须逐条处理）\n- 补上接口');
  engine.decide(run,'gate',{ action:'approve' });
  await until(() => expect(run.status).toBe('completed'));
});

it('gate stop 取消运行并拒绝后续决定',async () => {
  const { create,engine } = setup();
  const run = create(gated());
  await until(() => expect(run.nodes.gate.status).toBe('waiting'));
  engine.decide(run,'gate',{ action:'stop' });
  expect(run.status).toBe('cancelled');
  expect(() => engine.decide(run,'gate',{ action:'approve' })).toThrow();
});

it('回环优先于同时激活的 next，第 3 次触发等待，放行后取反',async () => {
  const { create,engine,calls } = setup(r => r.nodeId === 'review' ? '重做\nVERDICT: FAIL' : '正文');
  const run = create(flow([agent('a'),agent('review',{verdict:true}),agent('always'),agent('pass')],[
    edge('start','a'),edge('a','review'),edge('review','a','fail','loop'),edge('review','always'),edge('review','pass','pass')]));
  await until(() => expect(run.nodes.review.waitingReason).toBe('loop_exceeded'));
  expect(run.loopCounters['review-a']).toBe(2);
  expect(run.nodes.a.feedback[1]).toContain('来自 review 的第 2 轮意见');
  expect(calls.map(c => c.nodeId)).toEqual(['a','review','a','review','a','review']);
  engine.decide(run,'review',{action:'approve'});
  await until(() => expect(run.status).toBe('completed'));
  expect(run.nodes.review.verdict).toBe('pass');
  expect(run.nodes.pass.status).toBe('done');
});

it('缺 VERDICT 保留失败产出，重试临时切换模型及强度',async () => {
  const { create,engine,calls } = setup(r => r.model === 'new' ? 'VERDICT: PASS' : 'VERDICT: PASS\n还有一行');
  const run = create(flow([agent('a',{verdict:true,model:'card'}),agent('next')]));
  await until(() => expect(run.status).toBe('failed'));
  expect(run.nodes.a).toMatchObject({ status:'failed',error:'未给出 VERDICT',outputVersion:1 });
  expect(run.nodes.next.status).toBe('pending');
  engine.retry(run,'a',{ model:'new',effort:'high' });
  await until(() => expect(run.status).toBe('completed'));
  expect(calls.map(c => [c.model,c.effort])).toEqual([['card','low'],['new','high'],['role-model','low']]);
  expect(run.nodes.a).toMatchObject({ attempts:2,outputVersion:2 });
});

it('shell 确认后执行，非零退出仍为 done，stdout/stderr 保存',async () => {
  const { create,engine,store } = setup();
  const run = create(flow([shell({command:'node -e "console.log(123);console.error(456);process.exitCode=7"'})]));
  await until(() => expect(run.nodes.cmd.waitingReason).toBe('confirm'));
  expect(store.log(run,'cmd')).toBe('');
  engine.decide(run,'cmd',{action:'approve'});
  await until(() => expect(run.status).toBe('completed'));
  expect(run.nodes.cmd).toMatchObject({status:'done',verdict:'fail',attempts:1});
  expect(store.log(run,'cmd')).toContain('123');
  expect(store.latest(run,'cmd')).toContain('456');
});

it('拒绝 shell 时跳过，跳过继续传播',async () => {
  const { create,engine,store } = setup();
  const run = create(flow([shell(),agent('after')]));
  await until(() => expect(run.nodes.cmd.status).toBe('waiting'));
  engine.decide(run,'cmd',{action:'reject'});
  await until(() => expect(run.status).toBe('completed'));
  expect(run.nodes.after.status).toBe('skipped');
  expect(store.log(run,'cmd')).toBe('');
});

it('重启只中断 running，保留 waiting 和历史，再由人重试',async () => {
  const { create,engine,store,adapter } = setup(r => new Promise<string>((_,reject) =>
    r.signal.addEventListener('abort',() => reject(new Error('stop')),{once:true})));
  const run = create(flow([agent('a'),gate({showNodeIds:[start.id]})],[edge('start','a'),edge('start','gate')]));
  await until(() => expect(run.nodes.gate.status).toBe('waiting'));
  await engine.close();
  const restored = new Engine(store,[adapter]);
  try {
    const loaded = restored.get(run.id);
    expect(loaded.nodes.a).toMatchObject({ status:'failed',error:'服务重启中断，可重试' });
    expect(loaded.nodes.gate.waitingReason).toBe('gate');
    expect(store.latest(loaded,'start')).toBe(run.input);
  } finally { await restored.close(); }
});
