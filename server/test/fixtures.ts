import fs from 'node:fs';
import path from 'node:path';
import { afterEach, vi } from 'vitest';
import type { AgentConfig, CardEdge, CardNode, GateConfig, ShellConfig, Workflow } from '@cgx/shared';
import { Store,rootDir } from '../src/store.js';
import { Engine } from '../src/engine.js';
import type { AgentAdapter,AgentRequest } from '../src/adapters/types.js';

export function directory() {
  const dir = fs.mkdtempSync(path.join(rootDir,'server','.test-'));
  afterEachCleanup.push(() => fs.rmSync(dir,{ recursive:true,force:true }));
  return dir;
}
const afterEachCleanup: (() => unknown)[] = [];
afterEach(async () => {
  while (afterEachCleanup.length) await afterEachCleanup.pop()!();
});
export const until = (check: () => void) => vi.waitFor(check,{ interval:5,timeout:5000 });
const position = { x:0,y:0 };
export const start: CardNode = { id:'start',type:'start',title:'需求',position,config:{} };
export const agent = (id:string, config:Partial<AgentConfig> = {}): CardNode => ({ id,type:'agent',title:id,position,
  config:{ roleId:'dev',mode:'read_only',verdict:false,prompt:'{{input}}',timeoutSec:10,...config } });
export const gate = (config:Partial<GateConfig> = {}): CardNode => ({ id:'gate',type:'gate',title:'拍板',position,
  config:{ showNodeIds:['a'],editableNodeId:'a',defaultRejectTarget:'a',...config } });
export const shell = (config:Partial<ShellConfig> = {}): CardNode => ({ id:'cmd',type:'shell',title:'命令',position,
  config:{ command:'echo hello',confirm:true,timeoutSec:5,...config } });
export const edge = (source:string,target:string,condition:CardEdge['condition']='always',kind:CardEdge['kind']='next'): CardEdge =>
  ({ id:source+'-'+target,source,target,kind,condition });
export function flow(cards:CardNode[], edges?:CardEdge[]): Workflow {
  const nodes = [start,...cards];
  return { id:'wf',name:'测试',updatedAt:new Date().toISOString(),nodes,
    roles:[{ id:'dev',label:'开发',color:'#123456',adapter:'codex',model:'role-model',effort:'low',speed:'standard' }],
    edges: edges ?? cards.map((n,i) => edge(nodes[i].id,n.id)) };
}
export const fake = (reply: (r:AgentRequest) => string | Promise<string> = r => r.nodeId): AgentAdapter => ({
  id:'codex', async info() { return { id:'codex',label:'测试',available:true,models:[],canWriteWorkspace:true }; },
  async run(r) { r.onLog('执行 '+r.nodeId); return { text:await reply(r),resolvedModel:'fake',externalRef:'test-ref' }; }
});
export function setup(reply?:Parameters<typeof fake>[0],limit?:number) {
  const store = new Store(directory());
  const calls: AgentRequest[] = [];
  const adapter = fake(r => { calls.push(r); return reply ? reply(r) : r.nodeId; });
  const engine = new Engine(store,[adapter],undefined,limit);
  afterEachCleanup.push(() => engine.close());
  const create = (wf:Workflow) => engine.create(wf,{workflowId:wf.id,input:'用户的需求'});
  return { store,engine,create,calls,adapter };
}
