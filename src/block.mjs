import { UserError } from './errors.mjs';

export const START = '<!-- terse-report:start (managed by @subzerodev/terse-report) -->';
export const END = '<!-- terse-report:end -->';

const count = (text, marker) => text.split(marker).length - 1;

/** Finds the managed block, or returns undefined. Damaged markers are an error, not a guess. */
function locate(text) {
  const starts = count(text, START);
  const ends = count(text, END);
  if (starts === 0 && ends === 0) return undefined;
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (starts !== 1 || ends !== 1 || end < start) {
    throw new UserError('has damaged terse-report markers; fix or delete them by hand, then run this again');
  }
  return { start, end: end + END.length };
}

const toLf = (text) => text.replaceAll('\r\n', '\n');

export function getBlock(text) {
  const found = locate(text);
  return found && toLf(text.slice(found.start, found.end));
}

export const makeBlock = (body) => `${START}\n${toLf(body).trim()}\n${END}`;

export function setBlock(text, block) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const content = block.replaceAll('\n', eol);
  const found = locate(text);
  if (found) return text.slice(0, found.start) + content + text.slice(found.end);
  if (text.trim() === '') return `${content}${eol}`;
  const gap = text.endsWith(eol + eol) ? '' : text.endsWith('\n') ? eol : eol + eol;
  return `${text}${gap}${content}${eol}`;
}

export function removeBlock(text) {
  const found = locate(text);
  if (!found) return text;
  const before = text.slice(0, found.start).replace(/(\r?\n)\r?\n$/, '$1');
  return before + text.slice(found.end).replace(/^\r?\n/, '');
}
