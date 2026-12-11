# receipt-ocr 项目长期笔记

## 品牌与定位

- 项目正式命名 **Utiny（优匣）**，含义 U + tiny = Utility + tiny；标语 `Tiny but useful web utilities`。
- 定位：轻量 SaaS 工具站，Vue 3 + Vite + TypeScript + Vue Router（hash 路由），打开即用、无需注册、数据留浏览器。
- 工具清单：JSON 格式化/压缩/校验、代码对比、时间戳转换、配色工具、正则测试、小票 OCR 解析。后续还会继续加工具。
- 已上线：JSON 工具、代码对比、时间戳转换、配色工具、正则测试、小票 OCR、文本翻译，七个工具全部可用。
- 文本翻译（`/translate`）是零依赖模块 `src/translate/` + `views/TranslateView.vue`：免费公共接口竞速 + 自带密钥大模型双引擎；改语言/检测语义动 `languages.ts`，改引擎契约动 `types.ts` 与 `providers/index.ts`，改提示词动 `providers/llm.ts`。密钥只存 localStorage，不经过本站服务器。

## 架构约定

- `src/tools.ts` 是工具注册中心（导航 / 首页卡片 / 路由的单一数据源）。新增工具先在这里加元数据；上线时把 status 改 `ready` 并在 `src/router/index.ts` 指向真实视图。
- 外壳布局在 `src/App.vue`（顶栏 + 侧边栏 + RouterView），窄屏侧边栏变横向滚动导航。
- 视图放 `src/views/`，按需加载；OCR 页面是 `ReceiptOcrView.vue`，相关模块在 `src/ocr/`、`src/extract/`、`src/schema/`、`src/export/`、`src/store/`。
- 代码对比是零依赖模块 `src/diff/`（Myers + 逐词 + 语法着色 + patch）+ `views/DiffView.vue`；改 diff 契约先动 `types.ts` 再到 `compute.ts`。
- 时间戳工具是零依赖模块 `src/time/` + `views/TimestampView.vue`：`units.ts`（BigInt 纳秒、十进制无损换算、位数识别）、`timezone.ts`（Intl + wallTimeToUtc 不动点迭代，是「指定 IANA 时区的日期 → UTC」正确的关键）、`format.ts`（dayjs 风格 token / 日历信息）、`parse.ts`（多格式日期解析）、`convert.ts`（结果组装 / 批量 / 日期计算）、`snippets.ts`（速查）。改时间语义优先动 `timezone.ts` 与 `units.ts`；UI 高频刷新用秒级时钟，别把 Intl 格式化挂在 100ms 时钟上。
- 配色工具是零依赖模块 `src/color/` + `views/ColorView.vue`：`convert.ts`（所有色彩空间互转与格式化）、`parse.ts`（宽松输入解析）、`harmony.ts`（色轮方案/随机配色）、`scale.ts`（11 级色阶与多种导出）、`contrast.ts`（WCAG 2.1）、`gradient.ts`（渐变 CSS）。改色彩语义优先动 `convert.ts`；注意中等亮度背景的对比度上限受黑白极值限制。
- 正则测试是零依赖模块 `src/regex/` + `views/RegexView.vue`：`engine.ts`（匹配/替换/分段/错误映射，改语义先动这里）、`explain.ts`（中文解析）、`flags.ts`、`presets.ts`、`cheatsheet.ts`、`runner.ts` + `regex.worker.ts`（Worker + 1.5s 超时，防灾难性回溯）。未写 g 时匹配列表自动补 g，但替换仍尊重原标志；只有 d 标志能拿到捕获组位置。
- hash 路由，静态托管无需服务端 rewrite；部署需 COOP/COEP 头以启用多线程 WASM。

## 视觉设计系统（2026-12-10 全站改版，最终为玻璃+新拟态）

