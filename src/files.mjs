import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './errors.mjs';

const BOM = '\ufeff';

export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Reads a config file, following symlinks so that later writes go to the real file. */
export function readConfig(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { real: file, linked: false, bytes: null, text: null, bom: '' };
  let real;
  try {
    real = fs.realpathSync(file);
  } catch (error) {
    throw new UserError(`${file}: broken symlink (${error.code})`);
  }
  const bytes = fs.readFileSync(real);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new UserError(`${file}: not UTF-8 text, so it was left alone`);
  }
  const bom = text.startsWith(BOM) ? BOM : '';
  return { real, linked: stat.isSymbolicLink(), bytes, text: text.slice(bom.length), bom };
}

/** Writes through a temporary file, so an interruption never leaves half a config behind. */
export function writeAtomic(file, bytes, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.terse-report-${process.pid}.tmp`);
  const finalMode = fs.statSync(file, { throwIfNoEntry: false })?.mode ?? mode;
  try {
    fs.writeFileSync(temporary, bytes, { mode: finalMode, flag: 'wx' });
    if (finalMode !== undefined) fs.chmodSync(temporary, finalMode & 0o777);
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}
