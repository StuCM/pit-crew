import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { digestData, digestText } from '../src/commands/digest.js';
import { reserveId } from '../src/commands/task.js';
import { run, untidy } from '../src/commands/tidy.js';
import { WORK_DIR } from '../src/lib/wall.js';
import { config, sandbox, writeTask } from './helpers.js';

const spec = (id, slug, status, work = 'w') => `---
id: ${id}
slug: ${slug}
status: ${status}
branch: crew/${id}-${slug}
work: ${work}
files:
  - ${slug}.txt
---

# Task ${id}
`;

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd,
    stdio: 'ignore',
  });

/**
 * main, plus three task branches each in its own worktree:
 * 001 merged and clean, 002 merged but with an uncommitted edit, 003 not merged.
 */
const setup = () => {
  const root = sandbox();
  writeFileSync(join(root, '.gitignore'), '.claude/\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  const trees = {};
  for (const [id, slug] of [
    ['001', 'one'],
    ['002', 'two'],
    ['003', 'three'],
  ]) {
    const path = join(root, '..', `${root.split('/').pop()}-${id}`);
    git(root, 'worktree', 'add', '-q', '-b', `crew/${id}-${slug}`, path);
    writeFileSync(join(path, `${slug}.txt`), 'x\n');
    git(path, 'add', '-A');
    git(path, 'commit', '-qm', slug);
    trees[id] = path;
  }
  git(root, 'merge', '-q', '--no-ff', '-m', 'm1', 'crew/001-one');
  git(root, 'merge', '-q', '--no-ff', '-m', 'm2', 'crew/002-two');
  writeFileSync(join(trees['002'], 'two.txt'), 'edited\n');

  writeTask(root, '001-one.md', spec('001', 'one', 'done'));
  writeTask(root, '002-two.md', spec('002', 'two', 'done'));
  writeTask(root, '003-three.md', spec('003', 'three', 'building', 'other'));
  // The worker's copy carries what it wrote last; tidy keeps it.
  mkdirSync(join(trees['001'], '.claude', 'tasks'), { recursive: true });
  writeFileSync(
    join(trees['001'], '.claude', 'tasks', '001-one.md'),
    `${spec('001', 'one', 'done')}\n## Review rounds\nPASS\n`,
  );
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  writeFileSync(join(root, WORK_DIR, 'w.json'), JSON.stringify({ title: 'W', stage: 'build' }));
  writeFileSync(join(root, WORK_DIR, 'other.json'), JSON.stringify({ title: 'O', stage: 'build' }));
  return { root, trees, cfg: config(root, { project: root.split('/').pop() }) };
};

const quiet = (fn) => {
  const out = [];
  const { log, error } = console;
  console.log = console.error = (line) => out.push(...String(line).split('\n'));
  try {
    return { code: fn(), out };
  } finally {
    Object.assign(console, { log, error });
  }
};

const branchList = (root) =>
  execFileSync('git', ['branch', '--format=%(refname:short)'], { cwd: root, encoding: 'utf8' })
    .trim()
    .split('\n');

test('a dry run says what it would do and changes nothing', () => {
  const { root, trees, cfg } = setup();
  const { out } = quiet(() => run(cfg, ['--dry-run']));
  assert.ok(out.includes(`would remove worktree ${trees['001']}`), out.join('\n'));
  assert.ok(out.includes('would delete branch crew/001-one'));
  assert.ok(out.includes('would close  work w'));
  assert.ok(existsSync(trees['001']));
  assert.ok(branchList(root).includes('crew/001-one'));
});

test('tidy removes what is merged and clean, files done tasks, closes the work, and leaves the rest', () => {
  const { root, trees, cfg } = setup();
  assert.deepEqual(untidy(cfg), { worktrees: 1, branches: 0, tasks: 2 });
  const { code, out } = quiet(() => run(cfg));
  assert.equal(code, 0);

  assert.equal(existsSync(trees['001']), false, 'merged and clean: removed');
  assert.ok(existsSync(trees['002']), 'merged but edited: kept');
  assert.ok(existsSync(trees['003']), 'not merged: kept');
  assert.ok(out.some((l) => l.includes(trees['002']) && /uncommitted/.test(l)));

  const left = branchList(root);
  assert.ok(!left.includes('crew/001-one'));
  assert.ok(left.includes('crew/002-two'), 'still held by its worktree');
  assert.ok(left.includes('crew/003-three'));

  const filed = join(root, '.claude', 'tasks', 'done', '001-one.md');
  assert.match(readFileSync(filed, 'utf8'), /PASS/, "the worker's copy is the one kept");
  assert.ok(existsSync(join(root, '.claude', 'tasks', 'done', '002-two.md')));
  assert.ok(existsSync(join(root, '.claude', 'tasks', '003-three.md')), 'not done: stays');

  const w = JSON.parse(readFileSync(join(root, WORK_DIR, 'w.json'), 'utf8'));
  const other = JSON.parse(readFileSync(join(root, WORK_DIR, 'other.json'), 'utf8'));
  assert.equal(w.stage, 'closed');
  assert.equal(other.stage, 'build');
  assert.ok(out.includes('  Task 001: Task 001'), 'names the chat to archive');

  assert.equal(reserveId(root, cfg.tasksDir), '004', 'a filed task keeps its id');
});

test('the digest says when there is tidying to do', () => {
  const { cfg } = setup();
  assert.match(
    digestText(digestData(cfg)),
    /Tidy: 1 finished worktree\(s\), 2 done task\(s\) still on the board — crew tidy/,
  );
  quiet(() => run(cfg));
  assert.doesNotMatch(digestText(digestData(cfg)), /Tidy:/);
});
