/** 把正则拆成人类可读的中文说明，覆盖 JS 正则的常用语法 */
import type { Explanation } from './types';

const MAX_ENTRIES = 300;
const QUANTIFIERS = '*+?{';

function isPlain(char: string | undefined): boolean {
  return char !== undefined && !'\\.^$|()[]{}*+?'.includes(char);
}

function escapeMeaning(char: string, inClass: boolean): string {
  switch (char) {
    case 'd': return '一个数字 0-9';
    case 'D': return '一个非数字字符';
    case 'w': return '一个单词字符（字母、数字、下划线）';
    case 'W': return '一个非单词字符';
    case 's': return '一个空白字符（空格、制表符、换行等）';
    case 'S': return '一个非空白字符';
    case 'b': return inClass ? '退格符 \\b' : '单词边界（不消耗字符）';
    case 'B': return '非单词边界（不消耗字符）';
    case 'n': return '换行符 \\n';
    case 'r': return '回车符 \\r';
    case 't': return '制表符 \\t';
    case 'f': return '换页符 \\f';
    case 'v': return '垂直制表符 \\v';
    case '0': return '空字符 \\0';
    default: return `字面字符「${char}」`;
  }
}

/** 读取一个反斜杠转义，返回展示文本、含义与下一个下标 */
function readEscape(
  pattern: string,
  start: number,
  inClass: boolean,
): { token: string; meaning: string; note?: string; next: number } {
  const char = pattern[start + 1];
  if (char === undefined) {
    return { token: '\\', meaning: '末尾的反斜杠（语法不完整）', next: start + 1 };
  }
  const simple = escapeMeaning(char, inClass);
  if ('dDwWsSbBnrtfv0'.includes(char)) {
    return { token: `\\${char}`, meaning: simple, next: start + 2 };
  }
  if ('\\/.^$|()[]{}*+?-'.includes(char)) {
    return { token: `\\${char}`, meaning: `字面字符「${char}」`, next: start + 2 };
  }
  if (char >= '1' && char <= '9') {
    const digits = pattern.slice(start + 1).match(/^\d+/)?.[0] ?? char;
    return {
      token: `\\${digits}`,
      meaning: `反向引用第 ${digits} 个捕获组的内容`,
      next: start + 1 + digits.length,
    };
  }
  if (char === 'k' && pattern[start + 2] === '<') {
    const end = pattern.indexOf('>', start + 3);
    if (end > start) {
      const name = pattern.slice(start + 3, end);
      return {
        token: `\\k<${name}>`,
        meaning: `反向引用命名组「${name}」的内容`,
        next: end + 1,
      };
    }
  }
  if (char === 'x') {
    const hex = pattern.slice(start + 2, start + 4);
    if (/^[\da-fA-F]{2}$/.test(hex)) {
      return {
        token: `\\x${hex}`,
        meaning: `码点 U+${hex.toUpperCase()} 对应的字符`,
        next: start + 4,
      };
    }
  }
  if (char === 'u') {
    const braces = pattern.slice(start + 2).match(/^\{([^}]+)\}/);
    if (braces) {
      return {
        token: `\\u{${braces[1]}}`,
        meaning: `Unicode 码点 U+${braces[1].toUpperCase()} 对应的字符`,
        note: '需要 u 标志',
        next: start + 2 + braces[0].length,
      };
    }
    const hex = pattern.slice(start + 2, start + 6);
    if (/^[\da-fA-F]{4}$/.test(hex)) {
      return {
        token: `\\u${hex}`,
        meaning: `码点 U+${hex.toUpperCase()} 对应的字符`,
        next: start + 6,
      };
    }
  }
  if ((char === 'p' || char === 'P') && pattern[start + 2] === '{') {
    const end = pattern.indexOf('}', start + 3);
    if (end > start) {
      const prop = pattern.slice(start + 3, end);
      return {
        token: `\\${char}{${prop}}`,
        meaning: `${char === 'P' ? '不' : ''}匹配具有 Unicode 属性「${prop}」的字符`,
        note: '需要 u 标志',
        next: end + 1,
      };
    }
  }
  if (char === 'c' && /[a-zA-Z]/.test(pattern[start + 2] ?? '')) {
    return {
      token: `\\c${pattern[start + 2]}`,
      meaning: `控制字符 Ctrl+${pattern[start + 2].toUpperCase()}`,
      next: start + 3,
    };
  }
  return { token: `\\${char}`, meaning: `转义：字面字符「${char}」`, next: start + 2 };
}

function quantifierMeaning(token: string): string {
  if (token.startsWith('{')) {
    const body = token.slice(1, -1);
    const [min, max] = body.split(',');
    if (max === undefined) return `重复恰好 ${min} 次`;
    if (max === '') return `至少重复 ${min} 次`;
    return `重复 ${min} 到 ${max} 次`;
  }
  if (token.startsWith('*')) return '重复 0 次或多次';
  if (token.startsWith('+')) return '重复 1 次或多次';
  return '出现 0 次或 1 次（可选）';
}

