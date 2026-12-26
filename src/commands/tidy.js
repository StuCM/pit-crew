// Close finished work off, so the board, the pit wall and the digest show
// only what is still moving. crew-close runs it after a merge, and a chat
// starting in the main checkout runs the worktree part (--worktrees).
//
// A worktree is removed only when its task is finished, its work is in the
// base branch, nothing is uncommitted and it is not locked. A merged branch is
// deleted with `git branch -d`; a finished task's squash-merged one needs
// `-D`, so its sha is logged first.
//
// There is no hook for a chat being archived, so this cannot run then. It
// names the chats whose work is finished instead, for the person to archive.

import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
} from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { statuses } from '../lib/config.js';
import { branches, git, gitLines } from '../lib/git.js';
import { worktrees } from '../lib/changes.js';
import { previewConfig } from '../lib/preview.js';
import { readTasks, setField } from '../lib/task.js';
import { readWorks } from '../lib/wall.js';
import { baseRef, dirtyFiles, isGone, isMerged, readLiveTasks, taskFor } from '../lib/worktrees.js';
import { mainRoot, saveWork } from './work.js';

/** Where finished task files go: out of every view, still on disk, still holding their ids. */
export const DONE_DIR = 'done';

const terminal = (cfg, task) => Boolean(statuses(cfg)[task.meta.status]?.terminal);

/** What a sweep would remove and what it leaves: `run` does it, `untidy` counts it. */
const survey = (cfg) => {
  // A signoff is written to main's copy only, so a finished status there beats the worker's.
  const onMain = readTasks(join(cfg.root, cfg.tasksDir)).filter((t) => terminal(cfg, t));
  const signedOff = new Map(onMain.map((t) => [t.file, t.meta.status]));
  const live = readLiveTasks(cfg);
  for (const task of live) task.meta.status = signedOff.get(task.file) ?? task.meta.status;
  const tasks = [...live, ...readTasks(join(cfg.root, cfg.tasksDir, DONE_DIR))];
  const local = new Set(branches(cfg.root));
  const preview = previewConfig(cfg)?.dir;
  const [main, ...trees] = worktrees(cfg.root);
  const gone = [];
  const finished = [];
  const pending = [];
  const kept = [];
  const spare = [];
  const held = new Set([main?.branch]);

  for (const tree of trees) {
    if (isGone(tree)) {
      if (tree.locked) held.add(tree.branch);
      else gone.push(tree);
      continue;
    }
    // A task's folder reused for another branch is no longer that task's tree.
    const found = taskFor(cfg, tasks, tree);
    const task = found && (!tree.branch || tree.branch === found.meta.branch) ? found : null;
    const refs = [tree.branch ?? tree.head];
    if (task && local.has(task.meta.branch)) refs.push(task.meta.branch);
    // A just-dispatched branch has no commits and so counts as merged: the status protects it.
    const waiting = Boolean(task && statuses(cfg)[task.meta.status]?.pendingEnv);
    const over =
      (!task || waiting || terminal(cfg, task)) && refs.every((ref) => isMerged(cfg, ref));
    const dirty = over ? dirtyFiles(tree.path) : [];
    // Signoff reads main's copy, so a waiting task's must get there while its tree stays.
    if (waiting) {
      if (over && !dirty.length) pending.push({ tree, task });
      held.add(tree.branch ?? task.meta.branch);
      continue;
    }
    if (over && !dirty.length && !tree.locked) {
      if (task) {
        finished.push({ tree, task });
        continue;
      }
      if (tree.path !== preview) spare.push(tree);
    } else if (over && task) {
      const why = dirty.length ? `${dirty.length} uncommitted change(s) — look first` : 'locked';
      kept.push(`${tree.path}: merged, but ${why}`);
    }
    // A detached tree still holds its task's branch: the live status is read from the two together.
    held.add(tree.branch ?? task?.meta.branch);
  }

  const merged = [...local].filter((b) => b.startsWith(cfg.branchPrefix) && isMerged(cfg, b));
  const deletable = merged.filter((branch) => {
    if (held.has(branch)) return false;
    const owner = tasks.find((t) => t.meta.branch === branch);
    if (owner) return terminal(cfg, owner);
    // No task, so no -D: count only what -d will take.
    return git(['merge-base', '--is-ancestor', branch, 'HEAD'], cfg.root) !== null;
  });
  return { tasks, gone, finished, pending, kept, spare, merged, deletable };
};

