# Utiny（优匣）

**Tiny but useful web utilities.** 一组轻量网页工具：JSON、代码对比、时间戳、配色、正则、小票 OCR。打开即用，无需注册，数据留在浏览器里。

- 命名：U + tiny = Utility + tiny；中文名「优匣」
- 已上线：小票 OCR 解析（多商户模板，输出统一结构化 JSON）
- 规划中：JSON 工具、代码对比、时间戳转换、配色工具、正则测试
- 技术栈：Vue 3 + Vite + TypeScript + Vue Router（hash 路由）+ Zod
- 小票 OCR：默认纯浏览器端，PP-OCR ONNX + onnxruntime-web（WASM），推理封装用 `@ocr-web/core`；可选**本机** PP-OCRv6 medium 服务端（见下文）；抽取走「布局重建 → 语义槽位 → 勾稽校验 → v2 契约」。**模板差异由同义词槽位表吸收，不按商户写解析器**

## 目录

```
src/
├─ ocr/
│  ├─ preprocess.ts   # EXIF、上采样、透视矫正、反光抑制、自适应分块
│  ├─ worker.ts       # 模型加载 + 分块推理 + 坐标拼回
│  ├─ models.ts       # 模型文件名与可配置根目录
│  ├─ progress.ts     # 聚合引擎的分文件下载进度并节流
│  └─ client.ts       # 主线程封装：懒加载 Worker、进度、错误
├─ schema/
│  ├─ v2.ts           # 对外唯一输出契约（Zod 运行时校验、版本化）
│  └─ applyEdits.ts   # 人工校对结果合并回 v2 契约
├─ extract/
│  ├─ v2/
│  │  ├─ slots.ts     # 语义槽位同义词表（新商户优先只改这里）
│  │  ├─ layout.ts    # 行重组 + 倾斜补偿 + 列聚类 + 区块切分
│  │  ├─ anchors.ts   # 金额锚点按位置切段扫描
│  │  ├─ validate.ts  # 有符号调整项勾稽 + 置信度路由
│  │  ├─ pipeline.ts  # 主流程（同步 + 可选 LLM 兜底异步入口）
│  │  └─ legacy.ts    # v2 → v1 编辑态适配层
│  ├─ normalize.ts    # 全角转半角、OCR 混淆字符纠正、金额解析
│  ├─ extract.ts      # [legacy] v1 规则管线，保留作回退
│  ├─ rules.ts        # [legacy] 餐饮/超市规则集
│  ├─ validate.ts     # 导出前校验（允许负调整项）
│  └─ types.ts
├─ export/csv.ts      # CSV / JSON 导出（UTF-8 BOM + 字段转义）
├─ store/templates.ts # 商户模板记忆（IndexedDB）
├─ App.vue            # 外壳布局：顶栏 + 侧边栏 + RouterView
├─ main.ts            # 挂载 Vue + Router
├─ tools.ts           # 工具注册中心：导航 / 首页卡片 / 路由的单一数据源
├─ router/index.ts    # hash 路由表
└─ views/
│  ├─ HomeView.vue       # 工具箱首页
│  ├─ PlaceholderView.vue # 规划中工具的占位页
│  └─ ReceiptOcrView.vue # 小票 OCR：上传、识别、校对、导出
scripts/fetch-models.mjs  # 下载模型到 public/models/ppocrv5/
scripts/deploy-frontend.ps1 # 一键部署前端到 Trae 托管平台（见下文「一键部署」）
test/
├─ v2.spec.ts          # 三张真实小票回归 + 模板无关 + 兜底路由 + 校对合并
├─ preprocess.spec.ts  # 透视矫正 / 反光抑制的护栏与几何正确性
├─ fixtures/receipts.ts # 三张真实票面构造的带 bbox OCR 行夹具
├─ extract.spec.ts     # [legacy] v1 规则管线单测
├─ progress.spec.ts    # 模型下载进度聚合与节流单测
└─ export.spec.ts      # CSV / 校验 / 模板 / 日期 / 模型路径单测
```

## 页面布局与路由

外壳是「顶栏 + 侧边栏 + 内容区」：顶栏放 Utiny 品牌与标语，侧边栏按场景分组，内容区承载当前工具；窄屏下侧边栏变为横向滚动导航。

