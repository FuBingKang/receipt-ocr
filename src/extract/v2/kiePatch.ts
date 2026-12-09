/**
 * KIE 补丁 + 证据锚定校验（P0-5，架构评审 §4.5 / §4.6）
 *
 * 核心思路：模型只输出「补丁（patch）」，不输出完整 ReceiptV2。
 * draft 里为 null 的字段，模型不给补丁就仍是 null —— 从结构上消除了
 * 「为凑 required 而编一个合法日期」的诱因。所有校验由确定性代码执行，不求 Prompt。
 *
 * E1 每个写入字段必须在 evidence 中有对应项           → 丢弃该字段，回 draft 原值
 * E2 span_ids 必须全部存在于 input.rows[].spans[].id   → 丢弃 + warning
 * E3 source 由引用 span 的 raw 重建（禁止模型自报）    → 强制覆盖；source_bbox 由 span bbox 生成
 * E4 数值须能定位到某个 numeric span 的 value          → 丢弃
 * E5 模型不得改 schema_version / quality / raw_rows    → 忽略并记 warning；由 reconcile 重算
 * E6 任何被丢弃字段 → warning + 强制 needs_review=true
 *
 * 本模块纯本地、无网络、无新依赖；parseReceiptV2 仍是唯一出口。
 */
import {
  parseReceiptV2,
  type AdjustmentV2,
  type BBox,
  type Category,
  type ExtrasV2,
  type LineItemV2,
  type PaymentV2,
  type ReceiptV2,
  type TotalsMeta,
  type TotalSlot,
  type ValueOrigin,
} from '../../schema/v2';
import { evidenceBBox, indexSpans, type KieInput, type KieSpan } from './kieInput';

export const KIE_PATCH_VERSION = 'kie-patch/1.0' as const;

export interface KieEvidence {
  /** 如 'transaction_at' / 'line_items[2].amount' / 'totals.paid' */
  field_path: string;
  /** 必须指向 KieInput.rows[].spans[].id */
  span_ids: string[];
}

export interface KiePatch {
  schema_version: typeof KIE_PATCH_VERSION;
  /** 文本类字段补丁：Field 包装里的 source / confidence 会被证据重建强制覆盖 */
  fields?: Partial<Pick<ReceiptV2, 'merchant' | 'order_no' | 'transaction_at' | 'category'>>;
  /** totals 补丁（裸 number） */
  totals?: Partial<Record<TotalSlot, number>>;
  line_items?: LineItemV2[];
  adjustments?: AdjustmentV2[];
  payments?: PaymentV2[];
  extras?: ExtrasV2;
  evidence: KieEvidence[];
}

interface ResolvedEvidence {
  spans: KieSpan[];
  /** 由 span.raw 拼接，用以重建 source */
  raw: string;
  bbox: BBox;
  confidence: number;
  numericValues: number[];
}

interface ResolveResult {
  ok: boolean;
  resolved?: ResolvedEvidence;
  reason?: string;
}

const CATEGORIES: Category[] = ['fnb', 'service', 'retail', 'unknown'];
const TOTAL_SLOTS: TotalSlot[] = ['original', 'payable', 'paid', 'change'];
const EPS = 0.02;

function buildEvidenceMap(evidence: KieEvidence[]): Map<string, KieEvidence> {
  const map = new Map<string, KieEvidence>();
  for (const ev of evidence) {
    if (!ev || typeof ev.field_path !== 'string' || !Array.isArray(ev.span_ids)) continue;
    const prev = map.get(ev.field_path);
    if (prev) {
      map.set(ev.field_path, {
        field_path: ev.field_path,
        span_ids: [...prev.span_ids, ...ev.span_ids],
      });
    } else {
      map.set(ev.field_path, { field_path: ev.field_path, span_ids: [...ev.span_ids] });
    }
  }
  return map;
}

