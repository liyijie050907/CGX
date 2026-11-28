import { EventEmitter } from 'node:events';
import type { GlobalEvent, RunEvent, Run, RunSummary } from '@cgx/shared';

export function summary({ id, workflowId, workflowName, input, status, createdAt, updatedAt }: Run): RunSummary {
  return { id, workflowId, workflowName, input, status, createdAt, updatedAt };
}
export class Events {
  private bus = new EventEmitter().setMaxListeners(0);
  private subscribe<T>(key: string, cb: (event: T) => void) {
    this.bus.on(key, cb);
    return () => { this.bus.off(key, cb); };
  }
  onRun(id: string, cb: (event: RunEvent) => void) { return this.subscribe('run/' + id, cb); }
  onGlobal(cb: (event: GlobalEvent) => void) { return this.subscribe('global', cb); }
  run(id: string, event: RunEvent) { this.bus.emit('run/' + id, event); }
  global(event: GlobalEvent) { this.bus.emit('global', event); }
}
