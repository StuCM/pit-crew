import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { digestData, digestText } from '../src/commands/digest.js';
import { reserveId } from '../src/commands/task.js';
import { run, untidy } from '../src/commands/tidy.js';
import { clearField, readTask, setField } from '../src/lib/task.js';
import { WORK_DIR } from '../src/lib/wall.js';
import { readLiveTasks } from '../src/lib/worktrees.js';
import { run as gate } from '../src/commands/gate.js';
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

const gitOut = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/** What the gate writes: it passed on the commit this checkout is on. */
const stamp = (path, at) => {
  setField(path, 'gate', 'pass');
  setField(path, 'gateSha', gitOut(at, 'rev-parse', 'HEAD'));
  return path;
};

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
  for (const [id, slug] of [
    ['001', 'one'],
    ['002', 'two'],
  ])
    stamp(join(root, '.claude', 'tasks', `${id}-${slug}.md`), trees[id]);
  stamp(join(trees['001'], '.claude', 'tasks', '001-one.md'), trees['001']);
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  writeFileSync(join(root, WORK_DIR, 'w.json'), JSON.stringify({ title: 'W', stage: 'build' }));
  writeFileSync(join(root, WORK_DIR, 'other.json'), JSON.stringify({ title: 'O', stage: 'build' }));
  return {
    root,
    trees,
    cfg: config(root, { project: root.split('/').pop(), archiveAfterDays: 0 }),
  };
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
    /Tidy: 1 finished worktree\(s\), 1 merged branch\(es\), 2 done task\(s\) to file — crew tidy/,
  );
  quiet(() => run(cfg));
  assert.doesNotMatch(digestText(digestData(cfg)), /Tidy:/);
});

/** An empty main, and a way to add a task's worktree to it. */
const bare = (overrides = {}, ignore = '.claude/\n') => {
  const root = sandbox();
  writeFileSync(join(root, '.gitignore'), ignore);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  const project = root.split('/').pop();
  return { root, cfg: config(root, { project, archiveAfterDays: 0, ...overrides }) };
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
  if (status) {
    const specFile = stamp(writeTask(root, `${id}-t.md`, spec(id, 't', status)), path);
    setField(specFile, 'startSha', gitOut(root, 'rev-parse', 'main'));
  }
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
  const sha = gitOut(path, 'rev-parse', 'HEAD');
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
  stamp(join(root, '.claude', 'tasks', '001-t.md'), path);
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
  stamp(join(done, '001-t.md'), path);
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
  stamp(writeTask(root, '001-t.md', `${spec('001', 't', 'done')}\nnewer\n`), path);
  git(root, 'commit', '-qam', 'newer');

  quiet(() => run({ ...cfg, archiveAfterDays: 7 }, ['--worktrees']));
  assert.equal(existsSync(path), false);
  assert.match(readFileSync(join(root, '.claude', 'tasks', '001-t.md'), 'utf8'), /newer/);
});

test('the sweep at a chat start closes and files too, and puts every step in the log', () => {
  const { root, trees, cfg } = setup();
  const { out: said } = quiet(() => run(cfg, ['--worktrees']));
  assert.equal(existsSync(trees['001']), false);
  assert.ok(!branchList(root).includes('crew/001-one'));
  assert.ok(existsSync(join(root, '.claude', 'tasks', 'done', '001-one.md')));
  const w = JSON.parse(readFileSync(join(root, WORK_DIR, 'w.json'), 'utf8'));
  assert.equal(w.stage, 'closed');
  assert.ok(!said.includes('Left alone:'));
  const lines = logged(cfg);
  assert.ok(lines.some((e) => e.worktree === trees['001']));
  assert.ok(lines.some((e) => e.event === 'close work' && e.work === 'w'));
  assert.ok(lines.some((e) => e.filed === '.claude/tasks/done/001-one.md'));
});

