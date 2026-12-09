import { describe, expect, it } from 'vitest';
import {
  decimalSeconds,
  decimalToScaled,
  detectUnitByDigits,
  floorDiv,
  isoWithNanos,
  nowNanos,
  parseTimestamp,
  precisionStrings,
} from '../src/time/units';
import {
  getOffsetMillis,
  getOffsetMinutes,
  getWallParts,
  isDst,
  offsetLabel,
  wallTimeToUtc,
  wallToInputValue,
} from '../src/time/timezone';
import {
  calendarInfo,
  daysInMonth,
  durationText,
  formatWall,
  isLeapYear,
  isoWeekInfo,
  julianDay,
  relativeTime,
} from '../src/time/format';
import { classifyInput, parseDateText, parseDateTimeLocal, parseOffsetToken } from '../src/time/parse';
import {
  addDuration,
  batchConvert,
  buildConversion,
  dateToTimestamps,
  diffTimes,
} from '../src/time/convert';
import type { BatchOptions, WallParts } from '../src/time/types';

const SHANGHAI = 'Asia/Shanghai';
const UTC = 'UTC';
const NEW_YORK = 'America/New_York';

const wall = (over: Partial<WallParts> = {}): WallParts => ({
  year: 2026,
  month: 12,
  day: 9,
  hour: 21,
  minute: 9,
  second: 52,
  millisecond: 123,
  ...over,
});

describe('units · 十进制与纳秒精度', () => {
  it('decimalToScaled 无损处理小数、负数、科学计数法与千分位', () => {
    expect(decimalToScaled('1.5', 3)).toBe(1500n);
    expect(decimalToScaled('-1e3', 0)).toBe(-1000n);
    expect(decimalToScaled('1,700,000,000', 0)).toBe(1_700_000_000n);
    expect(decimalToScaled('1700000000.123456789', 9)).toBe(1_700_000_000_123_456_789n);
    expect(decimalToScaled('abc', 9)).toBeNull();
  });

  it('floorDiv 对负数保持向下取整', () => {
    expect(floorDiv(-1n, 1_000_000n)).toBe(-1n);
    expect(floorDiv(-1_000_001n, 1_000_000n)).toBe(-2n);
    expect(floorDiv(7n, 2n)).toBe(3n);
  });

  it('按位数识别单位', () => {
    expect(detectUnitByDigits('1700000000')).toBe('s');
    expect(detectUnitByDigits('1700000000000')).toBe('ms');
    expect(detectUnitByDigits('1700000000000000')).toBe('us');
    expect(detectUnitByDigits('1700000000000000000')).toBe('ns');
  });

  it('解析四种精度并保留纳秒', () => {
    expect(parseTimestamp('1700000000').nanos).toBe(1_700_000_000_000_000_000n);
    expect(parseTimestamp('1700000000000').unit).toBe('ms');
    expect(parseTimestamp('1700000000000000').unit).toBe('us');
    expect(parseTimestamp('1700000000000000000').unit).toBe('ns');
    expect(parseTimestamp('1700000000', 'auto').millis).toBe(1_700_000_000_000);
  });

  it('小数秒与 19 位纳秒不丢精度', () => {
    const parsed = parseTimestamp('1700000000.123456789');
    expect(parsed.unit).toBe('s');
    expect(parsed.nanos).toBe(1_700_000_000_123_456_789n);
    expect(isoWithNanos(parsed.nanos, 9)).toBe('2023-11-14T22:13:20.123456789Z');
    expect(precisionStrings(parsed.nanos).ns).toBe('1700000000123456789');
  });

  it('负时间戳与十进制秒表示正确', () => {
    expect(isoWithNanos(-1n, 9)).toBe('1969-12-31T23:59:59.999999999Z');
    expect(decimalSeconds(-1n)).toBe('-0.000000001');
    expect(precisionStrings(-1n).s).toBe('-1');
    expect(parseTimestamp('-1').millis).toBe(-1000);
  });

  it('位数启发式年份离谱时自动改用合理单位', () => {
    const parsed = parseTimestamp('9999999999');
    expect(parsed.ok).toBe(true);
    expect(parsed.adjusted).toBe(true);
    expect(parsed.guessedUnit).toBe('s');
    expect(parsed.unit).toBe('ms');
    expect(new Date(parsed.millis).getUTCFullYear()).toBe(1970);
  });

  it('手动指定单位可使用，超范围给出错误', () => {
    expect(parseTimestamp('1700000000', 'ms').unit).toBe('ms');
    const tooLarge = parseTimestamp('9999999999999999', 'ms');
    expect(tooLarge.ok).toBe(false);
    expect(tooLarge.error).toContain('Date');
    expect(parseTimestamp('abc').error).toBeTruthy();
  });

  it('nowNanos 与毫秒同量级', () => {
    expect(nowNanos()).toBeGreaterThan(1_700_000_000_000_000_000n);
  });
});

