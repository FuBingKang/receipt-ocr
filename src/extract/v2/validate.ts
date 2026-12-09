/**
 * 勾稽校验与质量路由（v2）
 *
 * 三条金额逻辑统一成一条等式：
 *   original + Σadjustments(amount 有符号) = payable = paid
 * 同时校验「Σ明细 ≈ original」「Σ支付 = paid」。
 *
 * 与 v1 的关键差别：
 *   - adjustments 允许负数（折扣 / 优惠券），v1 的 validateRecord 会把负金额判为 error
 *   - 不追求「一定对」，而是把不一致明确标成 warning + 低置信 + needs_review，
 *     让下游和人工校对知道哪些字段不能信
 *
 * P0-5：反推出的 totals 分量若「票面根本没出现过」（无观测值印证），
 *   标 totals_meta[slot]='inferred' + warning + 纳入 needs_review。
 *   勾稽自洽的补全（被票面观测金额印证）不标，保证三张真票字节级一致。
 *
 * Task #3（QA Round 1 修复）：
 *   F1 FallbackExtractor 返回类型扩为 ReceiptV2 | KiePatch | null（type-only，无环）
 *   F4 reconcile 增可选 opts 通道（forceNeedsReview / extraWarnings），
 *      且用 totals_meta 里残留的 'inferred' 守住二次 reconcile 不洗白 needs_review
 *   F6 印证集合排除 change；找零在场时收敛为同槽位印证，避免数值巧合洗白反推值
 *   F5-2 warnings 基底走 pushWarning 去重，二次 reconcile 不重复追加同名 warning
 */
import type { ReceiptV2, TotalsMeta, TotalSlot } from '../../schema/v2';
import { round2 } from '../normalize';
import type { KieInput } from './kieInput';
import type { KiePatch } from './kiePatch';

const EPS = 0.02;

export interface FieldScores {
  merchant: number;
  order_no: number;
  transaction_at: number;
  paid: number;
  items: number;
  adjustments: number;
  payments: number;
  category: number;
}

export function emptyFieldScores(): FieldScores {
  return {
    merchant: 0,
    order_no: 0,
    transaction_at: 0,
    paid: 0,
    items: 0,
    adjustments: 0.9,
    payments: 0.9,
    category: 0.5,
  };
}

/**
 * F4：reconcile 的可选通道，仅由 pipeline 的「证据清洗（isPatch）」分支传入。
 * 默认 undefined / 空数组时行为与修复前逐字一致，61 项既有与三张真票不受影响。
 */
export interface ReconcileOptions {
  /** E6 / E1 / E2 / E4 / E5 丢弃标记，阻止 reconcile 把 needs_review 重算成 false */
  forceNeedsReview?: boolean;
  /** 只接受确定性代码（applyKiePatch 输出）产生的 warning 增量，不接受模型自报文本 */
  extraWarnings?: string[];
}

/**
 * 填充 totals 的推导值、计算 quality，返回最终可交付的 v2 对象。
 * 纯函数，不改入参。
 */
