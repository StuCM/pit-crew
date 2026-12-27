import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/commands/task.js';
import { frontmatter, setField } from '../src/lib/task.js';
import { CARD, config, sandbox, writeTask } from './helpers.js';

const SPEC = (status = 'draft') => `---
id: 007
slug: thing
status: ${status}
model: sonnet
files:
  - src/a.ts
---

# A thing

${CARD}
## Goal
Holding OK opens a menu.

## Approach
1. First step
   continues here.
2. Second step

## Out of scope
- The rail
- The rail again

## Definition of done
- [ ] it opens
`;

const setup = (status) => {
  const root = sandbox();
  const path = writeTask(root, '007-thing.md', SPEC(status));
  return { root, path, cfg: config(root) };
};

// Runs the command, returning its exit code and what it printed on each stream.
const call = (cfg, args, input) => {
  const out = [];
  const err = [];
  const { log, error } = console;
  console.log = (line) => out.push(line);
  console.error = (line) => err.push(line);
  try {
    return { code: run(cfg, args, input), out, err };
  } finally {
    Object.assign(console, { log, error });
  }
};

const edit = (cfg, change) => call(cfg, ['007', 'edit'], JSON.stringify(change));
const body = (path) => readFileSync(path, 'utf8').split('\n---\n')[1];

test('set writes a known status and prints the task as the mod draws it', () => {
  const { cfg, path } = setup();
  const { code, out } = call(cfg, ['007', 'set', 'status', 'blocked']);
  assert.equal(code, 0);
  assert.equal(frontmatter(readFileSync(path, 'utf8')).status, 'blocked');
  assert.equal(JSON.parse(out.at(-1)).status, 'blocked');
});

test('set refuses an unknown status, a bad model and a value that would break the fence', () => {
  const { cfg, path } = setup();
  const before = readFileSync(path, 'utf8');
  const unknown = call(cfg, ['007', 'set', 'status', 'nearly-done']);
  assert.equal(unknown.code, 1);
  assert.match(unknown.err[0], /unknown status "nearly-done"/);
  assert.equal(call(cfg, ['007', 'set', 'model', 'gpt-9']).code, 1);
  assert.equal(call(cfg, ['007', 'set', 'env', 'a\nstatus: done']).code, 1);
  assert.equal(readFileSync(path, 'utf8'), before);

  assert.equal(call(cfg, ['007', 'set', 'model', 'opus']).code, 0);
  assert.equal(frontmatter(readFileSync(path, 'utf8')).model, 'opus');
});

