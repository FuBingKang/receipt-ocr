import type { WallParts } from './types';

export interface TzPreset {
  id: string;
  label: string;
  group: string;
}

/** 常用时区快捷项（完整 IANA 列表由 allTimeZoneIds 提供） */
export const TZ_PRESETS: TzPreset[] = [
  { id: 'UTC', label: '协调世界时 UTC', group: '常用' },
  { id: 'Asia/Shanghai', label: '中国标准时间 · 北京/上海', group: '常用' },
  { id: 'Asia/Tokyo', label: '日本 · 东京', group: '常用' },
  { id: 'Asia/Singapore', label: '新加坡', group: '常用' },
  { id: 'America/New_York', label: '美国东部 · 纽约', group: '常用' },
  { id: 'America/Los_Angeles', label: '美国西部 · 洛杉矶', group: '常用' },
  { id: 'Europe/London', label: '英国 · 伦敦', group: '常用' },
  { id: 'Europe/Paris', label: '欧洲中部 · 巴黎', group: '常用' },

  { id: 'Asia/Hong_Kong', label: '中国香港', group: '亚洲' },
  { id: 'Asia/Taipei', label: '中国台北', group: '亚洲' },
  { id: 'Asia/Macau', label: '中国澳门', group: '亚洲' },
  { id: 'Asia/Seoul', label: '韩国 · 首尔', group: '亚洲' },
  { id: 'Asia/Kolkata', label: '印度 · 新德里', group: '亚洲' },
  { id: 'Asia/Dubai', label: '阿联酋 · 迪拜', group: '亚洲' },
  { id: 'Asia/Bangkok', label: '泰国 · 曼谷', group: '亚洲' },
  { id: 'Asia/Jakarta', label: '印尼 · 雅加达', group: '亚洲' },

  { id: 'Europe/Berlin', label: '德国 · 柏林', group: '欧洲' },
  { id: 'Europe/Moscow', label: '俄罗斯 · 莫斯科', group: '欧洲' },
  { id: 'Europe/Istanbul', label: '土耳其 · 伊斯坦布尔', group: '欧洲' },

  { id: 'America/Chicago', label: '美国中部 · 芝加哥', group: '美洲' },
  { id: 'America/Denver', label: '美国山地 · 丹佛', group: '美洲' },
  { id: 'America/Sao_Paulo', label: '巴西 · 圣保罗', group: '美洲' },
  { id: 'America/Toronto', label: '加拿大 · 多伦多', group: '美洲' },

  { id: 'Australia/Sydney', label: '澳大利亚 · 悉尼', group: '大洋洲' },
  { id: 'Pacific/Auckland', label: '新西兰 · 奥克兰', group: '大洋洲' },
];

/** supportedValuesOf 不可用时的兜底，保证下拉框永远可用 */
const FALLBACK_ZONES: string[] = TZ_PRESETS.map((item) => item.id).concat([
  'Africa/Cairo',
  'Africa/Johannesburg',
  'Asia/Manila',
  'Asia/Shanghai',
  'Asia/Kathmandu',
  'Asia/Tehran',
  'Atlantic/Reykjavik',
  'Europe/Amsterdam',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Warsaw',
  'Pacific/Honolulu',
  'Pacific/Fiji',
]);

export function allTimeZoneIds(): string[] {
  const intl = Intl as unknown as {
    supportedValuesOf?: (key: string) => string[];
  };
  try {
    const list = intl.supportedValuesOf?.('timeZone');
    if (Array.isArray(list) && list.length > 0) return list;
  } catch {
    // 老浏览器忽略
  }
  return Array.from(new Set(FALLBACK_ZONES));
}

export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function timezoneLabel(id: string): string {
  return TZ_PRESETS.find((item) => item.id === id)?.label ?? id.replace(/_/g, ' ');
}

const WALL_FORMAT_OPTIONS: Intl.DateTimeFormatOptions = {
  timeZone: 'UTC',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
};

/** 取某时刻在指定时区的「墙钟」年月日时分秒 */
export function getWallParts(timeZone: string, utcMillis: number): WallParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    ...WALL_FORMAT_OPTIONS,
    timeZone,
  }).formatToParts(new Date(utcMillis));
  const pick = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');

  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    // 少数实现在 h23 下仍会给 24，这里兜底
    hour: pick('hour') % 24,
    minute: pick('minute'),
    second: pick('second'),
    millisecond: ((utcMillis % 1000) + 1000) % 1000,
  };
}

/** 把墙钟时间当 UTC 解释，得到毫秒数。用 setUTCFullYear 规避 0~99 年被映射到 1900 年的问题 */
export function wallAsUtc(parts: WallParts): number {
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(parts.hour, parts.minute, parts.second, parts.millisecond);
  return date.getTime();
}

/**
 * 指定时刻、指定时区相对 UTC 的偏移毫秒数。
 * 完全基于 Intl.formatToParts，无需第三方时区库，自动覆盖 DST 与历史偏移变更。
 */
export function getOffsetMillis(timeZone: string, utcMillis: number): number {
  const wall = getWallParts(timeZone, utcMillis);
  const wallUtc = wallAsUtc({ ...wall, millisecond: 0 });
  const utcSecondFloor = Math.floor(utcMillis / 1000) * 1000;
  return wallUtc - utcSecondFloor;
}

export function getOffsetMinutes(timeZone: string, utcMillis: number): number {
  return Math.round(getOffsetMillis(timeZone, utcMillis) / 60_000);
}

export function offsetLabel(offsetMinutes: number, compact = false): string {
  if (offsetMinutes === 0) return compact ? '+0000' : 'UTC+00:00';
  const sign = offsetMinutes > 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hh = Math.floor(abs / 60).toString().padStart(2, '0');
  const mm = (abs % 60).toString().padStart(2, '0');
  return compact ? `${sign}${hh}${mm}` : `UTC${sign}${hh}:${mm}`;
}

/** 该时刻是否处于夏令时（比较当年 1 月 / 7 月的标准偏移） */
export function isDst(timeZone: string, utcMillis: number): boolean {
  const year = getWallParts('UTC', utcMillis).year;
  const jan = getOffsetMinutes(timeZone, Date.UTC(year, 0, 15));
  const jul = getOffsetMinutes(timeZone, Date.UTC(year, 6, 15));
  const current = getOffsetMinutes(timeZone, utcMillis);
  return current > Math.min(jan, jul);
}

/**
 * 墙钟时间 → 真实 UTC 毫秒。
 * 偏移本身依赖 UTC 时刻，用不动点迭代收敛（一般 2 次，DST 边界最多 5 次）。
 * 这是「日期 → 时间戳」在任意 IANA 时区下正确的关键。
 */
export function wallTimeToUtc(parts: WallParts, timeZone: string): number {
  const naive = wallAsUtc(parts);
  let guess = naive;
  for (let i = 0; i < 5; i += 1) {
    const next = naive - getOffsetMillis(timeZone, guess);
    if (next === guess) break;
    guess = next;
  }
  return guess;
}

/** 给 datetime-local / 文本输入用的 YYYY-MM-DDTHH:mm:ss(.SSS) */
export function wallToInputValue(parts: WallParts, withMillis = false): string {
  const pad = (value: number, size = 2): string => value.toString().padStart(size, '0');
  const base = `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(
    parts.minute,
  )}:${pad(parts.second)}`;
  return withMillis ? `${base}.${pad(parts.millisecond, 3)}` : base;
}

export function millisToInputValue(utcMillis: number, timeZone: string, withMillis = false): string {
  return wallToInputValue(getWallParts(timeZone, utcMillis), withMillis);
}
