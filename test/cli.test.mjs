import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { parse as parseToml } from 'smol-toml';
import { END, START } from '../src/block.mjs';
import { main } from '../src/cli.mjs';
import { sandbox } from './helpers.mjs';

// smol-toml returns objects without a prototype, which strict equality would reject.
const parse = (text) => JSON.parse(JSON.stringify(parseToml(text)));
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
const write = (text, ...parts) => fs.writeFileSync(path.join(...parts), text);
const exists = (...parts) => fs.existsSync(path.join(...parts));
const visible = (home) => fs.readdirSync(home).filter((name) => name !== '.terse-report');

const CONFIG = `# mine
model = "some-model"   # do not touch
model_reasoning_effort = "high"
sandbox_mode = "workspace-write"

[mcp_servers.docs]
command = "npx"
`;
const AGENTS = '# My rules\n\nBe careful.\n';
const SETTINGS = '{\n  "model": "opus",\n  "permissions": {"allow": ["Read"]},\n  "env": {"MINE": "1"}\n}\n';

test('codex: default tier adds two settings and the instructions, nothing else', (t) => {
  const s = sandbox(t);
  write(CONFIG, s.codex, 'config.toml');
  write(AGENTS, s.codex, 'AGENTS.md');
  s.ok('codex', '--yes');
  assert.deepEqual(parse(read(s.codex, 'config.toml')), {
    ...parse(CONFIG),
    model_verbosity: 'low',
    model_reasoning_summary: 'none',
  });
  assert.ok(read(s.codex, 'config.toml').includes('# do not touch'));
  const agents = read(s.codex, 'AGENTS.md');
  assert.ok(agents.startsWith(AGENTS));
  assert.match(agents, /Changed: <one line>/);
});

test('economy tiers never set a model, effort, sandbox or approval setting', (t) => {
  const s = sandbox(t);
  s.ok('codex', '--economy', '--yes');
  s.ok('claude', '--economy', '--yes');
  assert.deepEqual(parse(read(s.codex, 'config.toml')), {
    model_verbosity: 'low',
    model_reasoning_summary: 'none',
    tool_output_token_limit: 3000,
    model_auto_compact_token_limit: 100000,
    model_auto_compact_token_limit_scope: 'total',
    skills: { max_context_tokens: 4000 },
    agents: { max_concurrent_threads_per_session: 4 },
  });
  assert.deepEqual(JSON.parse(read(s.claude, 'settings.json')), {
    env: {
      BASH_MAX_OUTPUT_LENGTH: '20000',
      MAX_MCP_OUTPUT_TOKENS: '10000',
      CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: '4',
      CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2',
    },
    autoCompactWindow: 200000,
    autoCompactEnabled: true,
  });
});

for (const [name, transform] of [
  ['LF', (text) => text],
  ['CRLF', (text) => text.replaceAll('\n', '\r\n')],
  ['BOM', (text) => `\ufeff${text}`],
  ['no final newline', (text) => text.trimEnd()],
]) {
  test(`uninstall restores every byte (${name})`, (t) => {
    const s = sandbox(t);
    const files = [
      [s.codex, 'config.toml', transform(CONFIG)],
      [s.codex, 'AGENTS.md', transform(AGENTS)],
      [s.claude, 'settings.json', transform(SETTINGS)],
    ];
    for (const [home, file, text] of files) write(text, home, file);
    s.ok('codex', '--yes');
    s.ok('codex', '--economy', '--yes');
    s.ok('codex', '--economy', '--yes');
    s.ok('claude', '--economy', '--yes');
    for (const [home, file, text] of files) assert.notEqual(read(home, file), text);
    s.ok('uninstall', '--yes');
    for (const [home, file, text] of files) assert.equal(read(home, file), text);
    assert.ok(!exists(s.codex, '.terse-report', 'manifest.json'));
  });
}

test('uninstall deletes files it created', (t) => {
  const s = sandbox(t);
  s.ok('codex', '--economy', '--yes');
  s.ok('claude', '--economy', '--yes');
  s.ok('uninstall', '--yes');
  assert.deepEqual(visible(s.codex), []);
  assert.deepEqual(visible(s.claude), []);
});

test('installing again changes nothing', (t) => {
  const s = sandbox(t);
  s.ok('codex', '--economy', '--yes');
  const before = [read(s.codex, 'config.toml'), read(s.codex, 'AGENTS.md'), read(s.codex, '.terse-report', 'manifest.json')];
  assert.match(s.ok('codex', '--economy', '--yes'), /Nothing to change/);
  assert.deepEqual([read(s.codex, 'config.toml'), read(s.codex, 'AGENTS.md'), read(s.codex, '.terse-report', 'manifest.json')], before);
});

