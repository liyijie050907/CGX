# CGX

CGX 是一个 Windows 本地桌面应用，用画布将 Antigravity（Claude / Gemini）和 Codex（GPT）编排成固定的协作流程，让 Agent 自动接力、人在关键节点拍板，并可接入任意 OpenAI 兼容 API 作为只负责传话的「传话员」。

## 功能

- **卡片画布** — 拖放 Agent、拍板和命令卡片，连成可重复运行的流程。
- **角色泳道** — 为角色绑定应用、模型和思考强度，Agent 卡片沿用所属角色的配置。
- **条件与回环** — 根据通过、失败或人工批准等结果选择后续路径，可为每条回环设置最多重做几轮。
- **拍板台** — 支持通过、修改后通过、填写意见打回或终止运行。
- **实时日志与产出版本** — 查看卡片执行日志和各轮产出，回看审查和返工过程。
- **断点续跑** — 保留运行记录，重启后可从已保存的进度继续。中断的卡片可手动重试。
- **传话员** — 配置 OpenAI 兼容接口后，可查询进度、接收汇报或把意见转给流程。
- **托盘后台运行** — 关闭窗口后，桌面版留在系统托盘，可从托盘重新打开或退出。

## 前置条件

- Windows 10 或 11。
- 安装 Codex，并使用 ChatGPT 账号登录，确保终端可以调用 `codex`。
- 安装 Antigravity CLI `agy`，确保终端可以调用它。CLI 与 Antigravity 应用共用登录。
- 从源码开发或构建时需要 Node.js 24。Release 中的 EXE 可直接运行。

## 快速开始

### 下载桌面版

从 [GitHub Releases](https://github.com/liyijie050907/CGX/releases/latest) 下载 `CGX Portable 0.1.0.exe`，双击即可打开。也可下载 `CGX Setup 0.1.0.exe` 安装。

### 从源码运行

进入仓库根目录，在 PowerShell 中执行：

```powershell
npm install
npm run build
npm start
```

默认在浏览器访问 `http://127.0.0.1:4317`。仓库的 [`.npmrc`](.npmrc) 已为国内网络配置 npmmirror 镜像。

启动 Electron 桌面开发版或构建 Windows 安装产物：

```powershell
npm run desktop:dev
npm run desktop:build
```

第一条命令启动桌面窗口。第二条命令把安装版和便携版输出到 `release/`。

## 使用说明

1. **编排模式** — 选择内置模板或新建流程，填写工作区（目标项目的本地目录）。设置角色的应用、模型、思考强度，以及卡片的提示词或命令。连接卡片并设置分支条件及回环上限，保存流程。
2. **运行模式** — 输入本次需求并启动流程。点击卡片查看进度、日志和产出版本，也可打开历史运行记录。
3. **拍板** — 流程到达拍板卡片时会暂停。审阅关联卡片产出后，可以通过、编辑可修改的产出后通过、填写原因并选择打回目标，或终止本次运行。启用「执行前确认」的命令也会暂停并展示待执行命令。

### 内置模板「标准研发流程 v1」

主控负责理解需求、综合方案、设计和验收，方案官独立提供第二份方案并审查交互，Codex 负责前后端实现和代码审查。下图根据 [模板文件](shared/templates/standard-dev-v1.json) 绘制，打回路径标注的是拍板卡片的默认目标。

```mermaid
flowchart TD
    start["说出需求"] --> understand["理解需求"]
    understand --> planA["主控出方案 A"]
    understand --> planB["方案官独立出方案 B"]
    planA --> merge["逐条对比、合成一份"]
    planB --> merge
    merge --> gate1{"方案拍板"}
    gate1 -->|通过或修改后通过| design["出设计稿"]
    gate1 -.->|默认打回| merge
    design --> ux["审交互和文案"]
    ux --> revise["取舍、改稿"]
    revise --> spec["定接口和验收标准（派活单）"]
    spec --> backend["Codex 写后端"]
    backend --> frontend["Codex 写前端、联调、跑测试"]
    frontend --> diff["导出改动"]
    diff --> check{"主控对照验收"}
    check -->|失败，最多回环 2 轮| frontend
    check -->|通过| pr["开合并请求"]
    pr -->|成功| review{"Codex 审查"}
    review -->|失败，最多回环 2 轮| frontend
    review -->|通过| ci["自动检查"]
    ci -->|通过| gate2{"发布前确认"}
    gate2 -.->|默认打回| frontend
    gate2 -->|通过| mergepr["合并"]
    mergepr -->|成功| deploy["确认命令后发布"]
    deploy -->|成功| verify["核实线上"]
```

模板的「发布」卡片预置了占位命令。使用前应填入项目实际的发布命令，并保留执行前确认。

## 安全提示

- Agent 卡片的权限分为**只读、可写、完全权限**三档。完全权限允许 Agent 以当前用户权限执行操作。
- 在本项目开发机上，Codex 自带的 Windows 沙箱不可用，因此内置模板的 Codex 写代码卡片默认使用「完全权限」。
- 发布类命令执行前必须停下来确认。内置模板合并前有「发布前确认」拍板，发布卡片也已开启「执行前确认」。自行编排时，给每张发布命令卡片开启这项设置。
- 传话员的 API Key 使用 Windows DPAPI 按当前用户加密，密钥配置只保存在本机。请求配置的服务商时才使用该 Key 认证。

## 目录结构

| 目录 | 内容 |
| --- | --- |
| [`shared/`](shared/) | 共享类型与内置流程模板 |
| [`server/`](server/) | 本地 API、运行引擎、Agent 适配器与传话员 |
| [`web/`](web/) | 卡片画布、运行界面与拍板台 |
| [`desktop/`](desktop/) | Electron 桌面入口、托盘与打包脚本 |
| [`docs/`](docs/) | 项目规格和协作派活单 |

## 协作方式

接口与数据类型以 [`shared/src/types.ts`](shared/src/types.ts) 为准。产品和实现规格见 [`docs/SPEC.md`](docs/SPEC.md)，任务范围、验收标准与回执见 [`docs/work-orders/`](docs/work-orders/)。
