// A task has one file, in the main checkout, whichever worktree a command runs in.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { contractChanges } from '../src/commands/gate.js';
import { taskForBranch } from '../src/lib/roles.js';
import { mainRoot } from '../src/lib/worktrees.js';
import { CARD, config, sandbox, writeTask } from './helpers.js';

const CLI = new URL('../src/cli.js', import.meta.url).pathname;
const env = { ...process.env, CREW_TASK: '' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const crew = (cwd, args, input = '') =>
  spawnSync('node', [CLI, ...args], { cwd, encoding: 'utf8', input, env });
const read = (path) => readFileSync(path, 'utf8');
const NAME = '007-thing.md';
const TASK = `.claude/tasks/${NAME}`;

const spec = ({ id = '007', status = 'approved', branch = 'crew/007-thing' } = {}) => `---
id: ${id}
slug: thing
status: ${status}
branch: ${branch}
files:
  - a.txt
---

# A thing

${CARD}
## Definition of done
- [ ] a.txt says two

## Review rounds
`;

/** A repository with .claude/ ignored, as crew init leaves it, and an approved task. */
const repo = (options) => {
  const root = sandbox();
  writeFileSync(join(root, '.gitignore'), '.claude/\n');
  writeFileSync(join(root, 'a.txt'), 'one\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@t');
  git(root, 'config', 'user.name', 't');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  const project = root.split('/').pop();
  writeFileSync(
    join(root, '.claude', 'crew.config.json'),
    JSON.stringify({ project, verify: 'true' }),
  );
  mkdirSync(join(root, '.claude', 'crew'));
  writeFileSync(join(root, '.claude', 'crew', 'project.md'), '# Brief\n');
  const file = writeTask(root, NAME, spec(options));
  return { root, file, tree: `${root}-007`, approved: join(root, '.claude/crew/approved/007.md') };
};

const ok = (result) => assert.equal(result.status, 0, result.stderr + result.stdout);

/** The same, handed to a worker who has committed the change. */
const dispatched = (options) => {
  const it = repo(options);
  ok(crew(it.root, ['dispatch', '7']));
  writeFileSync(join(it.tree, 'a.txt'), 'two\n');
  git(it.tree, 'commit', '-qam', 'two');
  return it;
};

/** Handed over before tasks had one file: the worktree has its own copy, and nothing kept the approval. */
const oldWay = (status = 'building') => {
  const it = repo();
  git(it.root, 'worktree', 'add', '-q', '-b', 'crew/007-thing', it.tree);
  writeFileSync(join(it.tree, 'a.txt'), 'two\n');
  git(it.tree, 'commit', '-qam', 'two');
  mkdirSync(join(it.tree, '.claude', 'tasks'), { recursive: true });
  writeFileSync(
    join(it.tree, '.claude', 'crew.config.json'),
    read(join(it.root, '.claude', 'crew.config.json')),
  );
  return { ...it, copy: writeTask(it.tree, NAME, spec({ status })) };
};

test("a worker's commands change the main checkout's file and leave its worktree clean", () => {
  const { root, file, tree } = dispatched();
  assert.match(read(file), /status: building/);

  const note = JSON.stringify({ section: 'Review rounds', append: 'Round 1: PASS' });
  ok(crew(tree, ['task', '007', 'edit'], note));
  assert.match(read(file), /- Round 1: PASS/);

  for (const arg of [TASK, NAME, '7', file]) ok(crew(tree, ['gate', arg]));
  assert.match(read(file), /gate: pass/);
  ok(crew(tree, ['review', TASK]));
  assert.match(read(file), /rounds: 1/);
  assert.match(read(file), /status: review/);
  ok(crew(tree, ['task', '007', 'set', 'model', 'opus']));
  assert.match(read(file), /model: opus/);
  ok(crew(root, ['gate', '--check', TASK]));

  ok(crew(tree, ['task', '007', 'block', 'worker', 'needs b.txt']));
  assert.match(read(file), /status: blocked/);
  assert.match(read(join(root, '.claude/tasks/BOARD.md')), /worker: needs b\.txt/);
  assert.match(read(join(root, '.claude/crew/log.jsonl')), /"block"/);

  assert.equal(git(tree, 'status', '--porcelain'), '');
  assert.equal(existsSync(join(tree, '.claude', 'tasks')), false);
  assert.equal(existsSync(join(tree, '.claude', 'crew', 'log.jsonl')), false);

  ok(crew(root, ['task', '007', 'sendback']));
  assert.match(read(file), /status: approved/);
});

test('a task whose worker stopped is refused with the command that restarts it, which works', () => {
  const { root, tree } = dispatched();
  const refused = crew(root, ['dispatch', '7']);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /is building[\s\S]*crew task 007 set status approved/);
  ok(crew(root, ['task', '007', 'set', 'status', 'approved']));
  const again = JSON.parse(crew(root, ['dispatch', '7', '--json']).stdout);
  assert.deepEqual([again.ok, again.reused, again.worktree], [true, true, tree]);
});

