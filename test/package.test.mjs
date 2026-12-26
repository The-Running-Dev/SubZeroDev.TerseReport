import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, sandbox, tool } from './helpers.mjs';

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

test('the packed package installs and runs the way npx runs it', (t) => {
  const s = sandbox(t);
  // Packing and installing need the real npm cache, not the sandboxed home.
  const env = { ...process.env };
  const packed = tool('npm', ['pack', '--json', '--pack-destination', s.dir], { cwd: ROOT, env });
  assert.equal(packed.status, 0, packed.stderr);
  const output = JSON.parse(packed.stdout);
  const info = Array.isArray(output) ? output[0] : Object.values(output)[0];
  assert.deepEqual(
    info.files.map((file) => file.path).filter((file) => !/^(bin|src|templates)\//.test(file)).sort(),
    ['LICENSE', 'README.md', 'package.json'],
  );
  fs.writeFileSync(path.join(s.work, 'package.json'), '{"private":true}');
  const installed = tool('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline', path.join(s.dir, info.filename)], { cwd: s.work, env });
  assert.equal(installed.status, 0, installed.stderr);

  const bin = path.join(s.work, 'node_modules', '.bin', 'terse-report');
  const result = spawnSync(process.platform === 'win32' ? `"${bin}.cmd"` : bin, ['codex', '--yes'], {
    env: s.env,
    cwd: s.work,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(fs.readFileSync(path.join(s.codex, 'config.toml'), 'utf8'), /model_verbosity = "low"/);
});

test('versions and names agree across the manifests', () => {
  const plugin = readJson('plugins/terse-report/.claude-plugin/plugin.json');
  const marketplace = readJson('.claude-plugin/marketplace.json');
  assert.equal(plugin.version, readJson('package.json').version);
  assert.equal(marketplace.plugins[0].name, plugin.name);
  assert.ok(fs.existsSync(path.join(ROOT, marketplace.plugins[0].source, '.claude-plugin', 'plugin.json')));
});
