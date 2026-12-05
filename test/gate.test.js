import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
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
  sh(tree, 'commit', '-qam', 'after the gate');
  for (const where of [root, tree]) {
    const got = check(config(where), '.claude/tasks/007-thing.md');
    assert.equal(got.code, 1, where);
    assert.match(got.out, /src\/a\.py/);
  }
});
