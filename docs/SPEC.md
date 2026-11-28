# CGX 规格说明 v1.1（定稿）

> CGX = 多 Agent 协作编排工具，**独立桌面应用**，只给自己用。
> 干活的 Agent（Antigravity 里的 Claude/Gemini、Codex 里的 GPT）**不走 API**，而是调用本机已登录的命令行（`agy`、`codex`）；只有"传话员"走一个可配置的 OpenAI 兼容 API（DeepSeek / OpenCode Go / 自定义）。

## 1. 分工
| 部分 | 负责 | 目录 |
|---|---|---|
| 契约（类型、规格、模板） | Claude（主控） | `shared/`、`docs/` |
| 后端（引擎、适配器、API、传话员、桌面打包） | Codex（GPT） | `server/`、`desktop/` |
| 前端（画布、运行台、拍板台、传话对话框、设置页） | Claude（主控） | `web/` |

**以 `shared/src/types.ts` 为准**，任何一方不得单方面修改；需要改时写进回执。

## 2. 技术约定
- Node 24 + TypeScript，npm workspaces（`shared` / `server` / `web`，后续加 `desktop`）。npm 镜像已在 `.npmrc` 里配置好
- 后端：Fastify，用 `tsx` 运行；`npm run build -w server` = `tsc --noEmit`
- 后端要导出 `startServer(opts: { port?: number; dataDir?: string; webDist?: string }): Promise<{ port: number; close(): Promise<void> }>`，供桌面壳调用。`src/index.ts` 只是一个调用它的命令行入口
- 前端：React + Vite + @xyflow/react；开发时把 `/api` 代理到后端；生产环境由后端托管 `web/dist`
- 端口：默认 `4317`（环境变量 `CGX_PORT`），只监听 `127.0.0.1`
- 数据目录：`data/`（已加入 .gitignore；环境变量 `CGX_DATA_DIR` 可改；桌面版用 Electron 的 `userData/data`）
  - `workflows/<id>.json`
  - `runs/<runId>/run.json`：每次状态变化后立即写盘，这就是检查点
  - `runs/<runId>/artifacts/<nodeId>.v<n>.md`
  - `runs/<runId>/logs/<nodeId>.log`
  - `settings.json`：设置（不含明文 Key）
  - `secrets.json`：加密后的 API Key（见第 8 节）
  - `relay/messages.jsonl`：传话对话记录
- 首次启动时，如果 `workflows/` 为空，就从 `shared/templates/*.json` 导入内置模板

## 3. HTTP API（前缀 `/api`，JSON 格式；错误统一返回 `{ error }` 并带 HTTP 状态码）

### 3.1 流程与运行
| 方法 | 路径 | 说明 | 返回 |
|---|---|---|---|
| GET | `/health` | 健康检查 | `{ ok: true, version }` |
| GET | `/adapters` | 各适配器的可用性和模型列表 | `AdapterInfo[]` |
| GET | `/workflows` | 流程列表 | `WorkflowSummary[]` |
| GET | `/workflows/:id` | 获取流程 | `Workflow` |
| PUT | `/workflows/:id` | 新建或覆盖（服务端更新 `updatedAt`） | `Workflow` |
| DELETE | `/workflows/:id` | 删除 | `{ ok: true }` |
| POST | `/workflows/validate` | 请求体为 `Workflow`，只校验不保存 | `ValidationResult` |
| GET | `/runs` | 运行列表，新的在前 | `RunSummary[]` |
| POST | `/runs` | 请求体为 `CreateRunRequest`，校验有错误时返回 400 | `Run` |
| GET | `/runs/:id` | 获取运行 | `Run` |
| GET | `/runs/:id/artifacts/:nodeId` | 全部产出版本，按版本号升序 | `ArtifactVersion[]` |
| GET | `/runs/:id/logs/:nodeId` | 完整日志 | `text/plain` |
| POST | `/runs/:id/nodes/:nodeId/decision` | 请求体为 `DecisionRequest`，仅对 `waiting` 状态的卡片有效 | `Run` |
| POST | `/runs/:id/nodes/:nodeId/retry` | 请求体为 `RetryRequest`，仅对 `failed` 状态的卡片有效 | `Run` |
| POST | `/runs/:id/cancel` | 取消运行 | `Run` |
| GET | `/runs/:id/events` | SSE，每条 `data:` 是一个 `RunEvent`；连接后先推一次 `run` 快照 | — |
| GET | `/events` | 全局 SSE，每条是一个 `GlobalEvent` | — |