/** What tidy would do, without doing it: the digest reads this. */
export const untidy = (config) => {
  const cfg = { ...config, root: mainRoot(config) };
  const { gone, finished, merged, deletable } = survey(cfg);
  // Removing a tree brings the worker's copy of its task over first.
  const moved = new Map(finished.map(({ task }) => [task.file, task]));
  const local = new Set(branches(cfg.root));
  return {
    worktrees: gone.length + finished.length,
    branches: deletable.length,
    tasks: readTasks(join(cfg.root, cfg.tasksDir)).filter((main) => {
      const task = moved.get(main.file) ?? main;
      return (
        terminal(cfg, task) && !(local.has(task.meta.branch) && !merged.includes(task.meta.branch))
      );
    }).length,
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

// The front page reads an id off every log line, so a removal with no task goes by its name.
const record = (cfg, task, entry) => {
  const file = join(cfg.root, cfg.log);
  mkdirSync(dirname(file), { recursive: true });
  const id = task?.id ?? basename(entry.branch ?? entry.worktree);
  const line = { at: new Date().toISOString(), event: 'tidy', id, slug: task?.meta.slug };
  appendFileSync(file, `${JSON.stringify({ ...line, ...entry })}\n`);
};

export const run = (config, args = []) => {
  const dry = args.includes('--dry-run');
  const sweepOnly = args.includes('--worktrees');
  const say = (line) => console.log(`${dry ? 'would ' : ''}${line}`);
  const root = mainRoot(config);
  const cfg = { ...config, root };
  if (!baseRef(cfg)) {
    console.error(`tidy: no ${cfg.baseBranch} branch here, so nothing can be called merged`);
    return 1;
  }
  const { tasks: known, gone, finished, pending, kept, spare, merged, deletable } = survey(cfg);

  // The worker's copy of the task file has its final status and notes, and is never committed.
  // An unmodified tracked copy is only as new as the branch, so main's wins over it.
  const keepCopy = ({ tree, task }) => {
    const rel = join(cfg.tasksDir, task.file);
    const theirs = join(tree.path, rel);
    const changed = gitLines(['status', '--porcelain', '--ignored', '--', rel], tree.path);
    if (!changed.length || !existsSync(theirs)) return;
    if (readFileSync(task.path, 'utf8') === readFileSync(theirs, 'utf8')) return;
    say(`keep   ${relative(root, task.path)} from the worktree`);
    if (dry) return;
    copyFileSync(theirs, task.path);
    // The worker's copy can be older than a signoff.
    setField(task.path, 'status', task.meta.status);
  };
  pending.forEach((entry) => keepCopy(entry));

  // 1. Worktrees whose task is finished, merged and committed.
  const stuck = new Set();
  for (const { tree, task } of finished) {
    keepCopy({ tree, task });
    say(`remove worktree ${tree.path}`);
    if (dry) continue;
    if (git(['worktree', 'remove', tree.path], root) === null) {
      stuck.add(task.meta.branch);
      kept.push(`${tree.path}: git would not remove it`);
    } else record(cfg, task, { worktree: tree.path, branch: tree.branch, sha: tree.head });
  }
  if (gone.length) {
    say('prune  worktrees already gone from disk');
    if (!dry) {
      git(['worktree', 'prune'], root);
      for (const tree of gone)
        record(cfg, taskFor(cfg, known, tree), {
          worktree: tree.path,
          branch: tree.branch,
          sha: tree.head,
        });
    }
  }

  // 2. Merged task branches no worktree still holds.
  for (const branch of deletable) {
    if (stuck.has(branch)) continue;
    say(`delete branch ${branch}`);
    if (dry) continue;
    const sha = git(['rev-parse', branch], root)?.trim();
    const owner = known.find((t) => t.meta.branch === branch);
    if (git(['branch', '-d', branch], root) !== null) {
      record(cfg, owner, { branch, sha });
    } else if (owner) {
      // Squash-merged: -d cannot see it. The sha goes on record first, so it can be restored.
      record(cfg, owner, { branch, sha, forcing: true });
      if (git(['branch', '-D', branch], root) === null) {
        kept.push(`${branch}: git branch -D refused it`);
        continue;
      }
      record(cfg, owner, { branch, sha, forced: true });
      say(`force  ${branch} was at ${sha}`);
    } else kept.push(`${branch}: git branch -d refused it`);
  }

  // The session hook's part: it files nothing, closes nothing and lists nothing.
  if (sweepOnly) return 0;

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
  if (spare.length) {
    const lines = spare.map((t) => `  git worktree remove '${t.path}'`);
    console.log(
      ['', "Merged and clean, but no task of crew's; yours to remove:", ...lines].join('\n'),
    );
  }
  if (!dry && !chats.length && !kept.length) console.log('tidy: done');
  return 0;
};