| 路由 | 页面 | 状态 |
| --- | --- | --- |
| `#/` | 工具箱首页（工具卡片、概览） | 可用 |
| `#/receipt-ocr` | 小票 OCR 解析 | 可用 |
| `#/json` | JSON 格式化 / 压缩 / 校验 | 规划中 |
| `#/diff` | 代码对比 | 规划中 |
| `#/timestamp` | 时间戳转换 | 规划中 |
| `#/color` | 配色工具 | 规划中 |
| `#/regex` | 正则测试（实时高亮 / 分组 / 替换 / 解析 / 速查） | 可用 |

- 使用 hash 路由，纯静态托管不需要配置服务端 rewrite。
- 新增工具：在 `src/tools.ts` 加一条元数据（分组、路径、状态、功能点），侧边栏、首页卡片和规划中占位页会自动生成。工具上线时把 `status` 改为 `ready`，并在 `src/router/index.ts` 里把该路径指向真正的视图组件。
- 视图组件按需加载，小票 OCR 的模型与 WASM 只在打开该工具时才下载；从其他工具页切走时 OCR Worker 会随之销毁。

## 快速开始

```bash
pnpm install
pnpm setup:models   # 首次克隆必做：下载 21MB 模型到 public/models/ppocrv5/
pnpm dev            # Vite 开发服务器已带 COOP/COEP 头
pnpm test           # 单测
```

### 可选：本机 medium OCR 服务（默认不启用）

默认 `VITE_OCR_PROVIDER=local`，图片只在浏览器里处理，不启动服务端也能用。
需要更强识别时，切到页面顶部的「服务端 medium」，按 `server/README.md` 启动本机服务：

```bash
python -m pip install -r server/requirements.txt
python -m uvicorn app:app --app-dir server --host 127.0.0.1 --port 8000
curl http://127.0.0.1:8000/health
```

也可复制 `.env.example` 为 `.env.local` 并设 `VITE_OCR_PROVIDER=remote`、
`VITE_OCR_ENDPOINT=http://127.0.0.1:8000`。服务端不可用时前端会**显式提示「已回退到本地识别」**
并把 `quality.engine` 标回 `local`，不会拿本地结果冒充 medium。**隐私**：服务端只监听 `127.0.0.1`，
图片仅在本机回环传输，不发往公网；首次识别会自动下载约 130MB 官方 ONNX 模型到
`~/.paddlex/official_models/`。服务端只返回 `OcrLine[]`，语义抽取仍在浏览器里走同一条 v2 管线。

## 模型与分发

`.onnx` 权重（20MB+）**不进 Git**（`.gitignore` 已排除），首次克隆执行 `pnpm setup:models`。脚本从 jsDelivr 的 `bent2685/ocr-web@v0.1.1/models` 下载，按项目约定的文件名落盘，并按字节数校验：

| 落盘文件 | 大小 | CDN 源文件 | 说明 |
| --- | --- | --- | --- |
| `det.onnx` | 4,819,576 B | `ppocrv5_det.onnx` | 文本检测，输入 `[N,3,H,W]` 动态尺寸 |
| `rec.onnx` | 16,557,276 B | `ppocrv5_rec.onnx` | 文本识别，输入 `[N,3,32,W]`，输出 18385 类 |
| `dict.txt` | 74,012 B | `ppocrv5_dict.txt` | 18383 行字典，末尾一个空格字符 |

来源 Apache-2.0（继承自 PaddleOCR），可商用。已用 `onnx.load()` 校验：两个模型都能正常解析，IR 版本 9、opset 14，输入输出维度与 PP-OCRv5 规格一致。

**部署有两种选择：**

1. **自托管（默认）**：构建前跑 `pnpm setup:models`，模型随 `dist` 一起发布（约 21MB）。
2. **外部 CDN / 对象存储**：把同名的 `det.onnx`、`rec.onnx`、`dict.txt` 上传到带 CORS 头的静态地址，构建时设置

   ```bash
   VITE_MODEL_BASE_URL=https://your-cdn.example.com/models pnpm build
   ```

   此时 `public/` 不再复制进产物，又省 21MB。地址指向"目录"，不含文件名；COEP `require-corp` 下跨源资源需要返回 `Access-Control-Allow-Origin`。模型缺失时界面会提示先跑 `pnpm setup:models` 或配置该变量。

