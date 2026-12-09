import type { JsonError, JsonErrorCode, ParseOptions, ParseResult } from './types';

const BOM = '\uFEFF';

/**
 * 解析 JSON，失败时返回带行列与上下文的定位信息。
 * 宽松模式先把注释 / 尾随逗号替换成等长空格，保证错误偏移与原输入一一对应。
 */
export function parseJson(input: string, options: ParseOptions = {}): ParseResult {
  const hadBom = input.startsWith(BOM);
  const text = hadBom ? input.slice(1) : input;
  const bomOffset = hadBom ? 1 : 0;

  if (!text.trim()) {
    return {
      ok: false,
      error: makeError(text, 'empty input', 'empty', 0, 1, bomOffset, {
        message: '还没有输入内容，粘贴一段 JSON 或点「填充示例」试试。',
        length: 1,
      }),
    };
  }

  const candidate =
    options.allowComments || options.allowTrailingCommas ? relaxJson(text, options) : text;

  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch (e) {
    const raw = (e as Error)?.message || '无法解析 JSON';
    const posMatch = raw.match(/position\s+(\d+)/i);
    const position = clamp(
      posMatch ? Number(posMatch[1]) : fallbackPosition(text, raw),
      0,
      text.length,
    );
    const described = describe(text, raw, position);
    return {
      ok: false,
      error: makeError(text, raw, described.code, position, described.length, bomOffset, described),
    };
  }
}

/** 把 JSONC 扩展替换成等长空白，不改变任何字符的位置 */
export function relaxJson(text: string, options: ParseOptions): string {
  const out = text.split('');
  let i = 0;
  let inString = false;
  let escaped = false;

  while (i < text.length) {
    const ch = text[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      i += 1;
      continue;
    }

    if (options.allowComments && ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        out[i] = ' ';
        i += 1;
      }
      continue;
    }

    if (options.allowComments && ch === '/' && text[i + 1] === '*') {
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] !== '\n') out[i] = ' ';
        i += 1;
      }
      if (i < text.length) {
        out[i] = ' ';
        out[i + 1] = ' ';
        i += 2;
      }
      continue;
    }

    if (options.allowTrailingCommas && ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      if (text[j] === '}' || text[j] === ']') out[i] = ' ';
    }

    i += 1;
  }

  return out.join('');
}

function clamp(n: number, min: number, max: number): number {
  return Number.isFinite(n) ? Math.max(min, Math.min(n, max)) : min;
}

/** JSON.parse 部分报错（如 Unexpected end）不带 position，这里猜一个合理位置 */
function fallbackPosition(text: string, raw: string): number {
  if (/unexpected end|unterminated string|end of json/i.test(raw)) return text.length;
  const quoted = raw.match(/'(.)'/);
  if (quoted) {
    const index = text.indexOf(quoted[1]);
    if (index >= 0) return index;
  }
  return 0;
}

interface Description {
  code: JsonErrorCode;
  message: string;
  hint?: string;
  length: number;
}

