/**
 * 结构化抽取主流程（v2）
 *
 * 与 v1 的关系：v1 保留在 ../extract.ts，40 个既有用例继续覆盖它，作为回退路径。
 * 本文件是新主路径，UI 已切到这里。等 v2 稳定后可删除 v1（绞杀者模式）。
 *
 * 管线：buildLayout → 语义槽位填充 → 金额锚点扫描 → reconcile 勾稽 → Schema 校验
 * 任何新商户 theoretically 只需补 slots.ts 的别名，不用改这里。
 */
import type { OcrLine } from '../../ocr/client';
import {
  emptyReceiptV2,
  parseReceiptV2,
  safeParseReceiptV2,
  SCHEMA_VERSION,
  type AdjustmentV2,
  type Category,
  type Field,
  type LineItemV2,
  type PaymentV2,
  type ReceiptV2,
} from '../../schema/v2';
import { round2 } from '../normalize';
import { scanAmountAnchors, type AmountHit } from './anchors';
import {
  buildLayout,
  cellOfKind,
  rowBBox,
  type ColumnInfo,
  type Layout,
  type Row,
} from './layout';
import {
  CATEGORY_HINTS,
  DATE_COMPACT,
  DATE_PATTERN,
  MERCHANT_BLACKLIST,
  MERCHANT_NOISE,
  TEXT_ANCHORS,
  TIME_PATTERN,
} from './slots';
import {
  emptyFieldScores,
  reconcile,
  shouldFallback,
  type FallbackExtractor,
  type FieldScores,
  type ReconcileOptions,
} from './validate';
import { buildKieInput, KIE_INPUT_VERSION } from './kieInput';
import { applyKiePatch, KIE_PATCH_VERSION, type KiePatch } from './kiePatch';

const EPS = 0.02;

/** 表头 / 结构词：不参与明细名称拼接 */
const HEADER_NOISE =
  /商品|品名|项目名称|消费明细|支付明细|单价|标准价|原价|数量|小计|金额|总价|折扣|合计|实收|应收|备注|服务热线|口味[:：]/g;

/** 汇总行不可能是明细（「[折扣]会员免费换燕麦奶…:-15」由金额锚点处理，不进明细） */
const SUMMARY_ROW_RE =
  /折扣|优惠|合计|总计|小计|实收|实付|实际金额|应收|应付|原价金额|找零|余额支付|团购|微信|支付宝|支付明细|会员编号|会员手机/;

function detectCategory(rows: Row[]): Category {
  const score: Record<'fnb' | 'service' | 'retail', number> = { fnb: 0, service: 0, retail: 0 };
  for (const row of rows) {
    for (const hint of CATEGORY_HINTS) {
      if (hint.re.test(row.text)) score[hint.category]++;
    }
  }
  const best = (Object.keys(score) as (keyof typeof score)[]).sort(
    (a, b) => score[b] - score[a],
  )[0];
  return score[best] > 0 ? best : 'unknown';
}

/**
 * 商户名：保留含中文的 token，另外补回「混合大小写的拉丁品牌词」。
 * 这样 % Arabica → Arabica上海线下活动店，而背景广告词 DWN BUTTER（全大写）仍被丢掉。
 */
function matchMerchant(rows: Row[]): Field<string> | null {
  const head = rows.slice(0, 7);
  const candidates = head
    .map((row, i) => {
      const cleaned = row.text.replace(MERCHANT_NOISE, '').trim();
      const kept = cleaned
        .split(/\s+/)
        .filter(
          (t) =>
            /[\u4e00-\u9fa5]{2,}/.test(t) ||
            (/^[A-Za-z%&][A-Za-z0-9%&.'\-]*[a-z][A-Za-z0-9%&.'\-]*$/.test(t) && t.length <= 20),
        );
      return { row, i, text: kept.join('') };
    })
    .filter(({ text }) => {
      if (!text) return false;
      const cn = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
      if (cn < 2 || MERCHANT_BLACKLIST.test(text) || /\d{3,}/.test(text)) return false;
      return text.length >= 3 && text.length <= 30;
    });

  if (!candidates.length) return null;
  const scored = candidates
    .map((c) => {
      const cn = (c.text.match(/[\u4e00-\u9fa5]/g) || []).length;
      // 店名后缀是强特征：能压过「里小车」「消费明细」这类短中文噪声行
      const shopBonus = /店|馆|咖啡|实验室|设计|超市|中心|沙龙|工作室|餐厅|酒店|便利店/.test(c.text)
        ? 0.2
        : 0;
      return { ...c, score: (cn / c.text.length) * 0.6 + (1 - c.i / 7) * 0.4 + shopBonus };
    })
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  return {
    value: best.text,
    confidence: Math.min(0.9, 0.5 + best.score * 0.4),
    source: `head#${best.i} | ${best.row.text}`,
    source_bbox: rowBBox(best.row),
  };
}