### 3.2 传话员与设置（第 8 节）
| 方法 | 路径 | 说明 | 返回 |
|---|---|---|---|
| GET | `/settings` | 获取设置（Key 不返回，只返回 `hasKey`） | `Settings` |
| PUT | `/settings` | 请求体为 `SettingsUpdate` | `Settings` |
| POST | `/settings/relay/test` | 请求体 `{ providerId }`：用该服务商的 Key 调用 `GET {baseUrl}/models` | `RelayTestResult` |
| GET | `/relay/messages?runId=` | 对话记录（不传 runId 返回全部最近 200 条） | `RelayMessage[]` |
| POST | `/relay/chat` | 请求体为 `RelayChatRequest` | `RelayMessage[]`（我说的那条 + 传话员的回复） |
| POST | `/relay/intents/:id/confirm` | 执行待确认的操作 | `RelayMessage`（执行结果） |
| POST | `/relay/intents/:id/dismiss` | 放弃这个操作 | `RelayMessage` |

## 4. 引擎语义（必须严格实现）

### 4.1 图结构
- 卡片之间用两种边连接：`next` 边（正常向下流转）和 `loop` 边（回到上游重做）
- 只看 `next` 边时，整张图必须无环；必须**恰好 1 张** `start` 卡片
- `loop` 边必须指向上游，也就是说 target 能经 `next` 边到达 source；`maxRounds` 默认为 2

### 4.2 调度
- 创建运行时：`start` 卡片直接 `done`，`verdict = pass`，它的产出 v1 就是用户输入的需求；其余卡片都是 `pending`
- 一张卡片**可以开始执行**，需要同时满足：
  1. 所有入向 `next` 边的源卡片都已结束（`done` 或 `skipped`）
  2. 至少有一条入向边是**激活**状态
- 一条边**激活**，需要同时满足：源卡片是 `done`，并且边的条件成立。`always` 恒成立；`pass` / `fail` / `approved` / `rejected` 与源卡片的 `verdict` 相同即成立
- 所有入向边的源卡片都已结束，但没有一条激活时，这张卡片标为 `skipped`（会继续向下游传递）
- 同时满足条件的卡片并行启动。全局最大并发数默认为 4（环境变量 `CGX_MAX_CONCURRENCY`）
- 没有任何卡片在运行或等待时：只要有卡片 `failed`，运行就是 `failed`，否则是 `completed`。依赖失败卡片的下游一直停在 `pending`，可以对失败的卡片重试

### 4.3 各类卡片的执行方式
- **agent 卡片**
  - 先按"卡片覆盖 > 角色设置 > 适配器默认"的优先级解析出 adapter、model、effort、speed，然后渲染提示词：
    1. **替换变量**：`{{input}}`、`{{workspace}}`、`{{nodes.X.output}}`
       - `{{nodes.X.output}}` 取 X 的最新产出；X 还没有产出时，替换为 `（X 尚无产出）`
       - 如果存在边 X→当前卡片，并且这条边的 `relayMode` 是 `relay` 或 `raw_plus_brief`，替换为传话员转述的版本（见 8.4）
    2. 如果这张卡片的 `feedback` 不为空，在后面追加：
       ```
       ## 上一版产出
       <上一版产出>

       ## 打回意见（必须逐条处理）
       - <意见>
       ```
    3. 再追加固定的尾部说明：
       ```
       ---
       你是 CGX 协作流水线中的「<角色名>」，当前步骤「<卡片标题>」。
       你的最终回复会被原样作为本步骤的产出物交给下游，请把完整产出写在最终回复中，不要只回复"已完成"。
       ```
       `verdict = true` 时，再加一句："最终回复的最后一行必须是 `VERDICT: PASS` 或 `VERDICT: FAIL`。"
  - 适配器返回文本后，存为新的产出版本
    - `verdict = true` 时，从最后一个非空行解析出 pass 或 fail；解析不出来就判卡片 `failed`，错误信息为"未给出 VERDICT"
    - `verdict = false` 时，卡片 `verdict = pass`