test("a signoff on main beats the worker's pending copy, and is not undone by it", () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done');
  merge(root, 'crew/001-t');
  mkdirSync(join(path, '.claude', 'tasks'), { recursive: true });
  stamp(writeTask(path, '001-t.md', `${spec('001', 't', 'pending-desktop')}\nPASS\n`), path);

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
  stamp(writeTask(path, `${id}-t.md`, `${spec(id, 't', status)}\nPASS\n`), path);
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
  stamp(join(root, '.claude', 'tasks', '001-t.md'), path);
  git(root, 'merge', '-q', '--squash', 'crew/001-t');
  git(root, 'commit', '-qm', 'squashed');

  const { out: said } = quiet(() => run(cfg));
  assert.ok(said.includes(`  ${path}: git would not remove it`), said.join('\n'));
  assert.ok(!said.some((l) => /delete branch|force/.test(l)), said.join('\n'));
  assert.ok(branchList(root).includes('crew/001-t'));
  assert.ok(!logged(cfg).some((e) => e.branch));
});

test('a branch -D cannot delete is reported, and never logged as forced', () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done');
  git(root, 'merge', '-q', '--squash', 'crew/001-t');
  git(root, 'commit', '-qm', 'squashed');
  const sha = gitOut(path, 'rev-parse', 'HEAD');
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

const taskFile = (root, id) => join(root, '.claude', 'tasks', `${id}-t.md`);
const meta = (path) => readTask(path).meta;
const sweep = (cfg) => quiet(() => run(cfg, ['--worktrees']));

/** A repository with a real origin, and someone else's clone of it to merge from. */
const withOrigin = (overrides = {}) => {
  const it = bare({ archiveAfterDays: 7, ...overrides });
  const origin = `${it.root}-origin.git`;
  const other = `${it.root}-other`;
  git(it.root, 'clone', '-q', '--bare', it.root, origin);
  git(it.root, 'remote', 'add', 'origin', origin);
  git(it.root, 'fetch', '-q', 'origin');
  git(it.root, 'clone', '-q', origin, other);
  return { ...it, origin, other };
};

const squashOnOrigin = ({ root, other }, branch) => {
  git(root, 'push', '-q', 'origin', branch);
  git(other, 'fetch', '-q');
  git(other, 'merge', '-q', '--squash', `origin/${branch}`);
  git(other, 'commit', '-qm', 'squashed');
  git(other, 'push', '-q', 'origin', 'HEAD:main');
};

test('a merged ready task becomes done, dated, and its worktree goes, in one sweep', () => {
  for (const how of ['--no-ff', '--ff-only', '--squash']) {
    const { root, cfg } = bare({ archiveAfterDays: 7 });
    const path = tree(root, '001', 'ready');
    git(root, 'merge', '-q', how, 'crew/001-t');
    if (how === '--squash') git(root, 'commit', '-qm', 'squashed');
    sweep(cfg);
    const { status, doneAt } = meta(taskFile(root, '001'));
    assert.equal(status, 'done', how);
    assert.ok(Date.now() - Date.parse(doneAt) < 60_000, doneAt);
    assert.equal(existsSync(path), false, how);
    assert.deepEqual(branchList(root), ['main'], how);
    assert.ok(logged(cfg).some((e) => e.event === 'done' && e.id === '001' && e.from === 'ready'));
  }
});

test('a ready task keeps its status and its worktree when its work is not certain to be merged', () => {
  const { root, cfg } = bare();
  const unmerged = tree(root, '001', 'ready');
  const empty = tree(root, '002', 'ready', { work: false });
  const later = tree(root, '003', 'ready');
  commit(later, 'after-the-stamp.txt');
  merge(root, 'crew/003-t');
  const unstamped = tree(root, '004', 'ready');
  clearField(taskFile(root, '004'), 'gate');
  merge(root, 'crew/004-t');
  const lost = tree(root, '005', 'ready');
  setField(taskFile(root, '005'), 'gateSha', 'a'.repeat(40));
  merge(root, 'crew/005-t');
  // Its commits cancel out, so merging it would add nothing, though nobody did.
  const undone = tree(root, '006', 'ready');
  git(undone, 'revert', '--no-edit', 'HEAD');
  stamp(taskFile(root, '006'), undone);

  const { out: said } = quiet(() => run(cfg));
  for (const [i, path] of [unmerged, empty, later, unstamped, lost, undone].entries()) {
    assert.ok(existsSync(path), path);
    assert.equal(meta(taskFile(root, `00${i + 1}`)).status, 'ready', path);
  }
  assert.equal(branchList(root).length, 7);
  assert.ok(
    said.some((l) => /task 002: ready, but its branch has no work of its own/.test(l)),
    said.join('\n'),
  );
});

test('with no start recorded, a stamp on the base branch itself is not proof of work', () => {
  const { root, cfg } = bare();
  const empty = tree(root, '001', 'ready', { work: false });
  const built = tree(root, '002', 'ready');
  for (const id of ['001', '002']) clearField(taskFile(root, id), 'startSha');
  commit(root, 'later.txt');
  merge(root, 'crew/002-t');
  sweep(cfg);
  assert.ok(existsSync(empty));
  assert.equal(meta(taskFile(root, '001')).status, 'ready');
  assert.equal(existsSync(built), false, 'merged with a merge commit: certain');
});

test('an empty branch rebased onto a newer base and gated there is still empty', () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'ready', { work: false });
  commit(root, 'someone-elses.txt');
  git(path, 'rebase', '-q', 'main');
  setField(taskFile(root, '001'), 'status', 'building');
  for (let i = 0; i < 2; i++) {
    const gated = quiet(() => gate({ ...cfg, root: path }, ['001']));
    assert.equal(gated.code, 0, gated.out.join('\n'));
  }
  setField(taskFile(root, '001'), 'status', 'ready');
  sweep(cfg);
  assert.ok(existsSync(path));
  assert.equal(meta(taskFile(root, '001')).status, 'ready');
});

