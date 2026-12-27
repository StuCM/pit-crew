import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { handle } from '../src/mcp/server.js';
import {
  LOG_LIMIT,
  MAX_OUTPUT,
  TOOLS,
  capped,
  clamp,
  gitDiffBase,
  gitLog,
  gitShow,
} from '../src/mcp/tools.js';
import { sandbox, task, writeTask } from './helpers.js';

const SERVER = new URL('../src/mcp/server.js', import.meta.url).pathname;

const repo = () => {
  const root = sandbox();
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd: root,
      stdio: 'ignore',
    });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(root, 'a.js'), 'const helper = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'feat: add the helper');
  writeFileSync(join(root, 'b.js'), 'x\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'fix: concepts became references');
  return root;
};

/** Talk to the real server process: send each message, collect one line per answer. */
const session = (root, messages, answers) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      cwd: root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: '' },
    });
    const out = [];
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      out.push(...lines.filter(Boolean).map(JSON.parse));
      if (out.length >= answers) child.stdin.end();
    });
    child.on('error', reject);
    child.on('close', () => resolve(out));
    for (const m of messages) child.stdin.write(`${JSON.stringify(m)}\n`);
  });

test('the handshake, the tool list and a git_log call, over stdio', async () => {
  const root = repo();
  const [init, list, call] = await session(
    root,
    [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'git_log', arguments: { grep: 'concepts' } },
      },
    ],
    3,
  );
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    TOOLS.map((t) => t.name),
  );
  assert.ok(list.result.tools.every((t) => t.inputSchema.type === 'object'));
  assert.equal(call.id, 3);
  assert.equal(call.result.isError, false);
  const lines = call.result.content[0].text.split('\n');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^[0-9a-f]{7,} \d{4}-\d{2}-\d{2} t {2}fix: concepts became references$/);
});

test('git_log filters by symbol and path, and says when nothing matches', () => {
  const root = repo();
  assert.match(gitLog(root, { symbol: 'helper' }).text, /add the helper/);
  assert.doesNotMatch(gitLog(root, { symbol: 'helper' }).text, /concepts/);
  assert.match(gitLog(root, { path: 'b.js' }).text, /concepts/);
  assert.equal(gitLog(root, { grep: 'nothing like this' }).text, 'no commits match');
});

test('a limit above the maximum is capped, and a nonsense one takes the default', () => {
  assert.equal(clamp(100000, LOG_LIMIT), 300);
  assert.equal(clamp('x', LOG_LIMIT), 50);
  assert.equal(clamp(-3, LOG_LIMIT), 50);
  assert.equal(clamp(5, LOG_LIMIT), 5);
  assert.ok(!gitLog(repo(), { limit: 100000 }).error);
});

test('an argument is never run by a shell, nor read as an option', () => {
  const root = repo();
  for (const grep of ['$(touch pwned)', '`touch pwned`', 'x; touch pwned'])
    assert.ok(!gitLog(root, { grep }).error, grep);
  assert.equal(existsSync(join(root, 'pwned')), false);
  // A path that looks like an option is only ever a path, after --.
  assert.match(gitLog(root, { path: '--output=pwned' }).text, /no commits match/);
  assert.equal(existsSync(join(root, 'pwned')), false);
});

test('an unknown tool or method is an error, a notification gets no answer', () => {
  assert.equal(handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, '/'), null);
  assert.equal(handle({ jsonrpc: '2.0', id: 1, method: 'nope' }, '/').error.code, -32601);
  assert.equal(
    handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x' } }, '/').error.code,
    -32602,
  );
});

const tool = (name) => TOOLS.find((t) => t.name === name).run;

const configured = (root, cfg) => {
  mkdirSync(join(root, '.claude'), { recursive: true });
  writeFileSync(
    join(root, '.claude', 'crew.config.json'),
    JSON.stringify({ project: 'T', verify: 'true', ...cfg }),
  );
};

test('git_show gives a commit with its files, or its diff for one path, and refuses an option', () => {
  const root = repo();
  const stat = gitShow(root, { commit: 'HEAD~1' }).text;
  assert.match(stat, /add the helper/);
  assert.match(stat, /a\.js \| 1 \+/);
  assert.match(gitShow(root, { commit: 'HEAD~1', path: 'a.js' }).text, /\+const helper = 1;/);
  assert.match(gitShow(root, { commit: '--output=pwned' }).error, /sha or a ref/);
  assert.match(gitShow(root, { commit: 'nope' }).error, /no such commit/);
  assert.equal(existsSync(join(root, 'pwned')), false);
});

test('git_diff_base shows the branch against the configured base', () => {
  const root = repo();
  configured(root, { baseBranch: 'main' });
  execFileSync('git', ['switch', '-q', '-c', 'crew/001-x'], { cwd: root });
  writeFileSync(join(root, 'c.js'), 'new\n');
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'c'], {
    cwd: root,
  });
  assert.match(gitDiffBase(root, { stat: true }).text, /c\.js +\| 1 \+/);
  assert.match(gitDiffBase(root, { path: 'c.js' }).text, /\+new/);
  assert.equal(gitDiffBase(root, { path: 'a.js' }).text, 'no changes');
  execFileSync('git', ['switch', '-q', 'main'], { cwd: root });
  assert.equal(gitDiffBase(root, {}).text, 'no changes', 'on the base branch itself');
  assert.match(gitDiffBase(root, { branch: 'crew/001-x', stat: true }).text, /c\.js/);
  assert.match(gitDiffBase(root, { branch: '--output=x' }).error, /branch name/);
});

