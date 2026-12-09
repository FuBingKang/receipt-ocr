/** 轻量 JSON 着色：输出 token 由模板渲染，不拼 HTML，天然防 XSS */

export type TokenClass = 'punct' | 'key' | 'string' | 'number' | 'boolean' | 'null' | 'space' | 'text';

export interface JsonToken {
  text: string;
  cls: TokenClass;
}

export function tokenizeJson(text: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  const push = (value: string, cls: TokenClass): void => {
    if (!value) return;
    const last = tokens[tokens.length - 1];
    if (last && last.cls === cls) last.text += value;
    else tokens.push({ text: value, cls });
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    if (/\s/.test(ch)) {
      const start = i;
      while (i < text.length && /\s/.test(text[i])) i += 1;
      push(text.slice(start, i), 'space');
      continue;
    }

    if (ch === '"') {
      const start = i;
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      let j = i;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      push(text.slice(start, i), text[j] === ':' ? 'key' : 'string');
      continue;
    }

    if ('{}[],:'.includes(ch)) {
      push(ch, 'punct');
      i += 1;
      continue;
    }

    if (ch === '-' || /\d/.test(ch)) {
      const start = i;
      if (ch === '-') i += 1;
      while (i < text.length && /\d/.test(text[i])) i += 1;
      if (text[i] === '.') {
        i += 1;
        while (i < text.length && /\d/.test(text[i])) i += 1;
      }
      if (text[i] === 'e' || text[i] === 'E') {
        i += 1;
        if (text[i] === '+' || text[i] === '-') i += 1;
        while (i < text.length && /\d/.test(text[i])) i += 1;
      }
      push(text.slice(start, i), 'number');
      continue;
    }

    if (/[A-Za-z]/.test(ch)) {
      const start = i;
      while (i < text.length && /[A-Za-z]/.test(text[i])) i += 1;
      const word = text.slice(start, i);
      push(word, word === 'true' || word === 'false' ? 'boolean' : word === 'null' ? 'null' : 'text');
      continue;
    }

    push(ch, 'text');
    i += 1;
  }

  return tokens;
}
