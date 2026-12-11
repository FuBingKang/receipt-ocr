/**
 * Utiny 小票结构化输出契约 v2
 *
 * 这是对外唯一的输出形状：无论内部走本地规则、商户模板，还是将来接 LLM 兜底，
 * 下游（CSV / 记账软件 / API）只认这份契约，不认中间过程。
 *
 * 设计要点：
 *   1. 与商家模板解耦 —— 字段按语义命名，不按票面标签命名。
 *      「实际金额 / 实付 / 消费 / 应收」全部归到 totals.paid。
 *   2. 稳定 ≠ 每次都识别对，而是「形状永远一致、不确定处被明确标记、可人工闭环」。
 *      所以每个字段都带 confidence + source + source_bbox，顶层带 quality.needs_review。
 *   3. 版本化 + 运行时校验：任何内部实现产出的数据都要过 ReceiptV2Schema.parse，
 *      脏数据不允许流出到 UI 或导出。
 */
import { z } from 'zod';

export const SCHEMA_VERSION = '2.0' as const;

/** OCR 文本框：四点多边形，坐标相对预处理后的整图 */
const PointSchema = z.tuple([z.number(), z.number()]);
export const BBoxSchema = z.array(PointSchema).min(3);
export type BBox = z.infer<typeof BBoxSchema>;

/**
 * 值的来源（P0-5）：票面观测 / 勾稽推导 / 人工修正。
 * 全部 optional，老夹具不带也合法，SCHEMA_VERSION 仍为 '2.0'，61 项回归不破。
 */
export type ValueOrigin = 'observed' | 'inferred' | 'manual';
export const ValueOriginSchema = z.enum(['observed', 'inferred', 'manual']);

/** 带来源溯源的字段包装 */
const field = <T extends z.ZodTypeAny>(value: T) =>
  z.object({
    value,
    confidence: z.number().min(0).max(1),
    /** 命中的票面原文 / 锚点，便于排查规则和人工校对 */
    source: z.string(),
    source_bbox: BBoxSchema.optional(),
    /** P0-5：值来源标注，optional */
    origin: ValueOriginSchema.optional(),
  });

export type Field<T> = {
  value: T;
  confidence: number;
  source: string;
  source_bbox?: BBox;
  origin?: ValueOrigin;
};

/** 业态：餐饮 / 生活服务 / 零售 / 未知。service 是 v1 缺失、必须补上的一类 */
export const CategorySchema = z.enum(['fnb', 'service', 'retail', 'unknown']);
export type Category = z.infer<typeof CategorySchema>;

/** 明细行：商品或服务项目统一表达，不再假设「金额在行尾」 */
export const LineItemSchema = z.object({
  type: z.enum(['goods', 'service']),
  name: z.string(),
  /** 规格 / 口味 / 备注，如「大/热/燕麦奶」「服务:Laffey」 */
  spec: z.string().optional(),
  unit_price: z.number().optional(),
  qty: z.number().optional(),
  amount: z.number(),
  confidence: z.number().min(0).max(1),
  source: z.string(),
  source_bbox: BBoxSchema.optional(),
  origin: ValueOriginSchema.optional(),
});
export type LineItemV2 = z.infer<typeof LineItemSchema>;

/** 调整项：折扣 / 优惠券 / 附加费 / 抹零 / 税额。amount 有符号，负数为扣减 */
export const AdjustmentSchema = z.object({
  type: z.enum(['discount', 'coupon', 'charge', 'rounding', 'tax', 'other']),
  /** 票面原标签，保留下来便于人工核对和后续扩充同义词表 */
  label: z.string(),
  amount: z.number(),
  confidence: z.number().min(0).max(1),
  source: z.string(),
  source_bbox: BBoxSchema.optional(),
  origin: ValueOriginSchema.optional(),
});
export type AdjustmentV2 = z.infer<typeof AdjustmentSchema>;

/**
 * 金额总览。三套完全不同的票面逻辑都能表达：
 *   % Arabica : original 141 - discount 15 = payable/paid 126
 *   ILDG      : original 65  - coupon 5   = payable/paid 60
 *   ZORBA     : original 157（团购，无调整项）= payable/paid 157
 *
 * P0-5：totals 是裸 number、本身没有 source 字段，推断值的落点用 totals_meta 记录。
 * 全 optional，老夹具不带也合法。
 */
