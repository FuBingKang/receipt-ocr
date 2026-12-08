/**
 * 餐饮 + 超市小票规则集
 *
 * 只覆盖这两类单据的常见版式，刻意不做通用化。
 * 加新品类请新建 rules.<category>.ts，不要往这里堆 if。
 */

export type Category = 'food' | 'market';

export interface Anchor {
  label: string;
  re: RegExp;
  /** 权重：命中后作为基础置信度 */
  weight: number;
}

/** 合计类锚点，按权重降序尝试 */
export const TOTAL_ANCHORS: Anchor[] = [
  { label: '实收金额', re: /实收金额|实收合计/, weight: 0.99 },
  { label: '实付', re: /实付金额|实付款?/, weight: 0.97 },
  { label: '应收', re: /应收金额|应收款?/, weight: 0.95 },
  { label: '应付', re: /应付金额|应付款?/, weight: 0.95 },
  { label: '合计', re: /合计|总计|总额|消费合计|商品合计|金额合计|本次消费/, weight: 0.9 },
  { label: '总价', re: /总价|总金额/, weight: 0.85 },
  { label: '小计', re: /小计/, weight: 0.7 },
];

/** 出现这些词的同一行，金额不能当合计 */
export const NEGATIVE_ANCHOR =
  /找零|余额|积分|折扣|优惠|抹零|立减|满减|代金券|券|预付|充值|退款|退货|押金|税额|税金|税率|服务费|餐位费|打包费/;

export const DATE_PATTERN = /(20\d{2})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})/;
export const DATE_COMPACT = /(20\d{2})(\d{2})(\d{2})/;
export const TIME_PATTERN = /(\d{1,2}):(\d{2})(?::\d{2})?/;

/** 商户名黑名单：这些行不是店名 */
export const MERCHANT_BLACKLIST =
  /小票|收据|发票|欢迎光临|谢谢惠顾|欢迎再次|服务热线|客服|地址|电话|税率|机器编号|流水号|收银|门店|营业时间|会员|结算|支付方式|扫码|微信|支付宝|银联|现金|银行卡|操作员|工号|日期|时间|单号|桌号|台号|人数|开台|结账|品名|商品名称|数量|单价|金额|小计|合计|总计|税额|折扣|优惠/;

/**
 * 商户名前缀噪声：小票常把"欢迎光临"和店名印在同一行，
 * 整行丢弃会丢掉店名，所以先剔除噪声词再判断
 */
export const MERCHANT_NOISE = /欢迎再次光临|欢迎光临|谢谢惠顾|谢谢光临|小票|收据|发票/g;

/** 明细行黑名单：这些行不是商品 */
export const ITEM_EXCLUDE =
  /合计|总计|小计|总额|实收|实付|应收|应付|找零|税额|税金|折扣|优惠|抹零|会员|积分|余额|数量|单价|金额|商品名称|品名|欢迎|谢谢|电话|地址|单号|收银|营业员|时间|日期|桌号|台号|人数|支付|微信|支付宝|现金|银行卡|开台|结账|服务费|餐位费|打包费/;

/**
 * 明细行版式，按优先级从上到下匹配
 * 餐饮常见：菜名 数量 金额
 * 超市常见：品名 单价 数量 金额 / 品名 金额
 */
export const ITEM_4COL = /^(.{2,40}?)\s+(\d{1,3}(?:\.\d{1,2})?)\s+(\d{1,4}(?:\.\d{1,2})?)\s+(\d{1,6}\.\d{1,2})$/;
export const ITEM_X_QTY = /^(.{2,40}?)\s*[xX×*]\s*(\d{1,3})\s+(\d{1,6}\.\d{1,2})$/;
export const ITEM_3COL = /^(.{2,40}?)\s+(\d{1,3}(?:\.\d+)?)\s+(\d{1,6}\.\d{1,2})$/;
export const ITEM_NAME_AMOUNT = /^(.{2,40}?)\s{1,}(\d{1,6}\.\d{1,2})$/;

export const TICKET_NO_PATTERNS: RegExp[] = [
  /(?:单号|票号|订单号|流水号|交易号|小票号)\s*[:：]?\s*([A-Za-z0-9\-]{4,})/,
  /(?:No|NO)\.?\s*[:：]?\s*([A-Za-z0-9\-]{4,})/,
];

export const TAX_PATTERNS: RegExp[] = [/税额\s*[:：]?\s*(?:¥\s*)?([\d.]+)/, /税金\s*[:：]?\s*(?:¥\s*)?([\d.]+)/];

/**
 * 附加费：餐饮常见餐位费/茶位费/打包费，超市常见配送费
 * 这些不计入"商品明细"，但会计入合计，交叉校验必须单独加回来
 */
export const CHARGE_PATTERN = /服务费|餐位费|茶位费|打包费|配送费|开瓶费|加工费|餐具费/;

/** 按类别可以覆盖的默认预处理参数 */
export const CATEGORY_PREPROCESS = {
  food: { minWidth: 1000, clipPercent: 0.02 },
  market: { minWidth: 1200, clipPercent: 0.015 },
} as const;
