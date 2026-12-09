# receipt-ocr 项目长期笔记

## 品牌与定位

- 项目正式命名 **Utiny（优匣）**，含义 U + tiny = Utility + tiny；标语 `Tiny but useful web utilities`。
- 定位：轻量 SaaS 工具站，Vue 3 + Vite + TypeScript + Vue Router（hash 路由），打开即用、无需注册、数据留浏览器。
- 工具清单：JSON 格式化/压缩/校验、代码对比、时间戳转换、配色工具、正则测试、小票 OCR 解析。后续还会继续加工具。
- 当前只有小票 OCR 已上线；其余 5 个在 `src/tools.ts` 标为 `soon`，路由指向占位页。

## 架构约定

- `src/tools.ts` 是工具注册中心（导航 / 首页卡片 / 路由的单一数据源）。新增工具先在这里加元数据；上线时把 status 改 `ready` 并在 `src/router/index.ts` 指向真实视图。
- 外壳布局在 `src/App.vue`（顶栏 + 侧边栏 + RouterView），窄屏侧边栏变横向滚动导航。
- 视图放 `src/views/`，按需加载；OCR 页面是 `ReceiptOcrView.vue`，相关模块在 `src/ocr/`、`src/extract/`、`src/export/`、`src/store/`。
- hash 路由，静态托管无需服务端 rewrite；部署需 COOP/COEP 头以启用多线程 WASM。

## 环境注意事项

- 本机 `pnpm build` 会因 safe-delete 清 dist 超时失败（环境钩子问题，非代码问题）；验证用 `pnpm exec vue-tsc --noEmit && pnpm exec vite build --emptyOutDir=false`。
- `pnpm test` 偶发 EPERM，设置 `TMPDIR` 到工作区内的 `node_modules/.vitest-tmp` 可解决。
- jsDelivr 模型下载极慢（约 9~45 KB/s）且易截断；模型损坏时优先从 `dist/models/ppocrv5/` 恢复，不要盲目重下。`scripts/fetch-models.mjs` 按字节数校验。
