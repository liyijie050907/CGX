# 派活单 001：CGX 后端核心（server/）

**派给**：Codex（GPT）　**派活人**：Claude（主控）　**仓库**：当前目录（CGX monorepo）

## 1. 目标
在 `server/` 中实现 CGX 后端核心：流程引擎、两个适配器（codex / agy）、HTTP API 和 SSE。

**必读文件**：
- `docs/SPEC.md`：本单只做**第 2～7 节**，第 8 节（传话员）由下一张派活单（002）负责。**第 4 节"引擎语义"必须严格实现**
- `shared/src/types.ts`：类型一律从 `@cgx/shared` 导入，不能自己另外定义
- `shared/templates/standard-dev-v1.json`：内置模板

## 2. 允许改动的范围
- ✅ 只能新建和修改 `server/` 下的文件
- ❌ 不能改 `shared/`、`web/`、`docs/`、根目录配置。认为契约必须改时，写在回执的"契约变更建议"里
- ❌ 不能调用任何模型 API
- 依赖已经装好：fastify、@fastify/static、execa、tree-kill、tsx、typescript、vitest、@types/node。尽量不新增依赖；确实需要时，用 `npm install -w server <包名>` 安装（`.npmrc` 已配置国内镜像），并在回执里说明
- 为第 8 节**预留扩展点**：引擎渲染提示词时，预留一个 `relay?: { brief(sourceNodeId, targetNodeId, rawText): Promise<string | null> }` 的注入接口。本单里它返回 null，也就是一律用原文。同时预留全局事件总线（`/api/events`），本单只需要推送 `run_summary`

## 3. 建议的目录结构
```
server/
  tsconfig.json  vitest.config.ts
  src/
    index.ts          # 命令行入口：调用 startServer()
    server.ts         # export startServer(opts)（SPEC 第 2 节），供以后的桌面壳调用
    app.ts            # buildApp(deps) 返回 Fastify 实例（方便测试时注入假适配器和临时数据目录）
    store.ts          # data/ 读写；写文件要原子化：先写 tmp 再 rename；显式指定 UTF-8
    validate.ts       # 第 6 节
    engine.ts         # 第 4 节（加中文注释）
    template.ts       # 提示词渲染
    events.ts         # 每个运行一个事件广播器，外加一个全局广播器
    shell.ts          # shell 卡片执行器
    adapters/ types.ts codex.ts antigravity.ts stub.ts registry.ts
  test/ engine.test.ts validate.test.ts template.test.ts api.test.ts adapters.test.ts
```
如果 `web/dist` 存在，就托管它，并让非 `/api` 的路径都回退到 index.html。

## 4. 验收标准
1. `npm run build -w server` 通过，零类型错误
2. `npm test -w server` 全部通过。测试要用**假适配器**，至少覆盖以下场景：
   - a. 线性流程能跑完，运行状态为 `completed`
   - b. 并行：两张卡片依赖同一个上游时同时启动，下游等两者都完成后才启动
   - c. 条件边：pass / fail 走不同分支，没走的分支变成 `skipped`，跳过状态继续向下游传递
   - d. gate 的四种决定：approve；edit_approve（出现 v2，source 为 human_edit，下游拿到的是 v2）；reject（目标卡片及其下游重置，feedback 注入到重新渲染的提示词里）；stop
   - e. loop 边：最多 2 轮，第 3 次触发时进入 `waiting`（loop_exceeded），approve 后 verdict 取反并继续
   - f. agent 卡片设了 `verdict: true` 但没输出 VERDICT 时卡片 `failed`；retry 时换模型的参数能传到适配器
   - g. shell 卡片设了 `confirm` 时先等待；退出码非 0 时卡片是 `done` 且 `verdict = fail`
   - h. 重启恢复：running 状态的卡片变为 `failed`
   - i. 校验：`next` 边成环、start 卡片数量不是 1、loop 边指向下游，都报错
   - j. API：PUT/GET workflow 正常；POST /runs 遇到校验错误返回 400；SSE 连接后先收到 `run` 快照
   - k. 内置模板 `standard-dev-v1.json` 能通过校验（零错误）
   - l. 适配器的 stdout 解析：分别用一段 codex JSONL 样例和一段 agy stream-json 样例做单元测试（样例格式见 SPEC 第 5 节）
3. 用 `npm start -w server` 启动后：
   - `GET http://127.0.0.1:4317/api/health` 返回 ok
   - `GET /api/adapters` 返回 4 项，其中 codex 的模型列表要从本机的 `~/.codex/models_cache.json` 读出来
   - 如果本机已经装好 `agy`，antigravity 应为可用，并带有模型列表
4. **Windows 兼容**：提示词通过 stdin 传入；路径统一用 `path` 模块处理；取消时用 tree-kill 杀整棵进程树；文件读写显式指定 UTF-8
5. 完成后执行 `git add server && git commit -m "feat(server): CGX 后端核心 v1"`（git 身份已经配置好）

## 5. 回执格式（你的最终回复）
```
## 回执
### 改动的文件
### 实现说明（引擎调度思路、适配器关键点、agy 的路径和 models 输出怎么解析）
### 自测结果（build / test 输出摘要、测试用例数）
### 契约变更建议（没有就写"无"）
### 遗留问题 / 已知限制
```
