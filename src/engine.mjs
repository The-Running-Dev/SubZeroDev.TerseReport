import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { getBlock, removeBlock, setBlock } from './block.mjs';
import { UserError } from './errors.mjs';
import { readConfig, sha, writeAtomic } from './files.mjs';

const STATE_DIR = '.terse-report';
const MANIFEST_VERSION = 1;

const manifestPath = (home) => path.join(home, STATE_DIR, 'manifest.json');

export function readManifest(home) {
  const file = manifestPath(home);
  if (!fs.existsSync(file)) return { version: MANIFEST_VERSION, files: {} };
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new UserError(`${file}: cannot read the install record (${error.message})`);
  }
  if (manifest?.version !== MANIFEST_VERSION || typeof manifest.files !== 'object') {
    throw new UserError(`${file}: written by a different version of terse-report; use that version`);
  }
  return manifest;
}

const isTable = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const dig = (value, keys) => keys.reduce((at, key) => (isTable(at) ? at[key] : undefined), value);
const label = (keys) => keys.join('.');

/** Applies one edit and proves, with the real parser, that it changed that key and nothing else. */
function editKey(format, text, keys, raw) {
  const expected = format.parse(text);
  const newTable = () => Object.create(Object.getPrototypeOf(expected));
  let parent = expected;
  for (const key of keys.slice(0, -1)) parent = parent[key] ??= newTable();
  if (!isTable(parent)) return undefined;
  if (raw === null) delete parent[keys.at(-1)];
  else parent[keys.at(-1)] = format.parseValue(raw);

  try {
    const edited = raw === null ? format.remove(text, keys) : format.set(text, keys, raw);
    return isDeepStrictEqual(format.parse(edited), expected) ? edited : undefined;
  } catch {
    return undefined;
  }
}

function inFile(file, action) {
  try {
    return action();
  } catch (error) {
    if (error instanceof UserError) throw new UserError(`${file}: ${error.message}`, error.exitCode);
    throw error;
  }
}

/** Starts the record for a file, carrying over what an earlier install recorded. */
function startEntry(previous, current) {
  if (!previous) return { created: current.bytes === null, pristine: true };
  // `pristine` means the file held only our edits, so uninstall may restore the exact original.
  const untouched = current.bytes !== null && sha(current.bytes) === previous.afterSha;
  return { ...structuredClone(previous), pristine: previous.pristine && untouched };
}

function finishEntry(plan, name, current, text, entry, previous) {
  const isEmpty = entry.block === undefined && !entry.keys?.length;
  if (text !== current.text) {
    const after = Buffer.from(current.bom + text);
    entry.afterSha = sha(after);
    plan.changes.push({ name, ...current, after });
  } else if (previous) {
    entry.pristine = previous.pristine;
  }
  if (isEmpty) delete plan.manifest.files[name];
  else plan.manifest.files[name] = entry;
}

function installKeys(plan, name, { format, settings }, force) {
  const file = path.join(plan.home, name);
  const current = readConfig(file);
  const previous = plan.manifest.files[name];
  const entry = startEntry(previous, current);
  entry.keys ??= [];
  entry.tables ??= [];

  inFile(file, () => {
    let text = current.text === null || current.text.trim() === '' ? format.empty : current.text;
    let changed = false;
    for (const [keys, wanted] of settings) {
      const parsed = format.parse(text);
      const value = dig(parsed, keys);
      const same = (raw) => isDeepStrictEqual(value, format.parseValue(raw));
      const owned = entry.keys.find((key) => isDeepStrictEqual(key.path, keys));
      const ours = owned !== undefined && value !== undefined && same(owned.installed);
      const disown = () => {
        entry.keys = entry.keys.filter((key) => key !== owned);
      };

      if (value !== undefined && same(wanted)) {
        if (owned && !ours) disown();
        plan.unchanged.push(`${name}: ${label(keys)} is already ${wanted}`);
        continue;
      }
      const currentRaw = value === undefined ? null : format.getRaw(text, keys);
      if (value !== undefined && !ours && !force) {
        if (owned) disown();
        plan.notes.push(
          `${name}: kept your ${label(keys)} = ${currentRaw ?? JSON.stringify(value)} (this would set ${wanted}; --force replaces it)`,
        );
        continue;
      }
      const edited = currentRaw === undefined ? undefined : editKey(format, text, keys, wanted);
      if (edited === undefined) {
        if (owned) disown();
        plan.notes.push(`${name}: could not safely edit ${label(keys)}; set it to ${wanted} by hand`);
        continue;
      }
      if (keys.length > 1 && parsed[keys[0]] === undefined && !entry.tables.includes(keys[0])) entry.tables.push(keys[0]);
      plan.summary.push(
        value === undefined ? `${name}: + ${label(keys)} = ${wanted}` : `${name}: ~ ${label(keys)} = ${currentRaw} -> ${wanted}`,
      );
      disown();
      entry.keys.push({ path: keys, installed: wanted, previous: ours ? owned.previous : currentRaw });
      text = edited;
      changed = true;
    }
    finishEntry(plan, name, current, changed ? text : current.text, entry, previous);
  });
}

