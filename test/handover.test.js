import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

test('a pilot holds the rest of its group until it is done', () => {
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

  writeFileSync(join(root, '.claude', 'tasks', '007-thing.md'), withWork(task({ status: 'done' })));
  assert.equal(dispatch(cfg, findTask(cfg, '8')).ok, true);
});