- **shell 卡片**
  - `confirm = true` 时先进入 `waiting` 状态（`waitingReason = confirm`）。用户 approve 后执行；用户 reject 时卡片标 `skipped`
  - 在 workspace 下用系统 shell 执行（`execa`，`shell: true`）。stdout 和 stderr 实时写进日志，合起来存为产出
  - 退出码为 0 → `verdict = pass`，否则 → `verdict = fail`。退出码非 0 时卡片仍然是 `done`，后面怎么走由连线条件决定。只有超时或无法启动才算 `failed`
- **gate 卡片**
  - 进入 `waiting` 状态（`waitingReason = gate`），运行状态变为 `waiting_human`。用户的决定分四种：
    - `approve` → `done`，`verdict = approved`
    - `edit_approve` → 先把 `editedContent` 存为 `editedNodeId` 的新版本（`source = human_edit`），再同 approve
    - `reject` → gate 本身 `done`，`verdict = rejected`。然后：
      1. 把 `comment` 追加到 target 卡片的 `feedback`（没有传 `targetNodeId` 时用 `defaultRejectTarget`）
      2. 将 target 及它经 `next` 边能到达的所有下游卡片（包括这个 gate）重置为 `pending`，产出历史保留
      3. 继续调度
    - `stop` → 运行变为 `cancelled`

### 4.4 loop 边（回环）
- 源卡片结束时，如果出向 `loop` 边的条件成立：
  - `loopCounters[edgeId] < maxRounds` 时：计数器加 1；把源卡片的最新产出追加到 target 的 `feedback`，标注"来自 <源卡片标题> 的第 N 轮意见"；然后将 target 及它经 `next` 边能到达的所有下游卡片重置为 `pending`
  - 否则：源卡片进入 `waiting` 状态（`waitingReason = loop_exceeded`）。用户 approve 时，源卡片的 verdict 取反（fail↔pass）并标为 `done`，继续往下走；用户选 stop 则终止运行
- 如果 `loop` 边和 `next` 边的条件同时成立，以 `loop` 边优先

### 4.5 持久化与恢复
- 每次状态变化都写入 `run.json`，并推送 SSE 事件 `run` 和全局事件 `run_summary`
- 服务重启时：`running` 状态的卡片改为 `failed`，错误信息为"服务重启中断，可重试"；`waiting` 状态保持不变

### 4.6 重试与取消
- **retry**：只对 `failed` 状态的卡片有效。卡片恢复为 `pending`，`attempts` 加 1，这一次使用请求里的 model / effort 覆盖原设置
- **cancel**：杀掉正在运行的子进程（Windows 下要连整棵进程树一起杀），运行中的卡片标 `failed`，运行状态变为 `cancelled`

## 5. 适配器

统一接口（放在 server 内部）：
```ts
interface AgentAdapter {
  id: AdapterId;
  info(): Promise<AdapterInfo>;
  run(req: {
    runId: string; nodeId: string; title: string;
    prompt: string; model?: string; effort?: string; speed?: 'standard'|'fast';
    mode: 'read_only'|'workspace_write'; cwd?: string;
    timeoutSec: number; signal: AbortSignal;
    onLog: (line: string) => void;
  }): Promise<{ text: string; externalRef?: string; resolvedModel: string }>;
}
```
**所有子进程的提示词一律通过 stdin 传入**，不要拼在命令行参数里。

### 5.1 codex（已在本机实测可用）
- 命令：
  ```
  codex exec --json --skip-git-repo-check --ephemeral -s <sandbox>
             [-m <model>] [-c model_reasoning_effort="<effort>"] [-c service_tier="priority"（speed=fast 时）]
             [-C <cwd>] -o <临时文件> -
  ```
