import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dispatch } from '../src/commands/dispatch.js';
import { findTask } from '../src/lib/handover.js';
import { config, sandbox, task, writeTask } from './helpers.js';

const CLI = new URL('../src/cli.js', import.meta.url).pathname;
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const statusOf = (path) => /^status: (.+)$/m.exec(readFileSync(path, 'utf8'))[1];

// A repository on main with task 007 committed, and the crew config and brief
// left untracked, as .claude/ is in a real repository.
const fixture = ({ status = 'approved' } = {}) => {
  const root = sandbox();
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'config', 'user.email', 't@t');
  sh(root, 'config', 'user.name', 't');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'a.ts'), 'one\n');
  writeTask(root, '007-thing.md', task({ status, extra: 'model: opus\n' }));
  sh(root, 'add', '-A');
  sh(root, 'commit', '-qm', 'base');
  writeFileSync(
    join(root, '.claude', 'crew.config.json'),
    JSON.stringify({ project: 'p', verify: 'true', worktreeDir: '.' }),
  );
  mkdirSync(join(root, '.claude', 'crew'));
  writeFileSync(join(root, '.claude', 'crew', 'project.md'), '# Project brief\n');
  const cfg = config(root, { worktreeDir: '.', project: 'p' });
  return { root, cfg, file: join(root, '.claude', 'tasks', '007-thing.md') };
};

const withWork = (text) => text.replace('files:', 'work: smm\nfiles:');

const crew = (cwd, ...args) => spawnSync('node', [CLI, ...args], { cwd, encoding: 'utf8' });

test('a task is found by its id, padded or not, and by its path', () => {
  const { cfg } = fixture();
  assert.equal(findTask(cfg, '7').id, '007');
  assert.equal(findTask(cfg, '007').id, '007');
  assert.equal(findTask(cfg, '.claude/tasks/007-thing.md').id, '007');
  assert.equal(findTask(cfg, '8'), null);
});

test('crew dispatch --json cuts the worktree and prints a card that ends in the brief', () => {
  const { root, file } = fixture();
  const out = crew(root, 'dispatch', '7', '--json');
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);

  const tree = join(root, 'p-007');
  assert.equal(result.worktree, tree);
  assert.equal(sh(tree, 'rev-parse', '--abbrev-ref', 'HEAD'), 'crew/007-thing');
  assert.equal(sh(tree, 'rev-parse', 'HEAD'), sh(root, 'rev-parse', 'main'));
  assert.equal(result.model, 'opus');
  assert.match(result.card.title, /^Task 007: A thing$/);
  assert.ok(result.card.prompt.includes(`path: ${JSON.stringify(tree)}`));
  assert.match(result.card.prompt, /set_session_model.*/);
  assert.ok(result.card.prompt.includes('`opus`'));
  assert.ok(result.card.prompt.endsWith(result.brief));
  assert.ok(result.brief.includes(`crew-worker skill for task ${file}.`));

  assert.ok(existsSync(join(tree, '.claude', 'crew.config.json')));
  assert.equal(
    readFileSync(join(tree, '.claude', 'crew', 'project.md'), 'utf8'),
    '# Project brief\n',
  );
  assert.equal(statusOf(file), 'building');
  assert.match(
    readFileSync(join(root, '.claude', 'crew', 'approved', '007.md'), 'utf8'),
    /status: approved/,
  );
  assert.match(readFileSync(join(root, '.claude', 'crew', 'log.jsonl'), 'utf8'), /"dispatch"/);

  const board = JSON.parse(crew(root, 'board', '--json').stdout);
  assert.equal(board.tasks[0].status, 'building');
});

test('neither the task nor its work file is copied into the worktree', () => {
  const { root, cfg } = fixture();
  writeTask(
    root,
    '008-other.md',
    withWork(task({ status: 'approved', files: ['src/b.ts'] }))
      .replace('id: 007', 'id: 008')
      .replace('crew/007-thing', 'crew/008-other'),
  );
  mkdirSync(join(root, '.claude', 'crew', 'work'));
  writeFileSync(join(root, '.claude', 'crew', 'work', 'smm.json'), '{"title":"SMM"}');
  const result = dispatch(cfg, findTask(cfg, '8'));
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.copied, ['.claude/crew.config.json', '.claude/crew/project.md']);
  assert.equal(existsSync(join(result.worktree, '.claude', 'tasks', '008-other.md')), false);
  assert.equal(existsSync(join(result.worktree, '.claude', 'crew', 'work')), false);
  assert.equal(statusOf(join(root, '.claude', 'tasks', '008-other.md')), 'building');
});

