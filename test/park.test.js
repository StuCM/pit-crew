import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readParked, run } from '../src/commands/park.js';
import { config, sandbox } from './helpers.js';

const call = (cfg, args) => {
  const out = [];
  const { log, error } = console;
  console.log = (line) => out.push(...String(line).split('\n'));
  console.error = (line) => out.push(line);
  try {
    return { code: run(cfg, args), out };
  } finally {
    Object.assign(console, { log, error });
  }
};

test('park writes the tangent with an id, the date and where it came from', () => {
  const root = sandbox();
  const cfg = config(root);
  assert.equal(call(cfg, ['retry', 'the', 'banner', '--from', 'player']).code, 0);
  assert.equal(call(cfg, ['tidy', 'the', 'logs']).code, 0);
  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual(readParked(root), [
    { id: 'p1', at: today, text: 'retry the banner', from: 'player' },
    { id: 'p2', at: today, text: 'tidy the logs' },
  ]);
});

test('list shows the newest first', () => {
  const cfg = config(sandbox());
  call(cfg, ['first']);
  call(cfg, ['second']);
  const { out } = call(cfg, ['list']);
  assert.match(out[0], /^p2 .* second$/);
  assert.match(out[1], /^p1 .* first$/);
});

test('drop forgets one, and an id never comes back after it', () => {
  const root = sandbox();
  const cfg = config(root);
  call(cfg, ['a']);
  call(cfg, ['b']);
  assert.equal(call(cfg, ['drop', 'p1']).code, 0);
  call(cfg, ['c']);
  assert.deepEqual(
    readParked(root).map((p) => p.id),
    ['p2', 'p3'],
  );
  assert.equal(call(cfg, ['drop', 'p1']).code, 1);
});

test('promote prints the text to spec from and unparks it', () => {
  const root = sandbox();
  const cfg = config(root);
  call(cfg, ['add', 'a', 'retry', 'banner']);
  const { code, out } = call(cfg, ['promote', 'p1']);
  assert.equal(code, 0);
  assert.ok(out.includes('add a retry banner'));
  assert.deepEqual(readParked(root), []);
});

test('nothing to park is a usage error', () => {
  const root = sandbox();
  assert.equal(call(config(root), ['--from', 'x']).code, 2);
  assert.deepEqual(readParked(root), []);
});
