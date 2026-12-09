/** 正则引擎：编译、全量匹配、替换、高亮分段与风险提示。纯函数，可在主线程或 Worker 中运行。 */
import type {
  CompileOutcome,
  GroupCapture,
  HighlightSegment,
  MatchOutcome,
  MatchOptions,
  RegexError,
  RegexMatch,
  ReplaceOptions,
  ReplaceOutcome,
} from './types';

const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

/** 浏览器报错 → 中文说明 + 修复建议 */
const ERROR_RULES: Array<{ test: RegExp; message: string; hint: string }> = [
  {
    test: /unterminated group|missing \)/i,
    message: '分组没有闭合：缺少右括号 )',
    hint: '检查每个 ( 是否都有对应的 )；想匹配字面括号请写成 \\( 和 \\)。',
  },
  {
    test: /unterminated character class|missing \]/i,
    message: '字符类没有闭合：缺少右方括号 ]',
    hint: '检查 [ 是否都有对应的 ]；想匹配字面 [ 请写成 \\[。',
  },
  {
    test: /unmatched ['"]?\)['"]?/i,
    message: '多出了一个右括号 )',
    hint: '删除多余的 )，或补上对应的左括号 (。',
  },
  {
    test: /nothing to repeat|incomplete quantifier/i,
    message: '量词前面没有可重复的内容',
    hint: '*、+、?、{n} 必须跟在字符、字符类或分组后面，例如 \\d+ 而不是 +。',
  },
  {
    test: /numbers out of order|invalid range|range out of order/i,
    message: '量词或字符类范围的顺序无效',
    hint: '{n,m} 需要 n ≤ m；字符类范围如 [z-a] 需要左边的码点不大于右边。',
  },
  {
    test: /invalid escape|invalid class escape|invalid unicode escape/i,
    message: '转义序列无效',
    hint: 'JS 中 \\p{...} 需要开启 u 标志；反斜杠 u 后面需要 4 位十六进制或 {码点}。',
  },
  {
    test: /duplicate capture group name/i,
    message: '命名捕获组重名',
    hint: '每个 (?<name>...) 的名字必须唯一。',
  },
  {
    test: /invalid capture group name/i,
    message: '捕获组名称不合法',
    hint: '组名需以字母或下划线开头，只能包含字母、数字、下划线，例如 (?<year>\\d{4})。',
  },
  {
    test: /invalid group|invalid quantifier/i,
    message: '分组写法不受支持',
    hint: 'JS 不支持 (?i:...) 等内联标志；条件分组请用分支改写。',
  },
  {
    test: /invalid flags|duplicate flag/i,
    message: '标志不受支持或重复',
    hint: '可用标志为 g、i、m、s、u、y、d，且每个只能出现一次。',
  },
  {
    test: /lookbehind|unsupported/i,
    message: '当前浏览器不支持该语法',
    hint: '较新的浏览器支持后行断言 (?<=...)；旧环境可改用捕获组模拟。',
  },
];

export function friendlyError(error: unknown, pattern: string): RegexError {
  const raw = error instanceof Error ? error.message : String(error);
  const positionMatch = raw.match(/at position (\d+)/i) ?? raw.match(/:\s*(\d+)\s*$/);
  const position = positionMatch ? Number(positionMatch[1]) : undefined;
  for (const rule of ERROR_RULES) {
    if (rule.test.test(raw)) {
      return { message: rule.message, raw, hint: rule.hint, position };
    }
  }
  return {
    message: pattern ? '表达式无法编译，请检查语法' : '请输入正则表达式',
    raw,
    hint: pattern ? '常见原因是括号 / 方括号未闭合，或量词位置不对。' : undefined,
    position,
  };
}

export function compileRegex(pattern: string, flags: string): CompileOutcome {
  try {
    return { ok: true, regex: new RegExp(pattern, flags) };
  } catch (error) {
    return { ok: false, error: friendlyError(error, pattern) };
  }
}

