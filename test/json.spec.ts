import { describe, expect, it } from 'vitest';
import { parseJson, relaxJson } from '../src/json/parse';
import {
  DEFAULT_FORMAT_OPTIONS,
  escapeJsonString,
  minifyJson,
  serializeJson,
  unescapeJsonString,
} from '../src/json/format';
import { analyzeJson, scanDuplicateKeys } from '../src/json/stats';
import { toTypeScript } from '../src/json/typescript';
import { buildTree } from '../src/json/tree';
import { tokenizeJson } from '../src/json/highlight';

const parse = (text: string) => {
  const result = parseJson(text);
  if (!result.ok) throw result.error;
  return result.value;
};

describe('parseJson', () => {
  it('解析对象、数组与顶层原始值', () => {
    expect(parse('{"a":[1,true,null]}')).toEqual({ a: [1, true, null] });
    expect(parse('  "hello"  ')).toBe('hello');
    expect(parse('123')).toBe(123);
    expect(parse('null')).toBeNull();
  });

  it('带 BOM 的文本可以正常解析，错误偏移换算回原始输入', () => {
    expect(parse('\uFEFF{"a":1}')).toEqual({ a: 1 });
    const result = parseJson('\uFEFF{"a": }');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.position).toBe(7);
  });

  it('空内容给出专门提示', () => {
    const result = parseJson('   \n');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('empty');
  });

  it('错误带行列、上下文和插入符', () => {
    const result = parseJson('{\n  "a": 1,\n  "b": }\n');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.line).toBe(3);
    expect(result.error.column).toBe(8);
    expect(result.error.near).toContain('}');
    expect(result.error.caret).toContain('^');
    expect(result.error.message).toBeTruthy();
  });

  it('识别尾随逗号、缺少逗号、缺少冒号、未结束字符串、多余内容', () => {
    const cases: Array<[string, string]> = [
      ['{"a":1,}', 'trailing-comma'],
      ['{"a":1 "b":2}', 'missing-comma'],
      ['{"a" 1}', 'missing-colon'],
      ['{"a":"unterminated}', 'unterminated'],
      ['{"a":1} trailing', 'extra-content'],
      ["{'a':1}", 'single-quote'],
    ];
    for (const [text, code] of cases) {
      const result = parseJson(text);
      expect(result.ok, `${text} 应当解析失败`).toBe(false);
      if (!result.ok) expect(result.error.code, text).toBe(code);
    }
  });

  it('宽松模式支持注释与尾随逗号，且字符串里的 // 不受影响', () => {
    const text = '{\n  // 备注\n  "url": "http://a.com", /* 块注释 */\n  "a": [1,],\n}';
    expect(relaxJson(text, { allowComments: true, allowTrailingCommas: true })).toHaveLength(
      text.length,
    );
    const result = parseJson(text, { allowComments: true, allowTrailingCommas: true });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ url: 'http://a.com', a: [1] });
    expect(parseJson(text).ok).toBe(false);
  });
});

describe('serializeJson', () => {
  const value = { b: 2, a: { y: '你', x: [1, 2] } };

  it('默认两空格缩进，与 JSON.stringify 一致', () => {
    expect(serializeJson(value)).toBe(JSON.stringify(value, null, 2));
  });

  it('支持 4 空格 / Tab / 压缩 / 排序键 / Unicode 转义 / CRLF / 末尾换行', () => {
    expect(serializeJson(value, { indent: 4 })).toContain('\n    "b"');
    expect(serializeJson(value, { indent: 'tab' })).toContain('\n\t"b"');
    expect(minifyJson(value)).toBe('{"b":2,"a":{"y":"你","x":[1,2]}}');
    expect(minifyJson(value, { sortKeys: true })).toBe('{"a":{"x":[1,2],"y":"你"},"b":2}');
    expect(minifyJson(value, { escapeUnicode: true })).toContain('\\u4f60');
    expect(serializeJson(value, { lineEnding: 'crlf', trailingNewline: true })).toMatch(/\r\n$/);
    expect(DEFAULT_FORMAT_OPTIONS.indent).toBe(2);
  });

  it('字符串转义与反转义可往返', () => {
    expect(escapeJsonString('a"b\n你')).toBe('"a\\"b\\n你"');
    expect(unescapeJsonString('"a\\"b\\n你"')).toBe('a"b\n你');
    expect(unescapeJsonString('a\\tb')).toBe('a\tb');
    expect(unescapeJsonString('"坏"引号"')).toBe('"坏"引号"');
  });
});

