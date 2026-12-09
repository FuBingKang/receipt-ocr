import { describe, expect, it } from 'vitest';
import { CHEAT_SHEETS } from '../src/regex/cheatsheet';
import {
  buildSegments,
  compileRegex,
  detectRisk,
  extractGroupNames,
  findMatches,
  friendlyError,
  replaceText,
  toRegexLiteral,
} from '../src/regex/engine';
import { DEFAULT_FLAGS, flagsToString, stringToFlags, toggleFlag } from '../src/regex/flags';
import { explainPattern } from '../src/regex/explain';
import { REGEX_PRESETS } from '../src/regex/presets';
import { runSync } from '../src/regex/runner';

describe('标志解析', () => {
  it('默认值与字符串互相转换，顺序固定', () => {
    expect(flagsToString(DEFAULT_FLAGS)).toBe('gd');
    expect(flagsToString(stringToFlags('gimsuyd'))).toBe('gimsuyd');
  });

  it('忽略重复与未知字母', () => {
    const flags = stringToFlags('ggx');
    expect(flags.g).toBe(true);
    expect(flags.i).toBe(false);
    expect(flagsToString(flags)).toBe('g');
  });

  it('切换标志返回新对象', () => {
    const next = toggleFlag(DEFAULT_FLAGS, 'i');
    expect(next.i).toBe(true);
    expect(DEFAULT_FLAGS.i).toBe(false);
  });
});

describe('编译与错误提示', () => {
  it('合法表达式可编译', () => {
    const outcome = compileRegex('\\d+', 'g');
    expect(outcome.ok).toBe(true);
  });

  it('常见语法错误给出中文说明与修复建议', () => {
    const cases = [
      ['(', '分组'],
      ['[a', '字符类'],
      ['*a', '量词'],
    ];
    for (const [pattern, keyword] of cases) {
      const outcome = compileRegex(pattern, 'g');
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.error.message).toContain(keyword);
        expect(outcome.error.raw).toBeTruthy();
        expect(outcome.error.hint).toBeTruthy();
      }
    }
  });

  it('未知错误也有兜底说明', () => {
    const error = friendlyError(new Error('weird failure'), 'abc');
    expect(error.message).toContain('无法编译');
    expect(error.raw).toBe('weird failure');
  });

  it('提取命名组，正确跳过字符类里的括号', () => {
    const names = extractGroupNames('(a)(?<year>\\d{4})[(](b)');
    expect(names[1]).toBeUndefined();
    expect(names[2]).toBe('year');
    expect(names[3]).toBeUndefined();
  });
});