test('a merge only origin has is seen by the sweep, but not fetched by hand or by a dry run', () => {
  const it = withOrigin();
  const { root, cfg } = it;
  const path = tree(root, '001', 'ready');
  squashOnOrigin(it, 'crew/001-t');
  const before = gitOut(root, 'rev-parse', 'origin/main');
  quiet(() => run(cfg));
  quiet(() => run(cfg, ['--worktrees', '--dry-run']));
  assert.equal(gitOut(root, 'rev-parse', 'origin/main'), before);
  assert.ok(existsSync(path));
  assert.equal(existsSync(join(root, LOCK)), false);

  sweep({ ...cfg, baseBranch: 'origin/main' });
  assert.equal(existsSync(path), false);
  assert.equal(meta(taskFile(root, '001')).status, 'done');
});

test('with no network the sweep still finishes', () => {
  const it = withOrigin({ land: 'merge' });
  const path = tree(it.root, '001', 'ready');
  merge(it.root, 'crew/001-t');
  rmSync(it.origin, { recursive: true });
  assert.equal(sweep(it.cfg).code, 0);
  assert.equal(existsSync(path), false);
});

test('landing by pr, a merge into the local base alone finishes nothing; landing by merge, it does', () => {
  const { root, cfg } = withOrigin();
  const path = tree(root, '001', 'ready');
  merge(root, 'crew/001-t');
  sweep(cfg);
  assert.ok(existsSync(path));
  assert.equal(meta(taskFile(root, '001')).status, 'ready');
  sweep({ ...cfg, land: 'merge' });
  assert.equal(existsSync(path), false);
  assert.equal(meta(taskFile(root, '001')).status, 'done');
});

/** `gh` on PATH that answers with this, or fails when it is null. */
const withGh = (answer, fn) => {
  const bin = join(sandbox(), 'bin');
  mkdirSync(bin);
  const script = answer ? `echo '${JSON.stringify(answer)}'` : 'exit 1';
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  const { PATH } = process.env;
  process.env.PATH = `${bin}:${PATH}`;
  try {
    return fn();
  } finally {
    process.env.PATH = PATH;
  }
};

