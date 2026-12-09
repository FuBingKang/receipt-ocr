/** 轻量通用语法着色：不绑定单一语言，覆盖主流语言的高频词法元素 */
export interface SyntaxToken {
  text: string;
  cls: string;
}

const KEYWORDS = new Set(
  (
    'const let var function return if else for while do class extends new this super try catch ' +
    'finally throw async await import export from default typeof instanceof delete yield switch ' +
    'case break continue interface type enum implements public private protected static readonly ' +
    'as of satisfies keyof infer declare namespace abstract accessor get set in is ' +
    'def elif not and or with except raise lambda pass global nonlocal ' +
    'func package range struct map chan go defer select fallthrough ' +
    'void int long float double boolean char string final native synchronized ' +
    'fn mut use mod crate self impl trait where loop move ref pub ' +
    'select insert update create table alter drop join left right inner outer on group by order having limit ' +
    'distinct union index view begin commit rollback transaction'
  ).split(' '),
);

const BUILTINS = new Set(
  (
    'true false null undefined none nan infinity this self Self object any unknown never ' +
    'string number boolean bigint symbol void never Object Array String Number Boolean ' +
    'Promise Date RegExp Error Map Set JSON Math console window document ' +
    'print len dict list tuple set bytes input range open super'
  ).split(' '),
);

const SCAN_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|0x[\da-fA-F]+|0b[01]+|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b[A-Za-z_$][\w$]*\b)/g;

export function tokenizeSyntax(text: string): SyntaxToken[] {
  if (!text) return [];
  const out: SyntaxToken[] = [];

  // Python / Shell / YAML 的整行注释
  const trimmed = text.trimStart();
  if (trimmed.startsWith('#')) {
    const lead = text.length - trimmed.length;
    if (lead) out.push({ text: text.slice(0, lead), cls: '' });
    out.push({ text: text.slice(lead), cls: 'tok-com' });
    return out;
  }

  SCAN_RE.lastIndex = 0;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = SCAN_RE.exec(text)) !== null) {
    if (match.index > cursor) out.push({ text: text.slice(cursor, match.index), cls: '' });
    const raw = match[0];
    let cls = '';
    if (raw.startsWith('//') || raw.startsWith('/*') || raw.startsWith('<!--')) {
      cls = 'tok-com';
    } else if (/^["'`]/.test(raw)) {
      cls = 'tok-str';
    } else if (/^(0x|0b|\d)/.test(raw)) {
      cls = 'tok-num';
    } else {
      const word = raw.toLowerCase();
      if (KEYWORDS.has(word)) cls = 'tok-kw';
      else if (BUILTINS.has(word)) cls = 'tok-type';
    }
    out.push({ text: raw, cls });
    cursor = match.index + raw.length;
  }

  if (cursor < text.length) out.push({ text: text.slice(cursor), cls: '' });
  return out;
}
