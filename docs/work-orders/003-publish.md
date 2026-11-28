# 派活单 003：README + 发布到 GitHub 公开仓库

**派给**：Codex（GPT）　**派活人**：Claude（主控）

## 1. 写 `README.md`（中文，放在仓库根目录）
需要包含以下内容：
- **一句话介绍**：CGX 是一个本地桌面应用，用画布把 Antigravity（Claude / Gemini 模型）、Codex（GPT）串成固定的协作流程，自动接力，关键节点由人拍板；还有可配置的"传话员"（任意 OpenAI 兼容 API），它只负责传话
- **功能列表**：
  - 卡片画布编排
  - 角色（泳道）绑定应用、模型和思考强度
  - 条件连线和回环（可设最多几轮）
  - 拍板台：通过 / 修改后通过 / 打回 / 终止
  - 实时日志与产出版本
  - 断点续跑
  - 传话员
  - 托盘后台运行
- **前置条件**：
  - Windows 10/11
  - 已安装并登录 Codex（ChatGPT 账号）
  - 已安装 Antigravity CLI `agy`，与 Antigravity 应用共用登录
  - Node 24（仅开发时需要）
- **快速开始**：
  - 下载 Release 里的便携版 exe，或从源码运行：`npm install`、`npm run build`、`npm start`、`npm run desktop:dev`、`npm run desktop:build`
  - 国内网络已在 `.npmrc` 里配置了 npmmirror 镜像
- **使用说明**：
  - 编排模式、运行模式、拍板
  - 内置模板「标准研发流程 v1」的流程图（用 Mermaid，根据 `shared/templates/standard-dev-v1.json` 画）
- **安全提示**：
  - 权限分三档：只读 / 可写 / 完全权限
  - 在本机，Codex 自带的沙箱不可用，所以模板里写代码的卡片默认用"完全权限"
  - 发布类命令执行前一定会停下来确认
  - 传话员的 Key 用 DPAPI 加密，只保存在本机
- **目录结构**：`shared` / `server` / `web` / `desktop` / `docs`
- **协作方式**：契约在 `shared/src/types.ts`，规格在 `docs/SPEC.md`，派活单在 `docs/work-orders/`

## 2. 发布前检查
- 用 `git ls-files` 确认没有提交 `data/`、`release/`、`node_modules/`、任何 `.env` 或密钥文件
- 搜索仓库中是否有疑似 API Key 的字符串，例如 `sk-` 开头的长串。有的话停下来，在回执里报告，**不要推送**

## 3. 发布
- 提交 README：`git add README.md && git commit -m "docs: README"`
- 在 GitHub 账号 `liyijie050907` 下创建**公开**仓库 `CGX` 并推送 main：`gh repo create CGX --public --source . --remote origin --push --description "CGX：本地多 Agent 协作编排画布（Antigravity + Codex + 传话员）"`
- 创建 Release `v0.1.0`，上传 `release/CGX Portable 0.1.0.exe` 和 `release/CGX Setup 0.1.0.exe`，Release 说明用中文简要列出功能和"未做代码签名，Windows 可能会提示风险"：`gh release create v0.1.0 ...`
- 用 `gh repo view liyijie050907/CGX --json url,visibility` 确认结果

## 允许改动的范围
- 只能新建 `README.md`，不改其他文件

## 回执
仓库地址、Release 地址、检查结果、遗留问题。
