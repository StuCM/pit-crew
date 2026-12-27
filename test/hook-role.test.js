import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHADOW_LOG, run } from '../src/commands/hook-role.js';
import { run as orchestrator } from '../src/commands/orchestrator.js';
import { run as scope } from '../src/commands/hook-scope.js';
import { config, sandbox, task, writeTask } from './helpers.js';

delete process.env.CREW_TASK;

// The hook answers on stdout, so the decision is what it printed.
const decide = (cfg, payload, hook = run) => {
  const written = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => written.push(String(chunk));
  try {
    hook(cfg, [], payload);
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

const gitIn =
  (root) =>
  (...args) =>
    execFileSync('git', args, { cwd: root, stdio: 'ignore' });

/** A home on main with task 007, and its worktree, which has no task copy of its own. */
const background = (branch = 'crew/007-thing') => {
  const root = repo();
  writeTask(root, '007-thing.md', task().replace('crew/007-thing', branch));
  // The fix/ worktree sits inside main, as Claude Code's own do: the deeper one must win.
  const tree = branch.startsWith('fix/') ? join(root, '.claude', 'worktrees', 'x') : `${root}-wt`;
  gitIn(root)('worktree', 'add', '-q', '-b', branch, tree);
  return { root, tree, cfg: config(root) };
};

/** A home that is itself a linked worktree, checked out on its task's branch. */
const linkedHome = () => {
  const other = sandbox();
  const git = gitIn(other);
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  const home = `${other}-home`;
  git('worktree', 'add', '-q', '-b', 'crew/007-thing', home);
  mkdirSync(join(home, '.claude', 'tasks'), { recursive: true });
  writeTask(home, '007-thing.md', task());
  return home;
};

const agentEdit = (cwd, path) => ({
  agent_id: 'a1',
  tool_name: 'Edit',
  cwd,
  tool_input: { file_path: path },
});

const person = (payload) => ({ ...payload, agent_id: undefined });

for (const branch of ['crew/007-thing', 'fix/thing']) {
  test(`a background worker on ${branch} is refused from a parent on main`, () => {
    const { root, tree, cfg } = background(branch);
    const call = (command) => ({ ...bash(command, 'p1'), agent_id: 'a1', cwd: root });
    for (const command of [
      `cd ${tree} && git push`,
      `cd "${tree}" && npm test; git push`,
      `git -C ${tree} push`,
      `cd ${root} && git -C ${tree} merge x`,
      `cd ${tree} && git pull`,
      `cd ${tree} && git switch main`,
      `cd ${tree} && npx crew task 007 approve`,
    ])
      assert.equal(decide(cfg, call(command))?.permissionDecision, 'deny', command);
    assert.equal(log(root)[0].role, 'worker');

    for (const command of [
      `cd ${tree} && git status`,
      `cd ${tree} && git add -A && git commit -m "fix(a): b"`,
      `cd ${tree} && crew gate .claude/tasks/007-thing.md`,
      `cd ${tree} && git switch --detach`,
      `cd ${tree} && git switch ${branch} && git rebase -i --autosquash main`,
      `(cd ${tree} && git status); git push`,
      `cd "$SOMEWHERE" && git push`,
      'git push',
    ])
      assert.equal(decide(cfg, call(command)), null, command);
    assert.equal(
      decide(cfg, person(call(`cd ${tree} && git push`))),
      null,
      'the person and lead chats have no agent_id',
    );
  });

  test(`a background worker on ${branch} is held to files: from a parent on main`, () => {
    const { root, tree, cfg } = background(branch);
    const added = agentEdit(root, join(tree, 'src/new.ts'));
    const decision = decide(cfg, added, scope);
    assert.equal(decision?.permissionDecision, 'deny');
    assert.match(decision.permissionDecisionReason, /^src\/new\.ts is not in the files: list/);
    assert.match(decision.permissionDecisionReason, /crew task 007 block scope/);
    assert.equal(decide(cfg, agentEdit(root, join(tree, 'src/a.ts')), scope), null);
    assert.equal(decide(cfg, person(added), scope), null);
  });
}

test("a background agent edits crew's records at home only through crew", () => {
  const { root, cfg } = background();
  for (const file of ['.claude/tasks/007-thing.md', '.claude/crew/approved/007.md']) {
    const edit = agentEdit(root, join(root, file));
    assert.equal(decide(cfg, edit, scope)?.permissionDecision, 'deny', file);
    assert.equal(decide(cfg, person(edit), scope), null, file);
  }
  assert.equal(decide(cfg, agentEdit(root, join(root, 'src/x.ts')), scope), null);
});

test("a background worker is not held to the coordinator's rules as well", () => {
  const { root, tree } = background();
  const quiet = console.log;
  console.log = () => {};
  orchestrator(config(root), ['claim', 'o1']);
  console.log = quiet;
  const strict = config(root, { roles: { worker: 'enforce', orchestrator: 'enforce' } });
  const agent = { session_id: 'o1', agent_id: 'a1', cwd: root };
  const commit = { ...agent, ...bash(`cd ${tree} && git commit -m x`, 'o1') };
  assert.equal(decide(strict, commit), null);
  const edit = { ...agent, tool_name: 'Edit', tool_input: { file_path: join(tree, 'src/a.ts') } };
  assert.equal(decide(strict, edit), null);
  const atHome = { ...agent, ...bash('git commit -m x', 'o1') };
  assert.equal(decide(strict, atHome).permissionDecision, 'deny', 'at home it is still one');
});

test('a background agent in the home checkout is not a worker, even on a task branch', () => {
  const { root } = background();
  gitIn(root)('switch', '-q', '-c', 'crew/008-home');
  const other = task().replace('007', '008').replace('crew/007-thing', 'crew/008-home');
  writeTask(root, '008-home.md', other);

  for (const home of [root, linkedHome()]) {
    const push = { ...bash(`cd ${home} && git push`), agent_id: 'a1', cwd: home };
    assert.equal(decide(config(home), push), null);
    const edit = agentEdit(home, join(home, 'src/x.ts'));
    assert.equal(decide(config(home), edit, scope), null);
  }
});

test('a session inside a task worktree is held the same with or without agent_id', () => {
  const { tree } = background();
  const cfg = config(tree);
  for (const extra of [{}, { agent_id: 'a1', cwd: tree }]) {
    assert.equal(decide(cfg, { ...bash('git push'), ...extra })?.permissionDecision, 'deny');
    const edit = { ...agentEdit(tree, join(tree, 'src/new.ts')), agent_id: extra.agent_id };
    assert.equal(decide(cfg, edit, scope)?.permissionDecision, 'deny');
  }
});

test('no subagent lands or approves, in any folder; the chats of the person do', () => {
  const { root, tree, cfg } = background();
  for (const command of [
    'crew land 7',
    `cd ${tree} && crew land 7 merge`,
    'cd /tmp && npx crew land 7',
    '/opt/crew/bin/crew land 7',
    'crew task 007 approve',
    'crew work smm approve',
    'crew task 007 signoff',
    'crew task 007 set status approved',
  ]) {
    const call = { ...bash(command, 'p1'), agent_id: 'a1', cwd: root };
    assert.equal(decide(cfg, call)?.permissionDecision, 'deny', command);
    assert.equal(decide(cfg, person(call)), null, command);
  }
  const reading = { ...bash('crew task 007 set status ready', 'p1'), agent_id: 'a1', cwd: root };
  assert.equal(decide(cfg, reading), null);
});

test("a worker's own chat does not land, even once it has detached", () => {
  const { root, tree } = background();
  const cfg = config(tree);
  const land = bash(`cd ${root} && crew land 7`);
  assert.equal(decide(cfg, land)?.permissionDecision, 'deny');
  gitIn(tree)('switch', '-q', '--detach');
  // Found by its folder now, which dispatch names for the project and the task.
  const named = `${root}-007`;
  gitIn(root)('worktree', 'move', tree, named);
  const detached = config(named, { project: root.split('/').pop() });
  assert.equal(decide(detached, land)?.permissionDecision, 'deny');
  assert.equal(decide(detached, bash('git status')), null);
});