/** 单号候选取最长的那个：正式订单号通常比取餐号 / 序号长，信息量也更完整 */
function matchOrderNo(rows: Row[]): { field: Field<string> | null; pickupNo?: string } {
  const anchor = TEXT_ANCHORS.find((a) => a.key === 'order_no');
  if (!anchor) return { field: null };
  const values: { value: string; row: Row }[] = [];
  for (const row of rows) {
    const m = anchor.capture.exec(row.text);
    if (m?.[1]) values.push({ value: m[1], row });
  }
  if (!values.length) return { field: null };
  const best = [...values].sort((a, b) => b.value.length - a.value.length)[0];
  const pickup = values.find((v) => /取餐号/.test(v.row.text) && v.value !== best.value);
  return {
    field: {
      value: best.value,
      confidence: 0.9,
      source: best.row.text,
      source_bbox: rowBBox(best.row),
    },
    pickupNo: pickup?.value,
  };
}

/** 票面本地时间，不带时区偏移（小票不打印时区，硬编码 +08:00 是伪造信息） */
function matchDateTime(rows: Row[]): Field<string> | null {
  for (const row of rows) {
    const m = DATE_PATTERN.exec(row.text) ?? DATE_COMPACT.exec(row.text);
    if (!m) continue;
    const [, y, mo, d] = m;
    const t = TIME_PATTERN.exec(row.text);
    const hh = t ? t[1].padStart(2, '0') : '00';
    const mm = t ? t[2] : '00';
    const ss = t?.[3] ?? '00';
    const date = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
    return {
      value: `${date}T${hh}:${mm}:${ss}`,
      confidence: 0.95,
      source: row.text,
      source_bbox: rowBBox(row),
    };
  }
  return null;
}

function matchExtras(rows: Row[]): Record<string, string | number> {
  const extras: Record<string, string | number> = {};
  for (const a of TEXT_ANCHORS) {
    if (a.key === 'order_no') continue;
    for (const row of rows) {
      const m = a.capture.exec(row.text);
      if (m?.[1]) {
        extras[a.key] = m[1].trim();
        break;
      }
    }
  }
  return extras;
}

/** 名称里的括号内容当规格，如「咖啡拿铁(B)」 */
function splitSpec(name: string): { name: string; spec?: string } {
  const m = /\(([^)]{1,40})\)|（([^）]{1,40})）/.exec(name);
  if (!m) return { name };
  return { name: name.replace(m[0], '').trim(), spec: (m[1] || m[2]).trim() };
}

function buildItem(
  rawName: string,
  row: Row,
  columns: ColumnInfo[],
  category: Category,
): LineItemV2 | null {
  const nums = row.cells
    .filter((c) => c.numeric && c.value !== null)
    .sort((a, b) => a.xc - b.xc) as (typeof row.cells)[number][];
  const byKind = (k: 'unit_price' | 'qty' | 'amount'): number | null =>
    cellOfKind(row, columns, k)?.value ?? null;

  let unitPrice: number | null | undefined = byKind('unit_price');
  let qty: number | null | undefined = byKind('qty');
  let amount: number | null = byKind('amount');
  let derived = false;

  if (amount === null) {
    if (unitPrice !== null && qty !== null) {
      amount = round2(unitPrice * qty);
      derived = true;
    } else if (nums.length) {
      amount = Math.max(...nums.map((c) => c.value as number));
      derived = true;
    }
  }
  if (amount === null) return null;

  // 列分配不自洽时（例如把数量列当成金额列），退回「最右侧数值 = 金额」
  if (
    unitPrice !== null &&
    qty !== null &&
    Math.abs(round2(unitPrice * qty) - amount) > EPS
  ) {
    unitPrice = undefined;
    qty = undefined;
    if (nums.length) amount = nums[nums.length - 1].value as number;
  }

  const { name, spec } = splitSpec(rawName.trim());
  if (!name) return null;
  const isService =
    category === 'service' || /服务|洗吹|剪发|造型|护理|美甲|理发/.test(name);

  return {
    type: isService ? 'service' : 'goods',
    name,
    ...(spec ? { spec } : {}),
    ...(unitPrice !== null && unitPrice !== undefined ? { unit_price: unitPrice } : {}),
    ...(qty !== null && qty !== undefined ? { qty } : {}),
    amount: round2(amount),
    confidence: Math.min(0.95, row.confidence * 0.9 + (derived ? 0 : 0.08)),
    source: row.text,
    source_bbox: rowBBox(row),
  };
}

