import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/commands/gate.js';
import { config, sandbox, task } from './helpers.js';

const sh = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();

const check = (cfg, file) => {
  const out = [];
  const { log, error } = console;
  console.log = (l) => out.push(String(l));
  console.error = (l) => out.push(String(l));
  try {
    return { code: run(cfg, ['--check', file]), out: out.join('\n') };
  } finally {
    Object.assign(console, { log, error });
  }
};

/** A task built in its own worktree and stamped there; the main checkout still on main. */
const built = () => {
  const root = sandbox();
  sh(root, 'init', '-q', '-b', 'main');
  mkdirSync(join(root, '.claude', 'tasks'), { recursive: true });
  writeFileSync(
    join(root, '.claude', 'tasks', '007-thing.md'),
    task({ status: 'approved', files: ['src/a.py'] }),
  );
  sh(root, 'add', '-A');
  sh(root, 'commit', '-qm', 'spec');
  const tree = `${root}-wt`;
  sh(root, 'worktree', 'add', '-q', '-b', 'crew/007-thing', tree);
  mkdirSync(join(tree, 'src'), { recursive: true });
  writeFileSync(join(tree, 'src', 'a.py'), 'x = 1\n');
  sh(tree, 'add', '-A');
  sh(tree, 'commit', '-qm', 'build');
  const sha = sh(tree, 'rev-parse', 'HEAD');
  // The worker's copy of the task file carries the stamp; it is never committed.
  writeFileSync(
    join(tree, '.claude', 'tasks', '007-thing.md'),
    task({
      status: 'done',
      files: ['src/a.py'],
      extra: `gate: pass\ngateSha: ${sha}\ngateAt: now\n`,
    }),
  );
  return { root, tree };
};

test("the check, run from the main checkout, reads the worker's stamp and the branch", () => {
  const { root } = built();
  const got = check(config(root), '.claude/tasks/007-thing.md');
  assert.equal(got.code, 0, got.out);
  assert.match(got.out, /stamped pass/);
});

test('code committed to the branch after the stamp fails the check, from either checkout', () => {
  const { root, tree } = built();
  writeFileSync(join(tree, 'src', 'a.py'), 'x = 2\n');
  sh(tree, 'commit', '-qm', 'after the gate', 'src/a.py');
  for (const where of [root, tree]) {
    const got = check(config(where), '.claude/tasks/007-thing.md');
    assert.equal(got.code, 1, where);
    assert.match(got.out, /src\/a\.py/);
  }
});

const quiet = (fn) => {
  const { log, error } = console;
  const out = [];
  console.log = (l) => out.push(String(l));
  console.error = (l) => out.push(String(l));
  try {
    return { code: fn(), out: out.join('\n') };
  } finally {
    Object.assign(console, { log, error });
  }
};

test('the gate does not stamp a task whose new test passes on the base too', () => {
  const root = sandbox();
  sh(root, 'init', '-q', '-b', 'main');
  writeFileSync(join(root, 'add.sh'), 'echo 2\n');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-qm', 'base');
  sh(root, 'switch', '-qc', 'crew/007-thing');
  mkdirSync(join(root, '.claude', 'tasks'), { recursive: true });
  const file = join(root, '.claude', 'tasks', '007-thing.md');
  writeFileSync(file, task({ files: ['add.sh', 'tests/add.sh', '.gitignore'] }));
  writeFileSync(join(root, '.gitignore'), '.claude/\n');
  writeFileSync(join(root, 'add.sh'), 'echo 3\n');
  mkdirSync(join(root, 'tests'));
  writeFileSync(join(root, 'tests', 'add.sh'), 'true\n');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-qm', 'task');
  const cfg = config(root, {
    verify: 'true',
    tests: { run: 'for f in {files}; do sh "$f" || exit 1; done' },
  });
  const failed = quiet(() => run(cfg, ['.claude/tasks/007-thing.md']));
  assert.equal(failed.code, 1, failed.out);
  assert.match(failed.out, /pass on main's code too/);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /gate: pass/);

  writeFileSync(join(root, 'tests', 'add.sh'), '[ "$(sh add.sh)" = 3 ]\n');
  sh(root, 'commit', '-qam', 'a real test');
  const passed = quiet(() => run(cfg, ['.claude/tasks/007-thing.md']));
  assert.equal(passed.code, 0, passed.out);
  assert.match(readFileSync(file, 'utf8'), /gate: pass/);
});

test('a stamp git no longer has fails the check rather than passing it', () => {
  const { root, tree } = built();
  const copy = join(tree, '.claude', 'tasks', '007-thing.md');
  writeFileSync(
    copy,
    readFileSync(copy, 'utf8').replace(/gateSha: .*/, `gateSha: ${'a'.repeat(40)}`),
  );
  const got = check(config(root), '.claude/tasks/007-thing.md');
  assert.equal(got.code, 1);
  assert.match(got.out, /cannot compare the stamp/);
});