test('the gate refuses a dirty tree in a worktree, however the task is named', () => {
  const { tree, file } = dispatched();
  writeFileSync(join(tree, 'a.txt'), 'three\n');
  for (const arg of [TASK, '7', file]) {
    const got = crew(tree, ['gate', arg]);
    assert.equal(got.status, 1, arg);
    assert.match(got.stderr, /work tree is dirty/);
  }
});

const hook = (tree, name, tool_name, tool_input) => {
  const out = crew(tree, ['hook', name], JSON.stringify({ cwd: tree, tool_name, tool_input }));
  return out.stdout ? JSON.parse(out.stdout).hookSpecificOutput.permissionDecision : null;
};

test('the scope hook and the worker rules hold in a worktree with no copy, on any branch name', () => {
  for (const branch of ['crew/007-thing', 'fix/label']) {
    const { tree } = dispatched({ branch });
    assert.equal(git(tree, 'branch', '--show-current'), branch);
    const write = (path) => hook(tree, 'scope', 'Write', { file_path: join(tree, path) });
    assert.equal(write('b.txt'), 'deny', branch);
    assert.equal(write('a.txt'), null, branch);
    assert.equal(hook(tree, 'role', 'Bash', { command: 'git push' }), 'deny', branch);
    assert.equal(hook(tree, 'role', 'Bash', { command: 'git status' }), null, branch);
  }
});

test('the scope is what was approved, not what the task file says now', () => {
  const { tree, file } = dispatched();
  writeFileSync(file, read(file).replace('  - a.txt', '  - a.txt\n  - b.txt'));
  assert.equal(hook(tree, 'scope', 'Write', { file_path: join(tree, 'b.txt') }), 'deny');
  writeFileSync(join(tree, 'b.txt'), 'new\n');
  const got = crew(tree, ['scope', TASK]);
  assert.equal(got.status, 1);
  assert.match(got.stdout, /OUT OF SCOPE[\s\S]*b\.txt/);
});

test('the gate fails on a changed contract, naming the part, until the person approves again', () => {
  const changes = [
    [/files:/, (text) => text.replace('  - a.txt', '  - a.txt\n  - b.txt')],
    [/red:/, (text) => text.replace('files:', 'red: none\nfiles:')],
    [/Definition of done/, (text) => text.replace('says two', 'says something')],
  ];
  for (const [part, change] of changes) {
    const { root, tree, file } = dispatched();
    writeFileSync(file, change(read(file)));
    const got = crew(tree, ['gate', TASK]);
    assert.equal(got.status, 1);
    assert.match(got.stderr, part);
    assert.match(got.stderr, /changed since it was approved/);
    assert.doesNotMatch(read(file), /gate: pass/);

    ok(crew(tree, ['task', '007', 'block', 'worker', 'the spec changed']));
    ok(crew(root, ['task', '007', 'approve']));
    ok(crew(tree, ['gate', TASK]));
  }
});

test('every line of the Definition of done counts, whatever its heading case or code blocks', () => {
  const approved = `## Definition of Done\n- [ ] one\n\`\`\`\n## not a heading\n\`\`\`\n- [ ] two\n\n## Next\nx\n`;
  const changes = (text) => contractChanges({ meta: {}, text }, { meta: {}, text: approved });
  assert.deepEqual(changes(approved.replace('[ ] one', '[x] one').replace('\nx\n', '\ny\n')), []);
  assert.deepEqual(changes(approved.replace('one', 'uno')), ['the Definition of done']);
  assert.deepEqual(changes(approved.replace('- [ ] two\n', '')), ['the Definition of done']);
});

test('ticking a Definition of done item is not a change to it', () => {
  const { tree, file } = dispatched();
  writeFileSync(file, read(file).replace('- [ ]', '- [x]'));
  ok(crew(tree, ['gate', TASK]));
});

