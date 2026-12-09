import type { WallParts } from './types';
import { daysInMonth } from './format';
import {
  getWallParts,
  isValidTimeZone,
  localTimeZone,
  wallAsUtc,
  wallTimeToUtc,
} from './timezone';
import { isNumericTimestamp, parseTimestamp } from './units';
import type { ParsedTimestamp } from './types';

export type ZoneSource = 'offset' | 'assumed' | 'fallback' | 'compact';

export interface DateParseResult {
  ok: boolean;
  utcMillis: number;
  wall: WallParts;
  zoneSource: ZoneSource;
  zoneLabel: string;
  offsetMinutes: number;
  hasTime: boolean;
  fractionalDigits: number | null;
  warning?: string;
  error?: string;
}

export type ClassifiedInput =
  | { kind: 'timestamp'; parsed: ParsedTimestamp }
  | { kind: 'date'; parsed: DateParseResult }
  | { kind: 'empty' };

/** 解析末尾显式时区：Z / UTC / GMT±H / +08:00 / +0800 */
export function parseOffsetToken(token: string): number | null {
  const upper = token.toUpperCase().trim();
  if (upper === 'Z' || upper === 'UTC' || upper === 'GMT') return 0;
  const gmt = /^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(upper);
  if (gmt) {
    const minutes = Number(gmt[2]) * 60 + Number(gmt[3] ?? '0');
    return gmt[1] === '-' ? -minutes : minutes;
  }
  const iso = /^([+-])(\d{2}):?(\d{2})$/.exec(upper);
  if (iso) {
    const minutes = Number(iso[2]) * 60 + Number(iso[3]);
    if (Number(iso[2]) > 23 || Number(iso[3]) > 59) return null;
    return iso[1] === '-' ? -minutes : minutes;
  }
  return null;
}

function normalizeSeparators(text: string): string {
  // 只把「日期部分」的点号换成横线，避免误伤小数秒
  let work = text.replace(/[年月]/g, '-').replace(/[日号]/g, ' ').replace(/\//g, '-');
  const head = /^(\d{4})\.(\d{1,2})\.(\d{1,2})/.exec(work);
  if (head) work = `${head[1]}-${head[2]}-${head[3]}${work.slice(head[0].length)}`;
  return work.replace(/\s+/g, ' ').trim();
}

function buildWall(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  millisecond: number,
): { wall?: WallParts; error?: string } {
  if (year < 1 || year > 9999) return { error: '年份需在 1~9999 之间' };
  if (month < 1 || month > 12) return { error: '月份需在 1~12 之间' };
  if (day < 1 || day > daysInMonth(year, month)) {
    return { error: `${year} 年 ${month} 月只有 ${daysInMonth(year, month)} 天` };
  }
  if (hour > 23 || minute > 59 || second > 59) return { error: '时分秒超出范围' };
  return { wall: { year, month, day, hour, minute, second, millisecond } };
}

/** 解析 datetime-local 输入值（无时区，交给调用方指定时区） */
export function parseDateTimeLocal(value: string): WallParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(
    value.trim(),
  );
  if (!match) return null;
  const [, y, mo, d, h, mi, s = '0', frac = ''] = match;
  const built = buildWall(
    Number(y), Number(mo), Number(d), Number(h), Number(mi), Number(s),
    Number(frac.padEnd(3, '0') || '0'),
  );
  return built.wall ?? null;
}

/** 紧凑格式：20261209 / 20261209210952 */
function parseCompact(text: string, assumedZone: string): DateParseResult | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2}))?$/.exec(text);
  if (!match) return null;
  const [, y, mo, d, h = '0', mi = '0', s = '0'] = match;
  const built = buildWall(Number(y), Number(mo), Number(d), Number(h), Number(mi), Number(s), 0);
  if (!built.wall) return null;
  if (!/^(19|20)\d{2}$/.test(y)) return null;
  return finish(built.wall, 'compact', assumedZone, true, null);
}

function finish(
  wall: WallParts,
  zoneSource: ZoneSource,
  assumedZone: string,
  hasTime: boolean,
  explicitOffset: number | null,
  fractionalDigits: number | null = null,
  warning?: string,
): DateParseResult {
  const zone = isValidTimeZone(assumedZone) ? assumedZone : localTimeZone();
  let utcMillis: number;
  let offsetMinutes: number;
  let zoneLabel: string;

  if (zoneSource === 'offset' && explicitOffset !== null) {
    const sign = explicitOffset >= 0 ? '+' : '-';
    const abs = Math.abs(explicitOffset);
    zoneLabel = `UTC${sign}${Math.floor(abs / 60).toString().padStart(2, '0')}:${(abs % 60)
      .toString()
      .padStart(2, '0')}`;
    offsetMinutes = explicitOffset;
    utcMillis = wallAsUtc(wall) - explicitOffset * 60_000;
  } else {
    utcMillis = wallTimeToUtc(wall, zone);
    offsetMinutes = Math.round((wallAsUtc(wall) - utcMillis) / 60_000);
    zoneLabel = zone;
  }

  // 回环校验：DST 跳变时墙钟时间可能不存在，Intl 会给出相邻时间
  const roundTrip = getWallParts(zoneSource === 'offset' ? 'UTC' : zone, utcMillis);
  if (
    zoneSource !== 'offset' &&
    (roundTrip.year !== wall.year ||
      roundTrip.month !== wall.month ||
      roundTrip.day !== wall.day ||
      roundTrip.hour !== wall.hour ||
      roundTrip.minute !== wall.minute)
  ) {
    warning = '该时刻在此时区可能不存在（夏令时跳变），已按相邻有效时间处理';
  }

  return {
    ok: true,
    utcMillis,
    wall,
    zoneSource,
    zoneLabel,
    offsetMinutes,
    hasTime,
    fractionalDigits,
    warning,
  };
}