function resolveEvidence(
  path: string,
  evidenceMap: Map<string, KieEvidence>,
  spanIndex: Map<string, KieSpan>,
): ResolveResult {
  const ev = evidenceMap.get(path);
  if (!ev) return { ok: false, reason: '缺少证据（E1）' };
  if (ev.span_ids.length === 0) return { ok: false, reason: 'span_ids 为空（E2）' };
  const spans: KieSpan[] = [];
  for (const id of ev.span_ids) {
    const span = spanIndex.get(id);
    if (!span) return { ok: false, reason: `引用了不存在的 span_id ${id}（E2）` };
    spans.push(span);
  }
  const numericValues = spans
    .filter((s) => s.numeric && s.value !== null)
    .map((s) => s.value as number);
  const confidence = spans.length
    ? Math.max(0.01, Math.min(1, spans.reduce((sum, s) => sum + s.confidence, 0) / spans.length))
    : 0.01;
  return {
    ok: true,
    resolved: {
      spans,
      raw: spans.map((s) => s.raw).join(' '),
      bbox: evidenceBBox(spans),
      confidence,
      numericValues,
    },
  };
}

/**
 * 证据校验 E1~E6。返回 null 表示补丁整体非法（协议版本 / evidence 形状错误），
 * 调用方应静默回退到本地草稿；返回 ReceiptV2 表示补丁已被确定性清洗。
 */