- `mode` 的映射：`read_only` → `-s read-only`；`workspace_write` → `-s workspace-write`；`full_access` → `--dangerously-bypass-approvals-and-sandbox`（不再传 `-s`）
- ⚠️ 已实测：在本机，`workspace-write` 沙箱里执行任何命令都会失败，报错 `app runtime provisioning service is unavailable`；`full_access` 可以正常运行。如果 stderr 或 JSONL 里出现这段报错，错误信息要附上提示："Codex 沙箱不可用，请把这张卡片的权限改为『完全权限』"
- stdout 是 JSONL：
  - 每一行都写进日志
  - `thread.started` 中的 `thread_id` 记为 `externalRef`
  - `item.completed` 中的 `agent_message` 在日志里记一行摘要
  - stderr 也写进日志
- 退出码为 0 并且临时文件存在 → 文件内容就是 `text`；否则报错，并附上 stderr 最后 20 行
- `info()`：用 `codex --version` 检测是否可用。模型列表从 `~/.codex/models_cache.json` 读取：
  - 只取 `models[]` 中 `visibility === "list"` 的项
  - 映射为 `{ id: slug, label: display_name, efforts: supported_reasoning_levels[].effort, speeds: service_tiers 非空 ? ["standard","fast"] : undefined }`
  - 文件读不到时返回空列表

### 5.2 antigravity（通过官方 `agy` 命令行的无头模式）
- 可执行文件查找顺序：环境变量 `CGX_AGY_PATH` → PATH 里的 `agy` → `%LOCALAPPDATA%\antigravity\bin\agy.exe`（以实际安装位置为准，在回执里写明）
- 命令：
  ```
  agy --input-format stream-json --output-format stream-json [--model <model>] [--effort <effort>] [--mode accept-edits]
  ```
  - `mode` 的映射：
    - `read_only` → 默认模式。默认模式下，写文件、执行命令这类需要审批的操作在无头模式里会被自动拒绝
    - `workspace_write` → `--mode accept-edits`
    - `full_access` → `--dangerously-skip-permissions`
  - `cwd` = workspace（有设置时）
- 提示词从 stdin 写入一行 `{"event":"user","message":{"content":"<prompt>"}}`，然后**关闭 stdin**
- 读取 stdout 的 NDJSON：
  - `init.conversation_id` 记为 `externalRef`
  - 每个 `step_update` 在日志里写一行：`[step_type/state] tool_name 或 text_delta 前 200 字`
  - 遇到 `result` 时：`status === "SUCCESS"` → `text = result.response`；否则报错，错误信息用 `result.error` 或 status
- `--print-timeout` 不用传，由 CGX 自己的超时控制（超时就杀进程树）
- `info()`：
  - 用 `agy --version` 检测是否可用（本机已安装：`%LOCALAPPDATA%\agy\bin\agy.exe`，版本 1.5.19，不在 PATH 里）
  - 模型列表来自 `agy models` 的 stdout（已实测）：每行格式为 `<slug>\t<显示名>`，例如 `claude-opus-5-5-high\tClaude Opus 5.5 (High)`。stderr 里会有一行 "Fetching available models..."，忽略即可
  - **思考强度已经编码在 slug 里**（`-low` / `-medium` / `-high` / `-xhigh` 后缀），所以 `efforts` 留空。如果 model 已经带有强度后缀，就**不要**再传 `--effort`；只有 model 为空或不带后缀时才传 `--effort`
  - 结果缓存 10 分钟；`agy models` 失败时返回空列表，前端允许手填模型名

### 5.3 claude_code / gemini_app（预留）
- `info().available = false`，`reason = "v1 未接入，接口已预留"`；`run()` 直接抛出同样的错误

