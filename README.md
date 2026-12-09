# Utiny（优匣）

**Tiny but useful web utilities.** 一组轻量网页工具：JSON、代码对比、时间戳、配色、正则、小票 OCR。打开即用，无需注册，数据留在浏览器里。

- 命名：U + tiny = Utility + tiny；中文名「优匣」
- 已上线：小票 OCR 解析（餐饮 / 超市）
- 规划中：JSON 工具、代码对比、时间戳转换、配色工具、正则测试
- 技术栈：Vue 3 + Vite + TypeScript + Vue Router（hash 路由）
- 小票 OCR：纯浏览器端，PP-OCR ONNX + onnxruntime-web（WASM），推理封装用 `@ocr-web/core`；抽取走「文本归一化 → 锚点规则 → 交叉校验」；范围只做餐饮、超市两类小票

## 目录

```
src/
├─ ocr/
│  ├─ preprocess.ts   # EXIF 纠正、小字上采样、对比度拉伸、长图切块
│  ├─ worker.ts       # 模型加载 + 分块推理 + 坐标拼回
│  ├─ models.ts       # 模型文件名与可配置根目录
│  ├─ progress.ts     # 聚合引擎的分文件下载进度并节流
│  └─ client.ts       # 主线程封装：懒加载 Worker、进度、错误
├─ extract/
│  ├─ normalize.ts    # 全角转半角、OCR 混淆字符纠正、金额解析
│  ├─ rules.ts        # 餐饮/超市规则集（锚点、黑名单、版式正则）
│  ├─ extract.ts      # 行重组 + 字段抽取 + 置信度 + 交叉校验
│  ├─ validate.ts     # 导出前校验：日期有效性、合计与明细是否对得上
│  └─ types.ts
├─ export/csv.ts      # CSV 导出（UTF-8 BOM + 字段转义）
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
test/
├─ extract.spec.ts    # 抽取层单测（餐饮 / 超市 / 脏数据 / 去重 / 锚点 / 附加费）
├─ progress.spec.ts   # 模型下载进度聚合与节流单测
└─ export.spec.ts     # CSV / 校验 / 模板 / 日期 / 模型路径单测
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
| `#/regex` | 正则测试 | 规划中 |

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

## 抽取管线

**第 1 层 归一化**（`normalize.ts`）
全角转半角、`¥` 统一、`。` 转 `.`、OCR 混淆字符纠正（`O→0`、`l→1`、`S→5`、`B→8`）；紧凑日期和 8 位以上的长数字（单号 / 条码）从金额候选中剔除，避免把单号前 8 位当日期或金额。

纠错有两个门槛，缺一不可：
1. token 必须整段由数字/易混字符/金额符号组成 —— 所以 `550ml`、`STORE` 不会被碰
2. 至少 2 个数字或带小数点 —— 所以 `B5纸`、`S号` 这类型号不会被改烂

**第 2 层 锚点规则**（`rules.ts`）
合计类锚点按权重降序：`实收（含「实收金额」「实收合计」和裸「实收」） > 实付 > 应收/应付 > 合计 > 总价 > 小计`。
同一行出现 `找零/折扣/优惠/税额` 时，只取锚点到负向词之间的数字：

```
实收 100.00 找零 30.00   →   100.00
```

明细行按版式优先级匹配：四列（品名 单价 数量 金额）→ `x数量` → 三列（品名 数量 金额）→ 品名金额。
四列版式**不区分单价和数量的列序**，用 `a × b ≈ 金额` 校验，再把整数那个当数量——国内超市两种列序都有。

**第 3 层 交叉校验**（`extract.ts`）
`明细求和 + 附加费（餐位费/服务费/打包费）` 与合计比对：差 ≤0.02 加分，偏差 >5% 降置信度并给 warning。
这一层是准确率的主要来源——纯正则做不到。

附加费金额只在「附加费名之后、下一个附加费名 / 合计等词之前」这一段里取**第一个**两位小数。OCR 常把「餐位费 4.00 合计 78.00」拼成一行，若按整行取最后一个金额就会错拿票面合计；同一行多个附加费也能分别取到各自金额。

