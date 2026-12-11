// Do the task's new tests fail without the task's code?
//
// A test that passes on the base branch's code as well as on the task's
// proves nothing about the change: it may assert nothing, or test something
// that already worked. So the gate puts every changed source file back to its
// base version, runs only the task's new or changed test files, and expects
// at least one of them to fail. Then it puts the task's code back.
//
// It runs in place, in the worker's worktree, after the gate has checked the
// tree is clean: the dependencies and build output there are the ones the
// tests need, which a fresh checkout would not have. A refactor, whose tests
// should pass before and after, says `red: none` in its task file.
//
// Test paths are written by an agent, so they reach the shell only as
// arguments ("$@"), never pasted into the command.

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { git, gitLines } from './git.js';

export const DEFAULT_PATTERNS = [
  '**/test/**',
  '**/tests/**',
  '**/__tests__/**',
  '**/*.test.*',
  '**/*.spec.*',
  '**/test_*.py',
  '**/*_test.py',
  '**/*_test.go',
];

/** A glob (`**`, `*`, `?`) as a regular expression over repository paths. */
export const globRegex = (glob) => {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      // `**/` matches no directories as well as several.
      if (glob[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
};

export const isTest = (path, patterns = DEFAULT_PATTERNS) =>
  patterns.some((p) => globRegex(p).test(path));

/** The files the task changed against the base: `{ tests, sources }`, bookkeeping left out. */
export const changedFiles = (root, base, { patterns, skip = [] } = {}) => {
  const rows = gitLines(['diff', '--name-status', '--no-renames', `${base}...HEAD`], root).map(
    (line) => {
      const [status, path] = line.split('\t');
      return { status: status[0], path };
    },
  );
  const kept = rows.filter((r) => r.path && !skip.includes(r.path));
  return {
    tests: kept.filter((r) => r.status !== 'D' && isTest(r.path, patterns)).map((r) => r.path),
    sources: kept.filter((r) => !isTest(r.path, patterns)),
  };
};

const exists = (root, ref, path) => git(['cat-file', '-e', `${ref}:${path}`], root) !== null;

/**
 * Put each changed source file as it is on `base`, run `fn`, and put the
 * task's versions back, whatever `fn` did.
 */
export const withBaseSources = (root, base, sources, fn) => {
  const restore = [];
  const remove = [];
  try {
    for (const { path } of sources) {
      const full = join(root, path);
      if (exists(root, base, path)) {
        const text = execFileSync('git', ['show', `${base}:${path}`], { cwd: root });
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text);
        if (exists(root, 'HEAD', path)) restore.push(path);
        else remove.push(path);
      } else {
        rmSync(full, { force: true });
        restore.push(path);
      }
    }
    return fn();
  } finally {
    if (restore.length) git(['checkout', 'HEAD', '--', ...restore], root);
    for (const path of remove) rmSync(join(root, path), { force: true });
  }
};

/** Run the configured test command on these files; true if it passed. */
export const runTests = (root, command, files) => {
  const script = command.includes('{files}')
    ? command.replaceAll('{files}', '"$@"')
    : `${command} "$@"`;
  try {
    execFileSync('sh', ['-c', script, 'crew-red', ...files], { cwd: root, stdio: 'inherit' });
    return true;
  } catch {
    return false;
  }
};

/**
 * The check, for the gate: `{ ok, note }`. `ok` false only when the new tests
 * pass on the base's code; anything the check cannot judge is a note.
 */
export const checkRed = (cfg, task, base, skip, approved = task) => {
  // The worker edits its own task file, so `red: none` counts only when the
  // spec the person approved, in the main checkout, says it.
  if (String(task.meta.red ?? '') === 'none' && String(approved.meta.red ?? '') !== 'none')
    return {
      ok: false,
      note: '`red: none` is not in the approved spec: only the orchestrator decides a task is a refactor',
    };
  if (String(task.meta.red ?? '') === 'none')
    return { ok: true, note: 'red: none (a refactor): new tests are not run against the base' };
  const run = cfg.tests?.run;
  if (!run)
    return {
      ok: true,
      note: '`tests.run` is unset in crew.config.json: new tests were not run against the base',
    };
  const { tests, sources } = changedFiles(cfg.root, base, { patterns: cfg.tests.patterns, skip });
  if (!tests.length) return { ok: true, note: 'no new or changed test files' };
  if (!sources.length) return { ok: true, note: 'only tests changed: nothing to run them without' };
  console.log(`\n$ ${run}   # ${tests.length} test file(s), on the base's code`);
  const passed = withBaseSources(cfg.root, base, sources, () => runTests(cfg.root, run, tests));
  if (passed)
    return {
      ok: false,
      note: `the new tests pass on ${cfg.baseBranch}'s code too, so they do not test this change. Make one fail without it, or set \`red: none\` in the task if it is a refactor.`,
    };
  return { ok: true, note: `the new tests fail on ${cfg.baseBranch}'s code, as they should` };
};
