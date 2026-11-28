import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { RelayMessage } from '@cgx/shared';
import type { Events } from '../events.js';

// Revisions keep the original message ID. Replay reconstructs intent state across restarts.
export class Messages {
  private file: string;
  private byId = new Map<string, RelayMessage>();
  private byIntent = new Map<string, RelayMessage>();
  constructor(dir: string, private events: Events) {
    fs.mkdirSync(path.join(dir, 'relay'), { recursive: true });
    this.file = path.join(dir, 'relay/messages.jsonl');
    if (!fs.existsSync(this.file)) return;
    const data = fs.readFileSync(this.file);
    // A newline commits a record. Discard an interrupted final append before writing another.
    const end = data.lastIndexOf(10) + 1;
    if (end !== data.length) fs.truncateSync(this.file, end);
    for (const line of data.toString('utf8', 0, end).split('\n')) if (line) this.index(JSON.parse(line));
  }
  private index(m: RelayMessage) {
    this.byId.set(m.id, m);
    if (m.intent) this.byIntent.set(m.intent.id, m);
  }
  save(m: RelayMessage, broadcast = true) {
    fs.appendFileSync(this.file, JSON.stringify(m) + '\n');
    this.index(m);
    if (broadcast) this.events.global({ type: 'relay', message: m });
    return m;
  }
  add(m: Omit<RelayMessage, 'id' | 'ts'>) {
    return this.save({ ...m, id: randomUUID(), ts: new Date().toISOString() });
  }
  list(runId?: string) {
    const all = [...this.byId.values()];
    return runId ? all.filter(m => m.runId === runId) : all.slice(-200);
  }
  forIntent(id: string) { return this.byIntent.get(id); }
}
