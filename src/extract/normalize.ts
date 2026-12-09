/**
 * 文本归一化
 *
 * 这一层不做的话，后面所有正则都是白写：
 *   - 全角数字、全角括号在小票 OCR 里极常见
 *   - 热敏纸小字最容易把 0/1/5/8 认成 O/I/S/B
 *   - 但纠错必须限定在"数字和字母混排"的 token 内，否则会把英文单词改烂
 */

export function toHalfWidth(input: string): string {
  return input
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ');
}

const DIGIT_CONFUSION: Record<string, string> = {
  O: '0',
  o: '0',
  Q: '0',
  I: '1',
  l: '1',
  '|': '1',
  '!': '1',
  S: '5',
  B: '8',
};

/** 只匹配"可能是数字"的 token：整段由数字/易混字母/金额符号组成，纯英文单词不进入纠错 */
const NUMERIC_TOKEN = /[0-9OoQIl|!SB¥.,:\-]{2,}/g;

export function fixNumericTokens(text: string): string {
  return text.replace(NUMERIC_TOKEN, (token) => {
    const digits = (token.match(/\d/g) || []).length;
    const hasConfusable = /[OoQIl|!SB]/.test(token);
    if (!hasConfusable) return token;
    // 至少两个数字、或带小数点，才当金额/日期处理。
    // 否则 550ml、B5纸 这类带型号的商品名会被改烂
    if (digits < 2 && !token.includes('.')) return token;
    return token.replace(/[OoQIl|!SB]/g, (c) => DIGIT_CONFUSION[c] ?? c);
  });
}

export function normalizeLine(text: string): string {
  return fixNumericTokens(
    toHalfWidth(text)
      .replace(/[￥¥]/g, '¥')
      .replace(/[．。]/g, '.')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

/**
 * 把日期、时间、长数字编号从文本里摘掉，避免被当成金额。
 * 8 位以上的连续数字基本是紧凑日期 / 单号 / 条码，整体剔除，
 * 否则「单号 2026120812345」的前 8 位既会被误认成日期，也会污染金额候选。
 */
export function stripDates(text: string): string {
  return text
    .replace(/20\d{2}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}(?!\d)\s*日?/g, ' ')
    .replace(/\d{8,}/g, ' ')
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, ' ');
}

export interface MoneyHit {
  value: number;
  decimals: number;
}

export function findMoney(scope: string): MoneyHit[] {
  const re = /(?:¥\s*)?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/g;
  const hits: MoneyHit[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(scope)) !== null) {
    const raw = m[1].replace(/,/g, '');
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0 || value >= 100000) continue;
    const dot = raw.indexOf('.');
    hits.push({ value, decimals: dot >= 0 ? raw.length - dot - 1 : 0 });
  }
  return hits;
}

/**
 * 取金额：小票金额几乎都是两位小数，
 * 优先返回最后一个两位小数的数，避免把数量、件数当成金额
 */
export function pickMoney(scope: string): number | null {
  const hits = findMoney(scope);
  if (!hits.length) return null;
  for (let i = hits.length - 1; i >= 0; i--) {
    if (hits[i].decimals === 2) return hits[i].value;
  }
  return hits[hits.length - 1].value;
}

export const round2 = (n: number): number => Math.round(n * 100) / 100;
