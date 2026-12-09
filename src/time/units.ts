import type { ConcreteUnit, ParsedTimestamp, Unit, UnitMeta } from './types';

/**
 * 单位表。scale 的含义：把「以该单位计的数值」换算为纳秒，需要乘以 10^scale。
 * 例：1 秒 = 10^9 纳秒 → scale 9；1 毫秒 = 10^6 纳秒 → scale 6。
 * 用 scale 而不是 bigint 常量，是为了让 decimalToScaled 直接把带小数的输入
 * （如 1700000000.123456789）无损地转成纳秒 BigInt。
 */
export const UNITS: UnitMeta[] = [
  { key: 's', label: '秒', short: 's', digits: '10 位', scale: 9, note: 'Unix 时间戳，最常见' },
  { key: 'ms', label: '毫秒', short: 'ms', digits: '13 位', scale: 6, note: 'JavaScript / Java 默认' },
  { key: 'us', label: '微秒', short: 'µs', digits: '16 位', scale: 3, note: 'Python time / Linux' },
  { key: 'ns', label: '纳秒', short: 'ns', digits: '19 位', scale: 0, note: 'Go / Rust / System.nanoTime' },
];

export const UNIT_MAP: Record<ConcreteUnit, UnitMeta> = {
  s: UNITS[0],
  ms: UNITS[1],
  us: UNITS[2],
  ns: UNITS[3],
};

/** JavaScript Date 能表示的最大绝对毫秒数（±8.64e15，约 ±275760 年） */
export const MAX_DATE_MILLIS = 8_640_000_000_000_000;

/** BigInt 除法默认向零截断，负数会算错时刻，这里统一成 floor 语义 */
export function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a < 0n && a % b !== 0n ? q - 1n : q;
}

/**
 * 把任意十进制字符串（支持符号、小数、科学计数法、千分位）按 10^scale 放大成 BigInt。
 * 例：decimalToScaled('1.5', 3) === 1500n。
 * 不经过 Number，避免 19 位纳秒与小数秒的精度损失。
 */
export function decimalToScaled(text: string, scale: number): bigint | null {
  const cleaned = text.trim().replace(/[\s,_]/g, '');
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(cleaned);
  if (!match) return null;
  const [, sign, intPart = '', fracPart = '', expPart = '0'] = match;
  if (!intPart && !fracPart) return null;

  const exp = Number(expPart);
  if (!Number.isSafeInteger(exp) || Math.abs(exp) > 1000) return null;
  const shift = exp - fracPart.length + scale;
  if (Math.abs(shift) > 1000) return null;

  let value = BigInt(intPart + fracPart || '0');
  if (shift >= 0) value *= 10n ** BigInt(shift);
  else value /= 10n ** BigInt(-shift);
  return sign === '-' ? -value : value;
}

/** 按整数位数猜单位：10 位秒 / 13 位毫秒 / 16 位微秒 / 19 位纳秒 */
export function detectUnitByDigits(raw: string): ConcreteUnit {
  const cleaned = raw.replace(/[+-]/g, '').replace(/[\s,_]/g, '');
  const integerPart = cleaned.split(/[.eE]/)[0].replace(/^0+/, '');
  const digits = integerPart.length || 1;
  if (digits <= 10) return 's';
  if (digits <= 13) return 'ms';
  if (digits <= 16) return 'us';
  return 'ns';
}

/** 判断按某单位解释后是否落在「像正常业务时间」的年份区间内 */
function plausible(nanos: bigint | null): boolean {
  if (nanos === null) return false;
  const millis = floorDiv(nanos, 1_000_000n);
  return (
    millis >= -2_208_988_800_000n && // 1900-01-01
    millis <= 7_258_118_400_000n // 2200-01-01
  );
}

export function isNumericTimestamp(text: string): boolean {
  return /^[+-]?[\d\s,_.eE]+$/.test(text.trim()) && /\d/.test(text);
}

/**
 * 解析时间戳字符串。
 * - unit='auto'：先按位数猜，若猜出的年份明显不合理（例如 19 位被当成秒），
 *   再依次尝试其他单位，挑一个落在 1900~2200 的解释。
 * - 返回纳秒 BigInt 与毫秒 number；毫秒仅供 Date/Intl 使用。
 */
