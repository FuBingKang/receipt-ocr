import type { CalendarInfo, WallParts } from './types';
import {
  getOffsetMinutes,
  getWallParts,
  wallAsUtc,
  wallTimeToUtc,
} from './timezone';

const CN_MONTHS = [
  '一月', '二月', '三月', '四月', '五月', '六月',
  '七月', '八月', '九月', '十月', '十一月', '十二月',
];
const CN_WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const CN_WEEKDAYS_SHORT = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export interface FormatTokenHelp {
  token: string;
  label: string;
  sample: string;
}

export const FORMAT_TOKENS: FormatTokenHelp[] = [
  { token: 'YYYY', label: '四位年份', sample: '2026' },
  { token: 'YY', label: '两位年份', sample: '26' },
  { token: 'MMMM', label: '中文月份', sample: '十二月' },
  { token: 'MMM', label: '数字月份', sample: '12月' },
  { token: 'MM / M', label: '补零 / 不补零月份', sample: '12 / 12' },
  { token: 'DD / D', label: '补零 / 不补零日期', sample: '09 / 9' },
  { token: 'dddd / ddd', label: '星期', sample: '星期三 / 周三' },
  { token: 'HH / H', label: '24 小时制', sample: '21 / 21' },
  { token: 'hh / h', label: '12 小时制', sample: '09 / 9' },
  { token: 'mm / m', label: '分钟', sample: '09 / 9' },
  { token: 'ss / s', label: '秒', sample: '52 / 52' },
  { token: 'SSS / S', label: '毫秒', sample: '123' },
  { token: 'A / a', label: '上午 / 下午', sample: '下午' },
  { token: 'Z / ZZ', label: '时区偏移', sample: '+08:00 / +0800' },
  { token: 'Q', label: '季度', sample: '4' },
  { token: 'W / w', label: 'ISO 周 / 年内周', sample: '50' },
  { token: 'X / x', label: '秒 / 毫秒时间戳', sample: '1765285792' },
  { token: '[...]', label: '原样输出', sample: '[UTC] → UTC' },
];

export interface PresetFormat {
  label: string;
  pattern: string;
}

export const PRESET_FORMATS: PresetFormat[] = [
  { label: '标准日期时间', pattern: 'YYYY-MM-DD HH:mm:ss' },
  { label: '带毫秒', pattern: 'YYYY-MM-DD HH:mm:ss.SSS' },
  { label: 'ISO 8601 带偏移', pattern: 'YYYY-MM-DD[T]HH:mm:ss.SSSZ' },
  { label: '斜杠分隔', pattern: 'YYYY/MM/DD HH:mm:ss' },
  { label: '中文日期', pattern: 'YYYY年M月D日 dddd HH:mm:ss' },
  { label: 'RFC 风格', pattern: 'ddd, DD MMM YYYY HH:mm:ss ZZ' },
  { label: '文件名', pattern: 'YYYYMMDD_HHmmss' },
  { label: '仅日期', pattern: 'YYYY-MM-DD' },
  { label: '仅时间', pattern: 'HH:mm:ss.SSS' },
  { label: '秒时间戳', pattern: 'X' },
  { label: '毫秒时间戳', pattern: 'x' },
];

/** 用 setUTCFullYear 构造纯 UTC 日期毫秒，规避 Date.UTC 对 0~99 年的映射 */
export function utcDateMillis(year: number, month: number, day: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 30;
}

/** ISO 8601 周数（周一为一周起点，含 1 月 4 日的那周为第 1 周） */
export function isoWeekInfo(year: number, month: number, day: number): { week: number; year: number } {
  const target = utcDateMillis(year, month, day);
  const mondayIndex = (new Date(target).getUTCDay() + 6) % 7;
  const thursday = target + (3 - mondayIndex) * 86_400_000;
  const isoYear = new Date(thursday).getUTCFullYear();
  const jan4 = utcDateMillis(isoYear, 1, 4);
  const jan4Index = (new Date(jan4).getUTCDay() + 6) % 7;
  const week1Monday = jan4 - jan4Index * 86_400_000;
  return { week: Math.floor((thursday - week1Monday) / (7 * 86_400_000)) + 1, year: isoYear };
}

/** 儒略日（当天 00:00 UTC 对应 JD 的 .5），天文学常用 */
export function julianDay(year: number, month: number, day: number): number {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + day + b - 1524.5;
}

export function calendarInfo(utcMillis: number, timeZone: string): CalendarInfo {
  const wall = getWallParts(timeZone, utcMillis);
  const { year, month, day } = wall;
  const weekdayIndex = new Date(utcDateMillis(year, month, day)).getUTCDay();
  const dayOfYear =
    Math.round((utcDateMillis(year, month, day) - utcDateMillis(year, 1, 1)) / 86_400_000) + 1;
  const iso = isoWeekInfo(year, month, day);
  const dayStart = wallTimeToUtc(
    { ...wall, hour: 0, minute: 0, second: 0, millisecond: 0 },
    timeZone,
  );
  const dayEnd = wallTimeToUtc(
    { ...wall, hour: 23, minute: 59, second: 59, millisecond: 999 },
    timeZone,
  );

  return {
    weekday: CN_WEEKDAYS[weekdayIndex],
    weekdayShort: CN_WEEKDAYS_SHORT[weekdayIndex],
    isoWeek: iso.week,
    isoYear: iso.year,
    weekOfYear: Math.ceil(dayOfYear / 7),
    quarter: Math.ceil(month / 3),
    dayOfYear,
    daysInMonth: daysInMonth(year, month),
    daysInYear: isLeapYear(year) ? 366 : 365,
    isLeapYear: isLeapYear(year),
    dayStartMillis: dayStart,
    dayEndMillis: dayEnd,
    julianDay: julianDay(year, month, day),
    dayStartUnix: Math.floor(dayStart / 1000).toString(),
    dayEndUnix: Math.floor(dayEnd / 1000).toString(),
  };
}