**构建体积**：`vite.config.ts` 只复制 onnxruntime-web 1.31 运行时真正加载的 `ort-wasm-simd-threaded.jsep.mjs/.wasm` 一对文件（约 29MB），并通过条件导出走非 bundle 入口，避免 Vite 再静态产出一份重复 wasm。默认构建产物约 50MB（模型 21MB + ORT 29MB），旧配置曾达 154MB。`package.json` 里直接依赖声明为 `^1.25.0`，与 `@ocr-web/core` 的 peer 要求一致（lock 解析 1.31.1），`pnpm install` 不再报 peer 版本冲突。

## 抽取管线（v2）

先分清两个正交问题，否则会花冤枉钱去换模型：

| | 问题 | 与商家模板的关系 | 解法 |
| --- | --- | --- | --- |
| 识别层 | 图上有没有把字读出来（倾斜、反光、小字漏检） | 完全无关 | 预处理增强（P2） |
| 结构化层 | 读出来的字怎么变成稳定 JSON（标签千变万化） | **模板差异全在这里** | v2 槽位管线 |

所以 **PP-OCR 引擎不换**。要换的是「按商户写正则」：v1 的 `rules.ts` 明写「刻意不做通用化」，来一家新商户就加一条规则，长尾无解。

### 分层

```
图片 → L0 图像矫正/去反光 → L1 OCR（文本 + bbox，模板无关）
     → L2 布局重建（行重组 + 倾斜补偿 + 列聚类 + 区块切分）
     → L3 语义槽位（「实际金额/实付/消费」都映射到 totals.paid）
     → L4 置信度路由（高置信直出 / 低置信转可选 LLM 兜底）
     → L5 统一 v2 Schema（Zod 运行时校验）
     → L6 人工校对 → 反哺模板与样本
```

- **L2 列聚类**：不再假设「金额在行尾」。保留每个文本框的 bbox，用票面表头词推断列语义，所以「商品·单价·数量·总价」和「标准价·数量·折扣·金额」走同一套逻辑。倾斜照片用稳健斜率估计补偿，且只在确认倾斜时启用（skew=0 时与 v1 行为一致，不引入回归）。
- **L3 同义词槽位**：`实际金额|实付|实收|消费|买单金额` → `totals.paid`；`单号|订单号|消费单号|取餐号|流水号` → `order_no`；`时间|下单时间|消费日期|打印时间` → `transaction_at`。**新商户只要别名命中就能出结构，零代码接入**。
- **一行多锚点**：按锚点在行内的位置切段各取各的金额，`服务费 5.00 餐位费 4.00 合计 83.00` 能逐个拆开。
- **两行式明细**：服务业小票常把「洗吹 服务:Laffey」与「157 x1 原价」拆成两行，管线跨行合并；金额列为空时用 `单价 × 数量` 推导。

### 统一输出契约

`src/schema/v2.ts` 是**对外唯一**的输出形状，内部走本地规则还是 LLM 兜底都不影响下游：

```ts
{
  schema_version: "2.0",
  category: "fnb" | "service" | "retail" | "unknown",
  merchant:       Field<string>,   // Field = { value, confidence, source, source_bbox }
  order_no:       Field<string>,
  transaction_at: Field<string>,   // 票面本地时间，不带伪造的时区偏移
  line_items:  [{ type: "goods"|"service", name, spec?, unit_price?, qty?, amount, confidence, source_bbox }],
  adjustments:[{ type: "discount"|"coupon"|"charge"|"tax"|..., label, amount /* 有符号 */ }],
  totals:      { original?, payable?, paid?, change? },
  payments:    [{ method: "wechat"|"balance"|"groupbuy"|..., label, amount }],
  extras:      { member_no?, people?, cashier?, address?, phone?, ... },
  quality:     { overall, engine: "local"|"vlm", needs_review, warnings[], field_scores },
  raw_rows:    string[]
}
```

`adjustments[]`（有符号）+ `payments[]` + `extras`（不认识但不丢弃）是把三套金额逻辑统一表达的关键。**稳定 ≠ 每次都识别对，而是形状永远一致、不确定处被明确标记、可人工闭环**。

### 勾稽校验

一条等式覆盖所有票：`original + Σadjustments = payable = paid`，另校验 `Σ明细 ≈ original`、`Σ支付 = paid`。不平就降置信、给 warning、把 `needs_review` 置 true，绝不假装识别正确。v1 把负金额判为 error，v2 起折扣/优惠券以负数合法参与计算。

### 三张真实小票的验证