/**
 * 解析日期时间文本。支持：
 * - ISO 8601 / RFC 3339：2026-12-09T21:09:52.123+08:00
 * - 常见中英文：2026-12-09 21:09:52、2026/12/9、2026年12月9日 21:09:52、2026.12.09
 * - 12 小时制：2026-12-09 9:09:52 PM
 * - 显式偏移：Z / UTC / GMT+8 / +0800 / -05:30
 * - 紧凑格式：20261209210952
 * - 其余交给 Date.parse 兜底（RFC 2822 等）
 * 未写时区时，按 assumedZone 解释墙钟时间（而不是浏览器本地时区）。
 */
export function parseDateText(text: string, assumedZone: string): DateParseResult {
  const raw = text.trim();
  const failed = (error: string): DateParseResult => ({
    ok: false,
    utcMillis: 0,
    wall: { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 },
    zoneSource: 'assumed',
    zoneLabel: assumedZone,
    offsetMinutes: 0,
    hasTime: false,
    fractionalDigits: null,
    error,
  });

  if (!raw) return failed('请输入日期时间');
  const compact = parseCompact(raw, assumedZone);
  if (compact) return compact;

  let work = normalizeSeparators(raw);

  // 提取尾部显式时区（必须前置空白或位于字符串末尾，避免把 2026-12-09 的 -09 当成偏移）
  let explicitOffset: number | null = null;
  let hasZoneToken = false;
  const tzMatch = /(?:^|\s)?(Z|UTC|GMT[+-]\d{1,2}(?::\d{2})?|[+-]\d{2}:\d{2}|[+-]\d{4})$/i.exec(work);
  if (tzMatch) {
    const token = tzMatch[1];
    explicitOffset = parseOffsetToken(token);
    if (explicitOffset === null) return failed(`无法识别的时区偏移：${token}`);
    hasZoneToken = true;
    work = work.slice(0, tzMatch.index).trim();
  }

  // 提取 AM / PM
  let ampm = '';
  const ampmMatch = /\s*(AM|PM)$/i.exec(work);
  if (ampmMatch) {
    ampm = ampmMatch[1].toUpperCase();
    work = work.slice(0, ampmMatch.index).trim();
  }

  const body = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]+(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:[.,](\d{1,9}))?)?)?$/.exec(
    work,
  );

  if (!body) {
    // 兜底：RFC 2822、英文月份等交给 Date.parse，但要排除纯数字。
    // Date.parse 已经处理了字符串里的显式偏移，这里直接采用它的 UTC 结果，不再二次反解。
    if (isNumericTimestamp(raw)) return failed('纯数字请切换到「时间戳」输入，或使用 14 位紧凑日期');
    const timestamp = Date.parse(raw);
    if (Number.isNaN(timestamp)) return failed('无法识别的日期格式');
    const date = new Date(timestamp);
    const wall: WallParts = {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
      millisecond: date.getMilliseconds(),
    };
    const zone = localTimeZone();
    return {
      ok: true,
      utcMillis: timestamp,
      wall,
      zoneSource: 'fallback',
      zoneLabel: hasZoneToken ? `显式偏移（${tzMatch?.[1]}）` : `${zone}（浏览器推断）`,
      offsetMinutes: -date.getTimezoneOffset(),
      hasTime: true,
      fractionalDigits: null,
      warning: hasZoneToken
        ? '由浏览器解析，字符串中的时区偏移已生效'
        : '由浏览器按本地时区解析，建议写出明确的时区偏移',
    };
  }

  const [, y, mo, d, h = '0', mi = '0', s = '0', frac = ''] = body;
  let hour = Number(h);
  if (ampm) {
    if (hour < 1 || hour > 12) return failed('12 小时制的小时需在 1~12 之间');
    hour = hour % 12 + (ampm === 'PM' ? 12 : 0);
  }
  const millisecond = Number(frac.padEnd(3, '0') || '0');
  const built = buildWall(Number(y), Number(mo), Number(d), hour, Number(mi), Number(s), millisecond);
  if (!built.wall) return failed(built.error ?? '日期不合法');

  const hasTime = Boolean(body[4]);
  const fractionalDigits = frac ? Math.min(frac.length, 9) : null;
  return finish(
    built.wall,
    hasZoneToken ? 'offset' : 'assumed',
    assumedZone,
    hasTime,
    explicitOffset,
    fractionalDigits,
  );
}

/** 统一入口：判断用户粘贴的是时间戳还是日期文本 */
export function classifyInput(text: string, assumedZone: string): ClassifiedInput {
  const raw = text.trim();
  if (!raw) return { kind: 'empty' };
  // 8/14 位纯数字更像紧凑日期，优先按日期解析
  if (/^(19|20)\d{6}(?:\d{6})?$/.test(raw) && /^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])/.test(raw)) {
    const date = parseDateText(raw, assumedZone);
    if (date.ok) return { kind: 'date', parsed: date };
  }
  if (isNumericTimestamp(raw)) return { kind: 'timestamp', parsed: parseTimestamp(raw, 'auto') };
  return { kind: 'date', parsed: parseDateText(raw, assumedZone) };
}
