/** JSON → TypeScript 声明：对象抽 interface，对象数组合并字段并标记可选 */

export function toTypeScript(value: unknown, rootName = 'Root'): string {
  const declarations: string[] = [];
  const rootType = infer(value, rootName, declarations);
  const head = isPlainObject(value)
    ? declarations.shift() ?? `export type ${rootName} = ${rootType};`
    : `export type ${rootName} = ${rootType};`;
  return [head, ...declarations].filter(Boolean).join('\n\n') + '\n';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function infer(value: unknown, name: string, declarations: string[]): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return inferArray(value, name, declarations);

  switch (typeof value) {
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
  }

  if (!isPlainObject(value)) return 'unknown';

  const iface = safeName(name);
  const record = value as Record<string, unknown>;
  const lines = Object.keys(record).map(
    (key) => `  ${formatKey(key)}: ${infer(record[key], iface + pascal(key), declarations)};`,
  );
  declarations.push(`export interface ${iface} {\n${lines.join('\n')}\n}`);
  return iface;
}

function inferArray(items: unknown[], name: string, declarations: string[]): string {
  if (items.length === 0) return 'unknown[]';

  const itemName = safeName(`${name}Item`);
  const objects = items.filter(isPlainObject);

  if (objects.length === items.length) {
    const keys = [...new Set(objects.flatMap((obj) => Object.keys(obj)))];
    const lines = keys.map((key) => {
      const present = objects.filter((obj) => Object.prototype.hasOwnProperty.call(obj, key));
      const types = [
        ...new Set(
          present.map((obj) =>
            infer((obj as Record<string, unknown>)[key], itemName + pascal(key), declarations),
          ),
        ),
      ];
      const optional = present.length < objects.length ? '?' : '';
      return `  ${formatKey(key)}${optional}: ${union(types)};`;
    });
    declarations.push(`export interface ${itemName} {\n${lines.join('\n')}\n}`);
    return `${itemName}[]`;
  }

  const types = [
    ...new Set(items.map((item, index) => infer(item, `${itemName}${index}`, declarations))),
  ];
  const joined = union(types);
  return joined.includes('|') ? `(${joined})[]` : `${joined}[]`;
}

function safeName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_$]/g, '_').replace(/^(\d)/, '_$1');
  return cleaned || 'T';
}

function pascal(key: string): string {
  const parts = key.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const out = parts.map((part) => part[0].toUpperCase() + part.slice(1)).join('') || 'Value';
  return /^\d/.test(out) ? `_${out}` : out;
}

function formatKey(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
}

function union(types: string[]): string {
  return types.length ? types.join(' | ') : 'unknown';
}