test('a task file a worker makes in its worktree is ignored', () => {
  const { root, tree, file } = dispatched();
  mkdirSync(join(tree, '.claude', 'tasks'));
  const made = writeTask(tree, NAME, spec({ status: 'done' }).replace('a.txt', 'b.txt'));
  const before = read(made);
  ok(crew(tree, ['gate', TASK]));
  assert.match(read(file), /gate: pass/);
  assert.equal(read(made), before);
  assert.equal(JSON.parse(crew(root, ['board', '--json']).stdout).tasks[0].status, 'building');
  assert.equal(hook(tree, 'scope', 'Write', { file_path: join(tree, 'b.txt') }), 'deny');
});

test('a worktree with its own copy keeps using it to the end, and tidy brings it back', () => {
  const { root, tree, file, copy, approved } = oldWay();
  // Approving or dispatching from the main checkout must not switch it over midway.
  ok(crew(root, ['task', '007', 'approve']));
  const before = read(copy);
  const again = JSON.parse(crew(root, ['dispatch', '7', '--json']).stdout);
  assert.equal(again.reused, true);
  assert.ok(again.brief.includes(copy));
  assert.equal(read(copy), before);
  assert.equal(existsSync(approved), false);

  ok(crew(tree, ['gate', TASK]));
  ok(crew(tree, ['review', TASK]));
  assert.equal(crew(tree, ['task', '007', 'set', 'status', 'done']).status, 1, 'not merged yet');
  ok(crew(tree, ['task', '007', 'set', 'status', 'ready']));
  assert.match(read(copy), /status: ready/);
  assert.match(read(copy), /gate: pass/);
  assert.doesNotMatch(read(file), /gate: pass/);
  ok(crew(root, ['gate', '--check', TASK]));

  git(root, 'merge', '-q', '--no-ff', '-m', 'm', 'crew/007-thing');
  ok(crew(root, ['tidy']));
  assert.equal(existsSync(tree), false);
  assert.match(read(file), /status: done[\s\S]*gate: pass[\s\S]*doneAt: 20/);
});

test('an old copy keeps its say when its worktree is detached and the project has no name', () => {
  const { root, tree, copy, approved } = oldWay('done');
  writeFileSync(join(root, '.claude', 'crew.config.json'), JSON.stringify({ verify: 'true' }));
  git(tree, 'switch', '-q', '--detach');
  ok(crew(root, ['task', '007', 'approve']));
  assert.equal(existsSync(approved), false);
  assert.match(read(copy), /status: done/);
  assert.equal(JSON.parse(crew(root, ['board', '--json']).stdout).tasks[0].status, 'done');
});

test('tidy never copies a worktree file over a task with one file', () => {
  const { root, tree, file } = dispatched();
  mkdirSync(join(tree, '.claude', 'tasks'));
  writeTask(tree, NAME, `${spec({ status: 'done' })}\nSTRAY\n`);
  ok(crew(tree, ['gate', '7']));
  ok(crew(root, ['task', '007', 'set', 'status', 'ready']));
  git(root, 'merge', '-q', '--no-ff', '-m', 'm', 'crew/007-thing');
  ok(crew(root, ['tidy']));
  assert.equal(existsSync(tree), false);
  assert.match(read(file), /status: done/);
  assert.doesNotMatch(read(file), /STRAY/);
});

test('approving a group keeps what each of its tasks said', () => {
  const { root, file, approved } = repo({ status: 'draft' });
  writeFileSync(file, read(file).replace('files:', 'work: smm\nfiles:'));
  mkdirSync(join(root, '.claude', 'crew', 'work'));
  writeFileSync(
    join(root, '.claude', 'crew', 'work', 'smm.json'),
    JSON.stringify({
      brief: { shape: 'new', direction: 'x', rejected: ['none considered'] },
      challenge: { verdict: 'HOLDS' },
    }),
  );
  ok(crew(root, ['work', 'smm', 'approve']));
  assert.match(read(file), /status: approved/);
  assert.equal(read(approved), read(file));
});

test('of several tasks on one branch, the one being built is the one its hooks follow', () => {
  const { root } = repo({ status: 'done', branch: 'fix/shared' });
  const cfg = config(root);
  const add = (id, status) =>
    writeTask(root, `${id}-thing.md`, spec({ id, status, branch: 'fix/shared' }));
  const review = add('008', 'review');
  assert.equal(taskForBranch(cfg, 'fix/shared'), review);
  add('006', 'approved');
  assert.equal(taskForBranch(cfg, 'fix/shared'), review, 'its review fixes are still its own');
  const building = add('009', 'building');
  assert.equal(taskForBranch(cfg, 'fix/shared'), building);
  assert.equal(taskForBranch(cfg, 'fix/other'), null);
});

