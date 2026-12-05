// Close finished work off, so the board, the pit wall and the digest show
// only what is still moving. crew-close runs it after a merge; run it by hand
// whenever the digest says there is tidying to do.
//
// Nothing unmerged or uncommitted is touched. A worktree is removed only when
// it is clean and its commits are in the base branch; a branch is deleted only
// with `git branch -d`, which refuses an unmerged one itself.
//
// There is no hook for a chat being archived, so this cannot run then. It
// names the chats whose work is finished instead, for the person to archive.

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { statuses } from '../lib/config.js';
import { branches, git, gitLines } from '../lib/git.js';
import { worktrees } from '../lib/changes.js';
import { readTasks } from '../lib/task.js';
import { readWorks } from '../lib/wall.js';
import { baseRef, dirtyFiles, isGone, isMerged, readLiveTasks, taskFor } from '../lib/worktrees.js';
import { mainRoot, saveWork } from './work.js';

/** Where finished task files go: out of every view, still on disk, still holding their ids. */
export const DONE_DIR = 'done';

const terminal = (cfg, task) => Boolean(statuses(cfg)[task.meta.status]?.terminal);

/** Task branches whose commits are all in the base branch. */
const mergedTaskBranches = (cfg, base) =>
  base
    ? gitLines(['branch', '--merged', base, '--format=%(refname:short)'], cfg.root).filter((b) =>
        b.startsWith(cfg.branchPrefix),
      )
    : [];

/** What tidy would do, without doing it: the digest reads this. */
export const untidy = (cfg) => {
  const base = baseRef(cfg);
  const merged = mergedTaskBranches(cfg, base);
  const trees = worktrees(cfg.root).slice(1);
  const held = new Set(trees.map((t) => t.branch).filter(Boolean));
  const tasks = readTasks(join(cfg.root, cfg.tasksDir));
  const local = new Set(branches(cfg.root));
  return {
    worktrees: trees.filter(
      (t) => isGone(t) || (isMerged(cfg, base, t.branch ?? t.head) && !dirtyFiles(t.path).length),
    ).length,
    branches: merged.filter((b) => !held.has(b)).length,
    tasks: tasks.filter(
      (t) => terminal(cfg, t) && !(local.has(t.meta.branch) && !merged.includes(t.meta.branch)),
    ).length,
  };
};

/** One line for the digest, or null when there is nothing to tidy. */
export const untidyLine = (counts) => {
  const parts = [
    counts.worktrees && `${counts.worktrees} finished worktree(s)`,
    counts.branches && `${counts.branches} merged branch(es)`,
    counts.tasks && `${counts.tasks} done task(s) still on the board`,
  ].filter(Boolean);
  return parts.length ? `  Tidy: ${parts.join(', ')} — crew tidy` : null;
};

export const run = (cfg, args = []) => {
  const dry = args.includes('--dry-run');
  const say = (line) => console.log(`${dry ? 'would ' : ''}${line}`);
  const root = mainRoot(cfg);
  const base = baseRef(cfg);
  if (!base) {
    console.error(`tidy: no ${cfg.baseBranch} branch here, so nothing can be called merged`);
    return 1;
  }
  const live = readLiveTasks(cfg);
  const kept = [];
  const removed = new Set();

  // 1. Worktrees whose work is merged and committed.
  let pruned = false;
  for (const tree of worktrees(cfg.root).slice(1)) {
    if (isGone(tree)) {
      pruned = true;
      continue;
    }
    const task = taskFor(cfg, live, tree);
    if (!isMerged(cfg, base, tree.branch ?? tree.head)) continue;
    const dirty = dirtyFiles(tree.path);
    if (dirty.length) {
      kept.push(`${tree.path}: merged, but ${dirty.length} uncommitted change(s) — look first`);
      continue;
    }
    // The worker's copy of the task file has its final status and notes, and is never committed.
    if (task) {
      const rel = join(cfg.tasksDir, task.file);
      const theirs = join(tree.path, rel);
      const ours = join(root, rel);
      const same = existsSync(ours) && readFileSync(ours, 'utf8') === readFileSync(theirs, 'utf8');
      if (existsSync(theirs) && !same) {
        say(`keep   ${rel} from the worktree`);
        if (!dry) copyFileSync(theirs, join(root, rel));
      }
    }
    say(`remove worktree ${tree.path}`);
    if (!dry && git(['worktree', 'remove', tree.path], cfg.root) === null)
      kept.push(`${tree.path}: git would not remove it — is it locked?`);
    else removed.add(tree.path);
  }
  if (pruned) {
    say('prune  worktrees already gone from disk');
    if (!dry) git(['worktree', 'prune'], cfg.root);
  }

  // 2. Merged task branches no worktree still holds.
  const held = new Set(
    worktrees(cfg.root)
      .filter((t) => !removed.has(t.path))
      .map((t) => t.branch)
      .filter(Boolean),
  );
  const merged = mergedTaskBranches(cfg, base);
  for (const branch of merged) {
    if (held.has(branch)) continue;
    say(`delete branch ${branch}`);
    if (!dry && git(['branch', '-d', branch], cfg.root) === null)
      kept.push(`${branch}: git branch -d refused it`);
  }

  // 3. Works whose tasks are all done.
  const tasks = readTasks(join(root, cfg.tasksDir));
  for (const work of readWorks(root)) {
    const mine = tasks.filter((t) => t.meta.work === work.slug);
    if (work.stage === 'closed' || !mine.length || !mine.every((t) => terminal(cfg, t))) continue;
    say(`close  work ${work.slug}`);
    if (!dry) saveWork(root, { ...work, stage: 'closed' });
  }

  // 4. Done tasks whose branch is gone or merged leave the board.
  const local = new Set(branches(cfg.root));
  const chats = [];
  for (const task of tasks) {
    if (!terminal(cfg, task)) continue;
    const branch = task.meta.branch;
    if (local.has(branch) && !merged.includes(branch)) continue;
    say(`file   ${task.file} under ${cfg.tasksDir}/${DONE_DIR}/`);
    if (!dry) {
      mkdirSync(join(root, cfg.tasksDir, DONE_DIR), { recursive: true });
      renameSync(task.path, join(root, cfg.tasksDir, DONE_DIR, task.file));
    }
    chats.push(
      `  Task ${task.id}: ${task.title}${task.meta.session ? `  (session ${task.meta.session})` : ''}`,
    );
  }

  if (chats.length)
    console.log(['', 'Finished; archive their chats if still open:', ...chats].join('\n'));
  if (kept.length) console.log(['', 'Left alone:', ...kept.map((k) => `  ${k}`)].join('\n'));
  if (!dry && !chats.length && !kept.length) console.log('tidy: done');
  return 0;
};