export function reconcile(input: ReceiptV2, opts?: ReconcileOptions): ReceiptV2 {
  const r: ReceiptV2 = {
    ...input,
    totals: { ...input.totals },
    quality: {
      ...input.quality,
      warnings: [...input.quality.warnings],
      field_scores: { ...input.quality.field_scores },
    },
  };

  const scores = (r.quality.field_scores ?? emptyFieldScores()) as unknown as FieldScores;

  // F4 + F5-2：warnings 基底 = 输入 warnings + 确定性 extraWarnings（只增不改）。
  // 走 pushWarning 去重：异步兜底会对「已经是 reconcile 结果」的 local 再算一次，
  // 不去重会把「未识别到交易时间」「金额勾稽不平」等原样追加第二遍。
  const warnings: string[] = [];
  const pushWarning = (w: string): void => {
    if (!warnings.includes(w)) warnings.push(w);
  };
  for (const w of r.quality.warnings) pushWarning(w);
  for (const w of opts?.extraWarnings ?? []) pushWarning(w);

  const itemSum = round2(r.line_items.reduce((s, i) => s + i.amount, 0));
  const adjSum = round2(r.adjustments.reduce((s, a) => s + a.amount, 0));
  const paySum = round2(r.payments.reduce((s, p) => s + p.amount, 0));

  // 原价：票面显式给出 > 明细求和（明细常被 OCR 漏检，不能反过来覆盖票面）
  const original = r.totals.original ?? (itemSum > 0 ? itemSum : undefined);
  const expected = original !== undefined ? round2(original + adjSum) : undefined;
  const payable = r.totals.payable ?? expected ?? r.totals.paid;
  const paid = r.totals.paid ?? payable;

  if (original !== undefined) r.totals.original = original;
  if (payable !== undefined) r.totals.payable = payable;
  if (paid !== undefined) r.totals.paid = paid;

  // ★ P0-5 推断值标注（只增不改）。
  // 判断口径：只对「反推出来、且票面没有任何观测金额能印证」的分量标 inferred。
  // 三张真票的反推值（ARABICA payable=126、ILDG original=65、ZORBA payable/original=157）
  // 都恰好等于某个票面观测金额，属于勾稽自洽补全 → 不标、不加 warning、不改 needs_review。
  // 真正危险的是「凭空算出票面从未出现的金额」（如明细 10、实收 100 反推出 original=10）。
  const observedTotals: Record<TotalSlot, number | undefined> = {
    original: input.totals.original,
    payable: input.totals.payable,
    paid: input.totals.paid,
    change: input.totals.change,
  };

  // ★ F6：印证集合排除 change（找零）。
  // 找零与 original / payable / paid 语义不等价，数值巧合会把反推值洗白：
  //   totals {paid:100, change:10} + 明细 [10] → 反推 original/payable=10 恰等于找零 10，
  //   旧实现误判「票面有观测印证」而不标 inferred。三张真票 totals 均无 change，不破 I7。
  // EPS=0.02 的含义：OCR 金额常有分位舍入误差，用绝对差容差判断「该数值是否在票面出现过」；
  // 印证集合只取「输入的观测 totals」，反推出来的值本身不参与，不构成等式自证。
  const verifiableSlots: TotalSlot[] = ['original', 'payable', 'paid'];
  const observedValues = verifiableSlots
    .map((slot) => observedTotals[slot])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  // 找零在场时 paid 是「含找零的给付额」，与 original / payable 不再等价；
  // 此时只允许同槽位印证（而 wasObserved 已提前跳过），避免
  //   totals {paid:10, change:10} + 明细 [10] 这类纯数值巧合把反推值洗白。
  // 三张真票无 change，此分支对 I7 字节级一致零影响。
  const strictSameSlot = observedTotals.change !== undefined;

  const TOTAL_LABELS: Record<TotalSlot, string> = {
    original: '原价',
    payable: '应付',
    paid: '实付',
    change: '找零',
  };
  const inferredSlots: TotalSlot[] = [];
  const markUnverified = (
    slot: TotalSlot,
    value: number | undefined,
    wasObserved: boolean,
  ): void => {
    if (wasObserved || value === undefined) return;
    const verified =
      !strictSameSlot && observedValues.some((v) => Math.abs(v - value) <= EPS);
    if (!verified) inferredSlots.push(slot);
  };
  markUnverified('original', original, observedTotals.original !== undefined);
  markUnverified('payable', payable, observedTotals.payable !== undefined);
  markUnverified('paid', paid, observedTotals.paid !== undefined);

  if (inferredSlots.length > 0) {
    const meta: TotalsMeta = { ...(r.totals.totals_meta ?? {}) };
    for (const slot of inferredSlots) {
      meta[slot] = 'inferred';
      pushWarning(`${TOTAL_LABELS[slot]}为勾稽推导值，非票面观测`);
    }
    r.totals.totals_meta = meta;
  }

  // ★ F4：二次 reconcile 时 totals 已被补齐，inferredSlots 会变成 0，
  // 但 totals_meta 里残留的 'inferred' 必须继续守住 needs_review，不得被重算洗白。
  // 三张真票 totals_meta === undefined → metaHasInferred=false → 输出字节级不变。
  const metaHasInferred =
    !!r.totals.totals_meta &&
    Object.values(r.totals.totals_meta).some((origin) => origin === 'inferred');
  const hasInferredTotal = inferredSlots.length > 0 || metaHasInferred;

  let balanced = true;

  // 1) 原价 ± 调整项 vs 实付
  if (paid !== undefined && expected !== undefined && Math.abs(paid - expected) > EPS) {
    balanced = false;
    scores.paid = Math.max(0.2, scores.paid - 0.25);
    pushWarning(
      `金额勾稽不平：原价 ${original!.toFixed(2)} ${adjSum >= 0 ? '+' : '−'} 调整项 ${Math.abs(adjSum).toFixed(2)} = ${expected.toFixed(2)}，但实付为 ${paid.toFixed(2)}`,
    );
  } else if (paid !== undefined && expected !== undefined) {
    scores.paid = Math.min(0.99, scores.paid + 0.06);
  }

  // 2) 明细求和 vs 原价
  if (itemSum > 0 && original !== undefined && Math.abs(itemSum - original) > EPS) {
    scores.items = Math.max(0.2, scores.items - 0.2);
    pushWarning(`明细求和 ${itemSum.toFixed(2)} 与原价 ${original.toFixed(2)} 不一致，可能有明细漏检`);
  }

  // 3) 支付明细求和 vs 实付
  if (paySum > 0 && paid !== undefined && Math.abs(paySum - paid) > EPS) {
    scores.payments = Math.max(0.2, scores.payments - 0.2);
    pushWarning(`支付方式合计 ${paySum.toFixed(2)} 与实付 ${paid.toFixed(2)} 不一致`);
  }

  if (paid === undefined) {
    scores.paid = 0;
    pushWarning('未识别到实付金额');
  }
  if (!r.merchant) pushWarning('未识别到商户名，请手动填写');
  if (!r.transaction_at) pushWarning('未识别到交易时间');
  if (r.line_items.length === 0 && paid !== undefined) {
    pushWarning('未识别到明细行，金额无法用明细交叉校验');
  }
  if (r.category === 'unknown') {
    scores.category = 0.5;
  } else {
    scores.category = 0.9;
  }

  // 没识别出调整项不代表缺失，给中性分，避免把健康票据拉低
  if (r.adjustments.length === 0) scores.adjustments = 0.9;
  if (r.payments.length === 0) scores.payments = 0.8;

  const overall = round2(
    Math.max(
      0,
      Math.min(
        1,
        scores.paid * 0.35 +
          scores.items * 0.2 +
          scores.merchant * 0.15 +
          scores.transaction_at * 0.1 +
          scores.order_no * 0.05 +
          scores.adjustments * 0.05 +
          scores.payments * 0.05 +
          scores.category * 0.05,
      ),
    ),
  );

  // 只增不改：原有判定项逐字保留，末尾补 hasInferredTotal 与 F4 的强制通道
  const needsReview =
    !balanced ||
    overall < 0.68 ||
    scores.paid < 0.65 ||
    !r.merchant ||
    !r.transaction_at ||
    (r.line_items.length === 0 && paid !== undefined) ||
    hasInferredTotal ||
    !!opts?.forceNeedsReview;

  r.quality = {
    overall,
    engine: r.quality.engine,
    needs_review: needsReview,
    warnings,
    field_scores: scores as unknown as Record<string, number>,
  };
  return r;
}

/**
 * P0-4 插拔点：单一结构化入参，从类型上杜绝兜底退化为拼接纯文本。
 * Task #3：返回协议扩为 ReceiptV2 | KiePatch | null —— 双轨兼容：
 *   - KiePatch（schema_version='kie-patch/1.0'）→ pipeline 走 applyKiePatch 证据清洗
 *   - 旧式完整 ReceiptV2 → pipeline 走兼容路径 + safeParseReceiptV2 形状校验
 * 旧的两参函数用 adaptLegacyFallback 显式包一层即可继续工作。
 */
export type FallbackExtractor = (input: KieInput) => Promise<ReceiptV2 | KiePatch | null>;

/** 向后兼容适配器：把旧 (draft, rawRows) 实现适配成新单参签名 */
export function adaptLegacyFallback(
  legacy: (draft: ReceiptV2, rawRows: string[]) => Promise<ReceiptV2 | null>,
): FallbackExtractor {
  return (input: KieInput) => legacy(input.draft, input.raw_rows);
}

export type { KieInput } from './kieInput';

export function shouldFallback(r: ReceiptV2): boolean {
  return r.quality.needs_review;
}