test('a renamed branch, squash-merged on origin with later commits on its lines, is closed off end to end', () => {
  const it = withOrigin();
  const { root, cfg } = it;
  const path = tree(root, '001', 'ready');
  const file = taskFile(root, '001');
  git(root, 'branch', '-m', 'crew/001-t', 'fix/x');
  setField(file, 'branch', 'fix/x');
  setField(file, 'url', 'https://github.com/o/r/pull/7');
  const head = gitOut(path, 'rev-parse', 'HEAD');
  squashOnOrigin(it, 'fix/x');
  commit(it.other, '001.txt', 'changed again\n');
  git(it.other, 'push', '-q', 'origin', 'HEAD:main');

  const merged = { state: 'MERGED', baseRefName: 'main', headRefOid: head };
  const other = gitOut(it.other, 'rev-parse', 'HEAD~2');
  for (const answer of [
    null,
    { ...merged, state: 'OPEN' },
    { ...merged, state: 'CLOSED' },
    { ...merged, baseRefName: 'release' },
    { ...merged, headRefOid: other },
    { ...merged, headRefOid: 'b'.repeat(40) },
  ]) {
    withGh(answer, () => sweep(cfg));
    assert.ok(existsSync(path), JSON.stringify(answer));
    assert.equal(meta(file).status, 'ready', JSON.stringify(answer));
  }

  withGh(merged, () => sweep(cfg));
  assert.equal(meta(file).status, 'done');
  assert.equal(existsSync(path), false);
  assert.deepEqual(branchList(root), ['main']);
  assert.ok(existsSync(file), 'not filed yet');

  setField(file, 'doneAt', new Date(Date.now() - 8 * 86_400_000).toISOString());
  sweep(cfg);
  assert.equal(existsSync(file), false);
  assert.ok(existsSync(join(root, '.claude', 'tasks', 'done', '001-t.md')));
});

test('a done task whose pull request cannot be asked about keeps its status and its worktree', () => {
  const { root, cfg } = withOrigin();
  const path = tree(root, '001', 'done');
  setField(taskFile(root, '001'), 'url', 'https://github.com/o/r/pull/7');
  withGh(null, () => sweep(cfg));
  assert.equal(meta(taskFile(root, '001')).status, 'done');
  assert.ok(existsSync(path));
  withGh({ state: 'OPEN' }, () => sweep(cfg));
  assert.equal(meta(taskFile(root, '001')).status, 'ready');
  assert.ok(existsSync(path));
});

test('a task whose branch was deleted after merging still settles, by its stamp', () => {
  const { root, cfg } = bare({ archiveAfterDays: 7 });
  const path = tree(root, '001', 'ready');
  merge(root, 'crew/001-t');
  git(path, 'switch', '-q', '--detach');
  git(root, 'branch', '-D', 'crew/001-t');
  sweep(cfg);
  assert.equal(meta(taskFile(root, '001')).status, 'done');
  assert.equal(existsSync(path), false);
});

test('a detached worktree with commits of its own is kept, though its task has landed', () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'ready');
  merge(root, 'crew/001-t');
  git(path, 'switch', '-q', '--detach');
  commit(path, 'more.txt');
  sweep(cfg);
  assert.ok(existsSync(path));
  assert.ok(branchList(root).includes('crew/001-t'));
});

test('a branch two tasks share stays until both are done', () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'ready');
  merge(root, 'crew/001-t');
  const second = spec('002', 't', 'building').replace('crew/002-t', 'crew/001-t');
  writeTask(root, '002-t.md', second);
  sweep(cfg);
  assert.ok(existsSync(path));
  assert.ok(branchList(root).includes('crew/001-t'));
  assert.equal(meta(taskFile(root, '002')).status, 'building');
});

