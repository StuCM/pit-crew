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
  assert.deepEqual(untidy(cfg), { worktrees: 1, branches: 1, tasks: 2 });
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
    /Tidy: 1 finished worktree\(s\), 1 merged branch\(es\), 2 done task\(s\) still on the board — crew tidy/,
  );
  quiet(() => run(cfg));
  assert.doesNotMatch(digestText(digestData(cfg)), /Tidy:/);
});

const out = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/** An empty main, and a way to add a task's worktree to it. */
const bare = (overrides = {}, ignore = '.claude/\n') => {
  const root = sandbox();
  writeFileSync(join(root, '.gitignore'), ignore);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  const project = root.split('/').pop();
  return { root, cfg: config(root, { project, ...overrides }) };
};

const commit = (cwd, file, text = 'x\n') => {
  writeFileSync(join(cwd, file), text);
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', file);
};

const tree = (root, id, status, { work = true, file = `${id}.txt` } = {}) => {
  const path = join(root, '..', `${root.split('/').pop()}-${id}`);
  git(root, 'worktree', 'add', '-q', '-b', `crew/${id}-t`, path);
  if (work) commit(path, file);
  if (status) writeTask(root, `${id}-t.md`, spec(id, 't', status));
  return path;
};

const merge = (root, branch) => git(root, 'merge', '-q', '--no-ff', '-m', 'm', branch);

const logged = (cfg) =>
  readFileSync(join(cfg.root, cfg.log), 'utf8').trim().split('\n').map(JSON.parse);

test('a dispatched worktree with no commits is kept, whatever its status short of done', () => {
  const { root, cfg } = bare();
  const paths = ['approved', 'building', 'review', 'blocked'].map((status, i) =>
    tree(root, `00${i + 1}`, status, { work: false }),
  );
  quiet(() => run(cfg));
  for (const path of paths) assert.ok(existsSync(path), path);
  assert.equal(branchList(root).length, 5);
  assert.equal(untidy(cfg).worktrees, 0);
});

test('a squash merge counts: the tree goes, and the branch is forced with its sha on record', () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done');
  const sha = out(path, 'rev-parse', 'HEAD');
  git(root, 'merge', '-q', '--squash', 'crew/001-t');
  git(root, 'commit', '-qm', 'squashed');
  commit(root, 'later.txt');

  assert.deepEqual(untidy(cfg), { worktrees: 1, branches: 1, tasks: 1 });
  const { out: said } = quiet(() => run(cfg));
  assert.equal(existsSync(path), false);
  assert.deepEqual(branchList(root), ['main']);
  assert.ok(said.includes(`force  crew/001-t was at ${sha}`), said.join('\n'));
  assert.ok(logged(cfg).some((e) => e.branch === 'crew/001-t' && e.sha === sha && e.forced));
  assert.ok(logged(cfg).some((e) => e.worktree === path && e.event === 'tidy' && e.id === '001'));
});

test('a merge that only origin has counts too', () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'crew/001-t');
  quiet(() => run(cfg));
  assert.equal(existsSync(path), false);
});

test('a done task with unmerged commits, uncommitted changes or a lock is kept', () => {
  const { root, cfg } = bare();
  const unmerged = tree(root, '001', 'done');
  const dirty = tree(root, '002', 'done');
  const locked = tree(root, '003', 'done');
  merge(root, 'crew/002-t');
  merge(root, 'crew/003-t');
  writeFileSync(join(dirty, 'new.txt'), 'x\n');
  git(root, 'worktree', 'lock', locked);

  assert.equal(untidy(cfg).worktrees, 0);
  const { out: said } = quiet(() => run(cfg));
  for (const path of [unmerged, dirty, locked]) assert.ok(existsSync(path), path);
  assert.ok(said.includes(`  ${locked}: merged, but locked`), said.join('\n'));
  assert.equal(branchList(root).length, 4);
});

test("a finished task's folder reused for another branch is kept", () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done', { work: false });
  git(path, 'switch', '-q', '-c', 'feature/next');
  quiet(() => run(cfg, ['--worktrees']));
  assert.ok(existsSync(path));
});

