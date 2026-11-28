import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { ArtifactVersion, RetryRequest, Run, Workflow } from '@cgx/shared';

export const rootDir = fileURLToPath(new URL('../../', import.meta.url));
export class HttpError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

// ID 同时作为 Windows 文件名和 JSON 字典键，拒绝设备名、保留键及路径分隔符。
export function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,127}$/u.test(id)
    && !id.endsWith('.') && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(id)
    && !(id in Object.prototype);
}
function idPart(id: string) {
  if (!validId(id)) throw new HttpError(400, '无效的标识符');
  return id;
}
function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
export function atomic(file: string, text: string, mode?: number) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', mode });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// 与状态放进同一检查点，排队中的一次性参数和命令确认也能跨重启恢复。
export interface DispatchOptions extends RetryRequest { confirmed?: boolean }
export type Dispatch = Record<string, DispatchOptions>;
export class Store {
  private workflowsDir: string;
  private runsDir: string;
  constructor(readonly dataDir: string, templatesDir = path.join(rootDir, 'shared', 'templates')) {
    this.workflowsDir = path.join(dataDir, 'workflows');
    this.runsDir = path.join(dataDir, 'runs');
    for (const dir of [this.workflowsDir, this.runsDir]) fs.mkdirSync(dir, { recursive: true });
    if (!fs.readdirSync(this.workflowsDir).some(f => f.endsWith('.json'))) {
      const dir = templatesDir;
      for (const name of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
        this.saveWorkflow(readJson<Workflow>(path.join(dir, name)));
      }
    }
  }
  private workflowPath(id: string) { return path.join(this.workflowsDir, idPart(id) + '.json'); }
  workflow(id: string): Workflow {
    const file = this.workflowPath(id);
    if (!fs.existsSync(file)) throw new HttpError(404, '流程不存在');
    return readJson(file);
  }
  workflows() {
    return fs.readdirSync(this.workflowsDir).filter(f => f.endsWith('.json')).map(f => this.workflow(f.slice(0,-5)));
  }
  saveWorkflow(w: Workflow) { atomic(this.workflowPath(w.id), JSON.stringify(w, null, 2)); }
  deleteWorkflow(id: string) {
    this.workflow(id);
    fs.unlinkSync(this.workflowPath(id));
  }
  checkpoints() {
    return fs.readdirSync(this.runsDir, { withFileTypes: true }).filter(e => e.isDirectory())
      .map(e => path.join(this.runsDir, idPart(e.name), 'run.json')).filter(f => fs.existsSync(f))
      .map(f => {
        const { _dispatch = {}, ...run } = readJson<Run & { _dispatch?: Dispatch }>(f);
        return { run, dispatch: _dispatch };
      });
  }
  saveRun(run: Run, dispatch: Dispatch) {
    atomic(path.join(this.runsDir, idPart(run.id), 'run.json'), JSON.stringify({ ...run, _dispatch: dispatch }));
  }
  private artifactPath(run: Run, id: string, version: number) {
    return path.join(this.runsDir, idPart(run.id), 'artifacts', idPart(id) + '.v' + version);
  }
  briefPath(run: Run, source: string, target: string) {
    return this.artifactPath(run, source, run.nodes[source].outputVersion) + '.brief-' + idPart(target) + '.md';
  }
  saveArtifact(run: Run, id: string, content: string, source: ArtifactVersion['source']) {
    const state = run.nodes[id];
    const version = state.outputVersion + 1;
    const base = this.artifactPath(run, id, version);
    atomic(base + '.md', content);
    atomic(base + '.json', JSON.stringify({ nodeId: id, version, source, createdAt: new Date().toISOString() }));
    // 两个文件都成功写入后，才能在 run.json 中公布新版本。
    state.outputVersion = version;
    return version;
  }
  latest(run: Run, id: string): string | undefined {
    const version = run.nodes[id]?.outputVersion;
    return version ? fs.readFileSync(this.artifactPath(run, id, version) + '.md', 'utf8') : undefined;
  }
  artifacts(run: Run, id: string): ArtifactVersion[] {
    return Array.from({ length: run.nodes[id].outputVersion }, (_, index) => {
      const base = this.artifactPath(run, id, index + 1);
      return { ...readJson<Omit<ArtifactVersion,'content'>>(base + '.json'), content: fs.readFileSync(base + '.md', 'utf8') };
    });
  }
  private logPath(run: Run, id: string) { return path.join(this.runsDir, idPart(run.id), 'logs', idPart(id) + '.log'); }
  appendLog(run: Run, id: string, line: string) {
    const file = this.logPath(run, id);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, line + '\n', 'utf8');
  }
  log(run: Run, id: string) {
    const file = this.logPath(run, id);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  }
}