test('done goes back to ready while its branch is not merged, and stays done with no branch', () => {
  const { root, cfg } = bare();
  const path = tree(root, '001', 'done');
  setField(taskFile(root, '001'), 'doneAt', '2026-01-01');
  writeTask(root, '002-t.md', spec('002', 't', 'done'));
  sweep({ ...cfg, archiveAfterDays: 7 });
  assert.equal(meta(taskFile(root, '001')).status, 'ready');
  assert.equal(meta(taskFile(root, '001')).doneAt, undefined);
  assert.equal(meta(taskFile(root, '002')).status, 'done');
  assert.ok(existsSync(path));
});

test('an old-way copy that says done but is not merged is put back to ready in the copy that is read', () => {
  const { root, cfg } = bare();
  const path = workerCopy(root, '001', 'approved', 'done');
  sweep(cfg);
  assert.equal(meta(join(path, '.claude', 'tasks', '001-t.md')).status, 'ready');
  assert.equal(readLiveTasks(cfg)[0].meta.status, 'ready');
  assert.ok(existsSync(path));

  merge(root, 'crew/001-t');
  sweep({ ...cfg, archiveAfterDays: 7 });
  assert.equal(existsSync(path), false);
  assert.match(mainTask(root, '001'), /status: done[\s\S]*doneAt: 20[\s\S]*PASS/);
});

test("a branch renamed in main's file only is the one an old-way copy is judged by, and is kept", () => {
  const { root, cfg } = bare({ archiveAfterDays: 7 });
  const path = workerCopy(root, '001', 'approved', 'ready');
  merge(root, 'crew/001-t');
  git(root, 'branch', '-m', 'crew/001-t', 'fix/x');
  setField(taskFile(root, '001'), 'branch', 'fix/x');
  commit(path, 'follow-up.txt');
  sweep(cfg);
  assert.equal(readLiveTasks(cfg)[0].meta.status, 'ready');
  assert.ok(existsSync(path));

  git(path, 'reset', '-q', '--hard', 'HEAD~1');
  sweep(cfg);
  assert.equal(existsSync(path), false);
  assert.deepEqual(branchList(root), ['main']);
  assert.match(mainTask(root, '001'), /status: done[\s\S]*branch: fix\/x[\s\S]*PASS/);
});

test('a task is not filed while its worktree still has the copy with its stamp and notes', () => {
  const { root, cfg } = bare();
  const path = workerCopy(root, '001', 'approved', 'ready');
  merge(root, 'crew/001-t');
  writeFileSync(join(path, 'draft.txt'), 'x\n');
  sweep(cfg);
  assert.equal(readLiveTasks(cfg)[0].meta.status, 'done');
  assert.ok(existsSync(taskFile(root, '001')), 'still on the board');

  rmSync(join(path, 'draft.txt'));
  sweep(cfg);
  assert.equal(existsSync(path), false);
  const filed = join(root, '.claude', 'tasks', 'done', '001-t.md');
  assert.match(readFileSync(filed, 'utf8'), /status: done[\s\S]*gate: pass[\s\S]*PASS/);
});

test('the command tidy prints for a merged task it cannot prove works, an old-way copy included', () => {
  const { root, cfg } = bare({ archiveAfterDays: 7 });
  const path = workerCopy(root, '001', 'approved', 'ready');
  clearField(join(path, '.claude', 'tasks', '001-t.md'), 'gate');
  merge(root, 'crew/001-t');
  writeFileSync(
    join(root, '.claude', 'crew.config.json'),
    JSON.stringify({ project: cfg.project, verify: 'true' }),
  );
  const { out: said } = quiet(() => run(cfg));
  const [, args] = said.join('\n').match(/crew (task 001 set status done)/);
  execFileSync('node', [CLI, ...args.split(' ')], { cwd: root, stdio: 'ignore' });
  assert.equal(readLiveTasks(cfg)[0].meta.status, 'done');
  sweep(cfg);
  assert.ok(existsSync(path), 'done by hand is still no proof for removing it');
});