test("a submodule's worktree finds the task in the submodule, for the gate and the hooks", () => {
  const { root: source } = repo();
  const parent = sandbox();
  git(parent, 'init', '-q', '-b', 'main');
  git(parent, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source, 'sub');
  const root = join(parent, 'sub');
  git(root, 'config', 'user.email', 't@t');
  git(root, 'config', 'user.name', 't');
  mkdirSync(join(root, '.claude', 'tasks'), { recursive: true });
  writeFileSync(join(root, '.claude', 'crew.config.json'), '{"project":"sub","verify":"true"}');
  const file = writeTask(root, NAME, spec());
  ok(crew(root, ['dispatch', '7']));
  const tree = join(parent, 'sub-007');
  assert.equal(mainRoot(config(tree)), root);

  writeFileSync(join(tree, 'a.txt'), 'two\n');
  assert.match(crew(tree, ['gate', file]).stderr, /work tree is dirty/);
  assert.equal(hook(tree, 'scope', 'Write', { file_path: join(tree, 'b.txt') }), 'deny');
  assert.equal(hook(tree, 'role', 'Bash', { command: 'git push' }), 'deny');
  git(tree, 'commit', '-qam', 'two');
  ok(crew(tree, ['gate', file]));
  assert.match(read(file), /gate: pass/);
});

test('a task file outside the checkout is not a task, so it cannot pass a dirty tree', () => {
  const { tree } = dispatched();
  const { file: elsewhere } = repo();
  writeFileSync(join(tree, 'a.txt'), 'three\n');
  const got = crew(tree, ['gate', elsewhere]);
  assert.equal(got.status, 2);
  assert.match(got.stderr, /no task/);
});

test('worktrees of a bare clone share the files of the one on the base branch', () => {
  const { root } = repo();
  git(root, 'clone', '-q', '--bare', root, `${root}.git`);
  git(`${root}.git`, 'worktree', 'add', '-q', '-b', 'x', `${root}-x`);
  assert.equal(mainRoot(config(`${root}-x`)), `${root}-x`);
  git(`${root}.git`, 'worktree', 'add', '-q', `${root}-main`, 'main');
  assert.equal(mainRoot(config(`${root}-x`)), `${root}-main`);
});

/**
 * A project whose home is a linked worktree on `next`, beside git's main
 * checkout; `both` gives that one tasks of its own, 007 among them.
 */
const linked = ({ both = false, branch } = {}) => {
  const gitMain = sandbox();
  writeFileSync(join(gitMain, '.gitignore'), '.claude/\n');
  writeFileSync(join(gitMain, 'a.txt'), 'one\n');
  git(gitMain, 'init', '-q', '-b', 'other');
  git(gitMain, 'config', 'user.email', 't@t');
  git(gitMain, 'config', 'user.name', 't');
  git(gitMain, 'add', '-A');
  git(gitMain, 'commit', '-qm', 'base');
  const project = gitMain.split('/').pop();
  const home = `${gitMain}-next`;
  git(gitMain, 'worktree', 'add', '-q', '-b', 'next', home);
  const settings = JSON.stringify({ project, verify: 'true', baseBranch: 'next' });
  const setUp = (root) => {
    mkdirSync(join(root, '.claude', 'tasks'), { recursive: true });
    writeFileSync(join(root, '.claude', 'crew.config.json'), settings);
  };
  setUp(home);
  if (both) {
    setUp(gitMain);
    writeTask(gitMain, NAME, spec({ status: 'draft' }).replace('A thing', 'Not this one'));
    writeTask(gitMain, '009-thing.md', spec({ id: '009', branch: 'crew/009-thing' }));
  }
  const file = writeTask(home, NAME, spec({ status: 'draft', branch }));
  writeTask(home, '008-thing.md', spec({ id: '008', status: 'blocked', branch: 'crew/008-thing' }));
  return { gitMain, home, file, setUp, tree: `${gitMain}-007` };
};

const everyFile = (root) => {
  const list = execFileSync('find', [join(root, '.claude'), '-type', 'f'], { encoding: 'utf8' });
  return list
    .trim()
    .split('\n')
    .filter(Boolean)
    .sort()
    .map((path) => [path, read(path)]);
};