test('approve moves a draft to approved, logs the spec event and renders the board', () => {
  const { cfg, path, root } = setup();
  assert.equal(call(cfg, ['007', 'approve']).code, 0);
  assert.equal(frontmatter(readFileSync(path, 'utf8')).status, 'approved');
  const logged = readFileSync(join(root, cfg.log), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(
    logged.map((e) => [e.event, e.id, e.status]),
    [['spec', '007', 'approved']],
  );
  assert.match(
    readFileSync(join(root, cfg.tasksDir, 'BOARD.md'), 'utf8'),
    /\| 007 \| A thing \| `approved`/,
  );
});

test('approve again, from approved or blocked, clears the block and replaces what was approved', () => {
  const { cfg, path, root } = setup();
  const kept = join(root, '.claude', 'crew', 'approved', '007.md');
  call(cfg, ['007', 'approve']);
  assert.equal(readFileSync(kept, 'utf8'), readFileSync(path, 'utf8'));

  edit(cfg, { old: 'it opens', new: 'it opens twice' });
  assert.doesNotMatch(readFileSync(kept, 'utf8'), /opens twice/);
  assert.equal(call(cfg, ['007', 'approve']).code, 0);
  assert.match(readFileSync(kept, 'utf8'), /opens twice/);

  call(cfg, ['007', 'block', 'worker', 'needs', 'src/b.ts']);
  edit(cfg, { old: 'opens twice', new: 'opens once' });
  assert.equal(call(cfg, ['007', 'approve']).code, 0);
  const meta = frontmatter(readFileSync(path, 'utf8'));
  assert.deepEqual([meta.status, meta.blocked], ['approved', undefined]);
  assert.match(readFileSync(kept, 'utf8'), /opens once/);
});

test('approve refuses a task already being built', () => {
  const { cfg, path } = setup('building');
  const { code, err } = call(cfg, ['007', 'approve']);
  assert.equal(code, 1);
  assert.match(err[0], /task is building, not draft, approved or blocked/);
  assert.equal(frontmatter(readFileSync(path, 'utf8')).status, 'building');
});

const DESKTOP = { environments: { desktop: { reachableFromAgents: false, proves: ['ui'] } } };
const statusOf = (path) => frontmatter(readFileSync(path, 'utf8')).status;

test('signoff moves a pending task to done, logs the environment and renders the board', () => {
  const { cfg, path, root } = setup('pending-desktop');
  assert.equal(call({ ...cfg, ...DESKTOP }, ['007', 'signoff']).code, 0);
  assert.equal(statusOf(path), 'done');
  const logged = readFileSync(join(root, cfg.log), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(
    logged.map((e) => [e.event, e.status]),
    [['signoff desktop', 'done']],
  );
  assert.match(
    readFileSync(join(root, cfg.tasksDir, 'BOARD.md'), 'utf8'),
    /\| 007 \| A thing \| `done`/,
  );
});

test('signoff refuses a task that is not waiting on an environment', () => {
  for (const status of ['approved', 'building', 'done']) {
    const { cfg, path } = setup(status);
    const { code, err } = call({ ...cfg, ...DESKTOP }, ['007', 'signoff']);
    assert.equal(code, 1);
    assert.match(err[0], new RegExp(`task is ${status}, not waiting`));
    assert.equal(statusOf(path), status);
  }
});

test('sendback returns a blocked task to approved and logs it', () => {
  const { cfg, path, root } = setup('blocked');
  assert.equal(call(cfg, ['007', 'sendback']).code, 0);
  assert.equal(statusOf(path), 'approved');
  assert.match(readFileSync(join(root, cfg.log), 'utf8'), /"event":"sendback"/);
});

test('block records who stopped it and why, and sendback clears both', () => {
  const { cfg, path, root } = setup('building');
  const { code, out } = call(cfg, [
    '007',
    'block',
    'reviewer',
    'wraps',
    'post_save\ninstead of   replacing it',
  ]);
  assert.equal(code, 0);
  const meta = frontmatter(readFileSync(path, 'utf8'));
  assert.equal(meta.status, 'blocked');
  assert.equal(meta.blocked, 'wraps post_save instead of replacing it');
  assert.equal(meta['blocked-by'], 'reviewer');
  assert.equal(JSON.parse(out.at(-1)).blockedBy, 'reviewer');
  assert.match(readFileSync(join(root, cfg.log), 'utf8'), /"event":"block"/);

  assert.equal(call(cfg, ['007', 'sendback']).code, 0);
  const after = frontmatter(readFileSync(path, 'utf8'));
  assert.equal(after.status, 'approved');
  assert.equal(after.blocked, undefined);
  assert.equal(after['blocked-by'], undefined);
  assert.deepEqual(after.files, ['src/a.ts']);
});

test('block refuses without a reason or a known blocker', () => {
  const { cfg, path } = setup('building');
  assert.match(call(cfg, ['007', 'block', 'reviewer']).err[0], /say why/);
  assert.match(call(cfg, ['007', 'block', 'someone', 'why']).err[0], /who stopped it/);
  assert.equal(statusOf(path), 'building');
});

test('sendback refuses a task that is not blocked', () => {
  const { cfg, path } = setup('pending-desktop');
  const { code, err } = call({ ...cfg, ...DESKTOP }, ['007', 'sendback']);
  assert.equal(code, 1);
  assert.match(err[0], /not blocked/);
  assert.equal(statusOf(path), 'pending-desktop');
});

test('edit replaces one block, multi-line included', () => {
  const { cfg, path } = setup();
  const { code } = edit(cfg, {
    old: '1. First step\n   continues here.',
    new: '1. First, reworded',
  });
  assert.equal(code, 0);
  assert.match(body(path), /## Approach\n1\. First, reworded\n2\. Second step\n/);
});

test('edit with an empty new removes the line without leaving a blank one', () => {
  const { cfg, path } = setup();
  assert.equal(edit(cfg, { old: '2. Second step', new: '' }).code, 0);
  assert.match(body(path), /continues here\.\n\n## Out of scope/);
});

test('edit appends to a section in the style of its list', () => {
  const { cfg, path } = setup();
  assert.equal(edit(cfg, { section: 'Approach', append: 'Third step' }).code, 0);
  assert.equal(edit(cfg, { section: 'Out of scope', append: 'Exports' }).code, 0);
  assert.equal(edit(cfg, { section: 'Definition of done', append: 'it closes' }).code, 0);
  const text = body(path);
  assert.match(text, /2\. Second step\n3\. Third step\n\n## Out of scope/);
  assert.match(text, /- The rail again\n- Exports\n\n## Definition/);
  assert.match(text, /- \[ \] it opens\n- \[ \] it closes\n$/);
});

test('edit refuses missing, ambiguous and unknown-section changes, and leaves the file alone', () => {
  const { cfg, path } = setup();
  const before = readFileSync(path, 'utf8');
  assert.match(edit(cfg, { old: 'Not in it', new: 'x' }).err[0], /no longer in the spec/);
  assert.match(edit(cfg, { old: '- The rail', new: 'x' }).err[0], /appears 2 times/);
  assert.match(edit(cfg, { section: 'Nope', append: 'x' }).err[0], /no "## Nope" section/);
  assert.equal(call(cfg, ['007', 'edit'], 'not json').code, 1);
  assert.equal(readFileSync(path, 'utf8'), before);
});

test('edit never touches the frontmatter, even when the old text is there', () => {
  const { cfg, path } = setup();
  const front = readFileSync(path, 'utf8').split('\n---\n')[0];
  assert.match(edit(cfg, { old: 'status: draft', new: 'status: done' }).err[0], /no longer/);
  assert.equal(edit(cfg, { old: 'Holding OK', new: 'Pressing OK' }).code, 0);
  assert.equal(readFileSync(path, 'utf8').split('\n---\n')[0], front);
  assert.match(body(path), /Pressing OK opens a menu/);
});

const write = (cfg, text) => call(cfg, ['007', 'write'], text);
const NEW_SPEC = SPEC().replace('Holding OK opens a menu.', 'Rewritten.');

test('write replaces a draft spec verbatim', () => {
  const { cfg, path } = setup();
  const { code, out } = write(cfg, NEW_SPEC);
  assert.equal(code, 0);
  assert.equal(out[0], path);
  assert.equal(readFileSync(path, 'utf8'), NEW_SPEC);
});

test('write refuses an approved spec, a changed id, and schema errors, leaving the file alone', () => {
  const approved = setup('approved');
  assert.match(write(approved.cfg, NEW_SPEC).err[0], /not draft/);
  assert.equal(readFileSync(approved.path, 'utf8'), SPEC('approved'));

  const { cfg, path } = setup();
  assert.match(write(cfg, NEW_SPEC.replace('id: 007', 'id: 008')).err[0], /id must stay 007/);
  assert.match(write(cfg, NEW_SPEC.replace('draft', 'approved')).err[0], /status must stay draft/);
  const noFiles = NEW_SPEC.replace('files:\n  - src/a.ts\n', '');
  assert.match(write(cfg, noFiles).err[0], /spec frontmatter/);
  assert.equal(readFileSync(path, 'utf8'), SPEC());
});

/** The task on a branch of its own with one commit, not merged. */
const onBranch = (status) => {
  const it = setup(status);
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd: it.root,
      encoding: 'utf8',
    }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'base');
  setField(it.path, 'branch', 'crew/007-thing');
  setField(it.path, 'startSha', git('rev-parse', 'HEAD'));
  git('switch', '-qc', 'crew/007-thing');
  writeFileSync(join(it.root, 'a.txt'), 'x\n');
  git('add', 'a.txt');
  git('commit', '-qm', 'work');
  git('switch', '-q', 'main');
  return { ...it, cfg: { ...it.cfg, ...DESKTOP }, git };
};

test('done is refused, naming ready, until the branch is merged; then it is dated', () => {
  const { cfg, path, git } = onBranch('review');
  const { code, err } = call(cfg, ['007', 'set', 'status', 'done']);
  assert.equal(code, 1);
  assert.match(err[0], /not merged.*set status ready/);
  assert.equal(statusOf(path), 'review');
  assert.equal(call(cfg, ['007', 'set', 'status', 'ready']).code, 0);

  git('merge', '-q', 'crew/007-thing');
  assert.equal(call(cfg, ['007', 'set', 'status', 'done']).code, 0);
  assert.match(frontmatter(readFileSync(path, 'utf8')).doneAt, /^20\d\d-/);
  assert.equal(call(cfg, ['007', 'set', 'status', 'ready']).code, 0);
  assert.equal(frontmatter(readFileSync(path, 'utf8')).doneAt, undefined);
});

test('done is refused on a branch with no commits, and allowed when there is no branch', () => {
  const { cfg, path, git } = onBranch('building');
  git('branch', '-f', 'crew/007-thing', 'main');
  assert.equal(call(cfg, ['007', 'set', 'status', 'done']).code, 1);
  git('branch', '-D', 'crew/007-thing');
  assert.equal(call(cfg, ['007', 'set', 'status', 'done']).code, 0);
  assert.equal(statusOf(path), 'done');
});

test('a signoff before the merge makes a task ready, and after it done', () => {
  const { cfg, path, git } = onBranch('pending-desktop');
  assert.equal(call(cfg, ['007', 'signoff']).code, 0);
  assert.equal(statusOf(path), 'ready');
  setField(path, 'status', 'pending-desktop');
  git('merge', '-q', 'crew/007-thing');
  assert.equal(call(cfg, ['007', 'signoff']).code, 0);
  assert.equal(statusOf(path), 'done');
});

test('approving dates the approval, in the task and in the copy kept of it', () => {
  const { root, path, cfg } = setup('draft');
  assert.equal(call(cfg, ['007', 'approve']).code, 0);
  const { approvedAt } = frontmatter(readFileSync(path, 'utf8'));
  assert.ok(Date.now() - Date.parse(approvedAt) < 60_000, approvedAt);
  const kept = readFileSync(join(root, '.claude/crew/approved/007.md'), 'utf8');
  assert.equal(frontmatter(kept).approvedAt, approvedAt);
});

test('a draft with no card, a placeholder line or too long a card is refused, and kept a draft', () => {
  const cases = [
    [CARD, '', /task 007: it has no `## Card`.*crew task 007 write/],
    ["**Won't do:** a second menu.", '', /no \*\*Won't do:\*\* line/],
    ['hold OK.', '<what to do>', /\*\*How to check:\*\* line is still the template's placeholder/],
    ['nothing.', 'word '.repeat(150), /its card is \d+ words, over 150/],
  ];
  for (const [old, now, reason] of cases) {
    const { cfg, path, root } = setup();
    const spec = SPEC().replace(old, now);
    writeFileSync(path, spec);
    const { code, err } = call(cfg, ['007', 'approve']);
    assert.equal(code, 1, err.join('\n'));
    assert.match(err.join('\n'), reason);
    assert.equal(readFileSync(path, 'utf8'), spec);
    assert.equal(existsSync(join(root, '.claude/crew/approved/007.md')), false);
  }
});

test('a draft with no card cannot be set approved; a task being built can be', () => {
  const draft = setup();
  writeFileSync(draft.path, SPEC().replace(CARD, ''));
  const { code, err } = call(draft.cfg, ['007', 'set', 'status', 'approved']);
  assert.equal(code, 1);
  assert.match(err[0], /it has no `## Card`/);
  assert.equal(statusOf(draft.path), 'draft');

  const restart = setup('building');
  writeFileSync(restart.path, SPEC('building').replace(CARD, ''));
  assert.equal(call(restart.cfg, ['007', 'set', 'status', 'approved']).code, 0);
  assert.equal(statusOf(restart.path), 'approved');
});

test('a task approved before cards existed can be approved again without one', () => {
  for (const status of ['approved', 'blocked']) {
    const { cfg, path } = setup(status);
    writeFileSync(path, SPEC(status).replace(CARD, ''));
    assert.equal(call(cfg, ['007', 'approve']).code, 0);
    assert.equal(statusOf(path), 'approved');
  }
});

test('card prints the title and the card, and nothing else', () => {
  const { cfg, path } = setup();
  const { code, out } = call(cfg, ['007', 'card']);
  assert.equal(code, 0);
  assert.deepEqual(out, [
    `A thing\n\n${CARD.replace('## Card\n', '').replace('\n# Build notes\n', '').trim()}`,
  ]);
  writeFileSync(path, SPEC().replace(CARD, ''));
  assert.match(call(cfg, ['007', 'card']).err[0], /has no `## Card`/);
});
