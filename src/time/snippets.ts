import type { ConcreteUnit } from './types';

export interface CodeSnippet {
  id: string;
  label: string;
  code: string;
}

/** 常见语言的时间戳用法速查 */
export const CODE_SNIPPETS: CodeSnippet[] = [
  {
    id: 'javascript',
    label: 'JavaScript',
    code: `// 当前时间戳（毫秒）
Date.now();                        // 1765285792123
Math.floor(Date.now() / 1000);    // 秒：1765285792

// 时间戳 → 日期（本地时区）
new Date(1765285792123).toLocaleString('zh-CN');
new Date(1765285792123).toISOString();  // UTC / ISO 8601

// 日期字符串 → 毫秒时间戳
Date.parse('2026-12-09T13:09:52.123Z');
new Date('2026-12-09 21:09:52').getTime(); // 按本地时区解析

// 指定时区格式化
new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'full', timeStyle: 'long'
}).format(new Date(1765285792123));`,
  },
  {
    id: 'typescript',
    label: 'TypeScript',
    code: `const ms: number = Date.now();
const seconds: number = Math.floor(ms / 1000);
const iso: string = new Date(ms).toISOString();

// 带时区的格式化
const fmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23',
});
console.log(fmt.format(new Date(ms)));`,
  },
  {
    id: 'python',
    label: 'Python',
    code: `import time, datetime

time.time()                 # 秒（float）：1765285792.123456
time.time_ns()              # 纳秒（int）：1765285792123456789

datetime.datetime.fromtimestamp(1765285792)          # 本地时区
datetime.datetime.fromtimestamp(1765285792, tz=datetime.timezone.utc)
datetime.datetime.fromisoformat('2026-12-09T21:09:52+08:00').timestamp()

# 推荐：带时区的当前时间
datetime.datetime.now(datetime.timezone.utc).isoformat()`,
  },
  {
    id: 'java',
    label: 'Java',
    code: `// 毫秒
long ms = System.currentTimeMillis();
// 秒
long seconds = Instant.now().getEpochSecond();
// 纳秒精度（单调时钟，非墙钟）
long nano = System.nanoTime();

Instant.ofEpochMilli(1765285792123L)
       .atZone(ZoneId.of("Asia/Shanghai"))
       .format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);

LocalDateTime.parse("2026-12-09T21:09:52")
             .atZone(ZoneId.of("Asia/Shanghai"))
             .toInstant().toEpochMilli();`,
  },
  {
    id: 'go',
    label: 'Go',
    code: `now := time.Now()
now.Unix()        // 秒
now.UnixMilli()   // 毫秒
now.UnixMicro()   // 微秒
now.UnixNano()    // 纳秒

t := time.Unix(1765285792, 123000000).In(
    time.FixedZone("CST", 8*3600))
t.Format("2006-01-02 15:04:05.000 -0700")

// 注意：Go 的参考时间是 2006-01-02 15:04:05
parsed, _ := time.Parse(time.RFC3339, "2026-12-09T21:09:52+08:00")`,
  },
  {
    id: 'php',
    label: 'PHP',
    code: `time();                       // 秒
microtime(true);              // 秒（float，带微秒）
hrtime(true);                 // 纳秒（单调时钟）

date('Y-m-d H:i:s', 1765285792);          // 默认时区
date_default_timezone_set('Asia/Shanghai');
(new DateTimeImmutable('@1765285792'))
    ->setTimezone(new DateTimeZone('Asia/Tokyo'))
    ->format(DateTimeInterface::RFC3339_EXTENDED);

strtotime('2026-12-09 21:09:52 +08:00');`,
  },
  {
    id: 'csharp',
    label: 'C#',
    code: `DateTimeOffset now = DateTimeOffset.UtcNow;
now.ToUnixTimeSeconds();      // 秒
now.ToUnixTimeMilliseconds(); // 毫秒

DateTimeOffset.FromUnixTimeSeconds(1765285792)
              .ToOffset(TimeSpan.FromHours(8))
              .ToString("yyyy-MM-dd HH:mm:ss zzz");

// .NET 6+ 支持微秒格式符 ffffff
DateTime.Parse("2026-12-09T21:09:52+08:00").ToUniversalTime();`,
  },
  {
    id: 'rust',
    label: 'Rust',
    code: `use std::time::{SystemTime, UNIX_EPOCH};

let secs = SystemTime::now()
    .duration_since(UNIX_EPOCH).unwrap().as_secs();
let nanos = SystemTime::now()
    .duration_since(UNIX_EPOCH).unwrap().as_nanos();

// 日期格式化用 chrono
// chrono::DateTime::from_timestamp(1765285792, 123000000)
//     .unwrap().with_timezone(&chrono_tz::Asia::Shanghai)`,
  },
  {
    id: 'sql',
    label: 'SQL',
    code: `-- MySQL
SELECT UNIX_TIMESTAMP();                       -- 秒
SELECT FROM_UNIXTIME(1765285792);              -- 按会话时区
SELECT UNIX_TIMESTAMP('2026-12-09 21:09:52');
SELECT CONVERT_TZ('2026-12-09 13:09:52','+00:00','+08:00');

-- PostgreSQL
SELECT extract(epoch FROM now());             -- 秒（带小数）
SELECT to_timestamp(1765285792) AT TIME ZONE 'Asia/Shanghai';`,
  },
  {
    id: 'shell',
    label: 'Shell',
    code: `date +%s                # 秒
date +%s%3N              # 毫秒（GNU date）
date +%s%N               # 纳秒

date -d @1765285792                       # 秒 → 本地时间
date -u -d @1765285792 '+%Y-%m-%dT%H:%M:%SZ'
TZ=Asia/Shanghai date -d @1765285792     # 指定时区
date -d '2026-12-09 21:09:52 +0800' +%s # 日期 → 秒`,
  },
];

