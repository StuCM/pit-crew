import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  agentsImportGaps,
  briefRestatedValues,
  run as doctor,
  taskStateLeaks,
  tooOldForMods,
} from '../src/commands/doctor.js';
import { config, sandbox, task, writeTask } from './helpers.js';

test('tooOldForMods compares against 2.1.286', () => {
  assert.equal(tooOldForMods('2.1.285 (Claude Code)'), true);
  assert.equal(tooOldForMods('2.0.999 (Claude Code)'), true);
  assert.equal(tooOldForMods('2.1.286 (Claude Code)\n'), false);
  assert.equal(tooOldForMods('2.1.293 (Claude Code)'), false);
  assert.equal(tooOldForMods('3.0.0'), false);
  assert.equal(tooOldForMods('garbage'), null);
  assert.equal(tooOldForMods(''), null);
});

test('a repository that tracks .claude/tasks is flagged', () => {
  const root = sandbox();
  const run = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  run('init', '-q', '-b', 'main');
  writeTask(root, '001-thing.md', task());
  run('add', '-A');

  const leaks = taskStateLeaks(root);
  assert.deepEqual(leaks.tracked, ['.claude/tasks/001-thing.md']);
  assert.ok(leaks.unignored.includes('.claude/tasks/'));
});

test('agentsImportGaps names CLAUDE.md files that do not import AGENTS.md', () => {
  const root = sandbox();
  assert.deepEqual(agentsImportGaps(root), []);
  writeFileSync(join(root, 'AGENTS.md'), 'rules\n');
  assert.deepEqual(agentsImportGaps(root), []);
  writeFileSync(join(root, 'CLAUDE.md'), 'mine\n');
  assert.deepEqual(agentsImportGaps(root), ['CLAUDE.md']);
  writeFileSync(join(root, 'CLAUDE.md'), '@AGENTS.md\n');
  assert.deepEqual(agentsImportGaps(root), []);
});

test('briefRestatedValues flags bare versions and ports only', () => {
  assert.deepEqual(briefRestatedValues('Arches 8.2.0a13'), [{ line: 1, value: '8.2.0a13' }]);
  assert.deepEqual(briefRestatedValues('ok\nthe stack on :8000'), [{ line: 2, value: ':8000' }]);
  assert.deepEqual(briefRestatedValues('listens on port 8500'), [{ line: 1, value: 'port 8500' }]);
  assert.deepEqual(briefRestatedValues('Arches version: see `pyproject.toml`'), []);
  assert.deepEqual(briefRestatedValues('```\narches==8.2.0a13\n```'), []);
  assert.deepEqual(briefRestatedValues('A plain sentence.'), []);
});

test('a ready task with no gate stamp is named while its branch is here', () => {
  const root = sandbox();
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  git('branch', 'crew/007-thing');
  writeTask(root, '007-thing.md', task({ status: 'ready' }));
  const said = [];
  const { log, error } = console;
  console.log = console.error = (line) => said.push(String(line));
  try {
    doctor(config(root));
  } finally {
    Object.assign(console, { log, error });
  }
  assert.match(said.join('\n'), /007-thing\.md is ready with no gate stamp/);
});