/**
 * 明细抽取。同时支持两种版式：
 *   - 同行式：「咖啡拿铁(B) 47 3 141」
 *   - 两行式（服务业常见）：「洗吹 服务:Laffey」+「157 x1 原价」
 * 规格行「(大/热/燕麦奶)」「口味:…」附加到上一条明细，不单独成项。
 */
function matchLineItems(layout: Layout, category: Category): LineItemV2[] {
  const items: LineItemV2[] = [];
  let pendingName: string | null = null;

  const start = layout.headerRowIndex >= 0 ? layout.headerRowIndex + 1 : 0;
  const end = Math.min(layout.summaryStart, layout.paymentStart, layout.rows.length);

  for (let i = start; i < end; i++) {
    const row = layout.rows[i];
    if (row.section === 'tail') continue;
    const text = row.text;
    if (!text || SUMMARY_ROW_RE.test(text)) continue;

    const nameCells = row.cells
      .filter((c) => !c.numeric)
      .map((c) => c.text.replace(HEADER_NOISE, '').trim())
      .filter(Boolean);
    const name = nameCells.join(' ').replace(/\s+/g, ' ').trim();
    const hasNumber = row.cells.some((c) => c.numeric);

    // 规格 / 口味行：挂到上一条明细，不单独成项
    if (/^[(\[（【]/.test(name) || /^(口味|规格|备注)\s*[:：]/.test(name)) {
      if (items.length) {
        const clean = name
          .replace(/^[(\[（【]|[)\]）】]$/g, '')
          .replace(/^(口味|规格|备注)\s*[:：]\s*/, '')
          .trim();
        const prev = items[items.length - 1].spec;
        // 「咖啡拿铁(B)」的 B 是单字母规格标识，遇到更详细的口味行时替换掉
        items[items.length - 1].spec = [prev && prev.length > 2 ? prev : undefined, clean]
          .filter(Boolean)
          .join(' / ');
      }
      continue;
    }

    if (name && !hasNumber) {
      pendingName = name;
      continue;
    }
    if (!name && hasNumber && pendingName) {
      const item = buildItem(pendingName, row, layout.columns, category);
      if (item) items.push(item);
      pendingName = null;
      continue;
    }
    if (name && hasNumber) {
      const item = buildItem(name, row, layout.columns, category);
      if (item) items.push(item);
      pendingName = null;
    }
  }
  return items;
}

/** 把金额锚点命中分发到 totals / adjustments / payments */
function fillAmounts(r: ReceiptV2, layout: Layout): FieldScores {
  const scores = emptyFieldScores();
  const hits = scanAmountAnchors(layout.rows, layout.columns, layout.headerRowIndex);
  const bestConf: Partial<Record<keyof ReceiptV2['totals'], number>> = {};
  const seenAdj = new Set<string>();
  const seenPay = new Set<string>();

  for (const hit of hits) {
    const d = hit.def;

    if (d.slot) {
      const slot: keyof ReceiptV2['totals'] = d.slot === 'subtotal' ? 'original' : d.slot;
      if (r.totals[slot] === undefined || hit.confidence > (bestConf[slot] ?? 0)) {
        r.totals[slot] = hit.rawValue;
        bestConf[slot] = hit.confidence;
      }
      if (slot === 'paid') scores.paid = Math.max(scores.paid, hit.confidence);
    }

    if (d.adjustment) {
      const key = `${d.adjustment}:${hit.value}`;
      if (!seenAdj.has(key)) {
        seenAdj.add(key);
        const adj: AdjustmentV2 = {
          type: d.adjustment,
          label: d.label,
          amount: hit.value,
          confidence: hit.confidence,
          source: hit.source,
          source_bbox: hit.bbox,
        };
        r.adjustments.push(adj);
      }
    }

    if (d.payment) {
      const key = `${d.payment}:${hit.rawValue}`;
      if (!seenPay.has(key)) {
        seenPay.add(key);
        const pay: PaymentV2 = {
          method: d.payment,
          label: d.label,
          amount: hit.rawValue,
          confidence: hit.confidence,
          source: hit.source,
        };
        r.payments.push(pay);
      }
    }
  }

  const confOf = (list: { confidence: number }[]): number =>
    list.length ? list.reduce((s, x) => s + x.confidence, 0) / list.length : 0.9;
  scores.adjustments = confOf(r.adjustments);
  scores.payments = confOf(r.payments);
  return scores;
}

export function extractReceiptV2(lines: OcrLine[]): ReceiptV2 {
  const layout = buildLayout(lines);
  const r = emptyReceiptV2();
  r.raw_rows = layout.rows.map((row) => row.text);

  r.category = detectCategory(layout.rows);
  r.merchant = matchMerchant(layout.rows);
  const { field: orderNo, pickupNo } = matchOrderNo(layout.rows);
  r.order_no = orderNo;
  r.transaction_at = matchDateTime(layout.rows);
  r.extras = matchExtras(layout.rows);
  if (pickupNo) r.extras.pickup_no = pickupNo;
  r.line_items = matchLineItems(layout, r.category);

  const scores = fillAmounts(r, layout);
  scores.merchant = r.merchant?.confidence ?? 0;
  scores.order_no = r.order_no?.confidence ?? 0;
  scores.transaction_at = r.transaction_at?.confidence ?? 0;
  scores.items = r.line_items.length
    ? r.line_items.reduce((s, i) => s + i.confidence, 0) / r.line_items.length
    : 0;
  r.quality.field_scores = scores as unknown as Record<string, number>;

  return parseReceiptV2(reconcile(r));
}

/**
 * 旧式 fallback 允许回写的语义字段；quality / raw_rows / schema_version 一律不可覆盖。
 * 只用于兼容分支的确定性修复，白名单之外的顶层键一律丢弃。
 */
const LEGACY_WRITABLE_KEYS = [
  'merchant',
  'order_no',
  'transaction_at',
  'category',
  'line_items',
  'adjustments',
  'totals',
  'payments',
  'extras',
] as const;

/**
 * H1（无条件失败项）修复 · A-min：兼容分支的确定性警示文本。
 * 只在 isPatch=false 分支注入，KiePatch 分支绝不出现（约束 1）；
 * 文本不含「已丢弃」/「受保护字段」，不撞 F7-③/⑨ 的计数断言（约束 2）；
 * 常量写死在确定性代码里，不读 raw / patched.quality 的任何模型可控文本（约束 3）。
 */
const COMPAT_PATH_WARNING = '兼容路径返回完整 ReceiptV2，未经证据锚定校验，不得当作票面观测';

/** 协议判别：只认 KIE_PATCH_VERSION，不认任何其它 kie-patch/* 版本串 */
function isKiePatchLike(value: unknown): value is KiePatch {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).schema_version === KIE_PATCH_VERSION
  );
}