test("a home that is a linked worktree keeps its tasks there, whatever git's main checkout holds", () => {
  for (const both of [false, true]) {
    for (const branch of ['crew/007-thing', 'fix/label']) {
      const { gitMain, home, file, tree } = linked({ both, branch });
      const before = everyFile(gitMain);

      assert.match(crew(home, ['digest']).stdout, /008/);
      ok(crew(home, ['task', '007', 'approve']));
      assert.ok(existsSync(join(home, '.claude/crew/approved/007.md')));
      ok(crew(home, ['dispatch', '7']));
      assert.equal(mainRoot(config(tree)), home);
      assert.equal(existsSync(join(tree, '.claude/tasks')), false);
      assert.equal(git(tree, 'status', '--porcelain', '-uall'), '');

      assert.match(crew(tree, ['digest']).stdout, /008/);
      ok(crew(tree, ['task', '007', 'set', 'model', 'opus']));
      assert.match(
        read(file),
        /status: building[\s\S]*model: opus|model: opus[\s\S]*status: building/,
      );
      assert.equal(hook(tree, 'scope', 'Write', { file_path: join(tree, 'b.txt') }), 'deny');
      assert.equal(hook(tree, 'role', 'Bash', { command: 'git push' }), 'deny');
      writeFileSync(join(tree, 'a.txt'), 'two\n');
      assert.match(crew(tree, ['gate', '7']).stderr, /work tree is dirty/);
      git(tree, 'commit', '-qam', 'two');
      ok(crew(tree, ['gate', '7']));
      assert.match(read(file), /gate: pass/);
      ok(crew(home, ['gate', '--check', '7']));

      assert.deepEqual(everyFile(gitMain), before, "git's main checkout is never written");
    }
  }
});

test('a worktree handed over the old way from a linked home finds that home', () => {
  for (const both of [false, true]) {
    const { gitMain, home, file, setUp, tree } = linked({ both });
    git(home, 'worktree', 'add', '-q', '-b', 'crew/007-thing', tree, 'next');
    setUp(tree);
    const copy = writeTask(tree, NAME, spec({ status: 'building' }));
    assert.equal(
      mainRoot(config(tree, { project: gitMain.split('/').pop(), baseBranch: 'next' })),
      home,
    );
    writeFileSync(join(tree, 'a.txt'), 'two\n');
    git(tree, 'commit', '-qam', 'two');
    ok(crew(tree, ['gate', '7']));
    assert.match(read(copy), /gate: pass/);
    assert.match(read(file), /status: draft/);
    assert.equal(
      JSON.parse(crew(home, ['board', '--json']).stdout).tasks[0].status,
      'building',
      'the home shows the copy',
    );
    assert.equal(hook(tree, 'scope', 'Write', { file_path: join(tree, 'b.txt') }), 'deny');
    ok(crew(tree, ['task', '008', 'set', 'model', 'opus']));
    assert.match(read(join(home, '.claude/tasks/008-thing.md')), /model: opus/);
  }
});

test("where both checkouts have tasks, git's main one keeps to its own", () => {
  const { gitMain, home, file } = linked({ both: true });
  const before = everyFile(home);
  ok(crew(gitMain, ['task', '007', 'approve']));
  assert.match(read(join(gitMain, TASK)), /status: approved/);
  assert.match(crew(gitMain, ['board', '--json']).stdout, /009/);
  assert.match(read(file), /status: draft/);
  assert.deepEqual(everyFile(home), before);
});

test("a linked home on a task's branch is still the home, the person's to push from, and never tidied away", () => {
  const { home, file, gitMain } = linked();
  git(home, 'switch', '-qc', 'fix/label');
  writeFileSync(file, spec({ status: 'done', branch: 'fix/label' }));
  assert.equal(mainRoot(config(home)), home);
  assert.equal(hook(home, 'role', 'Bash', { command: 'git push' }), null);
  assert.equal(hook(home, 'scope', 'Write', { file_path: join(home, 'b.txt') }), null);
  const tidied = crew(home, ['tidy']);
  ok(tidied);
  assert.ok(existsSync(home));
  assert.doesNotMatch(tidied.stdout, /worktree remove/);
  assert.equal(git(gitMain, 'branch', '--list', 'fix/label').length > 0, true);
});

test("a linked home with no tasks yet gets the first one, not git's main checkout", () => {
  const { gitMain, home } = linked();
  rmSync(join(home, '.claude', 'tasks'), { recursive: true });
  ok(crew(home, ['task', 'new', 'first']));
  assert.ok(existsSync(join(home, '.claude/tasks/001-first.md')));
  assert.equal(existsSync(join(gitMain, '.claude')), true, 'sandbox makes it');
  assert.deepEqual(readdirSync(join(gitMain, '.claude/tasks')), []);
});