function describeClass(body: string): string {
  const negated = body.startsWith('[^');
  const inner = body.slice(negated ? 2 : 1, -1);
  const parts: string[] = [];
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '\\' && i + 1 < inner.length) {
      parts.push(escapeMeaning(inner[i + 1], true));
      i++;
    } else if (inner[i + 1] === '-' && i + 2 < inner.length && inner[i + 2] !== ']') {
      parts.push(`${inner[i]} 到 ${inner[i + 2]}`);
      i += 2;
    } else {
      parts.push(`「${inner[i]}」`);
    }
  }
  return `${negated ? '不匹配' : '匹配'}以下任一字符：${parts.join('、') || '（空）'}`;
}

export function explainPattern(pattern: string): Explanation[] {
  const out: Explanation[] = [];
  let depth = 0;
  let inClass = false;
  let classStart = -1;
  let i = 0;

  const push = (token: string, meaning: string, note?: string): void => {
    if (out.length < MAX_ENTRIES) out.push({ depth, token, meaning, note });
  };

  while (i < pattern.length) {
    const char = pattern[i];

    if (inClass) {
      // 字符类整体只输出一条汇总说明，避免逐字符刷屏
      if (char === '\\') {
        i = readEscape(pattern, i, true).next;
        continue;
      }
      if (char === ']') {
        const body = pattern.slice(classStart, i + 1);
        push(body, describeClass(body));
        inClass = false;
        i++;
        continue;
      }
      i++;
      continue;
    }

    if (char === '\\') {
      const escaped = readEscape(pattern, i, false);
      push(escaped.token, escaped.meaning, escaped.note);
      i = escaped.next;
      continue;
    }

    if (char === '[') {
      inClass = true;
      classStart = i;
      i++;
      continue;
    }

    if (char === '(') {
      const rest = pattern.slice(i + 1);
      if (rest.startsWith('?:')) {
        push('(?:', '非捕获分组：只分组，不保存匹配内容');
        i += 2;
      } else if (rest.startsWith('?<') && rest.includes('>')) {
        const name = rest.slice(2, rest.indexOf('>'));
        push(`(?<${name}>`, `命名捕获分组「${name}」：结果中可用组名取到内容`);
        i += name.length + 3;
      } else if (rest.startsWith('?<=')) {
        push('(?<=', '正向后行断言：要求左侧满足，自身不消耗字符');
        i += 3;
      } else if (rest.startsWith('?<!')) {
        push('(?<!', '负向后行断言：要求左侧不满足，自身不消耗字符');
        i += 3;
      } else if (rest.startsWith('?=')) {
        push('(?=', '正向前瞻：要求右侧满足，自身不消耗字符');
        i += 2;
      } else if (rest.startsWith('?!')) {
        push('(?!', '负向前瞻：要求右侧不满足，自身不消耗字符');
        i += 2;
      } else {
        push('(', '捕获分组：把括号内匹配到的内容单独保存');
        i++;
      }
      depth++;
      continue;
    }

    if (char === ')') {
      depth = Math.max(0, depth - 1);
      push(')', '分组结束');
      i++;
      continue;
    }

    if (char === '|') {
      push('|', '分支：左右两侧任选其一');
      i++;
      continue;
    }

    if (char === '^' || char === '$') {
      push(char, char === '^' ? '文本（或每行）开头，不消耗字符' : '文本（或每行）结尾，不消耗字符');
      i++;
      continue;
    }

    if (char === '.') {
      push('.', '任意单个字符（默认不含换行，开启 s 后包含换行）');
      i++;
      continue;
    }

    if (QUANTIFIERS.includes(char)) {
      let token = char;
      if (char === '{') {
        const bracket = pattern.slice(i).match(/^\{\d+(,\d*)?\}/);
        if (bracket) {
          token = bracket[0];
          i += token.length;
        } else {
          push('{', '字面字符「{」');
          i++;
          continue;
        }
      } else {
        i++;
      }
      const lazy = pattern[i] === '?';
      if (lazy) {
        token += '?';
        i++;
      }
      const last = out[out.length - 1];
      if (last && ![')', '|', '^', '$'].includes(last.token)) {
        last.token += token;
        last.meaning = `${last.meaning}，${quantifierMeaning(token)}${
          lazy ? '，尽可能少地匹配' : '，尽可能多地匹配'
        }`;
      } else {
        push(token, `${quantifierMeaning(token)}（缺少作用对象）`);
      }
      continue;
    }

    if (isPlain(char)) {
      let token = char;
      while (
        i + 1 < pattern.length &&
        isPlain(pattern[i + 1]) &&
        !QUANTIFIERS.includes(pattern[i + 2] ?? '')
      ) {
        token += pattern[++i];
      }
      push(token, `字面文本「${token}」`);
      i++;
      continue;
    }

    push(char, `字符「${char}」`);
    i++;
  }

  if (inClass) {
    const body = pattern.slice(classStart);
    out.push({ depth, token: body, meaning: `字符类未闭合：${describeClass(body + ']')}` });
  }
  return out;
}