describe('timezone · Intl 时区引擎', () => {
  const millis = Date.UTC(2026, 11, 9, 13, 9, 52, 123);

  it('UTC 偏移为 0，上海 +8，印度 +5:30', () => {
    expect(getOffsetMillis(UTC, millis)).toBe(0);
    expect(getOffsetMillis(SHANGHAI, millis)).toBe(8 * 3_600_000);
    expect(getOffsetMinutes('Asia/Kolkata', millis)).toBe(330);
    expect(offsetLabel(330)).toBe('UTC+05:30');
    expect(offsetLabel(0)).toBe('UTC+00:00');
    expect(offsetLabel(480, true)).toBe('+0800');
  });

  it('getWallParts 返回正确墙钟', () => {
    expect(getWallParts(SHANGHAI, millis)).toEqual({
      year: 2026,
      month: 12,
      day: 9,
      hour: 21,
      minute: 9,
      second: 52,
      millisecond: 123,
    });
  });

  it('夏令时：纽约 1 月 -5 小时，7 月 -4 小时', () => {
    const winter = Date.UTC(2026, 0, 15, 12);
    const summer = Date.UTC(2026, 6, 1, 12);
    expect(getOffsetMinutes(NEW_YORK, winter)).toBe(-300);
    expect(getOffsetMinutes(NEW_YORK, summer)).toBe(-240);
    expect(isDst(NEW_YORK, summer)).toBe(true);
    expect(isDst(NEW_YORK, winter)).toBe(false);
  });

  it('wallTimeToUtc 把带时区的墙钟反解为 UTC', () => {
    const shanghai = wallTimeToUtc(
      { year: 2026, month: 12, day: 9, hour: 21, minute: 9, second: 52, millisecond: 123 },
      SHANGHAI,
    );
    expect(shanghai).toBe(millis);

    const summerNy = wallTimeToUtc(
      { year: 2026, month: 7, day: 1, hour: 8, minute: 0, second: 0, millisecond: 0 },
      NEW_YORK,
    );
    expect(summerNy).toBe(Date.UTC(2026, 6, 1, 12));
  });

  it('wallToInputValue 生成 datetime-local 值', () => {
    expect(wallToInputValue(wall())).toBe('2026-12-09T21:09:52');
    expect(wallToInputValue(wall(), true)).toBe('2026-12-09T21:09:52.123');
  });
});

describe('format · 模板与日历', () => {
  const millis = Date.UTC(2026, 11, 9, 13, 9, 52, 123);

  it('标准模板与方括号字面量', () => {
    expect(formatWall('YYYY-MM-DD HH:mm:ss.SSS', wall(), { offsetMinutes: 480, millis })).toBe(
      '2026-12-09 21:09:52.123',
    );
    expect(formatWall('[UTC] YYYY/MM/DD', wall(), { offsetMinutes: 480, millis })).toBe(
      'UTC 2026/12/09',
    );
    expect(formatWall('YYYY-MM-DD[T]HH:mm:ss.SSSZ', wall(), { offsetMinutes: 480, millis })).toBe(
      '2026-12-09T21:09:52.123+08:00',
    );
    expect(formatWall('ddd Q W', wall(), { offsetMinutes: 480, millis })).toBe('周三 4 50');
  });

  it('时间戳 token 与 12 小时制', () => {
    expect(formatWall('X|x', wall({ hour: 21 }), { offsetMinutes: 0, millis })).toBe(
      `${Math.floor(millis / 1000)}|${millis}`,
    );
    expect(formatWall('hh:mm A', wall({ hour: 21 }), { offsetMinutes: 0, millis })).toBe('09:09 下午');
    expect(formatWall('MMMM MMM', wall(), { offsetMinutes: 0, millis })).toBe('十二月 12月');
  });

  it('闰年、月份天数、ISO 周', () => {
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2024)).toBe(true);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(isoWeekInfo(2021, 1, 1)).toEqual({ week: 53, year: 2020 });
    expect(julianDay(2000, 1, 1)).toBe(2_451_544.5);
  });

  it('calendarInfo 给出年内序号、季度与当日边界', () => {
    const info = calendarInfo(millis, UTC);
    expect(info.dayOfYear).toBe(343);
    expect(info.quarter).toBe(4);
    expect(info.daysInYear).toBe(365);
    expect(info.isLeapYear).toBe(false);
    expect(info.dayStartUnix).toBe(String(Math.floor(Date.UTC(2026, 11, 9) / 1000)));
    expect(info.dayEndUnix).toBe(String(Math.floor(Date.UTC(2026, 11, 9, 23, 59, 59, 999) / 1000)));
  });

  it('时长与相对时间文本', () => {
    expect(durationText(90_061_005, true)).toBe('1 天 1 小时 1 分 1 秒 5 毫秒');
    expect(durationText(0)).toBe('0 秒');
    expect(relativeTime(millis - 3_600_000, millis)).toContain('小时');
  });
});