test('keeps and reports your own values; --force replaces them and uninstall brings them back', (t) => {
  const s = sandbox(t);
  const mine = "model_verbosity = 'high' # mine\n[agents]\nmax_concurrent_threads_per_session = 9\n";
  write(mine, s.codex, 'config.toml');
  assert.match(s.ok('codex', '--economy', '--yes'), /NOTE config\.toml: kept your model_verbosity = 'high'/);
  assert.equal(parse(read(s.codex, 'config.toml')).model_verbosity, 'high');
  assert.equal(parse(read(s.codex, 'config.toml')).agents.max_concurrent_threads_per_session, 9);

  s.ok('codex', '--economy', '--yes', '--force');
  assert.equal(parse(read(s.codex, 'config.toml')).model_verbosity, 'low');
  // An edit elsewhere rules out restoring the backup, so each key must be undone by itself.
  write(`# later\n${read(s.codex, 'config.toml')}`, s.codex, 'config.toml');
  s.ok('uninstall', 'codex', '--yes');
  assert.equal(read(s.codex, 'config.toml'), `# later\n${mine}`);
});

test('uninstall keeps everything you changed after installing', (t) => {
  const s = sandbox(t);
  write(CONFIG, s.codex, 'config.toml');
  s.ok('codex', '--economy', '--yes');
  const edited = read(s.codex, 'config.toml').replace('tool_output_token_limit = 3000', 'tool_output_token_limit = 9999');
  write(edited, s.codex, 'config.toml');
  fs.appendFileSync(path.join(s.codex, 'AGENTS.md'), '\nMy later rule.\n');
  assert.match(s.ok('uninstall', '--yes'), /kept tool_output_token_limit/);
  assert.deepEqual(parse(read(s.codex, 'config.toml')), { ...parse(CONFIG), tool_output_token_limit: 9999 });
  assert.equal(read(s.codex, 'AGENTS.md').trim(), 'My later rule.');
});

test('reinstalling over your edits does not make uninstall delete them', (t) => {
  const s = sandbox(t);
  s.ok('codex', '--yes');
  fs.appendFileSync(path.join(s.codex, 'AGENTS.md'), '\nMy later rule.\n');
  fs.appendFileSync(path.join(s.codex, 'config.toml'), 'model = "mine"\n');
  s.ok('codex', '--economy', '--yes');
  s.ok('uninstall', '--yes');
  assert.equal(read(s.codex, 'config.toml'), 'model = "mine"\n');
  assert.equal(read(s.codex, 'AGENTS.md').trim(), 'My later rule.');
});

test('does not claim values you had already set', (t) => {
  const s = sandbox(t);
  write('model_verbosity = "low"\n', s.codex, 'config.toml');
  s.ok('codex', '--yes');
  fs.appendFileSync(path.join(s.codex, 'config.toml'), 'model = "mine"\n');
  s.ok('uninstall', '--yes');
  assert.equal(read(s.codex, 'config.toml'), 'model_verbosity = "low"\nmodel = "mine"\n');
});

test('edited instructions are kept until --force', (t) => {
  const s = sandbox(t);
  s.ok('codex', '--yes');
  write(read(s.codex, 'AGENTS.md').replace('Lead with the result.', 'My wording.'), s.codex, 'AGENTS.md');
  assert.match(s.ok('codex', '--yes'), /kept your edited report instructions/);
  assert.match(s.ok('uninstall', '--yes'), /because you edited them/);
  assert.match(read(s.codex, 'AGENTS.md'), /My wording/);
  s.ok('uninstall', '--yes', '--force');
  assert.ok(!exists(s.codex, 'AGENTS.md'));
});

test('uses AGENTS.override.md only when it has content', (t) => {
  const s = sandbox(t);
  write(AGENTS, s.codex, 'AGENTS.md');
  write('\n', s.codex, 'AGENTS.override.md');
  s.ok('codex', '--yes');
  assert.ok(read(s.codex, 'AGENTS.md').includes(START));
  write('Override.\n', s.codex, 'AGENTS.override.md');
  s.ok('codex', '--yes');
  assert.ok(read(s.codex, 'AGENTS.override.md').includes(START));
  s.ok('uninstall', '--yes');
  assert.equal(read(s.codex, 'AGENTS.md'), AGENTS);
  assert.equal(read(s.codex, 'AGENTS.override.md'), 'Override.\n');
});

test('writes nothing on --dry-run or without a terminal', (t) => {
  const s = sandbox(t);
  assert.match(s.ok('codex', '--economy', '--dry-run'), /nothing was written/);
  const refused = s.run('codex');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /Add --yes/);
  assert.deepEqual(fs.readdirSync(s.codex), []);
});