const LOCK = join(WORK_DIR, 'tidy.lock');

test('two sweeps at once: one runs, the other leaves quietly, and a stale lock is taken over', async () => {
  const { root, cfg } = bare({ archiveAfterDays: 7 });
  const path = tree(root, '001', 'ready');
  merge(root, 'crew/001-t');
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  writeFileSync(join(root, LOCK), '1\n');
  assert.equal(sweep(cfg).code, 0);
  assert.ok(existsSync(path), 'the lock is held');

  const old = new Date(Date.now() - 11 * 60_000);
  utimesSync(join(root, LOCK), old, old);
  writeFileSync(
    join(root, '.claude', 'crew.config.json'),
    JSON.stringify({ project: cfg.project, verify: 'true' }),
  );
  const start = () =>
    new Promise((resolve) => {
      spawn('node', [CLI, 'tidy', '--worktrees'], { cwd: root, stdio: 'ignore' }).on(
        'exit',
        resolve,
      );
    });
  assert.deepEqual(await Promise.all([start(), start()]), [0, 0]);
  assert.equal(existsSync(path), false);
  assert.equal(existsSync(join(root, LOCK)), false);
  assert.equal(logged(cfg).filter((e) => e.worktree === path).length, 1);
});

const days = (n) => new Date(Date.now() - n * 86_400_000);

test('a done task is filed after archiveAfterDays and not before; with no date, by its file', () => {
  const { root, cfg } = bare({ archiveAfterDays: 3 });
  for (const id of ['001', '002', '003', '004'])
    writeTask(root, `${id}-t.md`, spec(id, 't', 'done'));
  setField(taskFile(root, '001'), 'doneAt', days(2).toISOString());
  setField(taskFile(root, '002'), 'doneAt', days(4).toISOString());
  utimesSync(taskFile(root, '003'), days(4), days(4));
  sweep(cfg);
  const there = (id) => existsSync(taskFile(root, id));
  assert.deepEqual(['001', '002', '003', '004'].map(there), [true, false, false, true]);
  sweep({ ...cfg, archiveAfterDays: null });
  assert.ok(there('004'), 'a setting that is not a number files nothing');
  sweep({ ...cfg, archiveAfterDays: 0 });
  assert.equal(there('004'), false);
});

test('filing never replaces a task already filed under that name', () => {
  const { root, cfg } = bare();
  const filed = join(root, '.claude', 'tasks', 'done', '001-t.md');
  mkdirSync(join(root, '.claude', 'tasks', 'done'));
  writeFileSync(filed, 'the first one\n');
  writeTask(root, '001-t.md', spec('001', 't', 'done'));
  quiet(() => run(cfg));
  assert.equal(readFileSync(filed, 'utf8'), 'the first one\n');
  assert.ok(existsSync(taskFile(root, '001')));
});

test('a checkout holding crew tasks is never offered for removal, nor removed', () => {
  const { root, cfg } = bare();
  const stray = tree(root, '009', null);
  merge(root, 'crew/009-t');
  mkdirSync(join(stray, '.claude', 'tasks'), { recursive: true });
  writeTask(stray, '050-t.md', spec('050', 't', 'draft'));
  const own = tree(root, '001', 'ready');
  merge(root, 'crew/001-t');
  mkdirSync(join(own, '.claude', 'tasks'), { recursive: true });
  writeTask(own, '051-t.md', spec('051', 't', 'draft'));

  const { out: said } = quiet(() => run(cfg));
  assert.ok(!said.some((l) => l.includes('git worktree remove')), said.join('\n'));
  assert.ok(existsSync(stray));
  assert.ok(existsSync(own));
});

test('with land: branch a merge into the local base finishes the task', () => {
  const { root, cfg } = withOrigin({ land: 'branch' });
  const path = tree(root, '001', 'ready');
  merge(root, 'crew/001-t');
  sweep(cfg);
  assert.equal(existsSync(path), false);
  assert.equal(meta(taskFile(root, '001')).status, 'done');
});
