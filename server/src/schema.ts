// HTTP 边界只检查数据形状；草稿允许暂时存在缺角色、断线等图错误。
const str = { type: 'string' };
const bool = { type: 'boolean' };
const strings = { type: 'array', items: str };
const adapter = { enum: ['antigravity', 'codex', 'claude_code', 'gemini_app'] };
const speed = { enum: ['standard', 'fast'] };
const timeoutSec = { type: 'number', exclusiveMinimum: 0, maximum: 2147483 };
export const object = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: true });
const configs = {
  start: object({ placeholder: str }),
  agent: object({ roleId: str, adapter, model: str, effort: str, speed, prompt: str,
    mode: { enum: ['read_only','workspace_write','full_access'] }, verdict: bool, timeoutSec }, ['roleId','prompt','mode','verdict']),
  shell: object({ command: { type: 'string', minLength: 1 }, confirm: bool, timeoutSec }, ['command','confirm']),
  gate: object({ message: str, showNodeIds: strings, editableNodeId: str, defaultRejectTarget: str }, ['showNodeIds'])
};
const node = { oneOf: Object.entries(configs).map(([type, config]) => object({
  id: str, type: { const: type }, title: str, position: object({ x: { type: 'number' }, y: { type: 'number' } }, ['x','y']), config
}, ['id','type','title','position','config'])) };
export const workflowBody = object({
  id: str, name: str, workspace: str, description: str, updatedAt: str,
  roles: { type: 'array', items: object({ id: str, label: str, color: str, adapter, model: str, effort: str, speed }, ['id','label','color','adapter']) },
  nodes: { type: 'array', items: node },
  edges: { type: 'array', items: object({ id: str, source: str, target: str, kind: { enum: ['next','loop'] },
    condition: { enum: ['always','pass','fail','approved','rejected'] }, maxRounds: { type: 'integer', minimum: 0 },
    relayMode: { enum: ['raw','relay','raw_plus_brief'] } }, ['id','source','target','kind','condition']) }
}, ['id','name','roles','nodes','edges']);
export const createBody = object({ workflowId: str, input: str, workspace: str }, ['workflowId','input']);
export const decisionBody = object({ action: { enum: ['approve','edit_approve','reject','stop'] },
  comment: str, targetNodeId: str, editedNodeId: str, editedContent: str }, ['action']);
export const retryBody = object({ model: str, effort: str });
