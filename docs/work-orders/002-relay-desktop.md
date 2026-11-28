# 派活单 002：传话员后端 + 桌面应用打包

**派给**：Codex（GPT）　**派活人**：Claude（主控）　**前置**：派活单 001 已验收

## 0. 001 验收后需要顺手修的问题
- `agy` 的 init 事件里，`conversation_id` 在**顶层**，形如 `{"event":"init","conversation_id":"…","init":{"model":…}}`。现在代码读的是 `init.conversation_id`，所以 `externalRef` 一直是空的。要兼容两种位置，并补一个测试
- 联调期间 4317 端口被我占用着。你自测时请用 `CGX_PORT=4399`

## A. 传话员后端（server/）

按 `docs/SPEC.md` **第 8 节**和第 3.2 节实现，类型以 `shared/src/types.ts` 为准（`Settings`、`SettingsUpdate`、`RelayProvider`、`RelayMessage`、`RelayIntent`、`RelayChatRequest`、`RelayTestResult`、`GlobalEvent`）。

1. **设置与密钥**
   - `GET/PUT /api/settings`、`POST /api/settings/relay/test`
   - 首次启动时预置三个服务商：DeepSeek、OpenCode Go、自定义
   - Key 在 Windows 下用 DPAPI 加密（PowerShell 子进程，Key 通过 stdin 传入），其他系统按 SPEC 8.1 处理
   - 任何接口都不能返回明文 Key；日志里也不能打印 Key
2. **OpenAI 兼容客户端**
   - 自己用 `fetch` 实现，不引入 SDK：`POST {baseUrl}/chat/completions`、`GET {baseUrl}/models`
   - 超时 60 秒；`baseUrl` 末尾的 `/` 要规范化
3. **听懂我**
   - `POST /api/relay/chat`、`POST /api/relay/intents/:id/confirm`、`POST /api/relay/intents/:id/dismiss`、`GET /api/relay/messages`
   - intent 的校验和执行要复用 001 里引擎和 API 的现有逻辑：start_run、decision、retry、cancel
4. **转述给下游**：实现 001 预留的 `relay.brief()`，按 SPEC 8.4 处理缓存和失败回退
5. **汇报给我**：订阅引擎事件，按 `reportOn` 生成消息并推送全局事件 `relay` / `notify`。传话员不可用时用模板文字
6. **测试**：用本地起的假 OpenAI 兼容服务（Fastify 或 http 模块）做测试，覆盖以下场景：
   - chat 生成 intent → confirm 后真的执行（例如 approve 一个 gate）
   - payload 非法时不生成 intent
   - relayMode 为 relay 时，下游提示词里出现交接说明；服务商报错时回退为原文
   - 设置接口不泄露 Key
   - test 接口能返回模型列表

## B. 桌面应用（新建 desktop/ 工作区）

1. 根目录 `package.json` 的 workspaces 加上 `desktop`，scripts 增加：
   - `desktop:dev`：先构建 web，再用 Electron 打开
   - `desktop:build`：打包出 Windows 可执行文件
   - **只允许改根 package.json 的这两处**
2. `desktop/` 用 Electron + esbuild + electron-builder：
   - 主进程：
     - 单实例锁
     - 调用 `startServer({ port: 4317（被占用时自动换一个空闲端口）, dataDir: <userData>/data, webDist: <打包后的 web/dist> })`
     - 创建 BrowserWindow 加载 `http://127.0.0.1:<port>`，窗口 1440×900，深色背景 `#09090b`，隐藏菜单栏
   - 托盘：图标 + 菜单（打开 CGX / 退出）。关闭窗口时缩到托盘，不退出；后台流程继续跑
   - 用 esbuild 把 server（含 `@cgx/shared`）打包成一个 JS 文件，放进应用资源；`shared/templates` 和 `web/dist` 一起放进 `extraResources`
   - electron-builder：`appId: com.cgx.app`、`productName: CGX`，目标 `nsis` + `portable`，输出到 `release/`（加入 .gitignore）
   - 图标：用 SVG 生成一个简单的 CGX 字标 PNG/ICO（品牌色 `#D97757`，白字），放在 `desktop/build/`
   - 下载 Electron 和打包用的二进制时，设置环境变量 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 和 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`（写进 desktop 的 scripts 里，用 cross-env 或在 .npmrc 之外处理）
3. 注意：从资源管理器双击启动时，PATH 可能不包含 `codex` / `agy`。适配器查找可执行文件时，要额外查看以下默认安装位置：
   - `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe`
   - `%LOCALAPPDATA%\agy\bin\agy.exe`

## 允许改动的范围
- ✅ `server/`、`desktop/`、根 `package.json`（仅限上面说的 workspaces 和 scripts）、`.gitignore`（加上 `release/`）
- ❌ `shared/`、`web/`、`docs/`。需要改契约时写进回执

## 验收标准
1. `npm run build -w server` 和 `npm test -w server` 全部通过，包括 001 原有的测试
2. `npm run desktop:build` 成功，`release/` 里生成 `CGX Setup x.y.z.exe` 和便携版 exe
3. 双击便携版 exe：
   - 窗口能打开，并显示画布界面（内置模板已加载）
   - `/api/health` 正常
   - 关闭窗口后缩到托盘，从托盘可以重新打开
4. 完成后执行 `git add -A server desktop package.json package-lock.json .gitignore && git commit -m "feat: 传话员后端与桌面应用打包"`

## 回执格式
```
## 回执
### 改动的文件
### 实现说明
### 自测结果
### 契约变更建议
### 遗留问题 / 已知限制
```
