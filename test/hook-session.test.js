import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run as sessionHook } from '../src/commands/hook-session.js';
import { config, sandbox, writeTask } from './helpers.js';

const CLI = new URL('../src/cli.js', import.meta.url).pathname;
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' });
const hook = (cwd, input = '') =>
  execFileSync('node', [CLI, 'hook', 'session'], { cwd, encoding: 'utf8', input });
const say = (cwd, id) =>
  JSON.parse(hook(cwd, JSON.stringify({ session_id: id }))).hookSpecificOutput.additionalContext;
const claim = (cwd, id) => execFileSync('node', [CLI, 'orchestrator', 'claim', id], { cwd });

const repo = (crew) => {
  const root = sandbox();
  sh(root, 'init', '-q', '-b', 'main');
  if (crew) {
    mkdirSync(join(root, '.claude'), { recursive: true });
    writeFileSync(join(root, '.claude', 'crew.config.json'), '{"project":"t","verify":"true"}');
  }
  return root;
};

/** A worker's place: a worktree of `root` on a task branch, with crew's config copied in as dispatch leaves it. */
const worktree = (root) => {
  execFileSync(
    'git',
    ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x'],
    { cwd: root },
  );
  const path = `${root}-007`;
  sh(root, 'worktree', 'add', '-q', '-b', 'crew/007-thing', path);
  mkdirSync(join(path, '.claude'), { recursive: true });
  writeFileSync(join(path, '.claude', 'crew.config.json'), '{"project":"t","verify":"true"}');
  return path;
};

test('a crew repository starts its session told to route work through crew-spec', () => {
  const out = JSON.parse(hook(repo(true)));
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(out.hookSpecificOutput.additionalContext, /crew:crew-spec/);
});

test('a worker on its task branch, and a repository without crew, hear nothing', () => {
  assert.equal(hook(worktree(repo(true))), '');
  assert.equal(hook(repo(false)), '');
});

test('the main checkout left on a task branch is warned about, first', () => {
  const root = repo(true);
  sh(root, 'checkout', '-q', '-b', 'crew/007-thing');
  const said = say(root, 'a');
  assert.match(
    said,
    /^Note first: the main checkout is on crew\/007-thing, a crew task branch, not main\./,
  );
  assert.match(said, /git switch main/);
  assert.match(said, /crew:crew-spec/, 'and it is still told how the repository works');
});

test('the orchestrator, a side chat and an unclaimed repo each hear their own role', () => {
  const root = repo(true);
  const alone = say(root, 'a');
  assert.match(alone, /This chat can take a piece of work from start to finish.*session id is a\./);
  assert.match(alone, /crew work <slug> lead/);
  assert.doesNotMatch(alone, /coordinator|orchestrator/i);
  claim(root, 'a');
  assert.match(say(root, 'a'), /You are the coordinator for t, titled Coordinator · t/);
  assert.match(
    say(root, 'b'),
    /Coordinator · t is the coordinator.*You are a side chat.*Your session id is b\./,
  );
});

test('a side chat takes its own work, tells the coordinator, and stops only for a clash', () => {
  const root = repo(true);
  claim(root, 'a');
  const side = say(root, 'b');
  assert.match(side, /can take a piece of work from start to finish/);
  assert.match(side, /send it one short heads-up .* carry on without waiting/);
  assert.match(side, /Stop only for a clash: .* Put that to the coordinator/);
  const coordinator = say(root, 'a');
  assert.match(coordinator, /sends you a heads-up once its card is approved, and carries on/);
  assert.match(coordinator, /sends you a clash is waiting: settle it/);
});

test('every role text tells a card-started worker that its prompt wins', () => {
  const root = repo(true);
  const worker = /you are its worker and nothing else: enter its worktree/;
  assert.match(say(root, 'a'), worker);
  claim(root, 'a');
  assert.match(say(root, 'a'), worker);
  assert.match(say(root, 'b'), worker);
});

