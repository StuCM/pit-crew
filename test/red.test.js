import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { changedFiles, checkRed, globRegex, isTest } from '../src/lib/red.js';
import { config, sandbox } from './helpers.js';

const sh = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();

const put = (root, path, text) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
};

// A tiny project whose tests are shell scripts: `run` passes each file to sh.
const RUN = 'for f in {files}; do sh "$f" || exit 1; done';

/** main has add.sh printing 2; the task branch makes it print 3 and adds a test. */
const project = ({ test: testText, change = true } = {}) => {
  const root = sandbox();
  sh(root, 'init', '-q', '-b', 'main');
  put(root, 'src/add.sh', 'echo 2\n');
  put(root, 'tests/old.sh', 'true\n');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-qm', 'base');
  sh(root, 'switch', '-qc', 'crew/007-thing');
  if (change) put(root, 'src/add.sh', 'echo 3\n');
  put(root, 'src/new.sh', 'echo new\n');
  put(root, 'tests/add.sh', testText ?? '[ "$(sh src/add.sh)" = 3 ]\n');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-qm', 'task');
  return root;
};

const task = (meta = {}) => ({ meta });

test('globs match the usual test layouts and nothing else', () => {
  assert.ok(isTest('tests/test_a.py'));
  assert.ok(isTest('app/tests/x.py'));
  assert.ok(isTest('src/a.test.js'));
  assert.ok(isTest('test_a.py'));
  assert.ok(!isTest('src/testing.js'));
  assert.ok(!isTest('src/a.js'));
  assert.ok(globRegex('src/*.js').test('src/a.js'));
  assert.ok(!globRegex('src/*.js').test('src/x/a.js'));
});

test('the changed files split into tests and sources, bookkeeping left out', () => {
  const root = project();
  const got = changedFiles(root, 'main', { skip: ['src/new.sh'] });
  assert.deepEqual(got.tests, ['tests/add.sh']);
  assert.deepEqual(
    got.sources.map((s) => [s.status, s.path]),
    [['M', 'src/add.sh']],
  );
});

test('a new test that fails on the base passes the check, and the code is put back', () => {
  const root = project();
  const cfg = config(root, { tests: { run: RUN } });
  const got = checkRed(cfg, task(), 'main', []);
  assert.equal(got.ok, true, got.note);
  assert.match(got.note, /fail on main/);
  assert.equal(readFileSync(join(root, 'src/add.sh'), 'utf8'), 'echo 3\n');
  assert.ok(existsSync(join(root, 'src/new.sh')), 'an added file is back');
  assert.equal(sh(root, 'status', '--porcelain'), '', 'the tree is as it was');
});

test('a new test that passes on the base too fails the check', () => {
  const root = project({ test: 'true\n' });
  const got = checkRed(config(root, { tests: { run: RUN } }), task(), 'main', []);
  assert.equal(got.ok, false);
  assert.match(got.note, /pass on main's code too/);
  assert.equal(sh(root, 'status', '--porcelain'), '');
});

test('a refactor, no test command, or no new tests is a note, not a failure', () => {
  const root = project({ test: 'true\n' });
  assert.match(
    checkRed(config(root, { tests: { run: RUN } }), task({ red: 'none' }), 'main', []).note,
    /refactor/,
  );
  assert.match(checkRed(config(root), task(), 'main', []).note, /tests\.run/);
  const quiet = project();
  sh(quiet, 'rm', '-q', 'tests/add.sh');
  sh(quiet, 'commit', '-qm', 'no test');
  assert.match(
    checkRed(config(quiet, { tests: { run: RUN } }), task(), 'main', []).note,
    /no new or changed test/,
  );
});

test('a test path is an argument to the shell, never part of the command', () => {
  const root = project({ test: 'exit 1\n' });
  const evil = 'tests/$(touch pwned).sh';
  put(root, evil, 'exit 1\n');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-qm', 'odd name');
  checkRed(config(root, { tests: { run: 'cat {files} >/dev/null; exit 1' } }), task(), 'main', []);
  assert.ok(!existsSync(join(root, 'pwned')));
});

test('red: none counts only when the approved spec says it', () => {
  const root = project({ test: 'true\n' });
  const cfg = config(root, { tests: { run: RUN } });
  const got = checkRed(cfg, task({ red: 'none' }), 'main', [], task());
  assert.equal(got.ok, false);
  assert.match(got.note, /not in the approved spec/);
});