test('a draft is refused and nothing is created', () => {
  const { root, file } = fixture({ status: 'draft' });
  const out = crew(root, 'dispatch', '7', '--json');
  assert.notEqual(out.status, 0);
  assert.match(JSON.parse(out.stdout).reason, /not approved/);
  assert.equal(existsSync(join(root, 'p-007')), false);
  assert.equal(sh(root, 'branch', '--list', 'crew/007-thing'), '');
  assert.equal(statusOf(file), 'draft');
});

test('an unmerged branch touching the same files is reported, not refused', () => {
  const { root } = fixture();
  sh(root, 'switch', '-qc', 'other');
  writeFileSync(join(root, 'src', 'a.ts'), 'two\n');
  sh(root, 'commit', '-qam', 'feat: two');
  sh(root, 'switch', '-q', 'main');

  // --force is a no-op kept for old commands, in either order.
  const out = crew(root, 'dispatch', '7', '--json', '--force');
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.collisions.map((hit) => [hit.branch, hit.path]),
    [['other', 'src/a.ts']],
  );
  assert.equal(existsSync(join(root, 'p-007')), true);
});

test("the gate stamps main's file though the worktree has a tracked copy, but not over uncommitted code", () => {
  const { root, file } = fixture();
  writeFileSync(join(root, '.git', 'info', 'exclude'), '.claude/crew*\n');
  assert.equal(crew(root, 'dispatch', '7', '--json').status, 0);
  const tree = join(root, 'p-007');
  writeFileSync(join(tree, 'src', 'a.ts'), 'two\n');
  sh(tree, 'commit', '-qm', 'feat: two', 'src/a.ts');
  const taskFile = '.claude/tasks/007-thing.md';
  const passed = crew(tree, 'gate', taskFile);
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(readFileSync(file, 'utf8'), /gate: pass/);
  assert.equal(sh(tree, 'status', '--porcelain'), '', 'the tracked copy is untouched');

  writeFileSync(join(tree, 'src', 'a.ts'), 'three\n');
  assert.match(crew(tree, 'gate', taskFile).stderr, /work tree is dirty/);
});

test('a reviewer question raised in a worktree reaches the main work file and holds the tasks it names', () => {
  const { root, cfg } = fixture();
  writeFileSync(
    join(root, '.claude', 'tasks', '007-thing.md'),
    withWork(task({ status: 'approved' })),
  );
  writeTask(
    root,
    '008-other.md',
    withWork(task({ status: 'approved', files: ['src/b.ts'] }))
      .replace('id: 007', 'id: 008')
      .replace('crew/007-thing', 'crew/008-other'),
  );
  mkdirSync(join(root, '.claude', 'crew', 'work'));
  const workFile = join(root, '.claude', 'crew', 'work', 'smm.json');
  writeFileSync(workFile, JSON.stringify({ title: 'SMM', brief: { shape: 'wrap' } }));

  sh(root, 'commit', '-qam', 'chore: 007 joins the smm work');

  const first = dispatch(cfg, findTask(cfg, '7'));
  assert.equal(first.ok, true, first.reason);

  const asked = crew(
    first.worktree,
    'task',
    '007',
    'question',
    '--affects',
    '008',
    '--evidence',
    'notify_planning.py:5',
    'Should',
    'post_save',
    'be',
    'replaced',
    'rather',
    'than',
    'wrapped?',
  );
  assert.equal(asked.status, 0, asked.stderr);
  assert.equal(statusOf(join(root, '.claude', 'tasks', '007-thing.md')), 'blocked');
  const raised = JSON.parse(readFileSync(workFile, 'utf8')).raised;
  assert.deepEqual(raised, [
    {
      task: '007',
      from: 'reviewer',
      q: 'Should post_save be replaced rather than wrapped?',
      evidence: 'notify_planning.py:5',
      affects: ['008'],
      answer: null,
    },
  ]);

  const held = dispatch(cfg, findTask(cfg, '8'));
  assert.equal(held.ok, false);
  assert.match(held.reason, /held by an open question from task 007/);

  const early = crew(first.worktree, 'task', '007', 'sendback');
  assert.equal(early.status, 1);
  assert.match(early.stderr, /question is unanswered: crew work smm answer r1/);

  const answered = crew(root, 'work', 'smm', 'answer', 'r1', 'replace', 'it');
  assert.equal(answered.status, 0, answered.stderr);
  assert.match(answered.stdout, /crew task 007 sendback/);
  assert.equal(dispatch(cfg, findTask(cfg, '8')).ok, true);
  assert.equal(crew(root, 'task', '007', 'sendback').status, 0);
});

