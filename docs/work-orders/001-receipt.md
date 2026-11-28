## 回执

派活单 001 已完成，已提交至 `main`：`cf64138`（`feat(server): CGX 后端核心 v1`）。**构建零类型错误，34 个测试全部通过，验收项 a～l 均已覆盖。** 服务已关闭，已确认 4317 端口释放。

### 改动的文件

本次提交仅包含 `server/` 下的 24 个文件。续作保留了已有引擎、存储、校验、提示词渲染和 API 实现，主要补齐三处：

- `server/tsconfig.json` 增加 ES2024 类型库，解决 `Promise.withResolvers` 的三处编译错误。
- `server/test/api.test.ts` 新增流程保存与读回、无效流程启动返回 400、真实 SSE 连接首帧和后续状态推送测试。
- `server/src/adapters/antigravity.ts`、`server/src/process.ts` 和 `server/test/adapters.test.ts` 补齐 `agy` 探测、模型列表解析及思考强度参数测试。

### 实现说明

- **引擎调度**按 `next` 入边判断就绪。上游全部结束后，有激活边的卡片进入并发队列，其余标为 `skipped`。回环优先于向下流转，打回后保留历史产出，并把反馈注入下一轮提示词。状态先写入检查点，再广播 SSE。
- **适配器**通过 stdin 传入提示词，支持超时和 Windows 进程树取消。Codex 从 JSONL 读取线程 ID，从 `-o` 文件读取最终产出。
- **Antigravity** 最终实测路径为 `C:\Users\Administrator\AppData\Local\agy\bin\agy.exe`，版本 `1.5.19`。按制表符从 `agy models` 的 stdout 拆出模型 ID 和显示名。已对齐更新后的 SPEC 第 5.2 节：模型列表省略 `efforts`，模型名带强度后缀时省略 `--effort`。

### 自测结果

| 验收项 | 实测结果 |
|---|---|
| `npm run build -w server` | 退出码 0，零类型错误 |
| `npm test -w server` | 5 个测试文件、34 个用例全部通过，含内置模板零错误校验和 Windows 父子进程取消 |
| `npm start -w server` | 成功监听 `127.0.0.1:4317` |
| `GET /api/health` | HTTP 200，返回 `{"ok":true,"version":"0.1.0"}` |
| `GET /api/adapters` | HTTP 200，返回 4 项。Codex 的 10 个模型与本机缓存逐项一致，Antigravity 的 27 个模型与 CLI 输出逐项一致。两个预留适配器均返回不可用 |

### 契约变更建议

无。

### 遗留问题 / 已知限制

本单验收项已全部通过。模型任务执行按派活单使用假适配器验证；真实 CLI 验证覆盖版本探测和模型枚举，未发起模型推理请求。