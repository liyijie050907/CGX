# 续派：派活单 001（接着上次做）

上次你执行 `docs/work-orders/001-backend.md` 到一半时，任务被中途终止了。`server/` 里已经有你写的部分代码（engine、adapters、store、validate、template，以及部分测试），**但还没完成、也没有提交**。

请按以下步骤继续：
1. 先读 `docs/work-orders/001-backend.md`、`docs/SPEC.md`（第 2～7 节）、`shared/src/types.ts`，再检查 `server/` 现有代码，判断哪些已完成、哪些缺失或有问题。可以保留的直接保留，不要无故重写
2. 已知的问题：`npm run build -w server` 报 `Promise.withResolvers` 类型错误（tsconfig 的 lib 需要 ES2024，或者改写这段代码）。另外 `test/api.test.ts` 还不存在
3. 把派活单 001 的全部验收标准做完，第 4 节 a～l 的测试要全部覆盖
4. 自己跑 `npm run build -w server` 和 `npm test -w server`，全部通过后，用 `npm start -w server` 启动服务，验证 `/api/health` 和 `/api/adapters`，验证完关掉
5. 最后执行 `git add server && git commit -m "feat(server): CGX 后端核心 v1"`，然后按派活单第 5 节的格式写回执