const TOKEN_RE =
  /YYYY|YY|MMMM|MMM|MM|M|dddd|ddd|DD|D|HH|H|hh|h|SSS|SS|S|ss|s|mm|m|ZZ|Z|A|a|Q|X|x|W|w/g;

export interface FormatContext {
  offsetMinutes: number;
  millis: number;
}

function offsetToken(minutes: number, compact: boolean): string {
  const sign = minutes >= 0 ? '+' : '-';
  const abs = Math.abs(minutes);
  const hh = Math.floor(abs / 60).toString().padStart(2, '0');
  const mm = (abs % 60).toString().padStart(2, '0');
  return `${sign}${hh}${compact ? '' : ':'}${mm}`;
}

/**
 * 自定义模板格式化（语法对齐 dayjs / moment 常用 token）。
 * 方括号 [...] 内原样输出；作用于「给定时区的墙钟时间」。
 */
export function formatWall(pattern: string, parts: WallParts, ctx: FormatContext): string {
  const literals: string[] = [];
  const work = pattern.replace(/\[([^\]]*)\]/g, (_match, inner: string) => {
    const index = literals.push(inner) - 1;
    return `\u0000${index}\u0000`;
  });

  const pad = (value: number, size = 2): string => value.toString().padStart(size, '0');
  const { year, month, day, hour, minute, second, millisecond } = parts;
  const weekdayIndex = new Date(utcDateMillis(year, month, day)).getUTCDay();
  const hour12 = hour % 12 || 12;
  const iso = isoWeekInfo(year, month, day);
  const dayOfYear =
    Math.round((utcDateMillis(year, month, day) - utcDateMillis(year, 1, 1)) / 86_400_000) + 1;

  const map: Record<string, string> = {
    YYYY: pad(year, 4),
    YY: pad(year % 100),
    MMMM: CN_MONTHS[month - 1] ?? String(month),
    MMM: `${month}月`,
    MM: pad(month),
    M: String(month),
    dddd: CN_WEEKDAYS[weekdayIndex],
    ddd: CN_WEEKDAYS_SHORT[weekdayIndex],
    DD: pad(day),
    D: String(day),
    HH: pad(hour),
    H: String(hour),
    hh: pad(hour12),
    h: String(hour12),
    mm: pad(minute),
    m: String(minute),
    ss: pad(second),
    s: String(second),
    SSS: pad(millisecond, 3),
    SS: pad(millisecond, 3).slice(0, 2),
    S: pad(millisecond, 3).slice(0, 1),
    A: hour < 12 ? '上午' : '下午',
    a: hour < 12 ? '上午' : '下午',
    Z: offsetToken(ctx.offsetMinutes, false),
    ZZ: offsetToken(ctx.offsetMinutes, true),
    Q: String(Math.ceil(month / 3)),
    W: String(iso.week),
    w: String(Math.ceil(dayOfYear / 7)),
    X: String(Math.floor(ctx.millis / 1000)),
    x: String(ctx.millis),
  };

  const replaced = work.replace(TOKEN_RE, (token) => map[token] ?? token);
  return replaced.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => literals[Number(index)] ?? '');
}

/** 在指定时区按模板格式化某个时刻 */
export function formatInZone(pattern: string, utcMillis: number, timeZone: string): string {
  return formatWall(pattern, getWallParts(timeZone, utcMillis), {
    offsetMinutes: getOffsetMinutes(timeZone, utcMillis),
    millis: utcMillis,
  });
}

/** 精确的时长分解文本，如「3 天 4 小时 5 分 6 秒」 */
export function durationText(millis: number, withMs = false): string {
  const negative = millis < 0;
  let rest = Math.abs(Math.trunc(millis));
  const days = Math.floor(rest / 86_400_000);
  rest -= days * 86_400_000;
  const hours = Math.floor(rest / 3_600_000);
  rest -= hours * 3_600_000;
  const minutes = Math.floor(rest / 60_000);
  rest -= minutes * 60_000;
  const seconds = Math.floor(rest / 1000);
  const ms = rest - seconds * 1000;
  const chunks: string[] = [];
  if (days) chunks.push(`${days} 天`);
  if (hours) chunks.push(`${hours} 小时`);
  if (minutes) chunks.push(`${minutes} 分`);
  if (seconds || (!chunks.length && !withMs)) chunks.push(`${seconds} 秒`);
  if (withMs && (ms || !chunks.length)) chunks.push(`${ms} 毫秒`);
  return `${negative ? '-' : ''}${chunks.join(' ') || '0 秒'}`;
}

/** 相对时间（中文），超过 30 天用月/年近似 */
export function relativeTime(targetMillis: number, nowMillis: number): string {
  const diff = targetMillis - nowMillis;
  const abs = Math.abs(diff);
  if (abs < 5_000) return diff >= 0 ? '几秒后' : '刚刚';

  const rtf = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });
  const sign = diff >= 0 ? 1 : -1;
  if (abs < 60_000) return rtf.format(sign * Math.round(abs / 1000), 'second');
  if (abs < 3_600_000) return rtf.format(sign * Math.round(abs / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(sign * Math.round(abs / 3_600_000), 'hour');
  if (abs < 30 * 86_400_000) return rtf.format(sign * Math.round(abs / 86_400_000), 'day');
  if (abs < 365 * 86_400_000) return rtf.format(sign * Math.round(abs / (30.44 * 86_400_000)), 'month');
  return rtf.format(sign * Number((abs / (365.2425 * 86_400_000)).toFixed(1)), 'year');
}

export { wallAsUtc };
