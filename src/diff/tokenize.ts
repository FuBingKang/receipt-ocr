/** 保留空白与标点，让逐词高亮能精确显示空格、符号的变化 */
const TOKEN_RE = /(\s+|[\p{L}\p{N}_$]+|[^\s\p{L}\p{N}_$])/gu;

export const MAX_WORD_LINE = 1200;

export function tokenizeLine(line: string): string[] {
  if (!line) return [];
  return line.match(TOKEN_RE) ?? [];
}