test('a linked home whose tasks are all filed as done, or that has none yet, is still the home', () => {
  for (const done of [true, false]) {
    const { gitMain, home, file } = linked({ both: true });
    const before = everyFile(gitMain);
    rmSync(join(home, '.claude/tasks/008-thing.md'));
    if (done) {
      mkdirSync(join(home, '.claude/tasks/done'));
      writeFileSync(join(home, '.claude/tasks/done', NAME), read(file));
    }
    rmSync(file);
    ok(crew(home, ['task', 'new', 'next-one']));
    assert.ok(existsSync(join(home, `.claude/tasks/${done ? '008' : '001'}-next-one.md`)));
    ok(crew(home, ['park', 'a', 'thought']));
    assert.ok(existsSync(join(home, '.claude/crew/parked.json')));
    assert.deepEqual(everyFile(gitMain), before);
  }
});

test("git's main checkout on a task branch, its tasks all tracked, is not a worker's worktree", () => {
  const { root, file } = repo();
  git(root, 'add', '-f', TASK);
  git(root, 'commit', '-qm', 'tracked');
  git(root, 'worktree', 'add', '-q', '--detach', `${root}-preview`);
  git(root, 'switch', '-qc', 'crew/007-thing');
  assert.equal(mainRoot(config(root)), root);
  assert.equal(hook(root, 'role', 'Bash', { command: 'git push' }), null);
  ok(crew(root, ['task', '007', 'set', 'model', 'opus']));
  assert.match(read(file), /model: opus/);
});

test("dispatch refuses a branch git's main checkout has out, and leaves no pointer there", () => {
  const { gitMain, home, file } = linked({ both: true });
  git(gitMain, 'switch', '-qc', 'crew/007-thing');
  writeFileSync(file, spec());
  const refused = crew(home, ['dispatch', '7']);
  assert.equal(refused.status, 1);
  assert.ok(refused.stderr.includes(`is checked out in ${gitMain}`), refused.stderr);
  assert.match(read(file), /status: approved/);
  assert.equal(existsSync(join(gitMain, '.git', 'crew-home')), false);
  assert.equal(mainRoot(config(gitMain)), gitMain);
});

test("a linked home with one task, on its branch, is the home though git's main has another task of that name", () => {
  const { gitMain, home, file } = linked({ both: true, branch: 'fix/label' });
  rmSync(join(home, '.claude/tasks/008-thing.md'));
  git(home, 'switch', '-qc', 'fix/label');
  const before = everyFile(gitMain);
  ok(crew(home, ['task', '007', 'approve']));
  assert.match(read(file), /status: approved/);
  assert.deepEqual(everyFile(gitMain), before);
});

test('works show in digest, front, ask and changes when run from a task worktree', () => {
  const { root, file, tree } = repo();
  writeFileSync(file, read(file).replace('files:', 'work: smm\nfiles:'));
  mkdirSync(join(root, '.claude', 'crew', 'work'));
  writeFileSync(
    join(root, '.claude', 'crew', 'work', 'smm.json'),
    JSON.stringify({ title: 'SMM labels', stage: 'build' }),
  );
  ok(crew(root, ['dispatch', '7']));
  for (const args of [
    ['digest'],
    ['digest', 'smm'],
    ['front', '--json'],
    ['ask', 'where are we with smm', '--no-agent'],
    ['changes', 'smm'],
    ['board', '--json'],
  ]) {
    const got = crew(tree, args);
    ok(got);
    assert.match(got.stdout, /SMM labels/, args.join(' '));
  }
});

test('the sweep starts in a home that is a linked worktree', async () => {
  const { home, file, tree } = linked();
  ok(crew(home, ['task', '007', 'approve']));
  ok(crew(home, ['dispatch', '7']));
  writeFileSync(join(tree, 'a.txt'), 'two\n');
  git(tree, 'commit', '-qam', 'two');
  ok(crew(tree, ['gate', '7']));
  ok(crew(tree, ['task', '7', 'set', 'status', 'ready']));
  git(home, 'merge', '-q', '--ff-only', 'crew/007-thing');
  ok(crew(home, ['hook', 'session'], JSON.stringify({ session_id: 'a', source: 'startup' })));
  for (let i = 0; i < 100 && existsSync(tree); i++)
    // oxlint-disable-next-line no-await-in-loop -- polling a detached process
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(existsSync(tree), false);
  assert.match(read(file), /status: done/);
  assert.ok(existsSync(home));
});
