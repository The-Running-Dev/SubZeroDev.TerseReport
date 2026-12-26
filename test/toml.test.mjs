import assert from 'node:assert/strict';
import test from 'node:test';
import { toml } from '../src/toml.mjs';

const TRICKY = `#:schema https://example.com/schema.json
# My config
model = "x" # keep = "this"
notify = [
  "a]", # ] not the end
  'b#',
]
prompt = """
[agents]
model_verbosity = "fake"
quote \\""" still inside"""
literal = '''
[skills] '''
"quoted.key" = 1

[mcp_servers."my.server"]
command = "npx"
env = { A = "1", B = "}" }

[[skills.config]]
path = "/x"
max_context_tokens = 1

[agents]
# a comment
enabled = true
`;

test('finds keys only where they really are', () => {
  assert.equal(toml.getRaw(TRICKY, ['model']), '"x"');
  assert.equal(toml.getRaw(TRICKY, ['model_verbosity']), undefined);
  assert.equal(toml.getRaw(TRICKY, ['skills', 'max_context_tokens']), undefined);
  assert.equal(toml.getRaw(TRICKY, ['agents', 'enabled']), 'true');
  assert.equal(toml.getRaw(TRICKY, ['mcp_servers', 'my.server', 'command']), '"npx"');
  assert.match(toml.getRaw(TRICKY, ['notify']), /^\[\n[^]*\]$/);
});

test('replaces a value and keeps its comment', () => {
  assert.equal(toml.set(TRICKY, ['model'], '"y"'), TRICKY.replace('"x" #', '"y" #'));
});

test('adds root keys before the first table and table keys inside their table', () => {
  const text = toml.set(toml.set(TRICKY, ['model_verbosity'], '"low"'), ['agents', 'n'], '4');
  assert.ok(text.includes('"quoted.key" = 1\nmodel_verbosity = "low"\n\n[mcp_servers'));
  assert.ok(text.endsWith('enabled = true\nn = 4\n'));
  assert.equal(toml.remove(toml.remove(text, ['model_verbosity']), ['agents', 'n']), TRICKY);
});

test('adds a root key above a file that starts with a table, but below a schema line', () => {
  assert.equal(toml.set('#:schema s\n[a]\nb = 1\n', ['k'], '1'), '#:schema s\nk = 1\n\n[a]\nb = 1\n');
});

test('extends dotted keys instead of redefining their table', () => {
  assert.equal(toml.set('skills.a = 1\n[t]\n', ['skills', 'b'], '2'), 'skills.a = 1\nskills.b = 2\n[t]\n');
});

test('keeps CRLF and copes with a missing final newline', () => {
  assert.equal(toml.set('a = 1\r\nb = 2', ['c'], '3'), 'a = 1\r\nb = 2\r\nc = 3\r\n');
});

test('keeps a comment added to a line or header that is removed', () => {
  assert.equal(toml.remove('a = 1\nb = 2 # why\nc = 3\n', ['b']), 'a = 1\n# why\nc = 3\n');
  assert.equal(toml.remove('b = "#" \r\n', ['b']), '');
  assert.equal(toml.removeTable('[skills] # mine\n', 'skills'), '[skills] # mine\n');
});

test('drops only empty tables', () => {
  const text = toml.set('a = 1\n', ['skills', 'n'], '1');
  assert.equal(toml.removeTable(toml.remove(text, ['skills', 'n']), 'skills'), 'a = 1\n');
  const commented = '[skills]\n# mine\n';
  assert.equal(toml.removeTable(commented, 'skills'), commented);
});
