import type {
  BatchOptions,
  BatchRow,
  ConversionResult,
  Duration,
  OutputItem,
  Unit,
  ZoneRow,
} from './types';
import {
  decimalSeconds,
  isoWithNanos,
  nanoFraction,
  parseTimestamp,
  precisionStrings,
  UNIT_MAP,
} from './units';
import {
  calendarInfo,
  daysInMonth,
  durationText,
  formatInZone,
  formatWall,
  relativeTime,
  utcDateMillis,
} from './format';
import {
  getOffsetMinutes,
  getWallParts,
  isDst,
  isValidTimeZone,
  localTimeZone,
  offsetLabel,
  timezoneLabel,
  wallTimeToUtc,
} from './timezone';
import { classifyInput, parseDateText } from './parse';

export const DEFAULT_ZONE_IDS: string[] = Array.from(
  new Set([
    localTimeZone(),
    'UTC',
    'Asia/Shanghai',
    'Asia/Tokyo',
    'Asia/Singapore',
    'Europe/London',
    'America/New_York',
    'America/Los_Angeles',
    'Australia/Sydney',
  ]),
);

const STD = 'YYYY-MM-DD HH:mm:ss';
const STD_MS = 'YYYY-MM-DD HH:mm:ss.SSS';

function diffLabel(deltaMinutes: number): string {
  if (deltaMinutes === 0) return '基准';
  const sign = deltaMinutes > 0 ? '+' : '-';
  const abs = Math.abs(deltaMinutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h && m) return `${sign}${h} 小时 ${m} 分`;
  if (h) return `${sign}${h} 小时`;
  return `${sign}${m} 分`;
}

function buildZoneRows(millis: number, displayZone: string, zoneIds: string[]): ZoneRow[] {
  const baseOffset = getOffsetMinutes(displayZone, millis);
  return zoneIds.map((id) => {
    const parts = getWallParts(id, millis);
    const offsetMinutes = getOffsetMinutes(id, millis);
    const weekday = formatWall('ddd', parts, { offsetMinutes, millis });
    return {
      id,
      label: timezoneLabel(id),
      local: formatWall(STD, parts, { offsetMinutes, millis }),
      weekday,
      offset: offsetLabel(offsetMinutes),
      offsetMinutes,
      diff: diffLabel(offsetMinutes - baseOffset),
      isDst: isDst(id, millis),
      isBase: id === displayZone,
    };
  });
}

