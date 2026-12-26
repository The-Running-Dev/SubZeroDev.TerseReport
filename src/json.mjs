import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { UserError } from './errors.mjs';

const isTable = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const endOf = (node) => node.offset + node.length;
const splice = (text, start, end, insert) => text.slice(0, start) + insert + text.slice(end);

/** Writes `path` as a property, nesting objects for its later keys. `lead` is the whitespace before it. */
function property([key, ...rest], raw, lead, unit) {
  const name = `${JSON.stringify(key)}: `;
  if (rest.length === 0) return name + raw;
  if (!lead.includes('\n')) return `${name}{${property(rest, raw, '', unit)}}`;
  return `${name}{${lead}${unit}${property(rest, raw, lead + unit, unit)}${lead}}`;
}

/** Edits JSON in place: only the new, changed or removed property is touched. */
export const json = {
  empty: '{}\n',

  parse(text) {
    let value;
    try {
      value = JSON.parse(text);
    } catch (error) {
      throw new UserError(`not valid JSON (${error.message})`);
    }
    if (!isTable(value)) throw new UserError('not a JSON object');
    return value;
  },

  parseValue: (raw) => JSON.parse(raw),

  getRaw(text, path) {
    const node = findNodeAtLocation(parseTree(text), path);
    return node && text.slice(node.offset, endOf(node));
  },

  set(text, path, raw) {
    const root = parseTree(text);
    const existing = findNodeAtLocation(root, path);
    if (existing) return splice(text, existing.offset, endOf(existing), raw);

    // Insert into the deepest object that is already there.
    let depth = path.length - 1;
    while (!findNodeAtLocation(root, path.slice(0, depth))) depth -= 1;
    const parent = findNodeAtLocation(root, path.slice(0, depth));
    const missing = path.slice(depth);
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const unit = /^([ \t]+)"/m.exec(text)?.[1] ?? '  ';

    const last = parent.children.at(-1);
    if (last) {
      // Line up with the last property.
      const space = /\s*$/.exec(text.slice(0, last.offset))[0];
      const lead = space.includes('\n') ? eol + space.slice(space.lastIndexOf('\n') + 1) : space || ' ';
      return splice(text, endOf(last), endOf(last), `,${lead}${property(missing, raw, lead, unit)}`);
    }
    if (parent !== root && !text.trim().includes('\n')) {
      return splice(text, parent.offset, endOf(parent), `{${property(missing, raw, '', unit)}}`);
    }
    const line = text.slice(text.lastIndexOf('\n', parent.offset) + 1, parent.offset);
    const outer = eol + /^\s*/.exec(line)[0];
    return splice(text, parent.offset, endOf(parent), `{${outer}${unit}${property(missing, raw, outer + unit, unit)}${outer}}`);
  },

  remove(text, path) {
    const node = findNodeAtLocation(parseTree(text), path)?.parent;
    if (!node) return text;
    const siblings = node.parent.children;
    const index = siblings.indexOf(node);
    if (siblings.length === 1) return splice(text, node.parent.offset, endOf(node.parent), '{}');
    if (index === 0) return splice(text, node.offset, siblings[1].offset, '');
    return splice(text, endOf(siblings[index - 1]), endOf(node), '');
  },

  removeTable(text, name) {
    return json.remove(text, [name]);
  },

  isBlank: (text) => Object.keys(json.parse(text)).length === 0,
};