test('empty or invalid stdin still gets the text for a repo with no coordinator', () => {
  const root = repo(true);
  for (const input of ['', 'not json']) {
    assert.match(
      JSON.parse(hook(root, input)).hookSpecificOutput.additionalContext,
      /This chat can take a piece of work/,
    );
  }
});

test('the hook puts the plugin bin on PATH once, and only when CLAUDE_ENV_FILE is set', () => {
  const root = repo(true);
  const envFile = join(root, 'env.sh');
  const run = (env) =>
    execFileSync('node', [CLI, 'hook', 'session'], {
      cwd: root,
      input: '',
      env: { ...process.env, ...env },
    });
  run({ CLAUDE_ENV_FILE: envFile });
  run({ CLAUDE_ENV_FILE: envFile });
  const lines = readFileSync(envFile, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^export PATH=".*\/bin:\$PATH"$/);
  // unset: exits 0 (execFileSync throws otherwise) and writes no file
  const env = { ...process.env };
  delete env.CLAUDE_ENV_FILE;
  const before = readdirSync(root);
  execFileSync('node', [CLI, 'hook', 'session'], { cwd: root, input: '', env });
  assert.deepEqual(readdirSync(root), before);
});

const sayWith = (cwd, payload) =>
  JSON.parse(hook(cwd, JSON.stringify(payload))).hookSpecificOutput.additionalContext;

const withWork = () => {
  const root = repo(true);
  mkdirSync(join(root, '.claude', 'crew', 'work'), { recursive: true });
  writeFileSync(
    join(root, '.claude', 'crew', 'work', 'smm.json'),
    JSON.stringify({
      title: 'SMM labels',
      stage: 'build',
      decisions: [{ at: '2026-12-01', text: 'no converter' }],
    }),
  );
  return root;
};

test('after a compaction the coordinating chat is handed the digest as the record', () => {
  const text = sayWith(withWork(), { session_id: 'a', source: 'compact' });
  assert.match(text, /just compacted.*Treat this digest as the record/s);
  assert.match(text, /Where things stand — t/);
  assert.match(text, /2026-12-01 {2}no converter/);
});

test('a fresh start gets the digest too; a side chat and an empty repo do not', () => {
  const root = withWork();
  assert.match(sayWith(root, { session_id: 'a', source: 'startup' }), /Where things stand — t/);
  claim(root, 'a');
  assert.match(sayWith(root, { session_id: 'a', source: 'resume' }), /Where things stand — t/);
  assert.doesNotMatch(sayWith(root, { session_id: 'b', source: 'compact' }), /Where things stand/);
  assert.doesNotMatch(
    sayWith(repo(true), { session_id: 'a', source: 'compact' }),
    /Where things stand/,
  );
});

test('a worker on its task branch hears nothing, digest or not', () => {
  const path = worktree(withWork());
  assert.equal(hook(path, JSON.stringify({ session_id: 'a', source: 'compact' })), '');
});

test("a work's lead hears that it leads that work, and that work's digest, not the repo's", () => {
  const root = repo(true);
  mkdirSync(join(root, '.claude', 'crew', 'work'), { recursive: true });
  writeFileSync(
    join(root, '.claude', 'crew', 'work', 'smm.json'),
    JSON.stringify({ title: 'SMM labels', stage: 'spec' }),
  );
  writeFileSync(
    join(root, '.claude', 'crew', 'work', 'other.json'),
    JSON.stringify({ title: 'Other thing', stage: 'spec' }),
  );
  execFileSync('node', [CLI, 'work', 'smm', 'lead', 'L'], { cwd: root });
  assert.doesNotMatch(say(root, 'L'), /coordinator/i);
  claim(root, 'a');
  const said = say(root, 'L');
  assert.match(said, /You lead one piece of work in t: SMM labels \[smm\]/);
  assert.match(said, /crew task new <slug> --work smm/);
  assert.match(said, /is the coordinator: tell it what you are starting/);
  assert.match(said, /Stop only for a clash/);
  assert.match(said, /Where your work stands \(crew digest smm\)/);
  assert.doesNotMatch(said, /Other thing/);
  assert.doesNotMatch(said, /You are a side chat/);
});

