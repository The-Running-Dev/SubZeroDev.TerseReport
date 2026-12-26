import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const CLI = path.join(ROOT, 'bin', 'terse-report.mjs');

/** A throwaway home. Every path a tool could fall back to points inside it. */
export function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'terse-report-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const codex = path.join(dir, 'codex');
  const claude = path.join(dir, 'claude');
  const work = path.join(dir, 'work');
  for (const folder of [codex, claude, work]) fs.mkdirSync(folder);
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: claude };
  for (const name of Object.keys(env)) {
    if (/^(ANTHROPIC|OPENAI|CLAUDE_CODE|CLAUDECODE|CODEX_(?!HOME$))/.test(name)) delete env[name];
  }
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { env, cwd: work, encoding: 'utf8' });
  const ok = (...args) => {
    const result = run(...args);
    if (result.status !== 0) throw new Error(`exit ${result.status}: ${result.stdout}${result.stderr}`);
    return result.stdout;
  };
  return { dir, codex, claude, work, env, run, ok };
}

const WINDOWS = process.platform === 'win32';

/** Runs an npm-installed command, which on Windows is a .cmd file and needs a shell. */
export function tool(command, args, options) {
  const quoted = WINDOWS ? args.map((arg) => `"${arg}"`) : args;
  return spawnSync(command, quoted, { encoding: 'utf8', shell: WINDOWS, timeout: 60_000, ...options });
}

export function startTool(command, args, options) {
  const quoted = WINDOWS ? args.map((arg) => `"${arg}"`) : args;
  const child = spawn(command, quoted, { stdio: ['ignore', 'pipe', 'pipe'], shell: WINDOWS, detached: !WINDOWS, ...options });
  const stop = () => {
    if (child.exitCode !== null) return;
    if (WINDOWS) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
    else process.kill(-child.pid, 'SIGKILL');
  };
  return { child, stop };
}

/** Skips when a CLI is missing, except in CI jobs that are meant to have it. */
export function missing(command) {
  if (tool(command, ['--version']).status === 0) return false;
  if (process.env.REQUIRE_CLIS) throw new Error(`${command} is required but does not run`);
  return `${command} is not installed`;
}