export function applyKiePatch(input: KieInput, patch: KiePatch): ReceiptV2 | null {
  if (!patch || typeof patch !== 'object') return null;
  if (patch.schema_version !== KIE_PATCH_VERSION) return null;
  if (!Array.isArray(patch.evidence)) return null;

  const spanIndex = indexSpans(input);
  const evidenceMap = buildEvidenceMap(patch.evidence);
  const warnings: string[] = [];
  let discarded = 0;
  const out: ReceiptV2 = JSON.parse(JSON.stringify(input.draft)) as ReceiptV2;

  const drop = (path: string, reason: string): void => {
    discarded += 1;
    warnings.push(`字段 ${path} 已丢弃：${reason}`);
  };

  const requireEvidence = (path: string): ResolvedEvidence | null => {
    const r = resolveEvidence(path, evidenceMap, spanIndex);
    if (!r.ok || !r.resolved) {
      drop(path, r.reason ?? '证据校验失败');
      return null;
    }
    return r.resolved;
  };

  const requireNumericEvidence = (path: string, value: unknown): ResolvedEvidence | null => {
    const resolved = requireEvidence(path);
    if (!resolved) return null;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      drop(path, '数值非法');
      return null;
    }
    if (!resolved.numericValues.some((v) => Math.abs(v - value) <= EPS)) {
      drop(path, `数值 ${value} 未在任何 numeric span 中定位（E4）`);
      return null;
    }
    return resolved;
  };

  // ---- E5：模型不得改动受保护字段，忽略并记 warning ----
  const rawPatch = patch as unknown as Record<string, unknown>;
  for (const key of ['quality', 'raw_rows', 'needs_review', 'engine', 'overall', 'warnings']) {
    if (key in rawPatch) {
      discarded += 1;
      warnings.push(`模型试图修改受保护字段 ${key}，已忽略（由 reconcile 重算）（E5）`);
    }
  }

  // ---- A. 文本类字段（merchant / order_no / transaction_at / category）----
  if (patch.fields) {
    for (const key of ['merchant', 'order_no', 'transaction_at'] as const) {
      const candidate: unknown = patch.fields[key];
      if (candidate === undefined) continue;
      const resolved = requireEvidence(key);
      if (!resolved) continue;
      if (candidate === null) {
        drop(key, '模型给出 null，不允许清空观测字段');
        continue;
      }
      const value =
        typeof candidate === 'string'
          ? candidate
          : (candidate as { value?: unknown }).value;
      if (typeof value !== 'string' || !value.trim()) {
        drop(key, 'value 非法');
        continue;
      }
      // E3：source / source_bbox / confidence 全部由证据重建，禁止采用模型自报值
      out[key] = {
        value,
        confidence: resolved.confidence,
        source: resolved.raw,
        source_bbox: resolved.bbox,
        origin: 'observed',
      };
    }
    const category = patch.fields.category;
    if (category !== undefined) {
      const resolved = requireEvidence('category');
      if (resolved && CATEGORIES.includes(category)) {
        out.category = category;
      } else if (resolved) {
        drop('category', '非法 category 值');
      }
    }
  }

  // ---- B. totals 数值补丁（E4 数值必须定位到 numeric span）----
  if (patch.totals) {
    for (const slot of TOTAL_SLOTS) {
      const value = patch.totals[slot];
      if (value === undefined) continue;
      const path = `totals.${slot}`;
      if (!requireNumericEvidence(path, value)) continue;
      out.totals[slot] = value;
      const meta: TotalsMeta = { ...(out.totals.totals_meta ?? {}) };
      meta[slot] = 'observed';
      out.totals.totals_meta = meta;
    }
  }

  // ---- C. 明细 / 调整项 / 支付方式：逐元素做 E4 校验 + E3 重建 ----
  if (Array.isArray(patch.line_items)) {
    const kept: LineItemV2[] = [];
    patch.line_items.forEach((item, i) => {
      const path = `line_items[${i}].amount`;
      const r = requireNumericEvidence(path, item.amount);
      if (!r) return;
      kept.push({
        ...item,
        source: r.raw,
        source_bbox: r.bbox,
        confidence: r.confidence,
        origin: 'observed',
      });
    });
    out.line_items = kept;
  }

  if (Array.isArray(patch.adjustments)) {
    const kept: AdjustmentV2[] = [];
    patch.adjustments.forEach((item, i) => {
      const path = `adjustments[${i}].amount`;
      const r = requireNumericEvidence(path, item.amount);
      if (!r) return;
      kept.push({
        ...item,
        source: r.raw,
        source_bbox: r.bbox,
        confidence: r.confidence,
        origin: 'observed',
      });
    });
    out.adjustments = kept;
  }

  if (Array.isArray(patch.payments)) {
    const kept: PaymentV2[] = [];
    patch.payments.forEach((item, i) => {
      const path = `payments[${i}].amount`;
      const r = requireNumericEvidence(path, item.amount);
      if (!r) return;
      // PaymentV2 没有 source_bbox 字段，只重建 source / confidence
      kept.push({
        ...item,
        source: r.raw,
        confidence: r.confidence,
        origin: 'observed' as ValueOrigin,
      });
    });
    out.payments = kept;
  }

  // ---- D. extras：每个 key 都要有证据，数值型还要过 E4 ----
  if (patch.extras) {
    for (const [key, value] of Object.entries(patch.extras)) {
      const path = `extras.${key}`;
      const resolved = requireEvidence(path);
      if (!resolved) continue;
      if (
        typeof value === 'number' &&
        !resolved.numericValues.some((v) => Math.abs(v - value) <= EPS)
      ) {
        drop(path, `数值 ${value} 未在任何 numeric span 中定位（E4）`);
        continue;
      }
      out.extras[key] = value;
    }
  }

  // ---- E6：任何被丢弃字段 / 草稿含推断值 → warning + 强制 needs_review ----
  const draftMeta = input.draft.totals.totals_meta;
  const hasInferredDraft =
    !!draftMeta && Object.values(draftMeta).some((origin) => origin === 'inferred');
  if (hasInferredDraft) {
    warnings.push('草稿含勾稽推断值，需人工复核（推断值不得当作票面观测）');
  }
  if (discarded > 0 || hasInferredDraft) {
    out.quality = {
      ...out.quality,
      needs_review: true,
      warnings: [...out.quality.warnings, ...warnings],
    };
  }

  // parseReceiptV2 仍是唯一出口；异常静默回退
  try {
    return parseReceiptV2(out);
  } catch {
    return null;
  }
}
