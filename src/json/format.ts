/** 序列化：格式化 / 压缩 / 键排序 / Unicode 转义，全部基于原生 JSON.stringify */

export type IndentSize = 2 | 4 | 'tab';

export interface FormatOptions {
  mode: 'format' | 'minify';
  indent: IndentSize;
  sortKeys: boolean;
  escapeUnicode: boolean;
  trailingNewline: boolean;
  lineEnding: 'lf' | 'crlf';
}

export const DEFAULT_FORMAT_OPTIONS: FormatOptions = {
  mode: 'format',
  indent: 2,
  sortKeys: false,
  escapeUnicode: false,
  trailingNewline: false,
  lineEnding: 'lf',
};

export function serializeJson(value: unknown, overrides: Partial<FormatOptions> = {}): string {
  const options: FormatOptions = { ...DEFAULT_FORMAT_OPTIONS, ...overrides };
  const minify = options.mode === 'minify';
  const space = minify ? undefined : options.indent === 'tab' ? '\t' : options.indent;

  const needsReplacer = options.sortKeys || options.escapeUnicode;
  const replacer = needsReplacer
    ? (_key: string, val: unknown): unknown => {
        let next = val;
        if (options.sortKeys && isPlainObject(val)) {
          const record = val as Record<string, unknown>;
          const sorted: Record<string, unknown> = {};
          for (const key of Object.keys(record).sort(compareKeys)) sorted[key] = record[key];
          next = sorted;
        }
        if (options.escapeUnicode && typeof next === 'string') {
          next = next.replace(/[\u007f-\uffff]/g, (ch) => {
            return '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0');
          });
        }
        return next;
      }
    : undefined;

  let out = JSON.stringify(value, replacer, space);
  if (out === undefined) throw new TypeError('存在无法序列化的值（函数、undefined 或循环引用）');

  if (options.lineEnding === 'crlf') out = out.replace(/\n/g, '\r\n');
  if (options.trailingNewline) out += options.lineEnding === 'crlf' ? '\r\n' : '\n';
  return out;
}

export function minifyJson(value: unknown, overrides: Partial<FormatOptions> = {}): string {
  return serializeJson(value, { ...overrides, mode: 'minify' });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** JSON 字符串转义 / 反转义：给「「"abc"」↔「abc」这类场景用 */
export function escapeJsonString(text: string): string {
  return JSON.stringify(text);
}

export function unescapeJsonString(text: string): string {
  const trimmed = text.trim();
  const candidate =
    trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
      ? trimmed
      : `"${trimmed}"`;
  try {
    return JSON.parse(candidate) as string;
  } catch {
    // 含有未转义引号等无法安全反转义的内容，原样返回，不破坏用户输入
    return text;
  }
}