- 全站**浅色玻璃磨砂 + 新拟态**风格。token 单一数据源在 `src/App.vue` 的 `:root`。改配色先动这两处。
- 字体：**阿里巴巴普惠体 2.0** 本地托管在 `public/fonts/`（Thin/Light 两个 woff2，各 4MB），`@font-face` 定义在 `App.vue` 顶部，family `'Alibaba PuHuiTi 2.0'`（200/300）；正文/标题走它，`--font-mono`（IBM Plex Mono）独立不动。Google Fonts 仍引 Space Grotesk（英文标题）/ Inter / IBM Plex Mono。普惠体无现成 CDN，来源是 npm `@fontpkg/alibaba-puhuiti-2-0@0.0.0` 的 TTF 用 fontTools 转 woff2；要加真实中文粗体从同包转 Regular/Medium。
- 正文样式一律用 `var(--font-body)` / `var(--font-display)` / `var(--font-mono)`，不要在视图里硬编码 `system-ui / PingFang SC` 字体栈。
- 玻璃做容器、新拟态只做按钮/控件，两者分层不叠加：`--glass` 半透明白 + blur，`--raised/--pressed` 双向阴影，深青玉 `--signal #2c7a7b`，底 `--bg #e6ecf3` + 两枚极淡光斑。
- 保留 `--line/--accent/--ink/--muted/--page` 旧变量别名；`--surface/-2/-3` 与 `--border` 指向玻璃变量。`--on-signal` 是强调色底专用白字，换肤时务必检查「accent 背景 + text 文字」是否变成深压深。
- 工具内部语义色不要动：DiffView 语法高亮须用深色版本适配浅色代码底；TimestampView 深紫时钟表盘上须用浅色字，两者规则相反。

## OCR v2 结构化架构（2026-12-09 重大重构）

- **核心认知**：模板差异冲击的是「结构化抽取层」，不是 OCR 引擎。PP-OCR 保留，不要为换模板去换模型。
- 采用绞杀者模式：v1（`src/extract/extract.ts` + `rules.ts` + 13 个测试）原样保留作回退；新主路径在 `src/extract/v2/`，UI 已切过去。
- **对外唯一契约** `src/schema/v2.ts`（Zod 运行时校验 + 版本化）：category 含 service、line_items(goods|service)、adjustments(有符号)、totals、payments、extras、quality(overall/engine/needs_review)、每字段 confidence+source_bbox。`applyEdits.ts` 把人工校对合并回同一契约。
- 分层：`slots.ts`（语义同义词表，**新商户优先只改这里**）→ `layout.ts`（保留 Cell bbox、列聚类、倾斜补偿护栏、区块切分）→ `anchors.ts`（一行多锚点按位置切段）→ `validate.ts`（`original + Σadjustments = payable = paid` 勾稽、needs_review 路由）→ `pipeline.ts`。
- `legacy.ts` 把 v2 映射回旧编辑态，复用校对 UI 与 CSV；v2 稳定后删除 v1  trio。
- **P3 插拔点已留未接**：`extractReceiptV2Async(lines, fallback?)` + `FallbackExtractor`，只传 OCR 文本不传原图，命中 needs_review 才触发，engine 标 vlm。用户已拍板「混合可插拔」。
- P2 预处理（`ocr/preprocess.ts`）：透视矫正（单应变换 + 护栏）、反光抑制（过曝>2% 才动）、自适应空白行分块。矫正后 `source_bbox` 基于矫正坐标系，将来实现点图定位需反变换。
- 验证基线：`test/fixtures/receipts.ts` 是三张真实票面（% Arabica / ILDG / ZORBA）构造的带 bbox 夹具；三张均 needs_review=false、勾稽全平。OCR 相关测试 61 项，全站全量 146 项。

## 环境注意事项

- 本机 `pnpm build` 会因 safe-delete 清 dist 超时失败（环境钩子问题，非代码问题）；验证用 `pnpm exec vue-tsc --noEmit && pnpm exec vite build --emptyOutDir=false`。
- `pnpm test` 偶发 EPERM（写 `%LOCALAPPDATA%/Temp`），Windows 上要**同时**设 `TEMP` / `TMP` / `TMPDIR` 到工作区内的 `node_modules/.vitest-tmp`（只设 TMPDIR 不够）；必要时加 `--no-file-parallelism`。
- jsDelivr 模型下载极慢（约 9~45 KB/s）且易截断；模型损坏时优先从 `dist/models/ppocrv5/` 恢复，不要盲目重下。`scripts/fetch-models.mjs` 按字节数校验。
- Git 双远端：`origin` fetch = Gitee，`github` fetch = GitHub；`origin` 配了两个 pushurl（Gitee + GitHub），所以 `git push origin main` 一次推两端，`git fetch --all` 一次拉两端。GitHub 走本地代理，偶发 CONNECT 502 重试即可，直连不通。
- **用户偏好**：每次跑完（推送 / 同步 / 验证后）主动给出 Gitee 与 GitHub 两端的结果对照（各自 main 的 commit、是否一致），不要等用户追问。