function installBlock(plan, name, block, force) {
  const file = path.join(plan.home, name);
  const current = readConfig(file);
  const previous = plan.manifest.files[name];
  const entry = startEntry(previous, current);

  inFile(file, () => {
    const text = current.text ?? '';
    const existing = getBlock(text);
    if (existing === block) {
      plan.unchanged.push(`${name}: the report instructions are already there`);
      entry.block = block;
      if (!previous) Object.assign(entry, { created: false, pristine: false });
      finishEntry(plan, name, current, current.text, entry, previous);
      return;
    }
    if (existing !== undefined && existing !== previous?.block && !force) {
      plan.notes.push(`${name}: kept your edited report instructions (--force replaces them)`);
      return;
    }
    if (existing !== undefined && !previous) entry.pristine = false;
    entry.block = block;
    plan.summary.push(`${name}: ${existing === undefined ? '+ add' : '~ update'} this block:`);
    plan.summary.push(...block.split('\n').map((line) => `    ${line}`));
    finishEntry(plan, name, current, setBlock(text, block), entry, previous);
  });
}

const newPlan = (home) => ({
  home,
  manifest: readManifest(home),
  changes: [],
  summary: [],
  notes: [],
  unchanged: [],
});

/** Works out an install without writing anything. */
export function planInstall(home, { config, block, force }) {
  const plan = { ...newPlan(home), kind: 'install' };
  if (config) installKeys(plan, config.name, config, force);
  if (block) {
    // Codex reads only the first non-empty file of the two.
    const override = readConfig(path.join(home, 'AGENTS.override.md'));
    installBlock(plan, override.text?.trim() ? 'AGENTS.override.md' : 'AGENTS.md', block, force);
  }
  return plan;
}

function uninstallKeys(plan, name, format, current, entry) {
  let { text } = current;
  if (text.trim() === '') {
    plan.notes.push(`${name}: the settings were already gone`);
    return { text, blank: true };
  }
  for (const key of entry.keys) {
    const value = dig(format.parse(text), key.path);
    if (value === undefined) {
      plan.notes.push(`${name}: ${label(key.path)} was already gone`);
      continue;
    }
    if (!isDeepStrictEqual(value, format.parseValue(key.installed))) {
      plan.notes.push(`${name}: kept ${label(key.path)}, because you changed it after installing`);
      continue;
    }
    const edited = editKey(format, text, key.path, key.previous);
    if (edited === undefined) {
      plan.notes.push(`${name}: could not safely undo ${label(key.path)}; edit it by hand`);
      continue;
    }
    plan.summary.push(
      key.previous === null
        ? `${name}: - ${label(key.path)} = ${key.installed}`
        : `${name}: ~ ${label(key.path)} = ${key.installed} -> ${key.previous}`,
    );
    text = edited;
  }
  for (const table of entry.tables) {
    const value = format.parse(text)[table];
    if (isTable(value) && Object.keys(value).length === 0) text = format.removeTable(text, table);
  }
  return { text, blank: format.isBlank(text) };
}

function uninstallBlock(plan, name, current, entry, force) {
  const existing = getBlock(current.text);
  if (existing === undefined) {
    plan.notes.push(`${name}: the report instructions were already gone`);
    return { text: current.text, blank: false };
  }
  if (existing !== entry.block && !force) {
    plan.notes.push(`${name}: kept the report instructions, because you edited them (--force removes them)`);
    return undefined;
  }
  plan.summary.push(`${name}: - remove the report instructions`);
  const text = removeBlock(current.text);
  return { text, blank: text.trim() === '' };
}

