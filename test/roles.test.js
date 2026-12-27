import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  checkOrchestratorCommand,
  checkOrchestratorWrite,
  checkWorkerCommand,
  commands,
  roleFor,
} from '../src/lib/roles.js';
import { config, sandbox, task, writeTask } from './helpers.js';

const repo = () => {
  const root = sandbox();
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  git('branch', 'crew/007-thing');
  git('branch', 'other');
  return { root, git };
};

test('a shell line is split into simple commands, assignments dropped', () => {
  assert.deepEqual(commands('cd x && FOO=1 git push; npm test | tee out'), [
    ['cd', 'x'],
    ['git', 'push'],
    ['npm', 'test'],
    ['tee', 'out'],
  ]);
  assert.deepEqual(commands(''), []);
});

test('a worker may not push, merge, leave its branch, delete one, reset away or approve', () => {
  const { root } = repo();
  const ctx = { root, own: 'crew/007-thing' };
  const rule = (line) => checkWorkerCommand(line, ctx)?.rule ?? null;
  assert.equal(rule('git push'), 'worker-push');
  assert.equal(rule('git -C ../x push origin HEAD'), 'worker-push');
  assert.equal(rule('cd x && git push'), 'worker-push');
  assert.equal(rule('git merge other'), 'worker-merge');
  assert.equal(rule('git pull'), 'worker-merge');
  assert.equal(rule('git switch main'), 'worker-branch');
  assert.equal(rule('git checkout other'), 'worker-branch');
  assert.equal(rule('git switch -c new'), 'worker-branch');
  assert.equal(rule('git branch -D other'), 'worker-branch-delete');
  assert.equal(rule('git reset --hard origin/main'), 'worker-reset');
  assert.equal(rule('npx crew work smm approve'), 'worker-approve');
  assert.equal(rule('npx --no-install crew task 007 approve'), 'worker-approve');
  assert.equal(rule('crew task 007 set status approved'), 'worker-approve');
  assert.match(checkWorkerCommand('git push', ctx).reason, /hand back/);
});

test('a worker may commit, test, detach, return to its branch, restore files and reset locally', () => {
  const { root } = repo();
  const ctx = { root, own: 'crew/007-thing' };
  for (const line of [
    'git commit -m x',
    'npm test',
    'git switch --detach',
    'git switch crew/007-thing',
    'git checkout src/a.ts',
    'git checkout HEAD~1 -- src/a.ts',
    'git reset --hard',
    'git reset --hard HEAD~2',
    'git status && git log --oneline',
    'crew task 007 block scope "x"',
    'crew gate',
  ])
    assert.equal(checkWorkerCommand(line, ctx), null, line);
});

test('the orchestrator writes plans, specs and notes; code is a task', () => {
  const cfg = config('/r');
  assert.equal(checkOrchestratorWrite('.claude/tasks/001-x.md', cfg), null);
  assert.equal(checkOrchestratorWrite('.claude/crew/work/a.json', cfg), null);
  assert.equal(checkOrchestratorWrite('.claude/plans/plan.json', cfg), null);
  assert.equal(checkOrchestratorWrite('FIELD-NOTES.md', cfg), null);
  assert.equal(checkOrchestratorWrite('../elsewhere/x.js', cfg), null);
  assert.equal(checkOrchestratorWrite('src/x.js', cfg).rule, 'orchestrator-implements');
  assert.equal(checkOrchestratorWrite('docs/guide.md', cfg).rule, 'orchestrator-implements');
});

test('the orchestrator commits to the base branch only in a merge', () => {
  const { root } = repo();
  const ctx = { root, branch: 'main', baseBranch: 'main' };
  assert.equal(checkOrchestratorCommand('git commit -m x', ctx).rule, 'orchestrator-commits');
  assert.equal(checkOrchestratorCommand('git commit -m x', { ...ctx, branch: 'feature' }), null);
  assert.equal(checkOrchestratorCommand('git status', ctx), null);
});

test('the role comes from the branch, then the claim, else none', () => {
  const root = sandbox();
  writeTask(root, '007-thing.md', task());
  const cfg = config(root);
  assert.equal(roleFor(cfg, 'crew/007-thing', 's1', { session: 's1' }), 'worker');
  assert.equal(roleFor(cfg, 'main', 's1', { session: 's1' }), 'orchestrator');
  assert.equal(roleFor(cfg, 'main', 's2', { session: 's1' }), null);
  assert.equal(roleFor(cfg, 'main', null, null), null);
  assert.equal(roleFor(cfg, 'crew/999-gone', 's2', null), null);
});

test('a worker may not land its task, however crew is started', () => {
  const ctx = { root: '/r', own: 'crew/007-thing' };
  for (const line of ['crew land 7', 'cd x && npx crew land 7 pr', 'node src/cli.js land 7'])
    assert.equal(checkWorkerCommand(line, ctx)?.rule, 'worker-land', line);
  assert.equal(checkWorkerCommand('cat docs/crew land', ctx), null);
});