for (const [answer, installs] of [['y\n', true], ['\n', false], ['n\n', false], [null, false]]) {
  test(`asks first: ${JSON.stringify(answer)} ${installs ? 'installs' : 'does not'}`, async (t) => {
    const s = sandbox(t);
    const input = new PassThrough();
    const output = new PassThrough();
    const error = new PassThrough();
    if (answer === null) input.end();
    else input.write(answer);
    const code = await main(['codex'], { env: s.env, input, output, error, interactive: true });
    assert.equal(code, installs ? 0 : 1);
    assert.equal(exists(s.codex, 'config.toml'), installs);
  });
}

test('aborts if a file changes while the question is open', async (t) => {
  const s = sandbox(t);
  const input = new PassThrough();
  const output = new PassThrough();
  const error = new PassThrough();
  output.on('data', (chunk) => {
    if (!String(chunk).includes('Apply these changes?')) return;
    write('model = "new"\n', s.codex, 'config.toml');
    input.write('y\n');
  });
  assert.equal(await main(['codex'], { env: s.env, input, output, error, interactive: true }), 1);
  assert.match(String(error.read()), /changed while waiting/);
  assert.equal(read(s.codex, 'config.toml'), 'model = "new"\n');
});

test('refuses files it cannot read safely, and leaves them alone', (t) => {
  const s = sandbox(t);
  const cases = [
    ['codex', s.codex, 'config.toml', 'model = \n', /not valid TOML/],
    ['codex', s.codex, 'config.toml', Buffer.from('model = "é"\n', 'latin1'), /not UTF-8/],
    ['codex', s.codex, 'AGENTS.md', `${START}\nno end\n`, /damaged terse-report markers/],
    ['codex', s.codex, 'AGENTS.md', `${END}\n${START}\n`, /damaged terse-report markers/],
    ['claude', s.claude, 'settings.json', '{ "a": 1, }', /not valid JSON/],
  ];
  for (const [command, home, file, content, message] of cases) {
    fs.writeFileSync(path.join(home, file), content);
    const result = s.run(command, '--economy', '--yes');
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.deepEqual(fs.readFileSync(path.join(home, file)), Buffer.from(content));
    assert.deepEqual(visible(home), [file]);
    fs.rmSync(path.join(home, file));
  }
});

test('reports a table it cannot extend, and installs the rest', (t) => {
  const s = sandbox(t);
  write('agents = { enabled = true }\n', s.codex, 'config.toml');
  assert.match(s.ok('codex', '--economy', '--yes'), /could not safely edit agents\.max_concurrent.*by hand/);
  const config = parse(read(s.codex, 'config.toml'));
  assert.deepEqual(config.agents, { enabled: true });
  assert.equal(config.skills.max_context_tokens, 4000);
});

test('writes through symlinks', (t) => {
  const s = sandbox(t);
  const target = path.join(s.dir, 'dotfiles.toml');
  write(CONFIG, target);
  try {
    fs.symlinkSync(target, path.join(s.codex, 'config.toml'), 'file');
  } catch (error) {
    return t.skip(`cannot create symlinks here (${error.code})`);
  }
  s.ok('codex', '--yes');
  assert.ok(fs.lstatSync(path.join(s.codex, 'config.toml')).isSymbolicLink());
  assert.equal(parse(read(target)).model_verbosity, 'low');
  s.ok('uninstall', '--yes');
  assert.ok(fs.lstatSync(path.join(s.codex, 'config.toml')).isSymbolicLink());
  assert.equal(read(target), CONFIG);
});

/** Makes the CLI fail when it moves `name` into place, and with `forGood` at every write after that. */
function failWriting(s, name, forGood = false) {
  const preload = path.join(s.dir, 'fail.mjs');
  write(
    `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const rename = fs.renameSync;
let failed = false;
fs.renameSync = (from, to) => {
  if (to.endsWith('${name}') || (failed && ${forGood})) failed = true;
  else return rename(from, to);
  throw new Error('disk full');
};
syncBuiltinESMExports();
`,
    preload,
  );
  s.env.NODE_OPTIONS = `--import=${pathToFileURL(preload)}`;
}

test('puts everything back when a write fails', (t) => {
  const s = sandbox(t);
  write(CONFIG, s.codex, 'config.toml');
  failWriting(s, 'AGENTS.md');
  const result = s.run('codex', '--yes');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /everything was put back \(disk full\)/);
  assert.equal(read(s.codex, 'config.toml'), CONFIG);
  assert.deepEqual(visible(s.codex), ['config.toml']);
  assert.ok(!exists(s.codex, '.terse-report', 'manifest.json'));
});

test('can still be undone when even putting files back fails', (t) => {
  const s = sandbox(t);
  write(CONFIG, s.codex, 'config.toml');
  failWriting(s, 'AGENTS.md', true);
  const result = s.run('codex', '--yes');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /could not be put back:\n.*config\.toml\n.*Backups:\n.*backups/);
  assert.notEqual(read(s.codex, 'config.toml'), CONFIG);
  delete s.env.NODE_OPTIONS;
  s.ok('uninstall', '--yes');
  assert.equal(read(s.codex, 'config.toml'), CONFIG);
  assert.deepEqual(visible(s.codex), ['config.toml']);
});