/** 扫描表达式中的命名捕获组，按组号返回名称（非命名组为空） */
export function extractGroupNames(pattern: string): string[] {
  const names: string[] = [];
  let groupIndex = 0;
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch !== '(') continue;
    const after = pattern.slice(i + 2);
    if (ch === '(' && pattern[i + 1] === '?') {
      const named = after.match(/^<([^>]+)>/);
      if (named) {
        groupIndex++;
        names[groupIndex] = named[1];
        i += named[0].length + 1;
      }
      continue;
    }
    groupIndex++;
  }
  return names;
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function locate(lineStarts: number[], index: number): { line: number; column: number } {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (lineStarts[mid] <= index) low = mid;
    else high = mid - 1;
  }
  return { line: low + 1, column: index - lineStarts[low] + 1 };
}

function advanceOneCodePoint(text: string, index: number): number {
  const cp = text.codePointAt(index);
  return cp !== undefined && cp > 0xffff ? index + 2 : index + 1;
}

function buildMatch(
  match: RegExpExecArray,
  start: number,
  end: number,
  value: string,
  names: string[],
  lineStarts: number[],
): RegexMatch {
  const indexed = match as unknown as {
    indices?: Array<[number, number] | undefined>;
  };
  const groups: GroupCapture[] = [];
  for (let i = 1; i < match.length; i++) {
    const range = indexed.indices?.[i];
    groups.push({
      index: i,
      name: names[i],
      value: match[i],
      start: range?.[0],
      end: range?.[1],
    });
  }
  const { line, column } = locate(lineStarts, start);
  return { index: start, end, value, line, column, groups };
}

/**
 * 收集全部匹配。用户未写 g 时默认自动补 g，以便像专业工具那样列出所有结果；
 * 零宽匹配后手动前进一个码点，避免死循环，同时不会切开代理对。
 */
export function findMatches(
  text: string,
  pattern: string,
  flags: string,
  options: MatchOptions = {},
): MatchOutcome {
  const compiled = compileRegex(pattern, flags);
  if (!compiled.ok) return { ok: false, error: compiled.error };

  const maxMatches = Math.max(1, Math.min(Math.floor(options.maxMatches ?? 2000), 20000));
  const wantsAll = options.forceGlobal !== false;
  const sticky = flags.includes('y');
  const hasGlobal = flags.includes('g');
  const autoGlobal = wantsAll && !hasGlobal && !sticky;
  const effectiveFlags = autoGlobal ? `${flags}g` : flags;

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, effectiveFlags);
  } catch (error) {
    return { ok: false, error: friendlyError(error, pattern) };
  }

  const names = extractGroupNames(pattern);
  const lineStarts = buildLineStarts(text);
  const matches: RegexMatch[] = [];
  const started = nowMs();
  let cursor = 0;
  let truncated = false;
  let zeroLengthCount = 0;

  for (let guard = 0; guard <= text.length + 1; guard++) {
    regex.lastIndex = cursor;
    const match = regex.exec(text);
    if (!match) break;

    const start = match.index ?? cursor;
    const value = match[0] ?? '';
    const end = start + value.length;
    if (value.length === 0) zeroLengthCount++;
    matches.push(buildMatch(match, start, end, value, names, lineStarts));

    if (!wantsAll && !sticky) break;

    let nextCursor: number;
    if (value.length === 0) {
      if (sticky || start >= text.length) break;
      nextCursor = advanceOneCodePoint(text, start);
    } else {
      nextCursor = end;
    }
    if (nextCursor <= start) nextCursor = start + 1;
    if (nextCursor > text.length) break;

    if (matches.length >= maxMatches) {
      regex.lastIndex = nextCursor;
      truncated = regex.exec(text) !== null;
      break;
    }
    cursor = nextCursor;
  }

  return {
    ok: true,
    result: {
      matches,
      truncated,
      autoGlobal,
      count: matches.length,
      zeroLengthCount,
      elapsedMs: nowMs() - started,
    },
  };
}