## 校对、导出与模板记忆

**校对界面**：商户、日期、时间、单号、合计、税额、明细行（品名/数量/单价/金额）和附加费都可编辑，明细与附加费支持增删行。识别字段右侧有置信度徽标（高 / 中 / 低），低于 0.7 标红；日期（含真实日期校验，`2026-13-45`、`2026-02-30` 会被拒绝）、时间、金额一致性实时校验，问题直接显示在对应字段下方。CSV / JSON 导出和模板记忆始终使用人工修正后的数据。

**导出**：`导出 CSV` 一行一个商品/附加费，票据级字段（商户、日期、合计）每行重复，可以直接丢进 Excel 做透视。文件带 UTF-8 BOM，Windows Excel 打开中文不乱码；含逗号、引号、换行的字段按 CSV 规范转义。

**模板记忆**（`store/templates.ts`）：点「记住这个商户」后，按归一化商户名存一条模板到 IndexedDB。下次同一商户、且商户名置信度低于 0.7 时，自动套用上次人工确认过的名字，累加命中次数 `hits` 并提示「已套用模板（第 N 次）」。重新「记住这个商户」只更新版式信息，读写在同一 IndexedDB 事务里完成，不会把累计命中次数清零。

归一化规则：全角转半角、去掉括号和标点字符本身、去空格、转大写。所以「永辉超市（中关村店）」和「永辉超市 中关村店」命中同一条，但「中关村店」和「五道口店」不会混成一条。

模板只存版式信息（商户全名、附加费名称、合计锚点），**不存金额和日期**——那些每次都变，存了反而误导。

## 准确率预期（餐饮/超市实拍小票）

| 字段 | 预期 | 说明 |
| --- | --- | --- |
| 日期 | 90%+ | 格式固定，最稳 |
| 合计金额 | 80-90% | 有锚点 + 交叉校验兜底 |
| 单号 | 70-85% | 取决于是否印"单号"字样 |
| 商户名 | 60-75% | 靠位置和黑名单猜，最不稳定 |
| 明细行 | 50-70% | 版式差异大，只做辅助展示 |

低于 0.7 的字段 UI 会标"置信度低"，必须保留人工校对入口——这不是补丁，是产品的一部分。

## 已知限制

- 首次识别要下约 50MB（模型 21MB + ORT WASM 29MB），第二次起走 HTTP 缓存。下载阶段接 `@ocr-web/core` 的 `onProgress`，把 detection / recognition 两个并行文件的字节数合并成百分比进度条；两个模型下完后切到「初始化推理引擎」——ORT WASM 加载与 session 初始化没有进度回调，这一段只能定性提示。构建只保留运行时需要的 1 对 wasm/mjs，不再复制 26 个 ort 文件
- 多线程依赖 `SharedArrayBuffer`，需要 COOP/COEP 响应头。静态托管配不了头就只能单线程，速度慢 2-3 倍
- 长条小票（超市几十行）按 2200px 切块，重叠 120px，避免行被切断；重叠区重复识别的行会按位置重合 + 文本相似度去重，不会拼成"品名 品名"
- 手写体、盖章遮挡、严重褶皱的照片基本无解，别在文案里承诺
- `@ocr-web/core` 的 `recognize()` 参数以包内类型定义为准，升级版本时核对一遍

## 下一步

1. 依次实现 JSON / 代码对比 / 时间戳 / 配色 / 正则五个工具，把占位页替换为真实功能
2. 校对 UI 打磨：点选原图定位字段、低置信度高亮跳转
3. 模板管理与命中统计可视化：查看 / 删除已记住的商户，按命中次数排序
4. CSV / 记账软件导出
5. 批量上传（并发控制在 2，避免移动端内存爆掉）

## 部署

Cloudflare Pages / Vercel 均可（纯静态）。构建前先 `pnpm setup:models`，或设置 `VITE_MODEL_BASE_URL` 走外部模型 CDN。务必配置：

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

不开也能跑，只是单线程。若模型放在外部 CDN，该 CDN 必须返回 `Access-Control-Allow-Origin`，否则 COEP 会拦截跨源请求。
