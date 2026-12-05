import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepare, run } from '../src/commands/open.js';
import { config, sandbox, writeTask } from './helpers.js';

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });

const spec = (id) =>
  `---\nid: ${id}\nslug: t\nstatus: done\nbranch: crew/${id}-t\nfiles:\n  - a.txt\n---\n# T\n`;

const setup = () => {
  const root = sandbox();
  writeFileSync(join(root, '.gitignore'), '.claude/\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  writeTask(root, '001-t.md', spec('001'));
  writeTask(root, '002-t.md', spec('002'));
  const project = root.split('/').pop();
  const tree = join(root, '..', `${project}-001`);
  git(root, 'worktree', 'add', '-q', '-b', 'crew/001-t', tree);
  writeFileSync(join(tree, 'a.txt'), 'x\n');
  git(tree, 'add', '-A');
  git(tree, 'commit', '-qm', 'work');
  git(tree, 'switch', '-q', '--detach');
  git(root, 'branch', 'crew/002-t');
  return { root, tree, cfg: config(root, { project }) };
};

const branchOf = (path) => git(path, 'branch', '--show-current').trim();

test("a finished worker's detached worktree is put back on its branch", () => {
  const { tree, cfg } = setup();
  assert.equal(branchOf(tree), '');
  const got = prepare(cfg, '001');
  assert.equal(got.path, tree);
  assert.equal(got.note, 'switched it back to crew/001-t');
  assert.equal(branchOf(tree), 'crew/001-t');
});

test('a worktree with uncommitted changes, or whose branch is held elsewhere, is left detached', () => {
  const { root, tree, cfg } = setup();
  writeFileSync(join(tree, 'a.txt'), 'edited\n');
  assert.match(prepare(cfg, '001').note, /uncommitted/);
  git(tree, 'checkout', '-q', '--', 'a.txt');
  git(root, 'switch', '-q', 'crew/001-t');
  assert.match(prepare(cfg, '001').note, /has crew\/001-t/);
  assert.equal(branchOf(tree), '');
});

test('a branch with no worktree gets one where dispatch would put it; no branch is an error', () => {
  const { root, cfg } = setup();
  const got = prepare(cfg, '002');
  assert.equal(got.path, join(root, '..', `${cfg.project}-002`));
  assert.equal(branchOf(got.path), 'crew/002-t');
  writeTask(root, '003-t.md', spec('003'));
  assert.match(prepare(cfg, '003').error, /no branch yet/);
  assert.match(prepare(cfg, '999').error, /no task 999/);
});

test('without an editor it prints the path and says how to set one', () => {
  const { tree, cfg } = setup();
  const out = [];
  const { log } = console;
  console.log = (l) => out.push(String(l));
  try {
    assert.equal(run(cfg, ['001']), 0);
    assert.equal(run({ ...cfg, ide: 'true' }, ['001']), 0, 'an editor command is started');
  } finally {
    console.log = log;
  }
  assert.ok(out.includes(tree));
  assert.ok(out.some((l) => /set "ide" in \.claude\/crew\.local\.json/.test(l)));
  assert.ok(out.includes(`open: ${tree} in true`));
});