/**
 * F3 兼容分支的形状校验（D-1/D-7 + 旧式单参展开体的确定性修复）。
 *
 * 只接受两类对象，其余一律返回 null（调用方静默回退 local，绝不标 vlm）：
 *   1. 完整 ReceiptV2（schema_version='2.0'）—— safeParseReceiptV2 严格校验；
 *   2. 旧式 (draft, rawRows) 实现在新单参签名下把 KieInput 当成 draft 展开的过渡形状
 *      （schema_version='kie-input/1.0' 且内嵌 draft 是完整 ReceiptV2）。
 *      test/v2.spec.ts:144 的 fallback 即此形状：运行时收到的是 KieInput，展开后
 *      顶层 merchant 覆盖 + 内嵌 draft。以 draft 为基底、只叠加白名单语义字段再严格校验。
 *
 * {} / 字符串 / 数字 / 数组 / 未知协议 / 版本错的补丁全部返回 null，
 * 从根上堵住「truthy 非法返回值被当成成功空补丁」的漏洞。
 */
function normalizeLegacyFallback(raw: unknown): ReceiptV2 | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.schema_version === 'string' && obj.schema_version.startsWith('kie-patch/')) {
    return null;
  }
  const direct = safeParseReceiptV2(obj);
  if (direct.success) return direct.data;
  if (obj.schema_version !== KIE_INPUT_VERSION) return null;
  const inner = safeParseReceiptV2(obj.draft);
  if (!inner.success) return null;
  const candidate: Record<string, unknown> = {
    ...(inner.data as unknown as Record<string, unknown>),
  };
  for (const key of LEGACY_WRITABLE_KEYS) {
    if (key in obj) candidate[key] = obj[key];
  }
  const parsed = safeParseReceiptV2(candidate);
  return parsed.success ? parsed.data : null;
}

/**
 * F5-1 / F5-2：extraWarnings 的唯一来源是 applyKiePatch 的确定性输出 cleaned，
 * 绝不能取自 fallback 返回的原始 raw patch（否则模型可以注入伪 warning，等于新开一个 E5 口子）。
 *
 * applyKiePatch 的输出 warnings 前缀必然是 local.quality.warnings（同序同值），
 * 正常情况下直接 slice 即为增量；前缀万一不一致，用「多重集差集」兜底，
 * 保证同文本重复 warning 不丢失、也不被误删。
 */