test("a detached worker's tree is judged with its task's branch", () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done', { work: false });
  commit(path, 'a.txt');
  git(path, 'switch', '-q', '--detach', 'main');
  quiet(() => run(cfg));
  assert.ok(existsSync(path), 'the branch still has unmerged work');
  merge(root, 'crew/001-t');
  quiet(() => run(cfg));
  assert.equal(existsSync(path), false);
});

test('the preview and a tree with no task are kept; only the second is listed, by hand', () => {
  const { root, cfg: base } = bare();
  const name = root.split('/').pop();
  const preview = join(root, '..', `${name}-preview`);
  git(root, 'worktree', 'add', '-q', '--detach', preview);
  const stray = tree(root, '009', null);
  merge(root, 'crew/009-t');
  const cfg = { ...base, preview: { dir: preview } };

  const silent = quiet(() => run(cfg, ['--worktrees'])).out;
  assert.ok(!silent.some((l) => l.includes('git worktree remove')), silent.join('\n'));
  const { out: said } = quiet(() => run(cfg));
  assert.ok(said.includes(`  git worktree remove '${stray}'`), said.join('\n'));
  assert.ok(!said.some((l) => l.includes(preview)));
  assert.ok(existsSync(stray));
  assert.ok(existsSync(preview));
});

test('a task already in done/ is updated there from its worktree, and not put back', () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', null);
  merge(root, 'crew/001-t');
  const done = join(root, '.claude', 'tasks', 'done');
  mkdirSync(done, { recursive: true });
  writeFileSync(join(done, '001-t.md'), spec('001', 't', 'done'));
  mkdirSync(join(path, '.claude', 'tasks'), { recursive: true });
  writeTask(path, '001-t.md', `${spec('001', 't', 'done')}\nPASS\n`);

  quiet(() => run(cfg));
  assert.equal(existsSync(path), false);
  assert.match(readFileSync(join(done, '001-t.md'), 'utf8'), /PASS/);
  assert.equal(existsSync(join(root, '.claude', 'tasks', '001-t.md')), false);
});

test("an unmodified tracked task file never overwrites main's newer one", () => {
  const { root, cfg } = bare({}, '');
  writeTask(root, '001-t.md', spec('001', 't', 'done'));
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'task');
  const path = tree(root, '001', null);
  merge(root, 'crew/001-t');
  commit(join(root, '.claude', 'tasks'), '001-t.md', `${spec('001', 't', 'done')}\nnewer\n`);

  quiet(() => run(cfg, ['--worktrees']));
  assert.equal(existsSync(path), false);
  assert.match(readFileSync(join(root, '.claude', 'tasks', '001-t.md'), 'utf8'), /newer/);
});

test('--worktrees removes trees and branches, and files and closes nothing', () => {
  const { root, trees, cfg } = setup();
  quiet(() => run(cfg, ['--worktrees']));
  assert.equal(existsSync(trees['001']), false);
  assert.ok(!branchList(root).includes('crew/001-one'));
  assert.ok(existsSync(join(root, '.claude', 'tasks', '001-one.md')), 'not filed');
  const w = JSON.parse(readFileSync(join(root, WORK_DIR, 'w.json'), 'utf8'));
  assert.equal(w.stage, 'build');
});

test("a signoff on main beats the worker's pending copy, and is not undone by it", () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done');
  merge(root, 'crew/001-t');
  mkdirSync(join(path, '.claude', 'tasks'), { recursive: true });
  writeTask(path, '001-t.md', `${spec('001', 't', 'pending-desktop')}\nPASS\n`);

  quiet(() => run(cfg));
  quiet(() => run(cfg));
  assert.equal(existsSync(path), false);
  const filed = readFileSync(join(root, '.claude', 'tasks', 'done', '001-t.md'), 'utf8');
  assert.match(filed, /status: done/);
  assert.match(filed, /PASS/);
});

test("another task's branch in a finished task's folder is that task's, and not listed", () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done', { work: false });
  git(path, 'switch', '-q', '-c', 'crew/007-t');
  writeTask(root, '007-t.md', spec('007', 't', 'building'));
  const { out: said } = quiet(() => run(cfg));
  assert.ok(existsSync(path));
  assert.ok(!said.some((l) => l.includes('git worktree remove')), said.join('\n'));
});

