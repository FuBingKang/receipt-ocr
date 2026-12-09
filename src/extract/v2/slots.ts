/**
 * 语义槽位同义词表（v2 核心）
 *
 * v1 的做法是「每张票一套正则」：来一家新商户就加一条规则，长尾无解。
 * v2 把票面标签映射到固定语义槽位，新商户只要别名命中就能出结构化结果，零代码接入。
 *
 * 覆盖来源：% Arabica（咖啡）、ILDG（冰淇淋）、ZORBA（形象设计/服务业）
 * 以及 v1 已有的餐饮 / 超市版式。
 *
 * 维护约定：
 *   - 长别名必须排在短别名前面（同权重下按 source 长度降序，见 orderedAmountAnchors）
 *   - 只收「标签词」，不要往这里堆版式正则；版式差异交给 layout.ts 的列聚类
 *   - 新增商户时优先补别名，而不是改 pipeline
 */
import type { AdjustmentV2, PaymentV2 } from '../../schema/v2';

export type AmountSlot = 'paid' | 'payable' | 'original' | 'subtotal' | 'change';
export type AdjustmentKind = AdjustmentV2['type'];
export type PaymentMethod = PaymentV2['method'];

export interface AmountAnchor {
  /** 规范标签，写进输出的 label / source */
  label: string;
  re: RegExp;
  /** 命中优先级，越高越可信 */
  weight: number;
  /** 归入 totals 的哪个槽位；调整项不写 totals */
  slot?: AmountSlot;
  /** 归入 adjustments */
  adjustment?: AdjustmentKind;
  /** 同时是一笔支付方式 */
  payment?: PaymentMethod;
  /** 金额符号：折扣 / 优惠券为 -1 */
  sign: 1 | -1;
}

/**
 * 金额类锚点。一行里可能同时出现多个（「服务费 5.00 餐位费 4.00 合计 83.00」），
 * pipeline 会按位置把行切成若干段，各段各取各的金额。
 */
export const AMOUNT_ANCHORS: AmountAnchor[] = [
  // ---- 最终实付：权重最高，压过应收 / 原价 ----
  { label: '实付', re: /实付金额|实付款?|实收金额|实收款?|实际金额|支付金额|买单金额/, weight: 0.99, slot: 'paid', sign: 1 },
  { label: '实收', re: /实收|实付/, weight: 0.97, slot: 'paid', sign: 1 },
  { label: '本次消费', re: /本次消费|消费合计|消费金额/, weight: 0.94, slot: 'paid', sign: 1 },
  // 「消费」单独出现歧义很大（消费明细 / 消费单号 / 消费日期），要求后面紧跟数字
  { label: '消费', re: /消费(?!明细|单号|日期|项目|金额|合计|清单)\s*[:：]?\s*(?=\d)/, weight: 0.9, slot: 'paid', sign: 1 },

  // ---- 支付方式：既能推 totals.paid，也单独记一笔 payment ----
  { label: '微信支付', re: /微信支付|微信(?=\s*[:：]?\s*\d)/, weight: 0.93, slot: 'paid', payment: 'wechat', sign: 1 },
  { label: '支付宝', re: /支付宝(?=\s*[:：]?\s*\d)/, weight: 0.93, slot: 'paid', payment: 'alipay', sign: 1 },
  { label: '余额支付', re: /余额支付|储值支付|会员卡支付/, weight: 0.93, slot: 'paid', payment: 'balance', sign: 1 },
  { label: '团购', re: /团购|美团|大众点评|抖音团购/, weight: 0.9, slot: 'paid', payment: 'groupbuy', sign: 1 },
  { label: '现金', re: /现金支付|现金(?=\s*[:：]?\s*\d)/, weight: 0.88, slot: 'paid', payment: 'cash', sign: 1 },
  { label: '银行卡', re: /银行卡|刷卡|银联|信用卡/, weight: 0.88, slot: 'paid', payment: 'card', sign: 1 },

  // ---- 应付 / 原价 / 小计 ----
  { label: '应收', re: /应收金额|应收款?|应付金额|应付款?/, weight: 0.92, slot: 'payable', sign: 1 },
  // 裸「原价 / 标准价」要求后面紧跟数字，否则会命中「157 x1 原价」这类列残留文字
  { label: '原价', re: /原价金额|商品原价|原价(?=\s*[:：]?\s*\d)|标准价(?=\s*[:：]?\s*\d)/, weight: 0.9, slot: 'original', sign: 1 },
  { label: '合计', re: /合计|总计|总额|总价|总金额/, weight: 0.86, slot: 'paid', sign: 1 },
  { label: '小计', re: /小计|商品合计|金额合计|合计金额/, weight: 0.74, slot: 'subtotal', sign: 1 },

  // ---- 调整项：金额有符号，负数表示扣减 ----
  { label: '折扣', re: /折扣金额|折扣|优惠金额|立减|满减|抹零/, weight: 0.9, adjustment: 'discount', sign: -1 },
  { label: '优惠券', re: /优惠券|代金券|代金|券(?=\s*[:：]?\s*\d)/, weight: 0.88, adjustment: 'coupon', sign: -1 },
  { label: '服务费', re: /服务费|餐位费|茶位费|打包费|配送费|开瓶费|加工费|餐具费/, weight: 0.85, adjustment: 'charge', sign: 1 },
  { label: '税额', re: /税额|税金/, weight: 0.8, adjustment: 'tax', sign: 1 },
  { label: '找零', re: /找零/, weight: 0.7, slot: 'change', sign: 1 },
];