/** Works out an uninstall without writing anything. */
export function planUninstall(home, { formats, force }) {
  const plan = { ...newPlan(home), kind: 'uninstall' };
  for (const [name, entry] of Object.entries(plan.manifest.files)) {
    const file = path.join(home, name);
    const current = readConfig(file);
    if (current.bytes === null) {
      plan.notes.push(`${name}: already gone`);
      delete plan.manifest.files[name];
      continue;
    }
    const result = inFile(file, () =>
      entry.keys ? uninstallKeys(plan, name, formats[name], current, entry) : uninstallBlock(plan, name, current, entry, force),
    );
    if (!result) continue;

    let after = Buffer.from(current.bom + result.text);
    const original = entry.original && path.join(home, STATE_DIR, entry.original);
    const exact = entry.pristine && sha(current.bytes) === entry.afterSha;
    if (entry.created) {
      // Behind a symlink the file is the user's to delete, so it is only emptied.
      if ((exact || result.blank) && !current.linked) after = null;
    } else if (exact && original && fs.existsSync(original)) {
      after = fs.readFileSync(original);
    }
    if (after === null) plan.summary.push(`${name}: delete the file, which this installer created`);
    if (after === null || !after.equals(current.bytes)) plan.changes.push({ name, ...current, after });
    delete plan.manifest.files[name];
  }
  return plan;
}

function writeManifest({ home, manifest }) {
  const file = manifestPath(home);
  if (Object.keys(manifest.files).length === 0) fs.rmSync(file, { force: true });
  else writeAtomic(file, `${JSON.stringify(manifest, null, 2)}\n`, 0o600);
}

function backUp({ home, changes, manifest, kind }) {
  const existing = changes.filter((change) => change.bytes !== null);
  if (existing.length === 0) return undefined;
  const root = path.join(home, STATE_DIR, 'backups');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const directory = fs.mkdtempSync(path.join(root, `${new Date().toISOString().replace(/[:.]/g, '-')}-`));
  for (const { name, bytes } of existing) {
    const copy = path.join(directory, name);
    // Configs can hold tokens, so the copies are readable by the owner only.
    fs.writeFileSync(copy, bytes, { mode: 0o600, flag: 'wx' });
    const entry = manifest.files[name];
    if (kind === 'install' && entry && !entry.created) {
      entry.original ??= path.relative(path.join(home, STATE_DIR), copy).replaceAll('\\', '/');
    }
  }
  return directory;
}

const put = (file, bytes, mode) => (bytes === null ? fs.rmSync(file, { force: true }) : writeAtomic(file, bytes, mode));

/** One write, with what it takes to undo it. */
function step(file, write) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  const before = stat ? fs.readFileSync(file) : null;
  return { file, write, undo: () => put(file, before, stat?.mode) };
}

/** Carries out all plans or none: if any write fails, every file already written is put back. */
export function applyPlans(plans) {
  for (const { home, changes } of plans) {
    for (const { name, bytes } of changes) {
      const now = readConfig(path.join(home, name)).bytes;
      if (bytes === null ? now !== null : now === null || !now.equals(bytes)) {
        throw new UserError(`${path.join(home, name)} changed while waiting for your answer; nothing was written, run this again`);
      }
    }
  }
  const backups = [];
  const done = [];
  try {
    for (const plan of plans) backups.push(backUp(plan));
    for (const plan of plans) {
      const record = { ...step(manifestPath(plan.home), () => writeManifest(plan)), isRecord: true };
      const steps = plan.changes.map((change) => step(change.real, () => put(change.real, change.after)));
      // Recorded first on install, so an interrupted install can still be undone.
      for (const next of plan.kind === 'install' ? [record, ...steps] : [...steps, record]) {
        next.write();
        done.push(next);
      }
    }
  } catch (error) {
    const stuck = [];
    for (const { file, undo, isRecord } of done.reverse()) {
      // Uninstall still needs the record of a file that is stuck in its installed state.
      if (isRecord && stuck.length > 0) continue;
      try {
        undo();
      } catch {
        stuck.push(file);
      }
    }
    if (stuck.length === 0) throw new UserError(`could not write the changes, so everything was put back (${error.message})`);
    throw new UserError(
      [`could not write the changes (${error.message}), and these files could not be put back:`, ...stuck, 'Run uninstall once the cause is fixed. Backups:', ...backups.filter(Boolean)].join('\n  '),
    );
  }
  return backups.filter(Boolean);
}