| 小票 | 业态 | 明细 | 调整项 | 勾稽 | 支付 |
| --- | --- | --- | --- | --- | --- |
| % Arabica | fnb | 咖啡拿铁 47×3=141（规格 大/热/燕麦奶） | 折扣 −15 | 141−15=126 | 微信 126 |
| ILDG | fnb | 三球杯装 65×1=65 | 优惠券 −5 | 65−5=60 | 余额支付 60 |
| ZORBA | **service** | 洗吹服务 157×1=157（两行式） | 无 | 157=157 | 团购 157 |

三张票走同一套管线，`needs_review` 均为 false、无 warning。`test/v2.spec.ts` 把它们锁成回归用例，另有「换一套票面标签仍落到同一槽位」的模板无关性测试。

### 与 v1 的关系（绞杀者模式）

`src/extract/extract.ts` / `rules.ts` 及其 13 个测试**原样保留**作为回退路径，UI 已切到 v2；`v2/legacy.ts` 把 v2 映射回旧编辑态，复用成熟的校对界面与 CSV。等 v2 稳定后可整体删除 v1。`extractReceiptV2Async()` 已预留 P3 的 LLM 兜底入口，只传 OCR 文本、不传原图。

附加费金额只在「附加费名之后、下一个附加费名 / 合计等词之前」这一段里取**第一个**两位小数。OCR 常把「餐位费 4.00 合计 78.00」拼成一行，若按整行取最后一个金额就会错拿票面合计；同一行多个附加费也能分别取到各自金额。

## 校对、导出与模板记忆

**识别结果展示**：结果区只显示用户关心的 6 个字段——**商场、店铺、日期、时间、流水号、金额**，且都可手工修正。字段值来自展示层只读投影（`schema/projection.ts`）：商场不是独立识别字段，而是启发式地从 `extras.address`（店名兜底）里提取（如「前滩太古里」），提取不到留空手填；日期 / 时间由 `transaction_at` 拆开；金额优先取实付，其次应付、原价。底层 v2 契约与 KIE 链路不变，完整结构化输出（明细、调整项、置信度、来源坐标等）仍通过下方导出带走。

**导出**：
- `导出 CSV`：一行一个商品/调整项，票据级字段每行重复，可直接丢进 Excel 做透视。带 UTF-8 BOM，Windows Excel 中文不乱码；含逗号、引号、换行的字段按 CSV 规范转义。
- `导出 JSON` / `复制 JSON`：**输出的是校对后的完整 v2 契约**（`applyEdits()` 合并人工修正，保留 confidence / source_bbox / quality，把 `needs_review` 置 false），不是扁平文本。下游系统只认这一份 Schema。

**模板记忆**（`store/templates.ts`）：识别结果区按 6 字段极简展示后，手动「记住这个商户」入口已从结果区移除，但自动套用逻辑仍在——若历史上已存过该商户模板，且本次商户名置信度低于 0.7，会自动套用上次人工确认过的名字，累加命中次数 `hits` 并提示「已套用模板（第 N 次）」。归一化规则见下。

归一化规则：全角转半角、去掉括号和标点字符本身、去空格、转大写。所以「永辉超市（中关村店）」和「永辉超市 中关村店」命中同一条，但「中关村店」和「五道口店」不会混成一条。

模板只存版式信息（商户全名、附加费名称、合计锚点），**不存金额和日期**——那些每次都变，存了反而误导。

## 准确率预期（v1 基线；v2 见「三张真实小票的验证」）

| 字段 | 预期 | 说明 |
| --- | --- | --- |
| 日期 | 90%+ | 格式固定，最稳 |
| 合计金额 | 80-90% | 有锚点 + 交叉校验兜底 |
| 单号 | 70-85% | 取决于是否印"单号"字样 |
| 商户名 | 60-75% | 靠位置和黑名单猜，最不稳定 |
| 明细行 | 50-70% | 版式差异大，只做辅助展示 |

低于 0.7 的字段 UI 会标"置信度低"，必须保留人工校对入口——这不是补丁，是产品的一部分。上表是 v1 单品类管线的经验值；v2 不再给"整体准确率"这种含糊数字，而是逐字段输出 `confidence` + `quality.overall` + `needs_review`，让下游自己按风险阈值决定要不要人工复核。

## 已知限制