test('a coordinator that leads a work of its own is still told it coordinates, with the whole digest', () => {
  const root = withWork();
  writeFileSync(
    join(root, '.claude', 'crew', 'work', 'other.json'),
    JSON.stringify({ title: 'Other thing', stage: 'spec' }),
  );
  claim(root, 'a');
  execFileSync('node', [CLI, 'work', 'smm', 'lead', 'a'], { cwd: root });
  const said = sayWith(root, { session_id: 'a', source: 'compact' });
  assert.match(said, /You are the coordinator for t/);
  assert.match(said, /sends you a clash is waiting/);
  assert.match(said, /You lead one piece of work in t: SMM labels \[smm\]/);
  assert.match(said, /Where things stand — t.*Other thing/s);
});

/** The hook run in-process, with the sweep recorded rather than started. */
const swept = (root, source) => {
  const roots = [];
  const output = [];
  const { write } = process.stdout;
  process.stdout.write = (chunk) => output.push(chunk);
  try {
    sessionHook(config(root), [], 'a', source, (at) => roots.push(at));
  } finally {
    process.stdout.write = write;
  }
  return { roots, output: output.join('') };
};

test('the sweep starts on startup only, from the main checkout only, and says nothing', () => {
  const root = repo(true);
  const started = swept(root, 'startup');
  assert.deepEqual(started.roots, [root]);
  assert.match(JSON.parse(started.output).hookSpecificOutput.additionalContext, /crew:crew-spec/);
  for (const source of ['resume', 'compact', 'clear', null])
    assert.deepEqual(swept(root, source).roots, [], String(source));
  const path = worktree(root);
  assert.deepEqual(swept(path, 'startup').roots, []);
  sh(path, 'switch', '-q', '-c', 'feature/x');
  assert.deepEqual(swept(path, 'startup').roots, [], 'a worktree on any branch');
});

test('a startup really removes a finished worktree, after the hook has returned', async () => {
  const root = repo(true);
  const path = worktree(root);
  execFileSync('rm', ['-r', join(path, '.claude')]);
  const start = sh(root, 'rev-parse', 'HEAD').trim();
  writeFileSync(join(path, 'work.txt'), 'x\n');
  sh(path, 'add', 'work.txt');
  sh(path, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'work');
  const sha = sh(path, 'rev-parse', 'HEAD').trim();
  sh(root, 'merge', '-q', '--ff-only', 'crew/007-thing');
  writeTask(
    root,
    '007-thing.md',
    `---\nid: 007\nstatus: ready\nbranch: crew/007-thing\ngate: pass\ngateSha: ${sha}\nstartSha: ${start}\n---\n`,
  );
  hook(root, JSON.stringify({ session_id: 'a', source: 'startup' }));
  for (let i = 0; i < 100 && existsSync(path); i++)
    // oxlint-disable-next-line no-await-in-loop -- polling a detached process
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(existsSync(path), false);
  assert.match(readFileSync(join(root, '.claude/tasks/007-thing.md'), 'utf8'), /status: done/);
});

test('a task branch renamed for its pull request is still one: the home is warned, its worker hears nothing', () => {
  const root = repo(true);
  const path = worktree(root);
  sh(path, 'branch', '-m', 'fix/thing');
  writeTask(root, '007-thing.md', '---\nid: 007\nstatus: ready\nbranch: fix/thing\n---\n');
  assert.equal(hook(path), '');
  sh(path, 'switch', '-q', '--detach');
  sh(root, 'switch', '-q', 'fix/thing');
  assert.match(
    say(root, 'a'),
    /^Note first: the main checkout is on fix\/thing, a crew task branch/,
  );
  sh(root, 'switch', '-q', '-c', 'fix/other');
  assert.doesNotMatch(say(root, 'a'), /Note first/);
});
