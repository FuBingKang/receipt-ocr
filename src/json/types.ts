/** JSON 工具内部契约：解析、格式化、统计、树视图共用 */

export type JsonErrorCode =
  | 'empty'
  | 'syntax'
  | 'trailing-comma'
  | 'unquoted-key'
  | 'single-quote'
  | 'missing-comma'
  | 'missing-colon'
  | 'unterminated'
  | 'extra-content'
  | 'escape'
  | 'control-char';

export interface JsonError {
  /** 面向用户的中文说明 */
  message: string;
  /** 原始报错（便于排查） */
  raw: string;
  code: JsonErrorCode;
  /** 0-based 字符偏移，已换算回原始输入（含 BOM） */
  position: number;
  /** 1-based，用于展示 */
  line: number;
  column: number;
  /** 建议高亮的字符数 */
  length: number;
  /** 错误位置附近的单行片段 */
  near: string;
  /** 与 near 对齐的插入符，例："   ^" */
  caret: string;
  /** 可操作的修复建议 */
  hint?: string;
}

export type ParseResult =
  | { ok: true; value: unknown }
  | { ok: false; error: JsonError };

export interface ParseOptions {
  /** 允许行注释与块注释（JSONC） */
  allowComments?: boolean;
  /** 允许对象 / 数组末尾的逗号 */
  allowTrailingCommas?: boolean;
}