describe('analyzeJson', () => {
  it('统计体量、节点、深度与类型分布', () => {
    const text = '{"a":[1,2],"b":null}';
    const stats = analyzeJson(text, parse(text));
    expect(stats.nodes).toBe(5);
    expect(stats.depth).toBe(2);
    expect(stats.types).toEqual({ object: 1, array: 1, string: 0, number: 2, boolean: 0, null: 1 });
    expect(stats.lines).toBe(1);
    expect(stats.bytes).toBe(new TextEncoder().encode(text).length);
    expect(stats.duplicateKeys).toEqual([]);
  });

  it('检测重复键与被覆盖路径', () => {
    const text = '{"a":1,"a":2,"nested":{"a":3,"a":4}}';
    expect(scanDuplicateKeys(text)).toEqual([
      { path: '$', key: 'a', count: 2 },
      { path: '$.nested', key: 'a', count: 2 },
    ]);
    expect(analyzeJson(text, parse(text)).duplicateKeys).toHaveLength(2);
  });

  it('标记超出安全整数范围的数字', () => {
    const text = '{"id":9007199254740993}';
    expect(analyzeJson(text, parse(text)).largeNumbers).toBe(1);
  });
});

describe('toTypeScript', () => {
  it('根对象生成 interface', () => {
    const out = toTypeScript({ name: 'a', ok: true, count: 1 });
    expect(out).toContain('export interface Root {');
    expect(out).toContain('name: string;');
    expect(out).toContain('ok: boolean;');
  });

  it('对象数组合并字段，缺失字段标为可选', () => {
    const out = toTypeScript({ users: [{ id: 1, name: 'a' }, { id: 2 }] });
    expect(out).toContain('users: RootUsersItem[];');
    expect(out).toContain('name?: string;');
    expect(out).toContain('id: number;');
  });

  it('特殊键名加引号，根数组也能生成声明', () => {
    const objectOut = toTypeScript({ 'a-b': 1 });
    expect(objectOut).toContain('"a-b": number;');
    const arrayOut = toTypeScript([1, 'x']);
    expect(arrayOut).toBe('export type Root = (number | string)[];\n');
  });
});

describe('树视图与高亮', () => {
  it('路径按对象 / 数组规则生成，容器节点可折叠', () => {
    const tree = buildTree({ items: [{ name: 'a' }] });
    expect(tree.path).toBe('$');
    expect(tree.children[0].path).toBe('$.items');
    expect(tree.children[0].children[0].path).toBe('$.items[0]');
    expect(tree.children[0].children[0].children[0].path).toBe('$.items[0].name');
    expect(tree.children[0].expandable).toBe(true);
  });

  it('大数组有节点上限保护', () => {
    const tree = buildTree(Array.from({ length: 6000 }, (_, i) => i));
    expect(tree.children.length).toBeLessThan(6000);
    expect(tree.truncated).toBe(true);
  });

  it('token 化区分键、字符串、数字、布尔与标点', () => {
    const kinds = tokenizeJson('{"a":1,"b":true,"c":"x"}')
      .filter((token) => !/\s/.test(token.text))
      .map((token) => token.cls);
    expect(kinds).toContain('key');
    expect(kinds).toContain('number');
    expect(kinds).toContain('boolean');
    expect(kinds).toContain('string');
    expect(kinds).toContain('punct');
  });
});
