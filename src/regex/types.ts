/** 正则测试工具的内部契约：纯数据，供引擎、Worker 与 UI 共用 */

export type FlagKey = 'g' | 'i' | 'm' | 's' | 'u' | 'y' | 'd';

export type RegexFlags = Record<FlagKey, boolean>;

export interface RegexError {
  /** 面向用户的中文说明 */
  message: string;
  /** 浏览器原始报错，便于排查 */
  raw: string;
  /** 表达式中大致出错的位置（0 基） */
  position?: number;
  /** 修复建议 */
  hint?: string;
}

export interface GroupCapture {
  /** 捕获组序号，从 1 开始；命名组同样保留序号 */
  index: number;
  name?: string;
  value: string | undefined;
  start: number | undefined;
  end: number | undefined;
}

export interface RegexMatch {
  /** 匹配起点（UTF-16 代码单元下标） */
  index: number;
  /** 匹配终点，等于 index + 匹配文本长度 */
  end: number;
  value: string;
  line: number;
  column: number;
  groups: GroupCapture[];
}

export interface MatchOptions {
  /** 最多返回多少条匹配，防止大文本卡死界面，默认 2000 */
  maxMatches?: number;
  /** 用户未写 g 时是否仍展示全部匹配，默认 true */
  forceGlobal?: boolean;
}

export interface MatchResult {
  matches: RegexMatch[];
  truncated: boolean;
  /** 是否由工具自动补了 g 标志 */
  autoGlobal: boolean;
  count: number;
  zeroLengthCount: number;
  elapsedMs: number;
}

export interface ReplaceOptions {
  /** 强制全局替换（忽略 g 标志），默认 false */
  forceGlobal?: boolean;
  /** 把替换文本里的 $ 当作普通字符，默认 false */
  literalDollar?: boolean;
}

export interface ReplaceResult {
  output: string;
  count: number;
  elapsedMs: number;
}

export interface CompileOk {
  ok: true;
  regex: RegExp;
}

export interface CompileFail {
  ok: false;
  error: RegexError;
}

export type CompileOutcome = CompileOk | CompileFail;

export type MatchOutcome =
  | { ok: true; result: MatchResult }
  | { ok: false; error: RegexError };

export type ReplaceOutcome =
  | { ok: true; result: ReplaceResult }
  | { ok: false; error: RegexError };

export interface RunRequest {
  pattern: string;
  flags: string;
  text: string;
  replacement: string;
  matchOptions?: MatchOptions;
  replaceOptions?: ReplaceOptions;
}

export interface RunResponse {
  match: MatchOutcome;
  replace: ReplaceOutcome;
}

export type SegmentKind = 'plain' | 'match' | 'group';

export interface HighlightSegment {
  text: string;
  kind: SegmentKind;
  matchIndex?: number;
  groupIndex?: number;
}

export interface Explanation {
  depth: number;
  token: string;
  meaning: string;
  note?: string;
}