/** 把纳秒时间戳组装成视图需要的完整结果 */
export function buildConversion(
  raw: string,
  unit: Unit,
  displayZone: string,
  zoneIds: string[] = DEFAULT_ZONE_IDS,
  nowMillis: number = Date.now(),
): ConversionResult {
  const parsed = parseTimestamp(raw, unit);
  const zone = isValidTimeZone(displayZone) ? displayZone : localTimeZone();
  const millis = parsed.ok ? parsed.millis : 0;
  const wall = getWallParts(zone, millis);
  const offsetMinutes = getOffsetMinutes(zone, millis);
  const ctx = { offsetMinutes, millis };
  const utcWall = getWallParts('UTC', millis);
  const precision = precisionStrings(parsed.nanos);
  const cal = calendarInfo(millis, zone);
  const warnings: string[] = [];

  if (!parsed.ok) {
    return {
      parsed,
      displayZone: zone,
      outputs: [],
      calendar: calendarInfo(0, zone),
      relative: '',
      zones: [],
      warnings: [parsed.error ?? '无法解析'],
    };
  }

  if (parsed.adjusted) {
    warnings.push(
      `按位数本应识别为${UNIT_MAP[parsed.guessedUnit].label}，但该解释年份明显不合理，已自动改用${UNIT_MAP[parsed.unit].label}；如不符请手动指定单位`,
    );
  }
  const subMs = nanoFraction(parsed.nanos).slice(3) !== '000000';
  if (subMs) {
    warnings.push('原始精度高于毫秒：JavaScript Date / 大多数语言只会保留到毫秒，ISO 8601 纳秒格式已保留完整精度');
  }
  const seconds = Number(precision.s);
  if (seconds > 2_147_483_647 || seconds < -2_147_483_648) {
    warnings.push('超出 32 位有符号整数范围（2038-01-19 03:14:07 UTC），使用 32 位 time_t 的旧系统会溢出');
  }
  if (parsed.nanos < 0n) warnings.push('这是 1970-01-01 之前的负时间戳');
  if (wall.year > 9999 || wall.year < 1) warnings.push('年份超出 1~9999，部分系统无法表示');

  const outputs: OutputItem[] = [
    { label: '本地时间', value: formatWall(STD_MS, wall, ctx), hint: zone, group: '标准格式', mono: true },
    { label: 'UTC 时间', value: formatWall(STD_MS, utcWall, { offsetMinutes: 0, millis }), hint: 'UTC+00:00', group: '标准格式', mono: true },
    { label: 'ISO 8601 · UTC', value: new Date(millis).toISOString(), hint: '毫秒精度', group: '标准格式', mono: true },
    {
      label: 'ISO 8601 · 纳秒',
      value: isoWithNanos(parsed.nanos, 9),
      hint: '保留完整纳秒',
      group: '标准格式',
      mono: true,
    },
    {
      label: 'ISO 8601 · 带偏移',
      value: formatWall('YYYY-MM-DD[T]HH:mm:ss.SSSZ', wall, ctx),
      hint: zone,
      group: '标准格式',
      mono: true,
    },
    { label: 'RFC 2822 / HTTP', value: new Date(millis).toUTCString(), hint: '邮件、HTTP 头', group: '标准格式', mono: true },
    { label: 'MySQL DATETIME', value: formatWall('YYYY-MM-DD HH:mm:ss', wall, ctx), hint: '无时区信息', group: '标准格式', mono: true },
    { label: '中文可读', value: formatWall('YYYY年M月D日 dddd HH:mm:ss', wall, ctx), group: '标准格式', mono: true },
    { label: '日志 / 文件名', value: formatWall('YYYYMMDD_HHmmss', wall, ctx), group: '标准格式', mono: true },
    { label: '相对现在', value: relativeTime(millis, nowMillis), group: '时间细节' },
    { label: '星期', value: cal.weekday, group: '时间细节' },
    { label: 'ISO 周', value: `${cal.isoYear}-W${cal.isoWeek.toString().padStart(2, '0')}`, group: '时间细节' },
    { label: '第几季度 / 年内第几天', value: `Q${cal.quarter} · 第 ${cal.dayOfYear} 天 / ${cal.daysInYear} 天`, group: '时间细节' },
    { label: '当月天数 / 闰年', value: `${cal.daysInMonth} 天 · ${cal.isLeapYear ? '闰年' : '平年'}`, group: '时间细节' },
    { label: '当日 00:00 的 Unix 秒', value: cal.dayStartUnix, hint: zone, group: '时间细节', mono: true },
    { label: '当日 23:59:59 的 Unix 秒', value: cal.dayEndUnix, hint: zone, group: '时间细节', mono: true },
    { label: '儒略日 JD', value: cal.julianDay.toFixed(1), group: '时间细节', mono: true },
    { label: '秒 (s)', value: precision.s, hint: '10 位 · Unix', group: '精度换算', mono: true },
    { label: '毫秒 (ms)', value: precision.ms, hint: '13 位 · JavaScript', group: '精度换算', mono: true },
    { label: '微秒 (µs)', value: precision.us, hint: '16 位', group: '精度换算', mono: true },
    { label: '纳秒 (ns)', value: precision.ns, hint: '19 位', group: '精度换算', mono: true },
    { label: '十进制秒', value: decimalSeconds(parsed.nanos), hint: '小数部分完整保留', group: '精度换算', mono: true },
  ];

  return {
    parsed,
    displayZone: zone,
    outputs,
    calendar: cal,
    relative: relativeTime(millis, nowMillis),
    zones: buildZoneRows(millis, zone, zoneIds),
    warnings,
  };
}

/** 日期文本 → 四种精度的时间戳 */
export function dateToTimestamps(text: string, assumedZone: string): {
  ok: boolean;
  millis: number;
  values: OutputItem[];
  note: string;
  error?: string;
} {
  const result = parseDateText(text, assumedZone);
  if (!result.ok) return { ok: false, millis: 0, values: [], note: '', error: result.error };
  const nanos = BigInt(result.utcMillis) * 1_000_000n;
  const precision = precisionStrings(nanos);
  const values: OutputItem[] = [
    { label: '秒 (s)', value: precision.s, group: '精度换算', mono: true },
    { label: '毫秒 (ms)', value: precision.ms, group: '精度换算', mono: true },
    { label: '微秒 (µs)', value: precision.us, group: '精度换算', mono: true },
    { label: '纳秒 (ns)', value: precision.ns, group: '精度换算', mono: true },
    { label: 'ISO 8601 · UTC', value: new Date(result.utcMillis).toISOString(), group: '标准格式', mono: true },
    { label: '带时区偏移', value: formatInZone('YYYY-MM-DD[T]HH:mm:ss.SSSZ', result.utcMillis, assumedZone), group: '标准格式', mono: true },
  ];
  const zoneNote =
    result.zoneSource === 'offset'
      ? `已按字符串中的显式偏移 ${result.zoneLabel} 解析`
      : result.zoneSource === 'fallback'
        ? `由浏览器按 ${result.zoneLabel} 解析`
        : result.hasTime
          ? `未写时区，按 ${result.zoneLabel} 的墙钟时间解释`
          : `未写时间，按 ${result.zoneLabel} 当天 00:00:00 解释`;
  return {
    ok: true,
    millis: result.utcMillis,
    values,
    note: [zoneNote, result.warning].filter(Boolean).join(' · '),
  };
}

