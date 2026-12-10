/**
 * 展示层投影：把 ReceiptV2 收窄成用户关心的 6 个字段
 *
 * 设计原则：
 *   1. 只读投影，不改 ReceiptV2 契约、不碰 src/extract/v2 识别链路。
 *      之前 P0 的证据锚定与 medium Provider 的验收成果完全不受影响。
 *   2. 「商场」不是独立识别字段票面通常把它写在地址或店名里，
 *      这里用启发式从 extras.address / merchant 提取，提取不到返回空串由用户手填。
 *   3. 「日期 / 时间」由 transaction_at（ISO 本地时间）拆开，
 *      与 legacy.ts 的 splitDateTime 保持同一套语义。
 */
import type { ReceiptV2 } from './v2';

/** 结果区展示的 6 个字段（金额用字符串，保留两位小数，空值不显示 0.00） */
export interface ReceiptSummary {
  /** 商场，如「前滩太古里」；提取不到为空串 */
  mall: string;
  /** 店铺 / 商户名 */
  shop: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM:SS ，票面只有时分时补 :00 */
  time: string;
  /** 流水号 / 单号 */
  serialNo: string;
  /** 金额，两位小数字符串；未识别为空串 */
  amount: string;
}

/** 商场名后缀，长词在前避免被短词截断（如「万象天地」先于「广场」） */
const MALL_SUFFIXES = [
  '万象天地', '恒隆广场', '国金中心', '万达广场', '龙湖天街', '购物中心',
  '太古里', '太古汇', '万象城', '万象汇', '大悦城', '天街',
  '广场', '商厦', '百货',
];
const MALL_RE = new RegExp(`([\\u4e00-\\u9fa5]{0,8}(?:${MALL_SUFFIXES.join('|')}))`);
/** 英文商场品牌单独识别，避免被中文前缀正则漏掉 */
const EN_MALL_RE = /\b(IFC|IFS|SKP|K11)\b/i;
/** 命中这些词说明不是商场（服务中心 / 技术中心等），丢弃 */
const NOT_MALL = /服务|办公|技术|数据|商务|会议|物流|产业|科技/;
/** 正则前缀可能吞进门牌号残留（如「588号前滩太古里」→ 削掉「号」），逐个剥掉 */
const MALL_LEAD_NOISE = /^[号弄栋幢座区楼层B1\-/\\]+/i;

function cleanMall(raw: string): string {
  let s = raw.trim();
  if (!s || NOT_MALL.test(s)) return '';
  // 若剥掉前缀噪声后仍是合法商场名（含后缀词），采用剥后的干净版本
  const stripped = s.replace(MALL_LEAD_NOISE, '');
  if (stripped && MALL_SUFFIXES.some((suffix) => stripped.endsWith(suffix))) s = stripped;
  return s;
}

/**
 * 从地址 / 店名启发式提取商场名。
 * 地址优先——店名里的后缀词可能是业态词（如「设计中心」），可靠性低于地址。
 */
export function extractMall(address: string | number | undefined, merchant: string): string {
  const addr = typeof address === 'string' ? address : '';

  const inAddr = MALL_RE.exec(addr);
  if (inAddr) return cleanMall(inAddr[1]);
  const enInAddr = EN_MALL_RE.exec(addr);
  if (enInAddr) return enInAddr[1].toUpperCase();

  // 店名兜底，如「ILDG前滩太古里店」→「前滩太古里」
  // 正则前缀只允许中文，会自动跳过 ILDG 这类英文品牌前缀。
  const inName = MALL_RE.exec(merchant);
  if (inName) return cleanMall(inName[1]);
  const enInName = EN_MALL_RE.exec(merchant);
  if (enInName) return enInName[1].toUpperCase();

  return '';
}

/** ISO 8601 票面本地时间 → 日期 / 时间两段，与 legacy.ts splitDateTime 同语义 */
export function splitDateTime(iso: string | null | undefined): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(iso);
  if (!m) return { date: iso.slice(0, 10), time: '' };
  return { date: m[1], time: `${m[2]}:${m[3]}:${m[4] ?? '00'}` };
}

/** 从 ReceiptV2 投影出 6 个展示字段；金额优先实付，其次应付、原价 */
export function projectReceipt(r: ReceiptV2): ReceiptSummary {
  const { date, time } = splitDateTime(r.transaction_at?.value);
  const amount = r.totals.paid ?? r.totals.payable ?? r.totals.original;

  return {
    mall: extractMall(r.extras.address, r.merchant?.value ?? ''),
    shop: r.merchant?.value ?? '',
    date,
    time,
    serialNo: r.order_no?.value ?? '',
    amount: typeof amount === 'number' && Number.isFinite(amount) ? amount.toFixed(2) : '',
  };
}