test('uninstalling both tools is all or nothing', async (t) => {
  const s = sandbox(t);
  write(SETTINGS, s.claude, 'settings.json');
  s.ok('codex', '--yes');
  s.ok('claude', '--economy', '--yes');
  const state = () =>
    [
      [s.codex, 'config.toml'],
      [s.codex, 'AGENTS.md'],
      [s.codex, '.terse-report', 'manifest.json'],
      [s.claude, 'settings.json'],
      [s.claude, '.terse-report', 'manifest.json'],
    ].map((parts) => read(...parts));
  const installed = state();

  failWriting(s, 'settings.json');
  const failed = s.run('uninstall', '--yes');
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /everything was put back/);
  assert.deepEqual(state(), installed);
  delete s.env.NODE_OPTIONS;

  const input = new PassThrough();
  const output = new PassThrough();
  const error = new PassThrough();
  output.on('data', (chunk) => {
    if (!String(chunk).includes('Apply these changes?')) return;
    fs.appendFileSync(path.join(s.claude, 'settings.json'), '\n');
    input.write('y\n');
  });
  assert.equal(await main(['uninstall'], { env: s.env, input, output, error, interactive: true }), 1);
  assert.match(String(error.read()), /nothing was written/);
  installed[3] += '\n';
  assert.deepEqual(state(), installed);
});

test('uninstall keeps comments added to installed lines', (t) => {
  const s = sandbox(t);
  s.ok('codex', '--economy', '--yes');
  const text = read(s.codex, 'config.toml')
    .replace('model_verbosity = "low"', 'model_verbosity = "low" # note one')
    .replace('[skills]', '[skills] # note two');
  write(text, s.codex, 'config.toml');
  s.ok('uninstall', '--yes');
  assert.equal(read(s.codex, 'config.toml').replace(/\n+/g, '\n'), '# note one\n[skills] # note two\n');
});

test('settings.json keeps its formatting, even after later edits', (t) => {
  const s = sandbox(t);
  const mine = '{\n  "hooks": {},\n  "permissions": {"allow": ["Read","Write"]},\n  "list": [1,2]\n}\n';
  write(mine, s.claude, 'settings.json');
  s.ok('claude', '--economy', '--yes');
  assert.ok(read(s.claude, 'settings.json').startsWith(mine.slice(0, -3)));
  const later = (text) => text.replace('"hooks": {}', '"hooks": {},\n  "model": "opus"');
  write(later(read(s.claude, 'settings.json')), s.claude, 'settings.json');
  s.ok('uninstall', '--yes');
  assert.equal(read(s.claude, 'settings.json'), later(mine));
});

test('an emptied settings file does not block uninstall', (t) => {
  const s = sandbox(t);
  s.ok('codex', '--yes');
  s.ok('claude', '--economy', '--yes');
  write('', s.claude, 'settings.json');
  s.ok('uninstall', '--yes');
  assert.deepEqual([visible(s.codex), visible(s.claude)], [[], []]);
});

test('uninstall empties, but does not delete, a created file you moved behind a symlink', (t) => {
  const s = sandbox(t);
  s.ok('codex', '--yes');
  const link = path.join(s.codex, 'AGENTS.md');
  const target = path.join(s.dir, 'dotfiles.md');
  fs.renameSync(link, target);
  try {
    fs.symlinkSync(target, link, 'file');
  } catch (error) {
    return t.skip(`cannot create symlinks here (${error.code})`);
  }
  s.ok('uninstall', '--yes');
  assert.equal(read(target), '');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  s.ok('codex', '--yes');
});

test('keeps file permissions and makes backups private', { skip: process.platform === 'win32' && 'POSIX modes' }, (t) => {
  const s = sandbox(t);
  const file = path.join(s.codex, 'config.toml');
  write(CONFIG, file);
  fs.chmodSync(file, 0o640);
  const backup = /Backup: (.*)/.exec(s.ok('codex', '--yes'))[1];
  assert.equal(fs.statSync(file).mode & 0o777, 0o640);
  assert.equal(fs.statSync(path.join(backup, 'config.toml')).mode & 0o777, 0o600);
});

test('explains itself', (t) => {
  const s = sandbox(t);
  assert.match(s.ok('--help'), /Usage:/);
  assert.match(s.ok('--version'), /^\d+\.\d+\.\d+\n$/);
  assert.match(s.ok('claude'), /claude plugin install terse-report --marketplace/);
  for (const args of [['nope'], ['codex', 'extra'], ['codex', '--nope'], ['uninstall', 'x']]) assert.equal(s.run(...args).status, 2);
});
