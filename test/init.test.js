import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chosen, ignoreTaskState } from '../src/commands/init.js';
import { sandbox } from './helpers.js';

const names = (args, opts) => chosen(args, opts).map((s) => s.name);

test('the default set is everything not marked off', () => {
  const got = names([]);
  assert.deepEqual(got, ['config', 'brief', 'tasks', 'hooks', 'scope', 'plans']);
  // The task template is only wanted by a project that means to edit it.
  assert.ok(!got.includes('template'));
});

test('--without drops sections and --only replaces the set', () => {
  assert.deepEqual(names(['--without=hooks,scope']), ['config', 'brief', 'tasks', 'plans']);
  assert.deepEqual(names(['--only=config,brief']), ['config', 'brief']);
});

test('--only can ask for a section that is off by default', () => {
  assert.deepEqual(names(['--only=template']), ['template']);
});

// The README documents the space-separated form. A flag that parses one
// spelling and silently ignores the other installs everything when you asked
// for two sections.
test('both --only a,b and --only=a,b are understood', () => {
  assert.deepEqual(names(['--only', 'config,brief']), names(['--only=config,brief']));
  assert.deepEqual(names(['--without', 'hooks,scope']), names(['--without=hooks,scope']));
});

test('a flag with nothing after it does not eat the next flag', () => {
  assert.deepEqual(names(['--only', '--list']), names([]));
});

// The whole point of --global: a repo should not get a second copy of hooks
// that a machine-wide hooksPath already delivers.
test('a global hooks path drops the hooks section, and nothing else', () => {
  const got = names([], { globalHooks: true });
  assert.ok(!got.includes('hooks'));
  assert.deepEqual(got, ['config', 'brief', 'tasks', 'scope', 'plans']);
});

test('--only overrides the global-hooks skip, for a repo that wants its own', () => {
  assert.deepEqual(names(['--only=hooks'], { globalHooks: true }), ['hooks']);
});

test('a misspelled section is refused, and the message lists the real ones', () => {
  assert.throws(
    () => chosen(['--without=hook']),
    (error) => {
      assert.match(error.message, /unknown section\(s\): hook/);
      assert.match(error.message, /known: config, brief, tasks, hooks, scope, plans/);
      return true;
    },
  );
});

test('the old --hook spelling still asks for the scope section', () => {
  assert.ok(names(['--hook']).includes('scope'));
  assert.ok(names(['--hook', '--without=scope']).includes('scope'));
});

test('init adds only the task-state ignores .gitignore is missing, once', () => {
  const root = sandbox();
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n.claude/tasks/');
  ignoreTaskState(root);
  ignoreTaskState(root);
  assert.equal(
    readFileSync(join(root, '.gitignore'), 'utf8'),
    'node_modules/\n.claude/tasks/\n.claude/plans/\n.claude/crew/work/\n.claude/crew/approved/\n.claude/crew/log.jsonl\n',
  );
});

test('init adds the scope and role hooks once, and keeps them on a re-run', async () => {
  const { addScopeHook } = await import('../src/commands/init.js');
  const root = sandbox();
  const quiet = console.log;
  console.log = () => {};
  try {
    addScopeHook(root);
    addScopeHook(root);
  } finally {
    console.log = quiet;
  }
  const settings = JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8'));
  const commands = settings.hooks.PreToolUse.flatMap((e) => e.hooks.map((h) => h.command));
  assert.deepEqual(commands, [
    'npx --no-install crew hook scope',
    'npx --no-install crew hook role',
  ]);
  assert.equal(settings.hooks.PreToolUse[1].matcher, 'Bash|Edit|Write|NotebookEdit');
});