test('a pilot holds the rest of its group until it is ready', () => {
  const { root, cfg } = fixture();
  writeFileSync(
    join(root, '.claude', 'tasks', '007-thing.md'),
    withWork(task({ status: 'building' })),
  );
  writeTask(
    root,
    '008-other.md',
    withWork(task({ status: 'approved', files: ['src/b.ts'] }))
      .replace('id: 007', 'id: 008')
      .replace('crew/007-thing', 'crew/008-other'),
  );
  mkdirSync(join(root, '.claude', 'crew', 'work'));
  const workFile = join(root, '.claude', 'crew', 'work', 'smm.json');
  writeFileSync(workFile, JSON.stringify({ title: 'SMM', pilot: '007' }));

  const held = dispatch(cfg, findTask(cfg, '8'));
  assert.equal(held.ok, false);
  assert.match(held.reason, /007 pilots smm and is building/);

  writeFileSync(
    join(root, '.claude', 'tasks', '007-thing.md'),
    withWork(task({ status: 'ready' })),
  );
  assert.equal(dispatch(cfg, findTask(cfg, '8')).ok, true);
});

/** Task 007 as given, with an approved 008 whose `after:` is `after`. */
const waiting = (after, status = 'done') => {
  const it = fixture({ status });
  writeTask(
    it.root,
    '008-next.md',
    task({ status: 'approved', files: ['src/b.ts'], extra: `after: ${after}\n` })
      .replace('id: 007', 'id: 008')
      .replace('crew/007-thing', 'crew/008-next'),
  );
  it.dispatch = (options) => dispatch(it.cfg, findTask(it.cfg, '8'), options);
  return it;
};

test('a task waits until every task in its after: is done, and --force overrides', () => {
  const { root, file, dispatch: next } = waiting('007', 'ready');
  const held = next();
  assert.equal(held.ok, false);
  assert.match(held.reason, /waits for 007 \(ready\)/);
  assert.equal(existsSync(join(root, 'p-008')), false);
  assert.equal(statusOf(join(root, '.claude', 'tasks', '008-next.md')), 'approved');

  writeFileSync(file, readFileSync(file, 'utf8').replace('status: ready', 'status: done'));
  assert.equal(next().ok, true);
  assert.equal(waiting('007', 'ready').dispatch({ force: true }).ok, true);
});

test('after: takes a list, counts a filed task as done, and refuses an unknown id', () => {
  const it = waiting('\n  - 007\n  - 099');
  const refused = it.dispatch();
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /names 099, and there is no such task/);

  const filed = waiting('\n  - 007');
  mkdirSync(join(filed.root, '.claude', 'tasks', 'done'));
  renameSync(filed.file, join(filed.root, '.claude', 'tasks', 'done', '007-thing.md'));
  assert.equal(filed.dispatch().ok, true);
});

for (const how of ['merge', 'squash'])
  test(`a local base behind the ${how} of the work it needs is refused until it is updated`, () => {
    const { root, file, dispatch: next } = waiting('007');
    const origin = `${root}-origin.git`;
    sh(root, 'clone', '-q', '--bare', root, origin);
    sh(root, 'remote', 'add', 'origin', origin);
    sh(root, 'switch', '-qc', 'crew/007-thing');
    writeFileSync(join(root, 'src', 'a.ts'), 'two\n');
    sh(root, 'commit', '-qm', 'feat: two', 'src/a.ts');
    const gateSha = sh(root, 'rev-parse', 'HEAD');
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('files:', `gateSha: ${gateSha}\nfiles:`),
    );

    // Merged on origin, as a pull request is: this checkout has not fetched it.
    const github = `${root}-github`;
    sh(root, 'push', '-q', 'origin', 'crew/007-thing');
    sh(root, 'clone', '-q', origin, github);
    const as = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
    if (how === 'merge') sh(github, ...as, 'merge', '-q', '--no-ff', 'origin/crew/007-thing');
    else {
      sh(github, 'merge', '-q', '--squash', 'origin/crew/007-thing');
      sh(github, ...as, 'commit', '-qm', 'feat: two (#1)');
    }
    sh(github, 'push', '-q', 'origin', 'main');
    sh(root, 'stash', '-q');
    sh(root, 'switch', '-q', 'main');
    sh(root, 'stash', 'pop', '-q');

    const behind = next();
    assert.equal(behind.ok, false);
    assert.match(behind.reason, /main is behind origin and may lack the work of 007.*update main/);
    assert.equal(existsSync(join(root, 'p-008')), false);

    sh(root, 'merge', '-q', '--ff-only', 'origin/main');
    // Origin moving on elsewhere does not matter.
    sh(github, ...as, 'commit', '-q', '--allow-empty', '-m', 'chore: other');
    sh(github, 'push', '-q', 'origin', 'main');
    assert.equal(next().ok, true);
  });