/** 把 V8 的英文报错翻译成用户能直接照着改的提示 */
function describe(text: string, raw: string, position: number): Description {
  const at = position > 0 ? text[position - 1] : '';
  const here = text[position] ?? '';

  // V8 对尾随逗号常报 "Expected property name..."，必须先于键名判断
  if (isTrailingAt(text, position)) {
    return commaOrTrailing(text, position, text[position] === ']' ? ']' : '}');
  }

  if (/unexpected end|end of json/i.test(raw)) {
    return {
      code: 'unterminated',
      message: '内容意外结束，缺少右括号、右方括号或者字符串的收尾引号。',
      hint: '把光标移到末尾，检查未闭合的 {、[ 或 "。',
      length: 1,
    };
  }
  if (/unterminated string/i.test(raw)) {
    return {
      code: 'unterminated',
      message: '有字符串没有闭合。',
      hint: '补上双引号；字符串内部换行要写成 \\n。',
      length: 1,
    };
  }
  if (/bad control character/i.test(raw)) {
    return {
      code: 'control-char',
      message: '字符串里出现了不能直接使用的控制字符。',
      hint: '换行、制表符等需要写成 \\n、\\t。',
      length: 1,
    };
  }
  if (/bad escape/i.test(raw)) {
    return {
      code: 'escape',
      message: '字符串里有无效的转义序列。',
      hint: '合法转义只有 \\" \\\\ \\/ \\b \\f \\n \\r \\t \\uXXXX。',
      length: 2,
    };
  }
  if (here === "'" || at === "'") {
    return {
      code: 'single-quote',
      message: 'JSON 只能使用双引号，不能使用单引号。',
      hint: "把 'key' 改成 \"key\"。",
      length: wordLengthAt(text, position),
    };
  }
  // "Expected ':' after property name..." 里的 property name 不代表键名没引号
  if (/expected ':'/i.test(raw)) {
    return {
      code: 'missing-colon',
      message: '键名后面缺少冒号。',
      hint: '键名和值之间要用 : 分隔。',
      length: 1,
    };
  }
  if (/property name/i.test(raw)) {
    return {
      code: 'unquoted-key',
      message: '对象的键名必须用双引号包裹。',
      hint: '把 { name: 1 } 改成 { "name": 1 }。',
      length: wordLengthAt(text, position),
    };
  }
  if (/expected ',' or '\}/i.test(raw)) {
    return commaOrTrailing(text, position, '}');
  }
  if (/expected ',' or '\]'/i.test(raw)) {
    return commaOrTrailing(text, position, ']');
  }
  if (/after json/i.test(raw) || (at !== '' && isCompleteBefore(text, position))) {
    if (at === ',' && (here === '}' || here === ']')) return commaOrTrailing(text, position, here);
    return {
      code: 'extra-content',
      message: '一个完整 JSON 之后还有多余内容。',
      hint: '一次只粘贴一个 JSON；多行 JSON 请放进同一个数组。',
      length: 1,
    };
  }
  if ((here === '}' || here === ']') && at === ',') {
    return commaOrTrailing(text, position, here);
  }
  if (/[A-Za-z_$]/.test(here)) {
    return {
      code: 'unquoted-key',
      message: '这里出现了没有引号的文本，JSON 的键名和字符串都要用双引号。',
      hint: 'true / false / null / 数字可以不加引号，其余文本必须加。',
      length: wordLengthAt(text, position),
    };
  }

  return {
    code: 'syntax',
    message: '这里的 JSON 语法不正确。',
    hint: '参考左侧箭头指向的位置检查括号、逗号和引号。',
    length: 1,
  };
}

/** position 之前已经是一个完整 JSON 值（括号闭合且不在字符串中） */
function isCompleteBefore(text: string, position: number): boolean {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < position; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') depth -= 1;
  }
  return !inString && depth === 0 && /[}\]"\dA-Za-z]/.test(text[position - 1] ?? '');
}

/** 错误位置（或跳过的空白之后）是右括号，且紧邻逗号 */
function isTrailingAt(text: string, position: number): boolean {
  let i = position;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  if (text[i] !== '}' && text[i] !== ']') return false;
  let before = position - 1;
  while (before >= 0 && /\s/.test(text[before])) before -= 1;
  return text[before] === ',';
}

function commaOrTrailing(text: string, position: number, closer: string): Description {
  const label = closer === '}' ? '对象' : '数组';
  const trailing = isTrailingAt(text, position);

  return trailing
    ? {
        code: 'trailing-comma',
        message: `${label}末尾多了一个逗号。`,
        hint: '删掉最后一个元素后面的逗号，或打开「宽松模式」。',
        length: 1,
      }
    : {
        code: 'missing-comma',
        message: `${label}里的成员之间缺少逗号。`,
        hint: '每一项之间都要用 , 分隔，最后一项后面不要加逗号。',
        length: 1,
      };
}

function wordLengthAt(text: string, position: number): number {
  let end = position;
  while (end < text.length && /[\w$]/.test(text[end])) end += 1;
  return Math.max(1, end - position);
}

function makeError(
  text: string,
  raw: string,
  code: JsonErrorCode,
  position: number,
  length: number,
  bomOffset: number,
  desc: Pick<Description, 'message' | 'hint' | 'length'>,
): JsonError {
  const pos = clamp(position, 0, text.length);
  let line = 1;
  let lastBreak = -1;
  for (let i = 0; i < pos; i += 1) {
    if (text[i] === '\n') {
      line += 1;
      lastBreak = i;
    }
  }
  const column = pos - lastBreak + (bomOffset > 0 && pos === 0 ? 1 : 0);
  const from = Math.max(0, pos - 24);
  const to = Math.min(text.length, pos + Math.max(desc.length, 1) + 24);
  const near = text.slice(from, to).replace(/\r/g, '').replace(/\n/g, '↵').replace(/\t/g, '→');
  const caret = ' '.repeat(pos - from) + '^'.repeat(Math.min(desc.length, 12));

  return {
    raw,
    code,
    message: desc.message,
    hint: desc.hint,
    position: pos + bomOffset,
    line,
    column,
    length: desc.length,
    near,
    caret,
  };
}
