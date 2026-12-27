// Every landing here is against a throwaway repository, a bare origin on disk and a fake `gh`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { dispatch } from '../src/commands/dispatch.js';
import { privateMention, run } from '../src/commands/land.js';
import { run as taskCommand } from '../src/commands/task.js';
import { run as tidy } from '../src/commands/tidy.js';
import { run as work } from '../src/commands/work.js';
import { findTask } from '../src/lib/handover.js';
import { clearField, frontmatter, setField } from '../src/lib/task.js';
import { WORK_DIR } from '../src/lib/wall.js';
import { config, sandbox } from './helpers.js';

const CLI = new URL('../src/cli.js', import.meta.url).pathname;
const REPO = 'acme/thing';

// Keeps its pull requests in $GH_STATE/prs.json and every call's arguments in $GH_STATE/calls.
const FAKE_GH = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const file = process.env.GH_STATE + '/prs.json';
const prs = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
const flag = (name) => args[args.indexOf(name) + 1];
appendFileSync(process.env.GH_STATE + '/calls', JSON.stringify(args) + '\\n');
if (args[1] === 'list') console.log(JSON.stringify(prs.filter((p) => p.head === flag('--head'))));
if (args[1] === 'view') process.exit(1);
if (args[1] === 'ready') prs.find((p) => p.url === args[2]).isDraft = false;
if (args[0] === 'api') {
  const pr = prs.find((p) => 'repos/${REPO}/pulls/' + p.url.split('/').pop() === args[3]);
  pr.body = flag('-f').slice('body='.length);
}
if (args[1] === 'create') {
  const url = 'https://github.com/${REPO}/pull/' + (prs.length + 1);
  prs.push({ url, isDraft: args.includes('--draft'), isCrossRepository: false,
    head: flag('--head'), base: flag('--base'), title: flag('--title'), body: flag('--body') });
  console.log(url);
}
writeFileSync(file, JSON.stringify(prs));
`;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sha = (cwd, ref) => git(cwd, 'rev-parse', ref);

const CARD = `## Card
**What changes:** the label reads two,
on every page.

**How to check:** open the page.

**I assumed:** Stu wants this, says the plan.

**Won't do:** say three.

**Files:** one.
`;

const spec = ({ id = '007', title = 'Say two', card = CARD, status = 'draft', more = '' } = {}) =>
  `---
id: ${id}
slug: thing
status: ${status}
branch: crew/${id}-thing
rounds: 1
${more}files:
  - a.txt
---

# ${title}

${card}
## Goal
Private words.
`;

const quiet = (fn) => {
  const out = [];
  const { log, error } = console;
  console.log = console.error = (line) => out.push(...String(line).split('\n'));
  try {
    return { code: fn(), out: out.join('\n') };
  } finally {
    Object.assign(console, { log, error });
  }
};

/** A task built, stamped and `ready` in its worktree, with main pushed to a bare origin. */
const ready = ({ land = null, overrides = {}, message = 'fix(a): say two', ...text } = {}) => {
  const root = sandbox();
  const origin = `${root}-origin.git`;
  const state = `${root}-gh`;
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@t');
  git(root, 'config', 'user.name', 't');
  writeFileSync(join(root, '.gitignore'), '.claude/\n*.local\n');
  writeFileSync(join(root, 'a.txt'), 'one\n');
  writeFileSync(join(root, 'b.txt'), 'one\n');
  mkdirSync(join(root, '.github'));
  writeFileSync(join(root, '.github', 'pull_request_template.md'), '- [ ] tested\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  git(root, 'clone', '-q', '--bare', root, origin);
  git(root, 'remote', 'add', 'origin', `https://github.com/${REPO}.git`);
  git(root, 'config', `url.${origin}.insteadOf`, `https://github.com/${REPO}.git`);
  git(root, 'fetch', '-q');

  mkdirSync(join(state, 'bin'), { recursive: true });
  writeFileSync(join(state, 'bin', 'gh'), FAKE_GH, { mode: 0o755 });
  process.env.GH_STATE = state;
  process.env.PATH = `${join(state, 'bin')}${delimiter}${basePath}`;

  const file = join(root, '.claude', 'tasks', '007-thing.md');
  // Approved already, so approve dates it whatever the card says.
  writeFileSync(file, spec({ status: 'approved', ...text }));
  const cfg = config(root, { project: root.split('/').pop(), land, ...overrides });
  const it = { root, origin, state, file, cfg, tree: `${root}-007` };
  it.meta = () => frontmatter(readFileSync(file, 'utf8'));
  it.land = (...args) => quiet(() => run(cfg, ['7', ...args]));
  it.prs = () => {
    const path = join(state, 'prs.json');
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
  };
  it.pushed = () => git(origin, 'branch', '--format=%(refname:short)').split('\n');
  it.stamp = () => {
    setField(file, 'gate', 'pass');
    setField(file, 'gateSha', sha(it.tree, 'HEAD'));
  };
  it.commit = (name, content, subject) => {
    writeFileSync(join(it.tree, name), content);
    git(it.tree, 'add', '-A');
    git(it.tree, 'commit', '-qm', subject);
  };

  quiet(() => taskCommand(cfg, ['7', 'approve']));
  assert.equal(quiet(() => dispatch(cfg, findTask(cfg, '7'))).code.ok, true);
  it.commit('a.txt', 'two\n', message);
  it.stamp();
  setField(file, 'status', 'ready');
  return it;
};
const basePath = process.env.PATH;

