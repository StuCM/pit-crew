import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHADOW_LOG, run } from '../src/commands/hook-role.js';
import { run as orchestrator } from '../src/commands/orchestrator.js';
import { config, sandbox, task, writeTask } from './helpers.js';

delete process.env.CREW_TASK;

// The hook answers on stdout, so the decision is what it printed.
const decide = (cfg, payload) => {
  const written = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => written.push(String(chunk));
  try {
    run(cfg, [], payload);
  } finally {
    process.stdout.write = original;
  }
  return written.length ? JSON.parse(written.join('')).hookSpecificOutput : null;
};

/** A repository; with a branch, the worktree a worker on that branch runs in. */
const repo = (branch) => {
  const root = sandbox();
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  writeTask(root, '007-thing.md', task());
  if (!branch) return root;
  const path = `${root}-wt`;
  git('worktree', 'add', '-q', '-b', branch, path);
  mkdirSync(join(path, '.claude', 'tasks'), { recursive: true });
  writeFileSync(join(path, '.claude', 'tasks', '007-thing.md'), task());
  return path;
};

const bash = (command, session = 'w1') => ({
  session_id: session,
  tool_name: 'Bash',
  tool_input: { command },
});

const main = (path) => path.replace(/-wt$/, '');

const log = (root) =>
  existsSync(join(root, SHADOW_LOG))
    ? readFileSync(join(root, SHADOW_LOG), 'utf8').trim().split('\n').map(JSON.parse)
    : [];

test('a worker is refused a push, a merge, another branch and approval', () => {
  const root = repo('crew/007-thing');
  const cfg = config(root);
  for (const command of [
    'git push',
    'git merge x',
    'git switch main',
    'crew work s approve',
    'cd x && git push',
  ]) {
    const decision = decide(cfg, bash(command));
    assert.equal(decision?.permissionDecision, 'deny', command);
  }
  assert.equal(log(main(root)).length, 5, 'each refusal is recorded too, in the main checkout');
  assert.equal(log(main(root))[0].action, 'denied');
});

test('a worker may detach, stay on its branch, commit and test', () => {
  const root = repo('crew/007-thing');
  const cfg = config(root);
  for (const command of [
    'git switch --detach',
    'git switch crew/007-thing',
    'git commit -m x',
    'npm test',
  ])
    assert.equal(decide(cfg, bash(command)), null, command);
});

test('the orchestrator is logged, not refused, by default; enforce refuses', () => {
  const root = repo();
  const cfg = config(root);
  const quiet = console.log;
  orchestrator(cfg, ['claim', 'o1']);
  console.log = quiet;
  const edit = {
    session_id: 'o1',
    tool_name: 'Edit',
    cwd: root,
    tool_input: { file_path: join(root, 'src/x.js') },
  };
  assert.equal(decide(cfg, edit), null);
  const lines = log(root);
  assert.equal(lines.length, 1);
  assert.deepEqual(
    { role: lines[0].role, tool: lines[0].tool, target: lines[0].target, rule: lines[0].rule },
    { role: 'orchestrator', tool: 'Edit', target: 'src/x.js', rule: 'orchestrator-implements' },
  );
  assert.equal(lines[0].action, 'logged');
  assert.equal(decide(cfg, { ...edit, tool_input: { file_path: '.claude/tasks/x.md' } }), null);
  assert.equal(log(root).length, 1, 'a spec edit is not logged');

  const strict = config(root, { roles: { worker: 'enforce', orchestrator: 'enforce' } });
  assert.equal(decide(strict, edit).permissionDecision, 'deny');
});

test('the main checkout on a task branch is the person trying it, not a worker', () => {
  const root = sandbox();
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  writeTask(root, '007-thing.md', task());
  git('switch', '-q', '-c', 'crew/007-thing');
  assert.equal(decide(config(root), bash('git push')), null);
});

test('no payload, no role, or a role switched off: allowed, nothing logged', () => {
  const root = repo();
  const cfg = config(root);
  assert.equal(decide(cfg, null), null);
  assert.equal(decide(cfg, bash('git push', 'someone')), null, 'a session with no role');
  const worker = repo('crew/007-thing');
  const off = config(worker, { roles: { worker: 'off', orchestrator: 'log' } });
  assert.equal(decide(off, bash('git push')), null);
  assert.deepEqual(log(root), []);
  assert.deepEqual(log(main(worker)), []);
});

test("a work's lead is held to the orchestrator's rules, logged as a lead", () => {
  const root = repo();
  mkdirSync(join(root, '.claude', 'crew', 'work'), { recursive: true });
  writeFileSync(
    join(root, '.claude', 'crew', 'work', 'smm.json'),
    JSON.stringify({ title: 'SMM', lead: { session: 'L1', at: '2026-12-05' } }),
  );
  const cfg = config(root);
  const edit = {
    session_id: 'L1',
    tool_name: 'Edit',
    cwd: root,
    tool_input: { file_path: join(root, 'src/x.js') },
  };
  assert.equal(decide(cfg, edit), null, 'logged by default, like the orchestrator');
  assert.equal(log(root).at(-1).role, 'lead');
  const strict = config(root, {
    roles: { worker: 'enforce', orchestrator: 'log', lead: 'enforce' },
  });
  assert.equal(decide(strict, edit).permissionDecision, 'deny');
});