export const TotalsMetaSchema = z.object({
  original: ValueOriginSchema.optional(),
  payable: ValueOriginSchema.optional(),
  paid: ValueOriginSchema.optional(),
  change: ValueOriginSchema.optional(),
});
export type TotalsMeta = z.infer<typeof TotalsMetaSchema>;
export type TotalSlot = keyof TotalsMeta;

export const TotalsSchema = z.object({
  original: z.number().optional(),
  payable: z.number().optional(),
  paid: z.number().optional(),
  change: z.number().optional(),
  totals_meta: TotalsMetaSchema.optional(),
});
export type TotalsV2 = z.infer<typeof TotalsSchema>;

export const PaymentSchema = z.object({
  method: z.enum(['wechat', 'alipay', 'balance', 'groupbuy', 'cash', 'card', 'other']),
  /** 票面原标签，如「微信」「余额支付」「团购」 */
  label: z.string(),
  amount: z.number(),
  confidence: z.number().min(0).max(1),
  source: z.string(),
  origin: ValueOriginSchema.optional(),
});
export type PaymentV2 = z.infer<typeof PaymentSchema>;

/** 「不认识但不丢弃」：会员号、人数、桌号、收银员、地址、电话等长尾字段 */
export const ExtrasSchema = z.record(z.union([z.string(), z.number()]));
export type ExtrasV2 = z.infer<typeof ExtrasSchema>;

export const QualitySchema = z.object({
  overall: z.number().min(0).max(1),
  /** 本地规则 / 云端语义模型 / 本机服务端 medium。新增枚举值，老数据仍合法 */
  engine: z.enum(['local', 'vlm', 'server-medium']),
  /** 是否需要人工复核：低置信字段、勾稽不平、未知业态都会触发 */
  needs_review: z.boolean(),
  warnings: z.array(z.string()),
  /** 各关键字段的置信度快照，供路由层决定是否走兜底 */
  field_scores: z.record(z.number()).optional(),
});
export type QualityV2 = z.infer<typeof QualitySchema>;

export const ReceiptV2Schema = z.object({
  schema_version: z.literal(SCHEMA_VERSION),
  category: CategorySchema,
  merchant: field(z.string()).nullable(),
  order_no: field(z.string()).nullable(),
  /** ISO 8601 票面本地时间，如 2026-11-12T12:16:42；小票不打印时区，故不带偏移量 */
  transaction_at: field(z.string()).nullable(),
  line_items: z.array(LineItemSchema),
  adjustments: z.array(AdjustmentSchema),
  totals: TotalsSchema,
  payments: z.array(PaymentSchema),
  extras: ExtrasSchema,
  quality: QualitySchema,
  /** 行重组后的票面原文，校对界面展示用 */
  raw_rows: z.array(z.string()),
});

export type ReceiptV2 = z.infer<typeof ReceiptV2Schema>;

/** 严格校验：内部实现产出的结果必须先过这一关才能交付 */
export function parseReceiptV2(input: unknown): ReceiptV2 {
  return ReceiptV2Schema.parse(input);
}

/** 非抛出版，用于 UI 展示校验失败原因 */
export function safeParseReceiptV2(input: unknown):
  | { success: true; data: ReceiptV2 }
  | { success: false; issues: string[] } {
  const r = ReceiptV2Schema.safeParse(input);
  if (r.success) return { success: true, data: r.data };
  return {
    success: false,
    issues: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

/** 空结果骨架，pipeline 在此基础上逐字段填充 */
export function emptyReceiptV2(): ReceiptV2 {
  return {
    schema_version: SCHEMA_VERSION,
    category: 'unknown',
    merchant: null,
    order_no: null,
    transaction_at: null,
    line_items: [],
    adjustments: [],
    totals: {},
    payments: [],
    extras: {},
    quality: { overall: 0, engine: 'local', needs_review: true, warnings: [] },
    raw_rows: [],
  };
}