describe('parse · 日期文本解析', () => {
  it('显式偏移按 UTC 正确换算', () => {
    expect(parseOffsetToken('+08:00')).toBe(480);
    expect(parseOffsetToken('-0500')).toBe(-300);
    expect(parseOffsetToken('GMT+8')).toBe(480);
    expect(parseOffsetToken('Z')).toBe(0);

    const z = parseDateText('2026-12-09T13:09:52.123Z', SHANGHAI);
    expect(z.ok).toBe(true);
    expect(z.utcMillis).toBe(Date.UTC(2026, 11, 9, 13, 9, 52, 123));
    expect(z.zoneSource).toBe('offset');

    const plus8 = parseDateText('2026-12-09T21:09:52+08:00', SHANGHAI);
    expect(plus8.utcMillis).toBe(Date.UTC(2026, 11, 9, 13, 9, 52));
  });

  it('未写时区时按指定时区的墙钟解释', () => {
    const result = parseDateText('2026-12-09 21:09:52', SHANGHAI);
    expect(result.ok).toBe(true);
    expect(result.utcMillis).toBe(Date.UTC(2026, 11, 9, 13, 9, 52));
    expect(result.zoneSource).toBe('assumed');

    const utc = parseDateText('2026-12-09 21:09:52', UTC);
    expect(utc.utcMillis).toBe(Date.UTC(2026, 11, 9, 21, 9, 52));
  });

  it('中文、斜杠、点号、仅日期、12 小时制、紧凑格式', () => {
    expect(parseDateText('2026年12月9日 21:09:52', SHANGHAI).utcMillis).toBe(
      Date.UTC(2026, 11, 9, 13, 9, 52),
    );
    expect(parseDateText('2026/12/9', SHANGHAI).utcMillis).toBe(Date.UTC(2026, 11, 8, 16));
    expect(parseDateText('2026.12.09 21:09:52', SHANGHAI).utcMillis).toBe(
      Date.UTC(2026, 11, 9, 13, 9, 52),
    );
    expect(parseDateText('2026-12-09 9:09:52 PM', SHANGHAI).utcMillis).toBe(
      Date.UTC(2026, 11, 9, 13, 9, 52),
    );
    expect(parseDateText('20261209210952', SHANGHAI).utcMillis).toBe(
      Date.UTC(2026, 11, 9, 13, 9, 52),
    );
  });

  it('非法日期与无法识别的格式给出错误', () => {
    expect(parseDateText('2026-02-30', SHANGHAI).ok).toBe(false);
    expect(parseDateText('2026-13-01', SHANGHAI).ok).toBe(false);
    expect(parseDateText('not a date', SHANGHAI).ok).toBe(false);
    expect(parseDateText('1700000000', SHANGHAI).ok).toBe(false);
  });

  it('RFC 2822 兜底，显式偏移直接生效', () => {
    const result = parseDateText('Wed, 09 Dec 2026 21:09:52 +0800', SHANGHAI);
    expect(result.ok).toBe(true);
    expect(result.zoneSource).toBe('fallback');
    expect(result.utcMillis).toBe(Date.UTC(2026, 11, 9, 13, 9, 52));
  });

  it('datetime-local 输入与智能分类', () => {
    expect(parseDateTimeLocal('2026-12-09T21:09:52.123')).toEqual(wall());
    expect(parseDateTimeLocal('2026-12-09T21:09')?.second).toBe(0);
    expect(classifyInput('1700000000000', SHANGHAI).kind).toBe('timestamp');
    expect(classifyInput('2026-12-09 21:09:52', SHANGHAI).kind).toBe('date');
    expect(classifyInput('20261209', SHANGHAI).kind).toBe('date');
    expect(classifyInput('   ', SHANGHAI).kind).toBe('empty');
  });
});

