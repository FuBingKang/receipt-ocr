import type { GlossaryEntry } from './types';

/** 术语表：每行一条，支持「原文 = 译文」「原文:译文」「原文 => 译文」「原文 制表符 译文」 */
export function parseGlossary(input: string): GlossaryEntry[] {
  const entries: GlossaryEntry[] = [];
  const seen = new Set<string>();

  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const match = line.match(/^(.*?)\s*(?:=>|[:：=]|\t)\s*(.+?)\s*$/);
    if (!match) continue;
    const source = match[1].trim();
    const target = match[2].trim();
    if (!source || !target || seen.has(source.toLowerCase())) continue;
    seen.add(source.toLowerCase());
    entries.push({ source, target });
  }
  return entries.sort((a, b) => b.source.length - a.source.length);
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface ProtectedText {
  text: string;
  hits: number;
  /** 写进大模型提示词的术语说明，索引与实际占位符严格对应 */
  instructions: string;
  /** 把译文中的占位符还原成用户指定的译法 */
  restore: (translated: string) => string;
}

/**
 * 用纯字母数字占位符保护术语，免费接口和大模型都不会轻易改写。
 * 例如 UTG0END → 自定义译文。
 */
export function protectGlossary(text: string, entries: GlossaryEntry[]): ProtectedText {
  if (!entries.length) return { text, hits: 0, instructions: '', restore: (value) => value };

  const replacements = new Map<string, string>();
  let protectedText = text;
  let hits = 0;

  for (const entry of entries) {
    const token = `UTG${hits}END`;
    const pattern = new RegExp(escapeRegExp(entry.source), 'gi');
    const replaced = protectedText.replace(pattern, () => token);
    if (replaced !== protectedText) {
      protectedText = replaced;
      replacements.set(token, entry.target);
      hits += 1;
    }
  }

  const lines = [...replacements.entries()].map(
    ([token, target]) => `- Keep "${token}" verbatim; it renders as "${target}"`,
  );
  const instructions = lines.length
    ? `Glossary rules (never translate or alter these tokens):\n${lines.join('\n')}`
    : '';

  return {
    text: protectedText,
    hits,
    instructions,
    restore: (translated: string) =>
      translated.replace(/UTG(\d+)END/gi, (whole) => replacements.get(whole.toUpperCase()) ?? whole),
  };
}