export function parseTimestamp(raw: string, unit: Unit = 'auto'): ParsedTimestamp {
  const text = raw.trim();
  const guessed = detectUnitByDigits(text);
  const fallback: ParsedTimestamp = {
    ok: false,
    raw: text,
    unit: 's',
    autoDetected: true,
    guessedUnit: guessed,
    adjusted: false,
    nanos: 0n,
    millis: 0,
  };

  if (!text) return { ...fallback, error: '请输入时间戳' };
  if (!isNumericTimestamp(text)) return { ...fallback, error: '不是合法的数字时间戳' };

  let chosen: ConcreteUnit = unit === 'auto' ? guessed : unit;
  let nanos = decimalToScaled(text, UNIT_MAP[chosen].scale);
  let adjusted = false;

  if (unit === 'auto' && !plausible(nanos)) {
    for (const meta of UNITS) {
      if (meta.key === chosen) continue;
      const candidate = decimalToScaled(text, meta.scale);
      if (plausible(candidate)) {
        chosen = meta.key;
        nanos = candidate;
        adjusted = true;
        break;
      }
    }
  }

  if (nanos === null) return { ...fallback, error: '数字格式无法解析' };

  const millisBig = floorDiv(nanos, 1_000_000n);
  if (millisBig > BigInt(MAX_DATE_MILLIS) || millisBig < -BigInt(MAX_DATE_MILLIS)) {
    return {
      ...fallback,
      unit: chosen,
      nanos,
      error: '超出 JavaScript Date 可表示范围（±8.64×10¹⁵ 毫秒，约 ±275760 年）',
    };
  }

  return {
    ok: true,
    raw: text,
    unit: chosen,
    autoDetected: unit === 'auto',
    guessedUnit: guessed,
    adjusted,
    nanos,
    millis: Number(millisBig),
  };
}

/** 纳秒 → 各精度的整数字符串（负数按 floor，符合 Unix 时间戳惯例） */
export function precisionStrings(nanos: bigint): Record<ConcreteUnit | 'decimalSeconds', string> {
  return {
    s: floorDiv(nanos, 1_000_000_000n).toString(),
    ms: floorDiv(nanos, 1_000_000n).toString(),
    us: floorDiv(nanos, 1_000n).toString(),
    ns: nanos.toString(),
    decimalSeconds: decimalSeconds(nanos),
  };
}

/** 精确的十进制秒字符串，负数用「符号 + 绝对值」拼接，避免 -1.999999999 这类错误 */
export function decimalSeconds(nanos: bigint): string {
  const negative = nanos < 0n;
  const abs = negative ? -nanos : nanos;
  const whole = abs / 1_000_000_000n;
  const frac = (abs % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '');
  const tail = frac ? `.${frac}` : '';
  return `${negative ? '-' : ''}${whole}${tail}`;
}

/** 纳秒的小数部分（0~999999999，永远非负），用于拼 ISO 8601 扩展格式 */
export function nanoFraction(nanos: bigint): string {
  const mod = ((nanos % 1_000_000_000n) + 1_000_000_000n) % 1_000_000_000n;
  return mod.toString().padStart(9, '0');
}

/**
 * 带纳秒精度的 ISO 8601 UTC 字符串（Date 只有毫秒精度，小数部分由纳秒补上）。
 * 例：-1n → 1969-12-31T23:59:59.999999999Z
 */
export function isoWithNanos(nanos: bigint, fractionDigits = 9): string {
  const millis = Number(floorDiv(nanos, 1_000_000n));
  const date = new Date(millis);
  const base = [
    date.getUTCFullYear().toString().padStart(4, '0'),
    '-',
    (date.getUTCMonth() + 1).toString().padStart(2, '0'),
    '-',
    date.getUTCDate().toString().padStart(2, '0'),
    'T',
    date.getUTCHours().toString().padStart(2, '0'),
    ':',
    date.getUTCMinutes().toString().padStart(2, '0'),
    ':',
    date.getUTCSeconds().toString().padStart(2, '0'),
  ].join('');
  const frac = nanoFraction(nanos).slice(0, fractionDigits);
  return `${base}${fractionDigits > 0 ? `.${frac}` : ''}Z`;
}

/** 当前时刻的纳秒时间戳（毫秒精度由 Date 提供，其余补零） */
export function nowNanos(): bigint {
  return BigInt(Date.now()) * 1_000_000n;
}

export function nanosToMillis(nanos: bigint): number {
  return Number(floorDiv(nanos, 1_000_000n));
}