test('dispatch records the commit a new branch starts at, and keeps it when the branch is reused', () => {
  const { root, file } = fixture();
  const start = sh(root, 'rev-parse', 'main');
  assert.equal(crew(root, 'dispatch', '7').status, 0);
  const startSha = () => /^startSha: (.+)$/m.exec(readFileSync(file, 'utf8'))[1];
  assert.equal(startSha(), start);
  const tree = join(root, 'p-007');
  writeFileSync(join(tree, 'src', 'a.ts'), 'two\n');
  sh(tree, 'commit', '-qam', 'feat: two');
  assert.equal(crew(root, 'task', '7', 'set', 'status', 'approved').status, 0);
  assert.equal(crew(root, 'dispatch', '7').status, 0);
  assert.equal(startSha(), start);
});

test('a filed task is read by id, name and path, and no command changes it', () => {
  const { root, cfg, file } = fixture({ status: 'done' });
  const done = join(root, '.claude', 'tasks', 'done');
  mkdirSync(done);
  const filed = join(done, '007-thing.md');
  writeFileSync(filed, readFileSync(file, 'utf8'));
  rmSync(file);
  const before = readFileSync(filed, 'utf8');
  for (const name of ['7', '007-thing.md', '.claude/tasks/007-thing.md', filed]) {
    const found = findTask(cfg, name);
    assert.equal(found?.path, filed, name);
    assert.equal(found.filed, true, name);
  }
  for (const args of [
    ['task', '7', 'set', 'status', 'ready'],
    ['task', '7', 'set', 'model', 'opus'],
    ['task', '7', 'approve'],
    ['task', filed, 'block', 'person', 'no'],
    ['gate', '7'],
    ['review', '7'],
    ['dispatch', '7'],
  ]) {
    const got = crew(root, ...args);
    assert.notEqual(got.status, 0, args.join(' '));
    assert.equal(readFileSync(filed, 'utf8'), before, args.join(' '));
  }
  assert.match(
    crew(root, 'task', '7', 'approve').stderr,
    /done and filed as .*done\/007-thing\.md/,
  );
});

test('dispatch refuses a branch the person has out in the home, and cuts it again once they leave it', () => {
  const { root, cfg, file } = fixture();
  const first = dispatch(cfg, findTask(cfg, '7'));
  assert.equal(first.ok, true, first.reason);
  sh(root, 'worktree', 'remove', '--force', first.worktree);
  sh(root, 'switch', '-q', 'crew/007-thing');
  assert.equal(crew(root, 'task', '7', 'set', 'status', 'approved').status, 0);

  const refused = dispatch(cfg, findTask(cfg, '7'));
  assert.equal(refused.ok, false);
  assert.ok(refused.reason.includes(`checked out in ${root}`), refused.reason);
  assert.equal(statusOf(file), 'approved');

  sh(root, 'switch', '-q', 'main');
  const again = dispatch(cfg, findTask(cfg, '7'));
  assert.equal(again.ok, true, again.reason);
  assert.equal(sh(again.worktree, 'branch', '--show-current'), 'crew/007-thing');
});

test("the person's local settings go into the worktree, unless git would see them there", () => {
  for (const ignored of [true, false]) {
    const { root, cfg } = fixture();
    writeFileSync(join(root, '.claude', 'crew.local.json'), '{"ide":"zed"}');
    if (ignored) writeFileSync(join(root, '.git', 'info', 'exclude'), '.claude/crew.local.json\n');
    const { worktree } = dispatch(cfg, findTask(cfg, '7'));
    assert.equal(existsSync(join(worktree, '.claude', 'crew.local.json')), ignored);
  }
});