describe('全量匹配', () => {
  it('列出全部匹配并保留捕获组', () => {
    const outcome = findMatches('ab1 cd2 ef3', '([a-z])(\\d)', 'g');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.matches.map((match) => match.value)).toEqual(['b1', 'd2', 'f3']);
    expect(outcome.result.matches[0].index).toBe(1);
    expect(outcome.result.matches[0].groups.map((group) => group.value)).toEqual(['b', '1']);
    expect(outcome.result.autoGlobal).toBe(false);
  });

  it('未开启 g 时自动按全局展示，可关闭', () => {
    const auto = findMatches('a1a2', 'a\\d', '');
    expect(auto.ok && auto.result.autoGlobal).toBe(true);
    expect(auto.ok && auto.result.count).toBe(2);

    const single = findMatches('a1a2', 'a\\d', '', { forceGlobal: false });
    expect(single.ok && single.result.autoGlobal).toBe(false);
    expect(single.ok && single.result.count).toBe(1);
  });

  it('零宽匹配按码点前进，不死循环也不切断代理对', () => {
    const word = findMatches('abc', '\\b', 'g');
    expect(word.ok && word.result.count).toBe(2);
    expect(word.ok && word.result.zeroLengthCount).toBe(2);

    // 空模式在每个码点边界匹配，包括文本末尾，但不会切进代理对中间
    const empty = findMatches('a😀b', '', 'g');
    expect(empty.ok && empty.result.matches.map((match) => match.index)).toEqual([0, 1, 3, 4]);
  });

  it('命名组与 d 标志返回组内位置', () => {
    const outcome = findMatches('2026-12-09', '(?<y>\\d{4})-(?<m>\\d{2})', 'gd');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const groups = outcome.result.matches[0].groups;
    expect(groups.map((group) => group.name)).toEqual(['y', 'm']);
    expect(groups.map((group) => [group.start, group.end])).toEqual([
      [0, 4],
      [5, 7],
    ]);
  });

  it('计算行列号', () => {
    const outcome = findMatches('one\ntwo\nthree', 'two|ree', 'g');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.matches[0]).toMatchObject({ line: 2, column: 1 });
    expect(outcome.result.matches[1]).toMatchObject({ line: 3, column: 3 });
  });

  it('限制最大匹配数并标记截断', () => {
    const outcome = findMatches('aaaa', 'a', 'g', { maxMatches: 2 });
    expect(outcome.ok && outcome.result.count).toBe(2);
    expect(outcome.ok && outcome.result.truncated).toBe(true);

    const exact = findMatches('aa', 'a', 'g', { maxMatches: 2 });
    expect(exact.ok && exact.result.truncated).toBe(false);
  });

  it('粘连标志要求紧接上一次结束位置，中断即停止', () => {
    const continuous = findMatches('aaa', 'a', 'y');
    expect(continuous.ok && continuous.result.count).toBe(3);

    const broken = findMatches('aXa', 'a', 'y');
    expect(broken.ok && broken.result.count).toBe(1);
  });

  it('空文本与不匹配的模式返回空结果', () => {
    const outcome = findMatches('abc', '\\d+', 'g');
    expect(outcome.ok && outcome.result.matches).toEqual([]);
    expect(outcome.ok && outcome.result.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('编译失败时返回错误', () => {
    const outcome = findMatches('abc', '(', 'g');
    expect(outcome.ok).toBe(false);
  });
});

describe('替换', () => {
  it('支持数字组与命名组占位符', () => {
    expect(replaceText('a1 b2', '([a-z])(\\d)', 'g', '$2$1').ok).toBe(true);
    const swapped = replaceText('a1 b2', '([a-z])(\\d)', 'g', '$2$1');
    expect(swapped.ok && swapped.result.output).toBe('1a 2b');
    expect(swapped.ok && swapped.result.count).toBe(2);

    const named = replaceText('dev@x.com', '(?<u>\\w+)@', 'g', '$<u>-');
    expect(named.ok && named.result.output).toBe('dev-x.com');
  });

  it('默认尊重 g 标志，可强制全局', () => {
    const single = replaceText('a1 b2', '([a-z])(\\d)', '', '$2$1');
    expect(single.ok && single.result.count).toBe(1);
    expect(single.ok && single.result.output).toBe('1a b2');

    const forced = replaceText('a1 b2', '([a-z])(\\d)', '', '$2$1', { forceGlobal: true });
    expect(forced.ok && forced.result.count).toBe(2);
    expect(forced.ok && forced.result.output).toBe('1a 2b');
  });

  it('字面美元模式把 $ 当普通字符', () => {
    const normal = replaceText('a$b', 'a', 'g', '$&');
    expect(normal.ok && normal.result.output).toBe('a$b');

    const literal = replaceText('a$b', 'a', 'g', '$&', { literalDollar: true });
    expect(literal.ok && literal.result.output).toBe('$&$b');
  });

  it('替换编译失败时返回错误', () => {
    const outcome = replaceText('abc', '[', 'g', 'x');
    expect(outcome.ok).toBe(false);
  });
});

describe('高亮分段', () => {
  it('拼接后与原文一致，并区分组与捕获组', () => {
    const matches = findMatches('xb-1 xd-2', 'x([a-z])-(\\d)', 'gd');
    expect(matches.ok).toBe(true);
    if (!matches.ok) return;
    const segments = buildSegments('xb-1 xd-2', matches.result.matches);
    expect(segments.map((segment) => segment.text).join('')).toBe('xb-1 xd-2');
    expect(segments.some((segment) => segment.kind === 'group')).toBe(true);
    expect(segments.some((segment) => segment.kind === 'match')).toBe(true);
    expect(segments.some((segment) => segment.kind === 'plain')).toBe(true);

    // 没有 d 标志时拿不到组内位置，只能整体着色
    const withoutIndices = findMatches('ab1', '([a-z])(\\d)', 'g');
    expect(withoutIndices.ok).toBe(true);
    if (!withoutIndices.ok) return;
    expect(buildSegments('ab1', withoutIndices.result.matches).every((s) => s.kind !== 'group')).toBe(true);
  });

  it('无匹配时只有普通片段', () => {
    expect(buildSegments('abc', [])).toEqual([{ text: 'abc', kind: 'plain' }]);
  });
});

describe('结构解析与辅助数据', () => {
  it('解释量词、锚点与命名组', () => {
    const bounded = explainPattern('^\\d{2,4}$');
    expect(bounded.some((item) => item.meaning.includes('重复 2 到 4 次'))).toBe(true);
    expect(bounded.some((item) => item.meaning.includes('开头'))).toBe(true);

    const named = explainPattern('(?<year>\\d{4})');
    expect(named.some((item) => item.meaning.includes('命名捕获分组'))).toBe(true);
    expect(named.some((item) => item.token === ')')).toBe(true);
  });

  it('字符类汇总为一条说明', () => {
    const items = explainPattern('[a-c]+');
    expect(items.filter((item) => item.token.startsWith('[a-c]'))).toHaveLength(1);
    expect(items[0].meaning).toContain('a 到 c');
  });

  it('未闭合字符类也有说明', () => {
    expect(explainPattern('[abc').some((item) => item.meaning.includes('未闭合'))).toBe(true);
  });

  it('识别回溯风险并生成 JS 字面量', () => {
    expect(detectRisk('(\\d+)+').length).toBeGreaterThan(0);
    expect(detectRisk('\\d+')).toEqual([]);
    expect(toRegexLiteral('a/b', 'gi')).toBe('/a\\/b/gi');
  });

  it('所有预设都能编译并命中示例文本', () => {
    for (const preset of REGEX_PRESETS) {
      const outcome = findMatches(preset.text, preset.pattern, preset.flags);
      expect(outcome.ok, `${preset.name} 应能编译`).toBe(true);
      if (outcome.ok) {
        expect(outcome.result.count, `${preset.name} 应命中示例`).toBeGreaterThan(0);
      }
    }
  });

  it('速查表包含常用语法', () => {
    const codes = CHEAT_SHEETS.flatMap((section) => section.items.map((item) => item.code));
    expect(codes).toContain('\\d / \\D');
    expect(codes).toContain('(?<name>...)');
    expect(codes).toContain('$&');
  });
});

describe('Worker 同步降级', () => {
  it('一次请求同时返回匹配与替换结果', () => {
    const response = runSync({
      pattern: '(\\w+)@(\\w+)',
      flags: 'g',
      text: 'a@b c@d',
      replacement: '$2@$1',
    });
    expect(response.match.ok && response.match.result.count).toBe(2);
    expect(response.replace.ok && response.replace.result.output).toBe('b@a d@c');
  });
});