/** 排序后的锚点：权重降序、同权重长词优先，避免「合计」抢走「合计金额」 */
export function orderedAmountAnchors(): AmountAnchor[] {
  return [...AMOUNT_ANCHORS].sort(
    (a, b) => b.weight - a.weight || b.re.source.length - a.re.source.length,
  );
}

/** 文本类字段锚点：取值规则与金额不同，单独一张表 */
export interface TextAnchor {
  key: 'order_no' | 'member_no' | 'people' | 'table' | 'cashier' | 'address' | 'phone' | 'branch';
  label: string;
  re: RegExp;
  /** 提取值用的正则，捕获组 1 为值 */
  capture: RegExp;
  confidence: number;
}

export const TEXT_ANCHORS: TextAnchor[] = [
  {
    key: 'order_no', label: '单号',
    re: /取餐号|点单号|POS点单|消费单号|订单号|流水号|交易号|小票号|票号|单号|序号/,
    capture: /(?:取餐号|点单号|POS点单|消费单号|订单号|流水号|交易号|小票号|票号|单号|序号)\s*[:：#]?\s*#?([A-Za-z0-9\-]{4,})/,
    confidence: 0.9,
  },
  {
    key: 'member_no', label: '会员号',
    re: /会员编号|会员号|会员卡号|会员手机|会员手机号|手机号/,
    capture: /(?:会员编号|会员号|会员卡号|会员手机|会员手机号|手机号)\s*[:：]?\s*([A-Za-z0-9]{6,})/,
    confidence: 0.85,
  },
  {
    key: 'people', label: '人数',
    re: /人数/, capture: /人数\s*[:：]?\s*(\d{1,3})/, confidence: 0.85,
  },
  {
    key: 'table', label: '位置',
    re: /桌号|台号|位置|堂食|外带/,
    capture: /(?:桌号|台号|位置)\s*[:：]?\s*([^\s\d]{1,8})/, confidence: 0.7,
  },
  {
    key: 'cashier', label: '收银员',
    re: /收银员|操作员|打印人员|工号/,
    capture: /(?:收银员|操作员|打印人员|工号)\s*[:：]?\s*([^\s]{1,12})/, confidence: 0.75,
  },
  {
    key: 'address', label: '地址',
    re: /门店地址|地址/,
    capture: /(?:门店地址|地址)\s*[:：]?\s*(.{4,60})/, confidence: 0.7,
  },
  {
    key: 'phone', label: '电话',
    re: /门店电话|联系电话|电话/,
    capture: /(?:门店电话|联系电话|电话)\s*[:：]?\s*([\d\-()（）\s]{7,20})/, confidence: 0.8,
  },
];

/** 表头列语义：列聚类时用来判断某一列是单价 / 数量 / 金额还是折扣 */
export type ColumnKind = 'name' | 'unit_price' | 'qty' | 'amount' | 'discount' | 'unknown';

export const HEADER_ALIASES: { kind: ColumnKind; re: RegExp }[] = [
  { kind: 'name', re: /商品|品名|项目名称|消费明细|项目|名称|服务/ },
  { kind: 'unit_price', re: /单价|标准价|原价|零售价/ },
  { kind: 'qty', re: /数量|件数|份数/ },
  { kind: 'amount', re: /总价|小计|金额|实收|应收|合计|消费/ },
  { kind: 'discount', re: /折扣|优惠/ },
];

/** 汇总 / 结构性行：不可能是明细。只收明确标签，避免误杀商品名 */
export const STRUCTURAL_ROW =
  /^(?:收银小单|消费明细|支付明细|商品|品名|项目名称|单价|数量|金额|小计|合计|总计|总额|应收|应付|实收|实付|实际金额|原价金额|折扣金额|优惠券|找零|余额|积分|会员|单号|订单号|取餐号|消费单号|流水号|时间|日期|下单时间|消费日期|打印时间|收银员|操作员|打印人员|地址|电话|备注|口味[:：]|位置|人数|桌号|台号|支付方式|微信|支付宝|现金|银行卡|团购|谢谢|欢迎|感谢|扫码|开票|技术支持)/;

/** 业态判定线索 */
export const CATEGORY_HINTS: { category: 'fnb' | 'service' | 'retail'; re: RegExp }[] = [
  { category: 'service', re: /收银小单|形象设计|洗吹|剪发|理发|造型|美甲|美容|护理|SPA|技师|标准价|团购|服务[:：]/ },
  { category: 'fnb', re: /堂食|外带|取餐号|点单|餐位费|茶位费|打包费|口味|菜品|咖啡|奶茶|冰淇淋|饮品/ },
  { category: 'retail', re: /超市|便利店|购物小票|会员积分|商品条码|收银台/ },
];

/** 商户名里的噪声词：先剔除再判断，避免整行被黑名单误杀 */
export const MERCHANT_NOISE =
  /欢迎再次光临|欢迎光临|谢谢惠顾|谢谢光临|感谢您的光临|小票|收据|发票|收银小单|消费明细|支付明细|消费单号|消费日期|项目名称|堂食[-—]?已支付|堂食|已支付|外带|打包带走|扫码/g;

/** 商户名黑名单 */
export const MERCHANT_BLACKLIST =
  /小票|收据|发票|收银|欢迎|谢谢|感谢|明细|服务热线|客服|地址|电话|税率|机器编号|流水号|门店电话|营业时间|会员|结算|支付方式|扫码|微信|支付宝|银联|现金|银行卡|操作员|工号|日期|时间|单号|桌号|台号|人数|开台|结账|品名|商品名称|数量|单价|金额|小计|合计|总计|税额|折扣|优惠|技术支持/;

/** 取金额时遇到这些词要截断，防止把后面的数字也捞进来 */
export const AMOUNT_STOP =
  /找零|余额|积分|折扣|优惠|抹零|立减|满减|券|预付|充值|退款|退货|押金|税额|税金|税率|服务费|餐位费|打包费|会员|编号|手机号|电话|地址|单号|日期|时间|收银|打印|人数|桌号|台号|扫码|开票/;

/** 日期 / 时间 */
export const DATE_PATTERN = /(20\d{2})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})(?!\d)/;
export const DATE_COMPACT = /(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/;
export const TIME_PATTERN = /(\d{1,2}):(\d{2})(?::(\d{2}))?/;
