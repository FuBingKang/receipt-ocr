/**
 * 时间戳工具的类型契约。
 * 视图层只依赖这里的类型与 convert.ts 产出的结果对象，核心逻辑与 UI 解耦。
 */

/** auto 表示按位数智能识别 */
export type Unit = 'auto' | 's' | 'ms' | 'us' | 'ns';
export type ConcreteUnit = Exclude<Unit, 'auto'>;

export interface UnitMeta {
  key: ConcreteUnit;
  label: string;
  short: string;
  /** 该单位常见位数（绝对值，十进制） */
  digits: string;
  /** 把「以该单位计的数值」换算成纳秒需要乘的 10 的幂 */
  scale: number;
  note: string;
}

export interface ParsedTimestamp {
  ok: boolean;
  raw: string;
  unit: ConcreteUnit;
  /** 是否由自动识别得出（false 表示用户手动指定单位） */
  autoDetected: boolean;
  /** 按位数初次猜出的单位 */
  guessedUnit: ConcreteUnit;
  /** 自动识别时，若默认位数不合理而改用其他单位，会记录在这里 */
  adjusted: boolean;
  /** 距 Unix 纪元的纳秒数，BigInt 保证 19 位纳秒不丢精度 */
  nanos: bigint;
  millis: number;
  error?: string;
}

/** 墙钟时间（某个时区里日历上看到的时间），不携带时区信息 */
export interface WallParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number;
  second: number;
  millisecond: number;
}

export interface ZoneRow {
  id: string;
  label: string;
  local: string;
  weekday: string;
  offset: string;
  offsetMinutes: number;
  diff: string;
  isDst: boolean;
  isBase: boolean;
}

export interface OutputItem {
  label: string;
  value: string;
  hint?: string;
  /** 是否用等宽字体展示 */
  mono?: boolean;
  group: '标准格式' | '时间细节' | '精度换算';
}

export interface CalendarInfo {
  weekday: string;
  weekdayShort: string;
  isoWeek: number;
  isoYear: number;
  weekOfYear: number;
  quarter: number;
  dayOfYear: number;
  daysInMonth: number;
  daysInYear: number;
  isLeapYear: boolean;
  dayStartMillis: number;
  dayEndMillis: number;
  julianDay: number;
  dayStartUnix: string;
  dayEndUnix: string;
}

export interface Duration {
  years: number;
  months: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  milliseconds: number;
}

export interface ConversionResult {
  parsed: ParsedTimestamp;
  displayZone: string;
  outputs: OutputItem[];
  calendar: CalendarInfo;
  relative: string;
  zones: ZoneRow[];
  warnings: string[];
}

export interface BatchRow {
  input: string;
  kind: '时间戳' | '日期' | '空' | '错误';
  value: string;
  note: string;
  ok: boolean;
}

export interface BatchOptions {
  inputKind: 'auto' | 'timestamp' | 'date';
  outputZone: string;
  assumedZone: string;
  /** 输出模板：'timestamp' 表示输出毫秒时间戳，否则是格式化模板 */
  output: 'timestamp' | 'seconds' | 'pattern';
  pattern: string;
}
