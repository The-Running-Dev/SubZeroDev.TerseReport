// Checks what the real CLIs put in front of the model. No model is called: Claude Code talks
// to a local server that refuses every request, and Codex only prints its prompt.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { ROOT, missing, sandbox, startTool, tool } from './helpers.mjs';

const claudeMissing = missing('claude');
const codexMissing = missing('codex');
const CLAUDE_MARKER = 'Never add: task restatement';
const CODEX_MARKER = 'Never add a task restatement';

/** The first prompt Claude Code sends, as text. */
async function capturePrompt(s) {
  const server = http.createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end('{"type":"error","error":{"type":"invalid_request_error","message":"test"}}');
      if (request.url.includes('/messages') && body.includes('PROMPT_UNDER_TEST')) server.emit('prompt', body);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { child, stop } = startTool('claude', ['-p', 'PROMPT_UNDER_TEST'], {
    cwd: s.work,
    env: {
      ...s.env,
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`,
      ANTHROPIC_API_KEY: 'not-a-real-key',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    },
  });
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (log += chunk));
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      server.once('prompt', resolve);
      child.once('error', reject);
      child.once('exit', (code) => reject(new Error(`claude exited with ${code} before sending a prompt: ${log}`)));
      timer = setTimeout(() => reject(new Error(`claude sent no prompt within 60 s: ${log}`)), 60_000);
    });
  } finally {
    clearTimeout(timer);
    stop();
    server.closeAllConnections();
    server.close();
  }
}

function claude(s, ...args) {
  const result = tool('claude', args, { env: s.env, cwd: s.work });
  assert.equal(result.status, 0, `claude ${args.join(' ')}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}

test('prompts', { concurrency: 4 }, async (t) => {
  await t.test('claude: the plugin manifests validate', { skip: claudeMissing }, (t) => {
    const s = sandbox(t);
    claude(s, 'plugin', 'validate', ROOT);
    claude(s, 'plugin', 'validate', path.join(ROOT, 'plugins', 'terse-report'));
  });

  await t.test('claude: the style is in the prompt while the plugin is enabled, and only then', { skip: claudeMissing }, async (t) => {
    const s = sandbox(t);
    // A style of the user's own must lose to the plugin, and come back when it is disabled.
    fs.writeFileSync(path.join(s.claude, 'settings.json'), '{"outputStyle":"Explanatory"}');
    claude(s, 'plugin', 'marketplace', 'add', ROOT);
    claude(s, 'plugin', 'install', 'terse-report@subzerodev');
    assert.ok((await capturePrompt(s)).includes(CLAUDE_MARKER), 'missing with the plugin enabled');
    claude(s, 'plugin', 'disable', 'terse-report@subzerodev');
    assert.ok(!(await capturePrompt(s)).includes(CLAUDE_MARKER), 'present with the plugin disabled');
  });

  await t.test('claude: still starts with the economy settings', { skip: claudeMissing }, async (t) => {
    const s = sandbox(t);
    s.ok('claude', '--economy', '--yes');
    await capturePrompt(s);
  });

  for (const file of ['AGENTS.md', 'AGENTS.override.md']) {
    await t.test(`codex: the instructions are in the prompt through ${file}`, { skip: codexMissing }, (t) => {
      const s = sandbox(t);
      const prompt = () => {
        const result = tool('codex', ['debug', 'prompt-input', 'x'], { env: s.env, cwd: s.work });
        assert.equal(result.status, 0, result.stderr);
        return result.stdout;
      };
      fs.writeFileSync(path.join(s.codex, 'AGENTS.md'), 'Base rules.\n');
      fs.writeFileSync(path.join(s.codex, file), 'My rules.\n');
      assert.ok(!prompt().includes(CODEX_MARKER));
      s.ok('codex', '--economy', '--yes');
      const installed = prompt();
      assert.ok(installed.includes(CODEX_MARKER) && installed.includes('My rules.'));
      s.ok('uninstall', 'codex', '--yes');
      assert.ok(!prompt().includes(CODEX_MARKER));
    });
  }
});