const CLI = new URL('../src/cli.js', import.meta.url).pathname;

/** A tree whose worker has written its own copy of the task file, merged or not. */
const workerCopy = (root, id, onMain, status, options) => {
  const path = tree(root, id, onMain, options);
  mkdirSync(join(path, '.claude', 'tasks'), { recursive: true });
  writeTask(path, `${id}-t.md`, `${spec(id, 't', status)}\nPASS\n`);
  return path;
};

const mainTask = (root, id) => readFileSync(join(root, '.claude', 'tasks', `${id}-t.md`), 'utf8');

test("a merged pending task's copy reaches main, so it can be signed off and then cleared", () => {
  for (const args of [[], ['--worktrees']]) {
    const environments = { desktop: { reachableFromAgents: false } };
    const { root, cfg } = bare({ environments });
    writeFileSync(
      join(root, '.claude', 'crew.config.json'),
      JSON.stringify({ project: 't', verify: 'true', environments }),
    );
    const path = workerCopy(root, '001', 'approved', 'pending-desktop');
    merge(root, 'crew/001-t');

    quiet(() => run(cfg, args));
    assert.ok(existsSync(path), 'kept until signed off');
    assert.match(mainTask(root, '001'), /status: pending-desktop[\s\S]*PASS/);

    execFileSync('node', [CLI, 'task', '001', 'signoff'], { cwd: root, stdio: 'ignore' });
    quiet(() => run(cfg));
    assert.equal(existsSync(path), false);
    const filed = readFileSync(join(root, '.claude', 'tasks', 'done', '001-t.md'), 'utf8');
    assert.match(filed, /status: done[\s\S]*PASS/);
  }
});

test('a task blocked, in review or building is never copied over main or removed', () => {
  const { root, cfg } = bare();
  const paths = ['blocked', 'review', 'building'].map((status, i) => {
    const path = workerCopy(root, `00${i + 1}`, 'approved', status);
    merge(root, `crew/00${i + 1}-t`);
    return path;
  });
  quiet(() => run(cfg));
  quiet(() => run(cfg, ['--worktrees']));
  for (const [i, path] of paths.entries()) {
    assert.ok(existsSync(path), path);
    assert.match(mainTask(root, `00${i + 1}`), /status: approved/);
    assert.doesNotMatch(mainTask(root, `00${i + 1}`), /PASS/);
  }
});

test('a tree git will not remove keeps its branch, with nothing forced', () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done');
  // git refuses to remove a worktree that holds a submodule.
  const sub = join(path, 'sub');
  git(path, 'init', '-q', sub);
  git(sub, 'commit', '-qm', 'sub', '--allow-empty');
  git(path, 'add', 'sub');
  git(path, 'commit', '-qm', 'add sub');
  git(root, 'merge', '-q', '--squash', 'crew/001-t');
  git(root, 'commit', '-qm', 'squashed');

  const { out: said } = quiet(() => run(cfg));
  assert.ok(said.includes(`  ${path}: git would not remove it`), said.join('\n'));
  assert.ok(!said.some((l) => /delete branch|force/.test(l)), said.join('\n'));
  assert.ok(branchList(root).includes('crew/001-t'));
  assert.equal(existsSync(join(root, cfg.log)), false);
});

test('a branch -D cannot delete is reported, and never logged as forced', () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done');
  git(root, 'merge', '-q', '--squash', 'crew/001-t');
  git(root, 'commit', '-qm', 'squashed');
  const sha = out(path, 'rev-parse', 'HEAD');
  writeFileSync(join(root, '.git', 'refs', 'heads', 'crew', '001-t.lock'), '');

  const { out: said } = quiet(() => run(cfg));
  assert.ok(said.includes('  crew/001-t: git branch -D refused it'), said.join('\n'));
  assert.ok(!said.some((l) => l.startsWith('force ')), said.join('\n'));
  const lines = logged(cfg).filter((e) => e.branch === 'crew/001-t' && !e.worktree);
  assert.ok(
    lines.some((e) => e.sha === sha),
    'name and sha went on record first',
  );
  assert.ok(!lines.some((e) => e.forced));
});