function deterministicWarningDelta(base: string[], cleaned: string[]): string[] {
  const prefixMatches =
    cleaned.length >= base.length && base.every((w, i) => cleaned[i] === w);
  if (prefixMatches) return cleaned.slice(base.length);
  const remaining = new Map<string, number>();
  for (const w of base) remaining.set(w, (remaining.get(w) ?? 0) + 1);
  const delta: string[] = [];
  for (const w of cleaned) {
    const n = remaining.get(w) ?? 0;
    if (n > 0) remaining.set(w, n - 1);
    else delta.push(w);
  }
  return delta;
}

/**
 * 异步版：结构化兜底插拔点（P0-4 / P0-5）。
 * 函数签名逐字不变（I1）；构建 KieInput 后交 fallback，按协议判别做证据清洗，
 * image 只有元数据、不含任何像素，原图不出本机；兜底失败静默保留本地结果。
 *
 * 调用顺序：buildKieInput → fallback → 协议判别 / 证据清洗 → reconcile → parseReceiptV2。
 *
 * I1~I8：parseReceiptV2 仍是唯一出口；engine 仅 local/vlm 且仅兜底成功标 vlm；
 * 三张真票 needs_review=false 不走兜底，字节级一致；v1 绞杀者路径原样保留。
 */
export async function extractReceiptV2Async(
  lines: OcrLine[],
  fallback?: FallbackExtractor,
): Promise<ReceiptV2> {
  const local = extractReceiptV2(lines);
  if (!fallback || !shouldFallback(local)) return local;
  try {
    // 1) 结构化入参：image 只有元数据，不含像素
    const input = buildKieInput(lines, local);
    // 2) 插拔点（单参签名；P1 Provider 返回 KiePatch）
    const raw = await fallback(input);
    if (!raw) return local;

    // 3) 协议判别 + 证据清洗（P0-5 接线）
    const isPatch = isKiePatchLike(raw);
    let patched: ReceiptV2;
    let opts: ReconcileOptions | undefined;

    if (isPatch) {
      const cleaned = applyKiePatch(input, raw);
      // F5-5：清洗失败 → return local，不留半截 warning、不标 vlm
      if (!cleaned) return local;
      patched = cleaned;
      // F5-1：只取 cleaned 相对 local 的确定性 warning 增量，不读 raw patch 的文本
      const extraWarnings = deterministicWarningDelta(
        local.quality.warnings,
        cleaned.quality.warnings,
      );
      // F5-3：与 extraWarnings 同源、同分支传入；否则 E6 的强制置位会被 reconcile 重算覆盖。
      // '受保护字段' 覆盖 E5-only 场景（模型只试图改 quality / raw_rows 而无字段丢弃）。
      const forceNeedsReview = extraWarnings.some(
        (w) =>
          w.includes('已丢弃') ||
          w.includes('推断值') ||
          w.includes('受保护字段'),
      );
      opts = { forceNeedsReview, extraWarnings };
    } else {
      // 兼容分支：旧式完整 ReceiptV2 / KieInput 展开体。
      // D-1/D-7：{} / 字符串 / 数字 / 数组 / 未知协议一律静默回退，不当成功空补丁标 vlm。
      const legacy = normalizeLegacyFallback(raw);
      if (!legacy) return local;
      patched = legacy;
      // F5-4（主理人裁定 A-min 修订，原「一律不传」作废）：兼容分支只传确定性内容。
      // forceNeedsReview 取 local 的复核要求而非常量 true —— H1：兼容路径不得把
      // local.needs_review 洗白；健康票 local=false 时也不会被误拉成待复核。
      // extraWarnings 是本文件写死的常量，绝不读 raw / patched.quality 的模型可控文本（F5-1）。
      opts = {
        forceNeedsReview: local.quality.needs_review,
        extraWarnings: [COMPAT_PATH_WARNING],
      };
    }

    // 4) reconcile：F5 基底全部来自 local（确定性），模型无法伪造 raw_rows /
    //    warnings / field_scores / overall；schema_version 与 engine 由确定性代码强制接管。
    const merged = reconcile(
      {
        ...local,
        ...patched,
        schema_version: SCHEMA_VERSION,
        raw_rows: local.raw_rows,
        quality: { ...local.quality, engine: 'vlm' },
      },
      opts,
    );
    // 5) parseReceiptV2 仍是唯一出口
    return parseReceiptV2(merged);
  } catch {
    return local;
  }
}

export type { AmountHit };