test('the crew tools run crew, and refuse an argument that looks like an option', () => {
  const root = repo();
  configured(root, {});
  assert.match(tool('crew_work')(root, {}).text, /none recorded/);
  assert.match(tool('crew_work')(root, { name: '--help' }).error, /may not start with "-"/);
  assert.match(tool('graph_chain')(root, { text: '-x' }).error, /may not start with "-"/);
  assert.match(tool('graph_files')(root, { paths: ['a.js', '--html'] }).error, /--html/);
  assert.match(tool('graph_files')(root, { paths: [] }).error, /at least one/);
});

test('run_verify and run_prepare run the configured commands, take no arguments, and report failure', () => {
  const root = repo();
  configured(root, { verify: 'echo verified', prepare: ['echo prepared > made.txt'] });
  const verify = TOOLS.find((t) => t.name === 'run_verify');
  assert.deepEqual(Object.keys(verify.inputSchema.properties), ['task']);
  assert.match(
    verify.run(root, { command: 'touch pwned' }).text,
    /\$ echo verified\nverified\nexit 0/,
  );
  assert.equal(existsSync(join(root, 'pwned')), false, 'an argument is ignored');
  assert.match(tool('run_prepare')(root).text, /exit 0/);
  assert.ok(existsSync(join(root, 'made.txt')));
  configured(root, { verify: 'echo boom; exit 3' });
  assert.match(verify.run(root).error, /boom\nexit 3$/);
});

const gitIn = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();

const commit = (cwd, file, message) => {
  writeFileSync(join(cwd, file), 'x\n');
  gitIn(cwd, 'add', file);
  gitIn(cwd, 'commit', '-qm', message);
};

/** A home on main, with task 007 building in its own worktree; main is past the configured base. */
const bench = () => {
  const root = repo();
  gitIn(root, 'branch', 'base');
  commit(root, 'main-only.js', 'feat: on main only');
  writeFileSync(join(root, '.git', 'info', 'exclude'), '.claude/\nran.log\n');
  const trees = sandbox();
  // worktreeDir, so a detached worktree is still found by its folder.
  configured(root, { verify: 'ls; touch ran.log', worktreeDir: trees, baseBranch: 'base' });
  writeFileSync(join(root, '.claude', 'crew.local.json'), '{ "baseBranch": "main" }');
  writeTask(root, '007-thing.md', task());
  const tree = join(trees, 'T-007');
  gitIn(root, 'worktree', 'add', '-q', tree, '-b', 'crew/007-thing', 'main');
  // The committed configs say base; only crew.local.json makes it main.
  configured(tree, { verify: 'ls; touch ran.log', baseBranch: 'base' });
  writeFileSync(join(tree, '.claude', 'crew.local.json'), '{ "baseBranch": "main" }');
  commit(tree, 'task-only.js', 'feat: the task');
  return { root, tree };
};

test('run_verify with a task runs in its worktree, says so, and leaves the home alone', () => {
  const { root, tree } = bench();
  const out = tool('run_verify')(root, { task: '7' }).text;
  assert.ok(out.startsWith(`in ${tree} at ${gitIn(tree, 'rev-parse', 'HEAD')}\n`), out);
  assert.match(out, /task-only\.js/);
  assert.ok(existsSync(join(tree, 'ran.log')));
  assert.equal(existsSync(join(root, 'ran.log')), false);
  assert.match(tool('run_prepare')(root, { task: '007' }).text, /^in .*T-007 at /);
});

test('run_verify refuses, running nothing, without a worktree at the clean tip of the branch', () => {
  const { root, tree } = bench();
  const refused = (args, why) => {
    for (const name of ['run_prepare', 'run_verify'])
      assert.match(tool(name)(root, args).error ?? '', why, name);
    assert.equal(existsSync(join(tree, 'ran.log')), false);
    assert.equal(existsSync(join(root, 'ran.log')), false);
  };
  refused({}, /pass task: 007 is building/);
  refused({ task: '--help' }, /digits only/);
  refused({ task: '8' }, /no task 8/);

  writeFileSync(join(tree, 'loose.js'), 'x\n');
  refused({ task: '7' }, /uncommitted changes:\n\?\? loose\.js/);
  rmSync(join(tree, 'loose.js'));

  gitIn(tree, 'switch', '-q', '--detach', 'HEAD~1');
  refused({ task: '7' }, /not the tip of crew\/007-thing/);

  gitIn(root, 'worktree', 'remove', '--force', tree);
  refused({ task: '7' }, /no worktree/);
  writeTask(root, '007-thing.md', task({ status: 'review' }));
  refused({}, /pass task/);
});

test("git_diff_base with a task shows only its commits, against the worktree's base", () => {
  const { root } = bench();
  const out = gitDiffBase(root, { task: '7', stat: true }).text;
  assert.match(out, /task-only\.js/);
  assert.doesNotMatch(out, /main-only\.js/);
  assert.match(gitDiffBase(root, { branch: 'crew/007-thing', stat: true }).text, /task-only/);
  assert.match(gitDiffBase(root, { task: 'x' }).error, /digits only/);
});

test('long output is cut, and says how to get less', () => {
  const out = capped('x'.repeat(MAX_OUTPUT + 10), 'pass a path');
  assert.ok(out.length < MAX_OUTPUT + 100);
  assert.match(out, /cut at 40000 of 40010 characters; pass a path$/);
});