/** Everything a refusal must leave alone. */
const snapshot = (it) => ({
  task: readFileSync(it.file, 'utf8'),
  refs: git(it.root, 'for-each-ref', 'refs/heads'),
  trees: git(it.root, 'worktree', 'list', '--porcelain'),
  home: git(it.root, 'status', '--porcelain', '--branch'),
  origin: git(it.origin, 'for-each-ref'),
  prs: it.prs(),
});

const nothingPublished = (it) => {
  assert.deepEqual(it.pushed(), ['main']);
  assert.deepEqual(it.prs(), []);
};

const releasedOnBranch = (it, branch = 'crew/007-thing') => {
  assert.equal(existsSync(it.tree), false, 'the worktree is gone');
  git(it.root, 'switch', '-q', branch);
  assert.equal(readFileSync(join(it.root, 'a.txt'), 'utf8'), 'two\n');
  git(it.root, 'switch', '-q', 'main');
};

test('pr pushes the branch under a public name and opens one PR, holding only what may be public', () => {
  const it = ready({ land: 'pr' });
  const got = it.land();
  assert.equal(got.code, 0, got.out);
  assert.deepEqual(it.pushed().sort(), ['fix/thing', 'main']);
  assert.deepEqual(it.prs(), [
    {
      url: `https://github.com/${REPO}/pull/1`,
      isDraft: false,
      isCrossRepository: false,
      head: 'fix/thing',
      base: 'main',
      title: 'Say two',
      body: '**What changes:** the label reads two,\non every page.\n\n**How to check:** open the page.\n\n- [ ] tested',
    },
  ]);
  assert.equal(it.meta().url, it.prs()[0].url);
  assert.equal(it.meta().branch, 'fix/thing');
  assert.equal(it.meta().status, 'ready');
  assert.match(got.out, /git switch fix\/thing/);
  releasedOnBranch(it, 'fix/thing');

  const calls = readFileSync(join(it.state, 'calls'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(calls.length >= 2);
  for (const args of calls) {
    assert.equal(args[args.indexOf('--repo') + 1], REPO);
    assert.ok(args.includes('--head'));
  }

  const again = it.land();
  assert.equal(again.code, 0, again.out);
  assert.equal(it.prs().length, 1, 'a second run opens no second PR');
});

test('a PR opened elsewhere is found, and later commits are pushed to it', () => {
  const it = ready({ land: 'pr' });
  it.land();
  clearField(it.file, 'url');
  setField(it.file, 'status', 'approved');
  assert.equal(quiet(() => dispatch(it.cfg, findTask(it.cfg, '7'))).code.ok, true, 'cut again');
  it.commit('a.txt', 'three\n', 'fix(a): say three');
  it.stamp();
  setField(it.file, 'status', 'ready');
  const got = it.land();
  assert.equal(got.code, 0, got.out);
  assert.equal(it.prs().length, 1);
  assert.equal(it.meta().url, it.prs()[0].url);
  assert.equal(sha(it.origin, 'fix/thing'), sha(it.root, 'fix/thing'));
});

test('a branch renamed for its PR is deleted once that is merged', () => {
  const it = ready({ land: 'pr' });
  it.land();
  git(it.origin, 'update-ref', 'refs/heads/main', 'fix/thing');
  quiet(() => tidy(it.cfg, ['--worktrees']));
  assert.equal(it.meta().status, 'done');
  assert.equal(git(it.root, 'branch', '--list', 'fix/thing'), '');
});

test('a taken name gets a number, on origin or here', () => {
  const it = ready({ land: 'pr' });
  git(it.origin, 'branch', 'fix/thing', 'main');
  git(it.root, 'branch', 'fix/thing-2', 'main');
  const got = it.land();
  assert.equal(got.code, 0, got.out);
  assert.equal(it.meta().branch, 'fix/thing-3');
  assert.equal(it.prs()[0].head, 'fix/thing-3');
  assert.deepEqual(it.pushed().sort(), ['fix/thing', 'fix/thing-3', 'main']);
  assert.equal(it.land().code, 0, 'and it keeps that name');
  assert.equal(it.prs().length, 1);
});

test('a branch being tried in the home is renamed under it, its unsaved changes kept', () => {
  const it = ready({ land: 'pr' });
  git(it.tree, 'switch', '-q', '--detach');
  git(it.root, 'switch', '-q', 'crew/007-thing');
  writeFileSync(join(it.root, 'b.txt'), 'trying\n');
  const got = it.land();
  assert.equal(got.code, 0, got.out);
  assert.equal(git(it.root, 'symbolic-ref', '--short', 'HEAD'), 'fix/thing');
  assert.equal(readFileSync(join(it.root, 'b.txt'), 'utf8'), 'trying\n');
  assert.deepEqual(it.pushed().sort(), ['fix/thing', 'main']);
});

test("a task on another task's branch does not publish that id", () => {
  const it = ready({ land: 'pr' });
  const text = readFileSync(it.file, 'utf8');
  rmSync(it.file);
  rmSync(join(it.root, '.claude/crew/approved/007.md'));
  const other = join(it.root, '.claude/tasks/008-other.md');
  writeFileSync(other, text.replace('id: 007', 'id: 008'));
  const got = quiet(() => run(it.cfg, ['8', 'pr']));
  assert.equal(got.code, 0, got.out);
  assert.deepEqual(it.pushed().sort(), ['fix/thing', 'main']);
});

test('with no card the PR has the template alone, and that is said', () => {
  const it = ready({ land: 'pr', card: '' });
  assert.match(it.land().out, /no card/);
  assert.equal(it.prs()[0].body, '- [ ] tested');
});

const stops = (name, options, spoil, reason) =>
  test(`pr stops before any push: ${name}`, () => {
    const it = ready({ land: 'pr', ...options });
    spoil?.(it);
    const got = it.land();
    assert.equal(got.code, 1, got.out);
    assert.match(got.out, reason);
    nothingPublished(it);
    assert.equal(it.meta().status, 'ready');
    assert.equal(existsSync(it.tree), false, 'the worktree is still released');
  });

stops(
  'a task id in the title',
  { title: 'Finish what task 006 began' },
  null,
  /title says "task 006"/,
);
stops('a crew branch in the title', { title: 'Follow crew/006-old' }, null, /title says/);
stops(
  'a .claude path in the card',
  { card: '## Card\n**What changes:** see .claude/plans/x.json\n' },
  null,
  /card says "\.claude"/,
);
stops(
  'a task id in a commit message',
  { message: 'fix(a): say two for 007' },
  null,
  /commit message says "007"/,
);
stops(
  'a task file that was committed, even if removed again',
  {},
  (it) => {
    mkdirSync(join(it.tree, '.claude', 'tasks'), { recursive: true });
    writeFileSync(join(it.tree, '.claude', 'tasks', '007-thing.md'), 'x\n');
    git(it.tree, 'add', '-f', '.claude/tasks/007-thing.md');
    git(it.tree, 'commit', '-qm', 'chore: a slip');
    git(it.tree, 'rm', '-q', '.claude/tasks/007-thing.md');
    git(it.tree, 'commit', '-qm', 'chore: undo it');
    it.stamp();
  },
  /\.claude\/tasks\/007-thing\.md, which is never published/,
);
stops(
  'commits of main that are not on origin',
  {},
  (it) => {
    for (const n of ['1', '2']) {
      writeFileSync(join(it.root, 'b.txt'), n);
      git(it.root, 'commit', '-qam', `feat: other work ${n}`);
    }
    git(it.tree, 'rebase', '-q', 'main');
    it.stamp();
  },
  /holds 2 commit\(s\) of main/,
);
stops(
  'an origin that is not on GitHub',
  {},
  (it) => git(it.root, 'config', 'remote.origin.url', it.origin),
  /not a GitHub repository/,
);
stops(
  'a branch already on origin under its crew name',
  {},
  (it) => git(it.root, 'update-ref', 'refs/remotes/origin/crew/007-thing', 'main'),
  /which names a task/,
);
stops('no gh', {}, (it) => rmSync(join(it.state, 'bin', 'gh')) ?? hideGh(), /gh is not installed/);

// The machine's own gh must not be the one found: only git and node stay on PATH.
function hideGh() {
  const bin = join(sandbox(), 'bin');
  mkdirSync(bin);
  for (const name of ['git', 'node', 'sh'])
    execFileSync('ln', ['-s', execFileSync('which', [name], { encoding: 'utf8' }).trim(), bin]);
  process.env.PATH = bin;
}

test('pr stops when origin cannot say whether a name is free, and keeps the branch as it is', () => {
  const it = ready({ land: 'pr' });
  renameSync(it.origin, `${it.origin}-away`);
  const got = it.land();
  renameSync(`${it.origin}-away`, it.origin);
  assert.equal(got.code, 1);
  assert.match(got.out, /could not say whether the name fix\/thing is free\. Nothing was pushed/);
  nothingPublished(it);
  assert.equal(it.meta().branch, 'crew/007-thing');
});

test('a rejected push is reported, and no PR is opened', () => {
  const it = ready({ land: 'pr' });
  writeFileSync(
    join(it.origin, 'hooks', 'pre-receive'),
    '#!/bin/sh\necho no-thanks >&2\nexit 1\n',
    {
      mode: 0o755,
    },
  );
  const got = it.land();
  assert.equal(got.code, 1);
  assert.match(got.out, /no-thanks/);
  nothingPublished(it);
});

test('what names a task is told from what only looks like it', () => {
  const cfg = config('/x');
  for (const text of [
    'Task 7',
    'tasks #12',
    'see 055-land',
    '#055',
    'on crew/055-land',
    '~/.claude/x',
  ])
    assert.ok(privateMention(cfg, '123', text), text);
  assert.ok(privateMention(cfg, '123', 'as 123 said'));
  for (const text of [
    'cap at 200 items',
    'wait 0.055 s',
    'docs.claude.com',
    '.claude-plugin/plugin.json',
    'closes #123',
    'the @x/crew/lib folder',
    'multitasking 12',
  ])
    assert.equal(privateMention(cfg, '123', text), null, text);
});

test('with land unset nothing is pushed or merged, and the branch can be tried in the home', () => {
  const it = ready();
  const main = sha(it.root, 'main');
  assert.equal(it.land().code, 0);
  nothingPublished(it);
  assert.equal(sha(it.root, 'main'), main);
  assert.equal(it.meta().status, 'ready');
  releasedOnBranch(it);
});

test('branch leaves the task ready until it is merged by hand, then the sweep finishes it', () => {
  const it = ready({ land: 'branch' });
  assert.equal(it.land().code, 0);
  nothingPublished(it);
  assert.equal(it.meta().status, 'ready');
  releasedOnBranch(it);
  const log = readFileSync(join(it.root, '.claude/crew/log.jsonl'), 'utf8');
  assert.match(log, /"event":"tidy".*-007"/);

  git(it.root, 'merge', '-q', '--no-ff', '-m', 'by hand', 'crew/007-thing');
  quiet(() => tidy(it.cfg, ['--worktrees']));
  assert.equal(it.meta().status, 'done');
});

const landed = (it) => {
  const got = it.land();
  assert.equal(got.code, 0, got.out);
  assert.equal(it.meta().status, 'done', got.out);
  assert.equal(existsSync(it.tree), false);
  assert.equal(git(it.root, 'show', 'main:a.txt'), 'two');
  assert.equal(git(it.root, 'log', '-1', '--format=%s', 'main'), 'Merge Say two');
  assert.deepEqual(it.pushed(), ['main']);
  assert.match(got.out, /main is 2 commit\(s\) ahead of origin's/);
};

test('merge merges, verifies and finishes, wherever the base is checked out', () => {
  const home = ready({ land: 'merge', overrides: { verify: 'grep two a.txt >/dev/null' } });
  landed(home);
  assert.equal(readFileSync(join(home.root, 'a.txt'), 'utf8'), 'two\n');
  assert.equal(git(home.root, 'status', '--porcelain'), '');

  const elsewhere = ready({ land: 'merge' });
  git(elsewhere.root, 'switch', '-q', '-c', 'mine');
  git(elsewhere.root, 'worktree', 'add', '-q', `${elsewhere.root}-main`, 'main');
  landed(elsewhere);
  assert.equal(readFileSync(join(`${elsewhere.root}-main`, 'a.txt'), 'utf8'), 'two\n');

  const nowhere = ready({ land: 'merge' });
  git(nowhere.root, 'switch', '-q', '-c', 'mine');
  landed(nowhere);
  assert.equal(readFileSync(join(nowhere.root, 'a.txt'), 'utf8'), 'one\n');
});

test('merge works from a fresh worktree when the first was released', () => {
  const it = ready({ land: 'branch' });
  it.land();
  assert.equal(existsSync(it.tree), false);
  it.cfg.land = 'merge';
  landed(it);
});

/** The merge does not happen: the base and every checkout are as they were, and the task is ready. */
const notMerged = (it, reason) => {
  const before = { main: sha(it.root, 'main'), home: git(it.root, 'status', '--porcelain') };
  const got = it.land();
  assert.equal(got.code, 1, got.out);
  assert.match(got.out, reason);
  assert.equal(it.meta().status, 'ready');
  assert.equal(git(it.root, 'status', '--porcelain'), before.home);
  assert.equal(existsSync(it.tree), false, got.out);
  return before.main === sha(it.root, 'main');
};

test('merge stops at a conflict, a failing verify or a base behind origin, leaving the base alone', () => {
  const conflict = ready({ land: 'merge' });
  writeFileSync(join(conflict.root, 'a.txt'), 'other\n');
  git(conflict.root, 'commit', '-qam', 'feat: other');
  assert.ok(notMerged(conflict, /conflicts with main in a\.txt/));

  const failing = ready({ land: 'merge', overrides: { verify: 'false' } });
  assert.ok(notMerged(failing, /`false` failed on the merge/));

  const behind = ready({ land: 'merge' });
  const other = `${behind.root}-clone`;
  git(behind.root, 'clone', '-q', behind.origin, other);
  git(
    other,
    '-c',
    'user.email=t@t',
    '-c',
    'user.name=t',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'x',
  );
  git(other, 'push', '-q', 'origin', 'main');
  assert.ok(notMerged(behind, /main is 1 commit\(s\) behind origin's/));

  const refused = ready({ land: 'merge' });
  const hooks = join(refused.root, '.git', 'hooks');
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, 'commit-msg'), '#!/bin/sh\necho bad message >&2\nexit 1\n', {
    mode: 0o755,
  });
  assert.ok(notMerged(refused, /would not make the merge: .*bad message/s));
});

test('a verify that edits a file the merge changed, then fails, still leaves the branch commit behind', () => {
  const it = ready({ land: 'merge', overrides: { verify: 'echo built >> b.txt; false' } });
  writeFileSync(join(it.root, 'b.txt'), 'newer\n');
  git(it.root, 'commit', '-qam', 'feat: newer b');
  assert.ok(notMerged(it, /failed on the merge/));
});

test('edits made in the worktree by a task sent back during verify are not discarded', () => {
  const it = ready({ land: 'merge' });
  it.cfg.verify = `sed -i 's/^status: ready/status: building/' '${it.file}'; echo mine >> b.txt`;
  assert.equal(it.land().code, 1);
  assert.equal(readFileSync(join(it.tree, 'b.txt'), 'utf8'), 'one\nmine\n');
});

const moveMain = (it) => `git -C '${it.root}' commit -q --allow-empty -m moved`;

test('a base that moves during verify is merged onto again, twice at most', () => {
  const always = ready({ land: 'merge' });
  always.cfg.verify = moveMain(always);
  notMerged(always, /main kept moving/);
  assert.equal(git(always.root, 'log', '--format=%s', 'main'), 'moved\nmoved\nmoved\nbase');

  const once = ready({ land: 'merge' });
  const flag = `${once.root}-moved`;
  once.cfg.verify = `test -e ${flag} || { touch ${flag}; ${moveMain(once)}; }`;
  const got = once.land();
  assert.equal(got.code, 0, got.out);
  assert.equal(
    git(once.root, 'log', '--first-parent', '--format=%s', 'main'),
    'Merge Say two\nmoved\nbase',
  );
});

test("changes in the base's checkout are not overwritten, ignored files included, nor stashed", () => {
  const edited = ready({ land: 'merge' });
  git(edited.root, 'config', 'merge.autoStash', 'true');
  writeFileSync(join(edited.root, 'a.txt'), 'mine\n');
  assert.ok(notMerged(edited, /would not update/));
  assert.equal(readFileSync(join(edited.root, 'a.txt'), 'utf8'), 'mine\n');

  const ignored = ready({ land: 'merge' });
  writeFileSync(join(ignored.tree, 'x.local'), 'theirs\n');
  git(ignored.tree, 'add', '-f', 'x.local');
  git(ignored.tree, 'commit', '-qm', 'feat: x');
  ignored.stamp();
  writeFileSync(join(ignored.root, 'x.local'), 'mine\n');
  assert.ok(notMerged(ignored, /would not update/));
  assert.equal(readFileSync(join(ignored.root, 'x.local'), 'utf8'), 'mine\n');
});

test('a task sent back, blocked or committed to during verify is not merged', () => {
  const during = {
    'sent back': (it) => `sed -i 's/^status: ready/status: approved/' '${it.file}'`,
    blocked: (it) => `sed -i 's/^status: ready/status: blocked/' '${it.file}'`,
    'committed to': (it) =>
      `git -C '${it.root}' update-ref refs/heads/crew/007-thing "$(git -C '${it.root}' commit-tree -p crew/007-thing -m more 'crew/007-thing^{tree}')"`,
  };
  for (const [name, command] of Object.entries(during)) {
    const it = ready({ land: 'merge' });
    it.cfg.verify = command(it);
    const main = sha(it.root, 'main');
    const got = it.land();
    assert.equal(got.code, 1, name);
    assert.match(got.out, /changed while the merge was being checked/, name);
    assert.equal(sha(it.root, 'main'), main, name);
  }
});

test('while a sweep keeps the lock nothing is moved', () => {
  const it = ready({ land: 'merge' });
  const lock = join(it.root, '.claude/crew/work/tidy.lock');
  mkdirSync(join(it.root, '.claude/crew/work'), { recursive: true });
  writeFileSync(lock, 'someone\n');
  utimesSync(lock, new Date(), new Date());
  const main = sha(it.root, 'main');
  const got = it.land();
  assert.equal(got.code, 1);
  assert.match(got.out, /another crew is tidying here/);
  assert.equal(sha(it.root, 'main'), main);
  assert.ok(existsSync(it.tree), 'and the worktree waits for the next run');
});

test('an uncommitted change keeps the worktree in every mode, and is reported', () => {
  for (const land of ['pr', 'branch', 'merge']) {
    const it = ready({ land });
    writeFileSync(join(it.tree, 'b.txt'), 'unsaved\n');
    const got = it.land();
    assert.equal(got.code, land === 'merge' ? 1 : 0, got.out);
    assert.match(got.out, /stays: 1 uncommitted change/);
    assert.equal(readFileSync(join(it.tree, 'b.txt'), 'utf8'), 'unsaved\n');
    assert.equal(git(it.tree, 'branch', '--show-current'), '', 'its branch is free to try');
  }
});

test('a commit no branch has keeps the worktree, and stops a merge that would lose it', () => {
  for (const land of ['branch', 'merge']) {
    const it = ready({ land });
    git(it.tree, 'switch', '-q', '--detach');
    git(it.tree, 'commit', '-q', '--allow-empty', '-m', 'stray');
    const stray = sha(it.tree, 'HEAD');
    assert.match(it.land().out, /no branch has/);
    assert.equal(sha(it.tree, 'HEAD'), stray);
  }
});

const environments = { panel: { proves: ['looks'], reachableFromAgents: false } };

test('a task only a person can check stays on its branch, or gets a draft where the config says so', () => {
  const plain = ready({ land: 'pr', overrides: { environments } });
  setField(plain.file, 'status', 'pending-panel');
  const before = snapshot(plain);
  for (const mode of ['pr', 'merge']) {
    assert.equal(plain.land(mode).code, 1);
    assert.deepEqual(snapshot(plain), before, 'refused in words, nothing changed');
  }
  assert.equal(plain.land().code, 0);
  nothingPublished(plain);
  releasedOnBranch(plain);
  assert.equal(plain.meta().status, 'pending-panel');

  const it = ready({ land: 'pr', overrides: { environments, draftUnchecked: true } });
  setField(it.file, 'status', 'pending-panel');
  assert.equal(it.land().code, 0);
  assert.equal(it.prs()[0].isDraft, true);
  assert.match(it.prs()[0].body, /Not checked yet: this needs a check by hand before merging\.$/);
  assert.equal(it.meta().status, 'pending-panel');

  // Someone writes in it on GitHub, before and after the line.
  const edited = it.prs();
  edited[0].body = `Reviewer: see $& below.\r\n\r\n${edited[0].body}\r\n\r\nThanks. Was: Not checked yet: this needs a check by hand before merging. Now it is.`;
  writeFileSync(join(it.state, 'prs.json'), JSON.stringify(edited));
  const expected = edited[0].body.replace(
    /\n\nNot checked yet: this needs a check by hand before merging\./,
    '',
  );
  assert.notEqual(expected, edited[0].body);

  quiet(() => taskCommand(it.cfg, ['7', 'signoff']));
  assert.equal(it.meta().status, 'ready');
  assert.equal(it.land().code, 0);
  assert.equal(it.prs()[0].body, expected);
  assert.deepEqual(
    it.prs().map((pr) => pr.isDraft),
    [false],
  );
});

const approvedCopy = (it) => join(it.root, '.claude/crew/approved/007.md');

test('a task approved before this, one with no review and a pilot wait for the person to say', () => {
  const cases = [
    [(it) => clearField(approvedCopy(it), 'approvedAt'), /approved before crew landed work itself/],
    [(it) => setField(it.file, 'rounds', '0'), /no review happened/],
    [
      (it) => {
        mkdirSync(join(it.root, WORK_DIR), { recursive: true });
        writeFileSync(join(it.root, WORK_DIR, 'smm.json'), '{"title":"SMM","pilot":"007"}');
      },
      /first task of smm/,
      'work: smm\n',
    ],
  ];
  for (const [change, reason, more] of cases) {
    const it = ready({ land: 'merge', more });
    change(it);
    const main = sha(it.root, 'main');
    const got = it.land();
    assert.equal(got.code, 0, got.out);
    assert.match(got.out, reason);
    assert.equal(sha(it.root, 'main'), main);
    assert.equal(existsSync(it.tree), false);

    assert.equal(it.land('merge').code, 0);
    assert.equal(it.meta().status, 'done');
  }
});

test('a task approved with its group lands; dispatching one never dates its approval', () => {
  const it = ready({ land: 'merge', more: 'work: smm\n' });
  const approved = join(it.root, '.claude/crew/approved/007.md');
  rmSync(approved);
  setField(it.file, 'status', 'approved');
  clearField(it.file, 'approvedAt');
  assert.equal(quiet(() => dispatch(it.cfg, findTask(it.cfg, '7'))).code.ok, true);
  assert.equal(frontmatter(readFileSync(approved, 'utf8')).approvedAt, undefined);

  mkdirSync(join(it.root, WORK_DIR), { recursive: true });
  const brief = { shape: 'new', direction: 'x', rejected: ['none considered'] };
  writeFileSync(
    join(it.root, WORK_DIR, 'smm.json'),
    JSON.stringify({ title: 'SMM', brief, challenge: { skipped: 'small' } }),
  );
  setField(it.file, 'status', 'draft');
  assert.equal(quiet(() => work(it.cfg, ['smm', 'approve'])).code, 0);
  setField(it.file, 'status', 'ready');
  landed(it);
});

test('a task not ready, stale, or sharing its branch with unfinished work is refused, and nothing changes', () => {
  const cases = [
    [(it) => setField(it.file, 'status', 'building'), /is building, not ready/],
    [(it) => clearField(it.file, 'gate'), /no passing gate stamp/],
    [(it) => it.commit('a.txt', 'late\n', 'fix(a): late'), /changed since the gate passed/],
    [
      (it) => {
        const other = spec({ id: '008', status: 'review' }).replace('crew/008', 'crew/007');
        writeFileSync(join(it.root, '.claude/tasks/008-thing.md'), other);
      },
      /task 008 is on crew\/007-thing too, and is review/,
    ],
  ];
  for (const [spoil, reason] of cases) {
    const it = ready({ land: 'merge' });
    spoil(it);
    const before = snapshot(it);
    const got = it.land();
    assert.equal(got.code, 1);
    assert.match(got.out, reason);
    assert.deepEqual(snapshot(it), before);
  }
  const it = ready();
  assert.equal(it.land('squash').code, 2);
  assert.equal(quiet(() => run(it.cfg, ['9'])).code, 1);
});

test('tasks sharing a branch keep it through the rename, and get the same PR', () => {
  const it = ready({ land: 'pr' });
  const second = join(it.root, '.claude/tasks/008-thing.md');
  writeFileSync(second, spec({ id: '008', status: 'ready' }).replace('crew/008', 'crew/007'));
  assert.equal(it.land().code, 0);
  const { branch, url } = frontmatter(readFileSync(second, 'utf8'));
  assert.deepEqual([branch, url], ['fix/thing', it.prs()[0].url]);
});

test('work already in the local base is not landed twice; by pr it waits for the push', () => {
  const it = ready({ land: 'pr' });
  git(it.root, 'merge', '-q', '--no-ff', '-m', 'by hand', 'crew/007-thing');
  const got = it.land();
  assert.equal(got.code, 0);
  assert.match(got.out, /already in main/);
  assert.match(got.out, /becomes done once main is pushed/);
  nothingPublished(it);
  assert.equal(it.meta().status, 'ready');
  assert.equal(existsSync(it.tree), false);
});

test("run from a worktree, landing follows the home checkout's config and local settings", () => {
  const it = ready();
  const { project } = it.cfg;
  const settings = JSON.stringify({ project, verify: 'true', land: 'pr' });
  mkdirSync(join(it.tree, '.claude'));
  for (const root of [it.root, it.tree])
    writeFileSync(join(root, '.claude', 'crew.config.json'), settings);
  writeFileSync(join(it.root, '.claude', 'crew.local.json'), '{"land":"merge"}');
  const got = spawnSync('node', [CLI, 'land', '7'], { cwd: it.tree, encoding: 'utf8' });
  assert.equal(got.status, 0, got.stderr);
  nothingPublished(it);
  assert.equal(it.meta().status, 'done');
});

test('a card made from the task template is what the PR says, without the build notes', () => {
  const template = readFileSync(new URL('../templates/task.md', import.meta.url), 'utf8');
  const card = template
    .slice(template.indexOf('## Card'), template.indexOf('## Goal'))
    .replace(/(\*\*[^*]+:\*\*) <[^>]*>/g, '$1 open the page.');
  const it = ready({ land: 'pr', card });
  const got = it.land();
  assert.equal(got.code, 0, got.out);
  assert.equal(
    it.prs()[0].body,
    '**What changes:** open the page.\n\n**How to check:** open the page.\n\n- [ ] tested',
  );
});