- 首次识别要下约 50MB（模型 21MB + ORT WASM 29MB），第二次起走 HTTP 缓存。下载阶段接 `@ocr-web/core` 的 `onProgress`，把 detection / recognition 两个并行文件的字节数合并成百分比进度条；两个模型下完后切到「初始化推理引擎」——ORT WASM 加载与 session 初始化没有进度回调，这一段只能定性提示。构建只保留运行时需要的 1 对 wasm/mjs，不再复制 26 个 ort 文件
- 多线程依赖 `SharedArrayBuffer`，需要 COOP/COEP 响应头。静态托管配不了头就只能单线程，速度慢 2-3 倍
- 长条小票按 2200px 切块、重叠 120px，切点会优先落在文字行之间的空白带；重叠区重复识别的行按位置重合 + 文本相似度去重
- 透视矫正会改变画布尺寸，`source_bbox` 基于**矫正后坐标系**。将来做「点原图定位字段」需要把 bbox 反变换回原图，当前尚未实现
- 纯本地同义词表能覆盖主流模板，但语义级歧义（「团购」是支付还是优惠、「洗吹 服务」算不算明细）只有语言模型能判；P3 的 LLM 兜底接口已留好但尚未接入
- v1/v2 并存是绞杀者模式的过渡状态，短期有重复代码；v2 稳定后删除 `extract.ts` / `rules.ts` / `v2/legacy.ts`
- 手写体、盖章遮挡、严重褶皱的照片基本无解，别在文案里承诺
- `@ocr-web/core` 的 `recognize()` 参数以包内类型定义为准，升级版本时核对一遍

## 下一步

1. **P3 接入 LLM 兜底**：`extractReceiptV2Async()` + `FallbackExtractor` 已就位，低置信时只把 OCR 文本（几 KB，非原图）送云端做约束 JSON 抽取，把 `quality.engine` 标为 `vlm`；校对结果反哺 few-shot 样本
2. 依次实现 JSON / 代码对比 / 时间戳 / 配色 / 正则五个工具，把占位页替换为真实功能
3. 校对 UI 打磨：点选原图定位字段（需 bbox 反变换）、低置信度高亮跳转
4. 商户模板升级：除商户全名外，记录命中的槽位别名与字段映射，让"越用越准"从名字扩展到版式
5. 模板管理与命中统计可视化、记账软件导出、批量上传（并发控制在 2）

## 部署

Cloudflare Pages / Vercel 均可（纯静态）。构建前先 `pnpm setup:models`，或设置 `VITE_MODEL_BASE_URL` 走外部模型 CDN。务必配置：

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

不开也能跑，只是单线程。若模型放在外部 CDN，该 CDN 必须返回 `Access-Control-Allow-Origin`，否则 COEP 会拦截跨源请求。

### 一键部署（Trae 托管）

[scripts/deploy-frontend.ps1](scripts/deploy-frontend.ps1) 固化了「拉最新代码 → `pnpm build` → 准备源目录 → 调 `trae-deploy` CLI 创建部署 → 等待终态」整条链路，避免手工分步导致"部署旧快照"。

```powershell
# 常规：拉 origin/main → build → 上传 → 等待到终态（约 1~3 分钟）
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-frontend.ps1

# 本地有未提交改动、不想 pull 时
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-frontend.ps1 -SkipPull
```

**前置条件**：

- `.env.production` 已配置（不进 Git，本地维护）：
  ```
  VITE_OCR_PROVIDER=remote
  VITE_OCR_ENDPOINT=https://<你的 Railway 后端域名>
  ```
- `pnpm` / `node` 在 PATH 中
- Trae 部署 CLI 已授权（首次使用按提示登录）

**关键设计**：

- 站点 ID、CLI 路径、`--app-tags` 等常量硬编码在脚本顶部，换站点时改那里即可
- 静态产物 >50MB 时自动路由到 function-web（脚本内调 `prepare-static-function.mjs`，无需手动判断）
- `deployments wait` 默认 60s 超时，脚本循环最多 6 次（共 6 分钟）直到 `wait_reason=terminal` 且 `status=9`，否则报错退出 —— 不会把"还在跑"误报为成功
- 临时目录（`trae-deploy-*` / `trae-static-function-*`）无论成败都会清理

**完整工作流**：

```powershell
# 1. 本地改完代码，提交并推两个远程（GitHub push 会触发 Railway 后端自动重建）
git add .
git commit -m "feat: xxx"
git push origin main
git push github main

# 2. 一键部署前端
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-frontend.ps1

# 3. 浏览器 Ctrl+F5 强刷，避免旧 JS 缓存
```

> **注意**：脚本只 `pull` 不 `commit/push` —— 那是你的决策。脚本假设本地代码已经 commit 并推到 `origin/main`，否则部署的就是旧快照。
