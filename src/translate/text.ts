/** 文本处理：按行/句分段、占位符安全的空白保留、token 估算与输出清洗 */

export interface TextChunk {
  /** 送翻译的内容，已去掉尾部空白 */
  body: string;
  /** 原样拼回的尾部空白（换行、空格） */
  suffix: string;
}

function splitKeepingNewlines(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  for (const char of text) {
    current += char;
    if (char === '\n') {
      parts.push(current);
      current = '';
    }
  }
  if (current) parts.push(current);
  return parts;
}

function splitLongLine(line: string, maxChars: number): string[] {
  const sentences = line.match(/[^.!?。！？；;]+[.!?。！？；;]*[\t ]*/g) ?? [line];
  const pieces: string[] = [];
  let buffer = '';
  for (const sentence of sentences) {
    if (buffer && buffer.length + sentence.length > maxChars) {
      pieces.push(buffer);
      buffer = '';
    }
    // 单句超长时按字符硬切，避免 URL 接口超限
    if (sentence.length > maxChars) {
      if (buffer) {
        pieces.push(buffer);
        buffer = '';
      }
      for (let i = 0; i < sentence.length; i += maxChars) {
        pieces.push(sentence.slice(i, i + maxChars));
      }
    } else {
      buffer += sentence;
    }
  }
  if (buffer) pieces.push(buffer);
  return pieces;
}

/** 切段后按顺序 join('') 可完整还原原文（包括空行与行尾空格） */
export function chunkText(text: string, maxChars = 900): TextChunk[] {
  if (!text) return [];
  const result: TextChunk[] = [];
  let buffer = '';

  const flush = () => {
    if (!buffer) return;
    const body = buffer.replace(/[\t \r]+$/, '');
    const suffix = buffer.slice(body.length);
    if (body) result.push({ body, suffix });
    else if (result.length) result[result.length - 1].suffix += suffix;
    buffer = '';
  };

  for (const part of splitKeepingNewlines(text)) {
    if (part.length > maxChars) {
      flush();
      for (const piece of splitLongLine(part, maxChars)) {
        const body = piece.replace(/[\t \r]+$/, '');
        const suffix = piece.slice(body.length);
        if (body) result.push({ body, suffix });
      }
      continue;
    }
    if (buffer && buffer.length + part.length > maxChars) flush();
    buffer += part;
  }
  flush();
  return result;
}

/** 粗略 token 估算：中日韩字符约 1 token，其余约 0.3 */
export function estimateTokens(text: string): number {
  let tokens = 0;
  for (const char of text) {
    if (/\s/.test(char)) tokens += 0.25;
    else if (/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(char)) tokens += 1;
    else tokens += 0.3;
  }
  return Math.ceil(tokens);
}

/** 清洗大模型常见的包装：代码块围栏、译文标签、首尾空行 */
export function cleanTranslation(raw: string): string {
  let text = raw.trim();
  const fence = text.match(/^```(?:text|markdown|plain)?\s*\n([\s\S]*?)\n```$/i);
  if (fence) text = fence[1].trim();
  text = text.replace(/^译文\s*[:：]\s*/i, '').replace(/^translation\s*[:：]\s*/i, '');
  return text;
}

/** 朗读用的短句切分，避免一次读太长 */
export function speechPieces(text: string, maxChars = 180): string[] {
  return chunkText(text, maxChars).map((chunk) => chunk.body).filter(Boolean);
}

export interface LineGuard {
  text: string;
  hits: number;
  restore: (translated: string) => string;
}

/**
 * 保护 SRT 时间轴行与纯编号行，避免被翻译成日期或数字文字。
 * 与术语表占位符使用不同前缀，还原时先术语、后结构。
 */
export function guardStructuredLines(text: string): LineGuard {
  const mapping = new Map<string, string>();
  let hits = 0;
  const guarded = text.split('\n').map((line) => {
    const trimmed = line.trim();
    if (/^\d{1,5}$/.test(trimmed) || (trimmed.includes('-->') && /\d/.test(trimmed))) {
      const token = `UTS${hits}END`;
      mapping.set(token, line);
      hits += 1;
      return token;
    }
    return line;
  });

  return {
    text: guarded.join('\n'),
    hits,
    restore: (translated: string) =>
      translated.replace(/UTS(\d+)END/g, (whole) => mapping.get(whole) ?? whole),
  };
}
