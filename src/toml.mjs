import { parse } from 'smol-toml';
import { UserError } from './errors.mjs';

const samePath = (a, b) => a.length === b.length && a.every((part, i) => part === b[i]);

/** Index just past the string starting at `i`. The text is already known to be valid TOML. */
function skipString(text, i) {
  const quote = text[i];
  const triple = quote.repeat(3);
  if (text.startsWith(triple, i)) {
    i += 3;
    while (!text.startsWith(triple, i)) i += quote === '"' && text[i] === '\\' ? 2 : 1;
    i += 3;
    // Up to two extra quotes may sit directly before the closing delimiter.
    while (text[i] === quote) i++;
    return i;
  }
  i++;
  while (text[i] !== quote) i += quote === '"' && text[i] === '\\' ? 2 : 1;
  return i + 1;
}

function lineEnd(text, i) {
  const newline = text.indexOf('\n', i);
  return newline === -1 ? text.length : newline + 1;
}

function keyPath(source) {
  // Let the real parser deal with quoting, escapes and dots.
  let value = parse(`${source} = 0`);
  const path = [];
  while (typeof value === 'object') {
    const [key] = Object.keys(value);
    path.push(key);
    value = value[key];
  }
  return path;
}

/** Splits valid TOML into table headers and key/value statements with their offsets. */
function scan(text) {
  const headers = [];
  const pairs = [];
  let table = null;
  let i = 0;

  while (i < text.length) {
    if (/\s/.test(text[i])) {
      i++;
      continue;
    }
    if (text[i] === '#') {
      i = lineEnd(text, i);
      continue;
    }

    const lineStart = text.lastIndexOf('\n', i) + 1;
    if (text[i] === '[') {
      const isArray = text[i + 1] === '[';
      const keyStart = i + (isArray ? 2 : 1);
      let end = keyStart;
      while (text[end] !== ']') end = /["']/.test(text[end]) ? skipString(text, end) : end + 1;
      table = { path: keyPath(text.slice(keyStart, end)), isArray, lineStart, lineEnd: lineEnd(text, end) };
      headers.push(table);
      i = table.lineEnd;
      continue;
    }

    let equals = i;
    while (text[equals] !== '=') equals = /["']/.test(text[equals]) ? skipString(text, equals) : equals + 1;
    let valueStart = equals + 1;
    while (/[ \t]/.test(text[valueStart])) valueStart++;

    let end = valueStart;
    let depth = 0;
    while (end < text.length) {
      const char = text[end];
      if (char === '"' || char === "'") {
        end = skipString(text, end);
        continue;
      }
      if (char === '#') {
        if (depth === 0) break;
        end = lineEnd(text, end);
        continue;
      }
      if (char === '\n' && depth === 0) break;
      if (char === '[' || char === '{') depth++;
      if (char === ']' || char === '}') depth--;
      end++;
    }
    const valueEnd = valueStart + text.slice(valueStart, end).trimEnd().length;
    const pair = {
      table,
      path: [...(table?.path ?? []), ...keyPath(text.slice(i, equals))],
      lineStart,
      valueStart,
      valueEnd,
      lineEnd: lineEnd(text, valueEnd),
    };
    pairs.push(pair);
    i = pair.lineEnd;
  }
  return { headers, pairs };
}

const findPair = (text, path) =>
  scan(text).pairs.find((pair) => !pair.table?.isArray && samePath(pair.path, path));

function insertAt(text, offset, line, eol) {
  const before = text.slice(0, offset);
  const separator = before === '' || before.endsWith('\n') ? '' : eol;
  return `${before}${separator}${line}${eol}${text.slice(offset)}`;
}

/** Edits TOML in place: comments, order and formatting elsewhere are untouched. */
export const toml = {
  empty: '',

  parse(text) {
    try {
      return parse(text);
    } catch (error) {
      throw new UserError(`not valid TOML (${error.message.split('\n')[0]})`);
    }
  },

  parseValue: (raw) => parse(`value = ${raw}`).value,

  getRaw(text, path) {
    const pair = findPair(text, path);
    return pair && text.slice(pair.valueStart, pair.valueEnd);
  },

  set(text, path, raw) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const existing = findPair(text, path);
    if (existing) return text.slice(0, existing.valueStart) + raw + text.slice(existing.valueEnd);

    const { headers, pairs } = scan(text);
    const key = path.at(-1);
    const parent = path.slice(0, -1);

    if (parent.length > 0) {
      const header = headers.find((candidate) => !candidate.isArray && samePath(candidate.path, parent));
      if (header) {
        const last = pairs.filter((pair) => pair.table === header).at(-1) ?? header;
        return insertAt(text, last.lineEnd, `${key} = ${raw}`, eol);
      }
      const dotted = pairs.filter((pair) => !pair.table && pair.path.length > 1 && pair.path[0] === parent[0]).at(-1);
      if (dotted) return insertAt(text, dotted.lineEnd, `${path.join('.')} = ${raw}`, eol);

      const gap = text.trim() === '' ? '' : eol;
      return insertAt(text, text.length, `${gap}[${parent.join('.')}]${eol}${key} = ${raw}`, eol);
    }

    const lastRoot = pairs.filter((pair) => !pair.table).at(-1);
    if (lastRoot) return insertAt(text, lastRoot.lineEnd, `${key} = ${raw}`, eol);

    // No root keys yet: go to the top, but after any `#:schema` line.
    let top = 0;
    while (text.startsWith('#:', top)) top = lineEnd(text, top);
    return insertAt(text, top, `${key} = ${raw}${text.slice(top).trim() === '' ? '' : eol}`, eol);
  },

  remove(text, path) {
    const pair = findPair(text, path);
    if (!pair) return text;
    // Only the user can have put a comment on a line we added, so it stays.
    const comment = text.slice(pair.valueEnd, pair.lineEnd).trimStart();
    return text.slice(0, pair.lineStart) + (comment.startsWith('#') ? comment : '') + text.slice(pair.lineEnd);
  },

  /** Drops a table header we added, unless something else now lives under it. */
  removeTable(text, name) {
    const { headers, pairs } = scan(text);
    const index = headers.findIndex((header) => !header.isArray && samePath(header.path, [name]));
    const header = headers[index];
    if (!header || pairs.some((pair) => pair.table === header)) return text;
    const end = headers[index + 1]?.lineStart ?? text.length;
    if (text.slice(header.lineEnd, end).trim() !== '') return text;
    if (text.slice(header.lineStart, header.lineEnd).includes('#')) return text;
    return text.slice(0, header.lineStart).replace(/\r?\n(\r?\n)$/, '$1') + text.slice(header.lineEnd);
  },

  isBlank: (text) => text.trim() === '',
};