/** 批量转换：每行自动判断是时间戳还是日期 */
export function batchConvert(lines: string[], opts: BatchOptions): BatchRow[] {
  const outputValue = (millis: number): string => {
    if (opts.output === 'timestamp') return millis.toString();
    if (opts.output === 'seconds') return Math.floor(millis / 1000).toString();
    return formatInZone(opts.pattern || STD, millis, opts.outputZone);
  };

  return lines.map((raw) => {
    const text = raw.trim();
    if (!text) return { input: raw, kind: '空', value: '', note: '', ok: false };

    if (opts.inputKind === 'timestamp') {
      const parsed = parseTimestamp(text, 'auto');
      if (!parsed.ok) return { input: text, kind: '错误', value: '', note: parsed.error ?? '', ok: false };
      return {
        input: text,
        kind: '时间戳',
        value: outputValue(parsed.millis),
        note: `识别为${UNIT_MAP[parsed.unit].label}${parsed.adjusted ? '（已修正）' : ''}`,
        ok: true,
      };
    }

    if (opts.inputKind === 'date') {
      const result = parseDateText(text, opts.assumedZone);
      if (!result.ok) return { input: text, kind: '错误', value: '', note: result.error ?? '', ok: false };
      return {
        input: text,
        kind: '日期',
        value: outputValue(result.utcMillis),
        note: result.zoneSource === 'offset' ? '含显式时区' : `按 ${opts.assumedZone} 解释`,
        ok: true,
      };
    }

    const classified = classifyInput(text, opts.assumedZone);
    if (classified.kind === 'timestamp') {
      const parsed = classified.parsed;
      if (!parsed.ok) return { input: text, kind: '错误', value: '', note: parsed.error ?? '', ok: false };
      return {
        input: text,
        kind: '时间戳',
        value: outputValue(parsed.millis),
        note: `识别为${UNIT_MAP[parsed.unit].label}${parsed.adjusted ? '（已修正）' : ''}`,
        ok: true,
      };
    }
    if (classified.kind === 'date') {
      const result = classified.parsed;
      if (!result.ok) return { input: text, kind: '错误', value: '', note: result.error ?? '', ok: false };
      return {
        input: text,
        kind: '日期',
        value: outputValue(result.utcMillis),
        note: result.zoneSource === 'offset' ? '含显式时区' : `按 ${opts.assumedZone} 解释`,
        ok: true,
      };
    }
    return { input: raw, kind: '空', value: '', note: '', ok: false };
  });
}

export interface TimeDiff {
  millis: number;
  text: string;
  totalSeconds: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  milliseconds: number;
}

export function diffTimes(aMillis: number, bMillis: number): TimeDiff {
  const delta = bMillis - aMillis;
  const abs = Math.abs(delta);
  let rest = abs;
  const days = Math.floor(rest / 86_400_000);
  rest -= days * 86_400_000;
  const hours = Math.floor(rest / 3_600_000);
  rest -= hours * 3_600_000;
  const minutes = Math.floor(rest / 60_000);
  rest -= minutes * 60_000;
  const seconds = Math.floor(rest / 1000);
  const milliseconds = rest - seconds * 1000;
  return {
    millis: delta,
    text: `${delta >= 0 ? 'B 比 A 晚' : 'B 比 A 早'} ${durationText(abs, true)}`,
    totalSeconds: delta / 1000,
    days,
    hours,
    minutes,
    seconds,
    milliseconds,
  };
}

/** 按日历语义做加减（月份进位、闰年、跨日都正确，不受 DST 影响） */
export function addDuration(baseMillis: number, delta: Duration, zone: string): number {
  const base = getWallParts(zone, baseMillis);

  // 日期部分：先加天，再加月/年
  const dayShifted = new Date(utcDateMillis(base.year, base.month, base.day) + delta.days * 86_400_000);
  let year = dayShifted.getUTCFullYear();
  let month = dayShifted.getUTCMonth() + 1;
  let day = dayShifted.getUTCDate();
  const totalMonths = year * 12 + (month - 1) + delta.years * 12 + delta.months;
  year = Math.floor(totalMonths / 12);
  month = (((totalMonths % 12) + 12) % 12) + 1;
  day = Math.min(day, daysInMonth(year, month));

  // 时间部分：允许溢出到相邻日期
  const timeMs =
    base.hour * 3_600_000 +
    base.minute * 60_000 +
    base.second * 1000 +
    base.millisecond +
    delta.hours * 3_600_000 +
    delta.minutes * 60_000 +
    delta.seconds * 1000 +
    delta.milliseconds;
  const carryDays = Math.floor(timeMs / 86_400_000);
  let timeRest = ((timeMs % 86_400_000) + 86_400_000) % 86_400_000;
  const finalDate = new Date(utcDateMillis(year, month, day) + carryDays * 86_400_000);
  const wall = {
    year: finalDate.getUTCFullYear(),
    month: finalDate.getUTCMonth() + 1,
    day: finalDate.getUTCDate(),
    hour: Math.floor(timeRest / 3_600_000),
    minute: 0,
    second: 0,
    millisecond: 0,
  };
  timeRest -= wall.hour * 3_600_000;
  wall.minute = Math.floor(timeRest / 60_000);
  timeRest -= wall.minute * 60_000;
  wall.second = Math.floor(timeRest / 1000);
  wall.millisecond = timeRest - wall.second * 1000;

  return wallTimeToUtc(wall, zone);
}

export { durationText, relativeTime, formatInZone };