/** 替换：尊重字符串替换的 $1 / $& / $` / $' / $<name> 语义 */
export function replaceText(
  text: string,
  pattern: string,
  flags: string,
  replacement: string,
  options: ReplaceOptions = {},
): ReplaceOutcome {
  const compiled = compileRegex(pattern, flags);
  if (!compiled.ok) return { ok: false, error: compiled.error };

  const effectiveFlags = options.forceGlobal && !flags.includes('g') ? `${flags}g` : flags;
  let regex: RegExp;
  try {
    regex = new RegExp(pattern, effectiveFlags);
  } catch (error) {
    return { ok: false, error: friendlyError(error, pattern) };
  }

  const actualReplacement = options.literalDollar
    ? replacement.replace(/\$/g, '$$$$')
    : replacement;
  const started = nowMs();
  let count = 0;
  // 第一遍仅计数，第二遍交给原生 replace 处理所有 $ 占位符
  const counter = new RegExp(pattern, effectiveFlags);
  text.replace(counter, () => {
    count++;
    return '';
  });
  const output = text.replace(regex, actualReplacement);
  return { ok: true, result: { output, count, elapsedMs: nowMs() - started } };
}

/** 把匹配与捕获组切成可渲染片段；同一 group 嵌套时取更内层的组着色 */
export function buildSegments(text: string, matches: RegexMatch[]): HighlightSegment[] {
  const segments: HighlightSegment[] = [];
  let cursor = 0;

  matches.forEach((match, matchIndex) => {
    if (match.end <= cursor || match.index > text.length) return;
    if (match.index > cursor) {
      segments.push({ text: text.slice(cursor, match.index), kind: 'plain' });
    }
    if (match.value.length === 0) return;

    const points = new Set<number>([match.index, match.end]);
    const validGroups = match.groups.filter(
      (group): group is GroupCapture & { start: number; end: number } =>
        group.start !== undefined &&
        group.end !== undefined &&
        group.start < group.end &&
        group.start >= match.index &&
        group.end <= match.end,
    );
    for (const group of validGroups) {
      points.add(group.start);
      points.add(group.end);
    }
    const sorted = [...points].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length - 1; i++) {
      const from = sorted[i];
      const to = sorted[i + 1];
      if (to <= from) continue;
      let owner: (typeof validGroups)[number] | undefined;
      for (const group of validGroups) {
        if (group.start <= from && group.end >= to) {
          if (!owner || group.end - group.start < owner.end - owner.start) owner = group;
        }
      }
      segments.push({
        text: text.slice(from, to),
        kind: owner ? 'group' : 'match',
        matchIndex,
        groupIndex: owner?.index,
      });
    }
    cursor = match.end;
  });

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), kind: 'plain' });
  }
  return segments;
}

/** 灾难性回溯等风险提示，属于启发式判断，宁可多提醒 */
export function detectRisk(pattern: string): string[] {
  const risks: string[] = [];
  if (/\([^)]*[+*][^)]*\)\s*[+*]/.test(pattern)) {
    risks.push('检测到「量词嵌套量词」（如 (\\d+)+），在长文本上可能引发灾难性回溯。');
  }
  if (/\([^)]*\|[^)]*\)\s*[+*]/.test(pattern)) {
    risks.push('分支组外又加了量词，若多个分支可匹配相同内容，回溯开销可能很大。');
  }
  if (/\\[1-9]\s*[+*]/.test(pattern)) {
    risks.push('反向引用配合量词可能产生指数级回溯，建议限制输入长度。');
  }
  if (pattern.length > 300) {
    risks.push('表达式较长，建议拆分后逐段验证。');
  }
  return risks;
}

/** 供复制使用的 JS 正则字面量 */
export function toRegexLiteral(pattern: string, flags: string): string {
  const body = pattern.replace(/\//g, '\\/').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
  return `/${body}/${flags}`;
}