describe('convert · 组装层', () => {
  it('buildConversion 产出完整格式与多时区对照', () => {
    const result = buildConversion('1700000000000', 'auto', UTC, [UTC, SHANGHAI], 1_700_000_000_000);
    expect(result.parsed.ok).toBe(true);
    expect(result.outputs.some((item) => item.label === 'ISO 8601 · UTC')).toBe(true);
    expect(result.outputs.find((item) => item.label === '毫秒 (ms)')?.value).toBe('1700000000000');
    expect(result.zones).toHaveLength(2);
    expect(result.zones[1].offset).toBe('UTC+08:00');
    expect(result.zones[1].diff).toBe('+8 小时');
    expect(result.relative).toMatch(/前|后|刚刚|现在/);
  });

  it('2038 边界与亚毫秒精度产生提示', () => {
    const edge = buildConversion('2147483648', 'auto', UTC, [UTC]);
    expect(edge.warnings.some((text) => text.includes('2038'))).toBe(true);
    const precise = buildConversion('1700000000000000001', 'auto', UTC, [UTC]);
    expect(precise.warnings.some((text) => text.includes('毫秒'))).toBe(true);
    expect(buildConversion('', 'auto', UTC).warnings[0]).toContain('输入');
  });

  it('dateToTimestamps 输出四种精度与时区说明', () => {
    const result = dateToTimestamps('2026-12-09T21:09:52+08:00', SHANGHAI);
    expect(result.ok).toBe(true);
    expect(result.millis).toBe(Date.UTC(2026, 11, 9, 13, 9, 52));
    expect(result.values.find((item) => item.label === '秒 (s)')?.value).toBe(
      String(Math.floor(Date.UTC(2026, 11, 9, 13, 9, 52) / 1000)),
    );
    expect(result.note).toContain('显式');
  });

  it('批量转换混合输入并标记错误行', () => {
    const opts: BatchOptions = {
      inputKind: 'auto',
      outputZone: UTC,
      assumedZone: SHANGHAI,
      output: 'timestamp',
      pattern: 'YYYY-MM-DD HH:mm:ss',
    };
    const rows = batchConvert(['1700000000', '2026-12-09', '', '???'], opts);
    expect(rows).toHaveLength(4);
    expect(rows[0].value).toBe('1700000000000');
    expect(rows[1].value).toBe(String(Date.UTC(2026, 11, 8, 16)));
    expect(rows[2].kind).toBe('空');
    expect(rows[3].kind).toBe('错误');

    const formatted = batchConvert(['1700000000'], { ...opts, output: 'pattern' });
    expect(formatted[0].value).toBe('2023-11-14 22:13:20');
  });

  it('时间差与日历加减', () => {
    const diff = diffTimes(0, 86_400_000 + 3_600_000 + 60_000 + 1000);
    expect(diff.days).toBe(1);
    expect(diff.hours).toBe(1);
    expect(diff.minutes).toBe(1);
    expect(diff.seconds).toBe(1);
    expect(diff.text).toContain('晚');

    const zero = { years: 0, months: 0, days: 0, hours: 0, minutes: 0, seconds: 0, milliseconds: 0 };
    // 1 月 31 日 + 1 个月 → 2 月 28 日（而不是 3 月 3 日）
    const jan31 = Date.UTC(2026, 0, 31);
    expect(addDuration(jan31, { ...zero, months: 1 }, UTC)).toBe(Date.UTC(2026, 1, 28));
    // 闰年 2 月 28 日 + 1 天 → 2 月 29 日
    expect(addDuration(Date.UTC(2024, 1, 28), { ...zero, days: 1 }, UTC)).toBe(Date.UTC(2024, 1, 29));
    // 跨夏令时加 1 个「日历天」，墙钟仍是 12:00，而不是偏移 24 小时
    const beforeDst = Date.UTC(2026, 2, 7, 17);
    const afterDst = addDuration(beforeDst, { ...zero, days: 1 }, NEW_YORK);
    expect(getWallParts(NEW_YORK, afterDst).hour).toBe(12);
    expect(getWallParts(NEW_YORK, afterDst).day).toBe(8);
    expect(afterDst - beforeDst).toBe(23 * 3_600_000);
  });
});