## 6. 校验规则（POST /workflows/validate）
- **错误**：
  - `start` 卡片的数量不是 1
  - 只看 `next` 边时有环
  - 边引用了不存在的卡片
  - agent 卡片引用了不存在的角色
  - `loop` 边不指向上游
  - gate 的 `showNodeIds`、`editableNodeId`、`defaultRejectTarget` 引用了不存在的卡片
  - 提示词中 `{{nodes.X.output}}` 引用的卡片不存在
- **警告**：
  - 有从 `start` 不可达的卡片
  - 适配器当前不可用
  - `workspace_write` 或 `full_access` 卡片没有 workspace
  - 提示词引用的卡片不是当前卡片的上游

## 7. 安全
- 只监听 127.0.0.1
- shell 卡片只执行流程里写明的命令
- 发布类命令必须开 `confirm`（默认模板已经开好）
- 干活的 agent 只用各自命令行已有的登录状态；唯一保存的 API Key 是传话员的，存储方式见 8.1

## 8. 传话员（Relay）——只传话，不干活

### 8.1 服务商（不写死）
- 任何 OpenAI 兼容的服务商都可以：请求 `POST {baseUrl}/chat/completions`，请求头带 `Authorization: Bearer <key>`
- 首次启动时预置三项（Key 为空，`enabled = false`）：
  - DeepSeek：`https://api.deepseek.com`
  - OpenCode Go：`https://opencode.ai/zen/go/v1`
  - 自定义：地址留空
- Key 只写不读。Windows 下用 DPAPI（CurrentUser）加密：通过 PowerShell 子进程调用 `[System.Security.Cryptography.ProtectedData]::Protect/Unprotect`，Key 用 stdin 传入，不要放在命令行参数里。其他系统用 base64，文件权限设为 0600，并在日志里提示

### 8.2 职责边界（写进系统提示词）
- 只做三件事：
  1. 听懂我说的话，整理成操作
  2. 把进展汇报给我
  3. 按需把上游产出转述给下游
- 不出方案、不写代码、不做技术判断、不添加自己的观点。我问技术问题时，回复"这个需要交给 agent 来做"，并建议一个操作（例如启动一次运行）

### 8.3 听懂我（`POST /relay/chat`）
- 给模型的上下文：
  - 我说的话
  - 当前运行的摘要：处于 `waiting` 的卡片、它们的 `waitingReason`、gate 的可选打回目标（标题和 id）
  - 流程列表（id 和名称）
  - 最近 20 条对话
- 要求模型只输出 JSON：`{ "reply": string, "intent"?: { kind, summary, payload } }`
  - 优先使用 `response_format: {type:"json_object"}`；服务商不支持时，从文本里提取第一个 JSON 对象
- `intent` 落盘为 `pending` 状态，**必须由我调用 confirm 才执行**；执行结果作为一条 `system` 消息返回
- 模型返回的 payload 要按类型严格校验，例如 `nodeId` 必须存在且处于 `waiting` 状态；校验不通过时不生成 intent，只回复

### 8.4 转述给下游（连线的 `relayMode`）
- 引擎渲染提示词时，如果某条引用对应的边是 `relay` 或 `raw_plus_brief`，就先让传话员生成"交接说明"：
  - 系统提示词：只转述上游已经写下的内容，不新增观点；保留所有数字、接口、路径、验收标准
  - 结果缓存为 `artifacts/<sourceId>.v<n>.brief-<targetId>.md`
- `relay` → 只用交接说明；`raw_plus_brief` → 交接说明 + 分隔线 + 原文
- **传话员未启用或调用失败时，一律退回原文**，并在日志里记一行，不能导致卡片失败

### 8.5 汇报给我（自动）
- 按 `reportOn` 的设置，在以下时机生成一条 `relay` 消息并推送全局事件 `relay`：
  - 卡片完成（仅 agent 卡片）
  - 进入 waiting（拍板 / 确认 / 回环超限）
  - 卡片失败
  - 运行结束
- 进入 waiting 和失败时，额外推送全局事件 `notify`
- 汇报内容：传话员用不超过 150 字的大白话概括"发生了什么、需要我做什么"
- 传话员不可用时，用模板文字作为 `system` 消息，例如"「逐条对比、合成一份」已完成，等待你拍板"
