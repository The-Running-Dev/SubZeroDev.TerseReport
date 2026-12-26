import assert from 'node:assert/strict';
import test from 'node:test';
import { json } from '../src/json.mjs';

test('leaves the formatting of everything else alone', () => {
  const text = '{\n\t"permissions": {"allow": ["Bash(ls)", "Read"]},\n\t"env": {\n\t\t"A": "1"\n\t}\n}\n';
  const edited = json.set(text, ['env', 'B'], '"2"');
  assert.equal(edited, text.replace('"A": "1"\n', '"A": "1",\n\t\t"B": "2"\n'));
  assert.equal(json.remove(edited, ['env', 'B']), text);
});

test('adds properties in the style around them, and removes them without a trace', () => {
  const cases = [
    ['{"model":"opus","allow":["Read","Write"]}', '{"model":"opus","allow":["Read","Write"], "env": {"B": "2"}}'],
    ['{\n  "a": [1,2]\n}\n', '{\n  "a": [1,2],\n  "env": {\n    "B": "2"\n  }\n}\n'],
    ['{\r\n\t"a": 1\r\n}', '{\r\n\t"a": 1,\r\n\t"env": {\r\n\t\t"B": "2"\r\n\t}\r\n}'],
    ['{\n  "env": {},\n  "z": {"y":1}\n}\n', '{\n  "env": {\n    "B": "2"\n  },\n  "z": {"y":1}\n}\n'],
    ['{"env":{}}', '{"env":{"B": "2"}}'],
  ];
  for (const [before, after] of cases) {
    assert.equal(json.set(before, ['env', 'B'], '"2"'), after);
    const removed = json.remove(after, ['env', 'B']);
    assert.equal(before.includes('"env"') ? removed : json.removeTable(removed, 'env'), before);
  }
  assert.equal(json.set('{}\n', ['a'], '1'), '{\n  "a": 1\n}\n');
  assert.equal(json.remove('{ "a": 1, "b": 2, "c": 3 }', ['a']), '{ "b": 2, "c": 3 }');
  assert.equal(json.remove('{ "a": 1, "b": 2, "c": 3 }', ['b']), '{ "a": 1, "c": 3 }');
});

test('rejects files Claude Code could not read either', () => {
  assert.throws(() => json.parse('{ // no\n}'), /not valid JSON/);
  assert.throws(() => json.parse('[]'), /not a JSON object/);
});