export interface PrecisionRow {
  unit: string;
  digits: string;
  scale: string;
  typical: string;
  range: string;
}

export const PRECISION_ROWS: PrecisionRow[] = [
  { unit: '秒 s', digits: '10 位', scale: '1 s', typical: 'Unix time_t / PHP time() / Python time.time()', range: '±2920 亿年（64 位）' },
  { unit: '毫秒 ms', digits: '13 位', scale: '10⁻³ s', typical: 'JavaScript Date / Java / C#', range: 'JS Date 上限 ±8.64×10¹⁵ ms' },
  { unit: '微秒 µs', digits: '16 位', scale: '10⁻⁶ s', typical: 'Linux gettimeofday / Python datetime', range: '64 位整数约 ±29 万年' },
  { unit: '纳秒 ns', digits: '19 位', scale: '10⁻⁹ s', typical: 'Go UnixNano / Rust / C++ chrono', range: '超出 Number.MAX_SAFE_INTEGER，需 BigInt' },
];

export interface Fact {
  title: string;
  body: string;
}

export const FACTS: Fact[] = [
  {
    title: 'Unix 时间戳不含时区',
    body: '时间戳是「从 1970-01-01 00:00:00 UTC 起经过的秒/毫秒数」，本质是一个绝对时刻，本身没有时区。同一个时间戳在北京显示 21:09，在伦敦显示 13:09，差别只发生在格式化阶段。',
  },
  {
    title: '2038 问题（Y2K38）',
    body: '32 位有符号 time_t 的最大值是 2147483647，对应 2038-01-19 03:14:07 UTC，下一秒会溢出成 1901 年。现代 64 位系统与 JS（毫秒）不受影响，但嵌入式设备、旧数据库字段仍需留意。',
  },
  {
    title: '闰秒不体现在 Unix 时间戳里',
    body: 'Unix 时间按每天固定 86400 秒推进，不记录闰秒。UTC 为对齐地球自转插入闰秒时，POSIX 时间戳会「跳过」或重复一秒。需要高精度天文计时要改用 TAI / GPS 时间。',
  },
  {
    title: 'JS Number 的安全边界',
    body: 'Number.MAX_SAFE_INTEGER = 9007199254740991（16 位）。19 位纳秒时间戳必须用 BigInt 或字符串保存，否则末几位会被静默舍入。本工具全程用 BigInt 处理纳秒。',
  },
  {
    title: '夏令时 DST 与墙钟空洞',
    body: '夏令时切换时，某些本地时间不存在（如纽约 2026-03-08 02:30），某些时间出现两次。把「本地日期时间」转成时间戳时一定要指定 IANA 时区（如 America/New_York），而不是固定 ±小时偏移。',
  },
  {
    title: '秒 / 毫秒别混用',
    body: '10 位与 13 位是最常见的坑：把秒传给 new Date() 会得到 1970 年，把毫秒传给后端按秒解析会得到公元 5 万年。接口对接时先确认单位。',
  },
  {
    title: 'ISO 8601 与 RFC 3339',
    body: 'RFC 3339 是 ISO 8601 的严格子集，要求带时区偏移（Z 或 ±HH:MM）。跨系统传输建议统一用 UTC 的 ISO 8601，展示层再按用户时区格式化。',
  },
];

export interface KeyMoment {
  label: string;
  value: string;
  note: string;
  /** 指定单位，避免位数启发式把特殊值误判（例如 16 位的 JS Date 上限实际是毫秒） */
  unit?: ConcreteUnit;
}

/** 常用关键时刻（运行时计算，避免硬编码出错） */
export function keyMoments(): KeyMoment[] {
  const seconds = (millis: number): string => Math.floor(millis / 1000).toString();
  return [
    { label: 'Unix 纪元', value: '0', note: '1970-01-01 00:00:00 UTC' },
    { label: '千禧年', value: seconds(Date.UTC(2000, 0, 1)), note: '2000-01-01 00:00:00 UTC' },
    { label: '2038 边界', value: '2147483647', note: '2038-01-19 03:14:07 UTC · 32 位上限' },
    { label: '2038 + 1 秒', value: '2147483648', note: '2038-01-19 03:14:08 UTC · 溢出点' },
    { label: '2100 年', value: seconds(Date.UTC(2100, 0, 1)), note: '2100-01-01 00:00:00 UTC（非闰年）' },
    { label: 'JS Date 上限', value: '8640000000000000', note: '毫秒 · +275760-09-13 UTC', unit: 'ms' },
    { label: '负时间戳示例', value: '-1', note: '1969-12-31 23:59:59 UTC' },
  ];
}
