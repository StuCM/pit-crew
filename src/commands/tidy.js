// Close finished work off, so the board, the pit wall and the digest show
// only what is still moving. A chat starting in the main checkout runs it
// unattended (--worktrees), and crew-close runs it by hand after a merge.
//
// First it settles statuses: a `ready` task whose stamped work is certain to
// be merged becomes `done`, and a `done` one whose branch is not merged goes
// back to `ready`. A worktree is removed only when its task is done, its work
// has landed, nothing is uncommitted and it is not locked. A merged branch is
// deleted with `git branch -d`; a squash-merged one needs `-D`, so its sha is
// logged first. Done tasks are filed after `archiveAfterDays`.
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
  statSync,
} from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { statuses } from '../lib/config.js';
import { branches, branchTip, currentBranch, git, gitLines, isAncestor } from '../lib/git.js';
import { worktrees } from '../lib/changes.js';
import { previewConfig } from '../lib/preview.js';
import { clearField, readTask, readTasks, setField, TASK_FILE } from '../lib/task.js';
import { readWorks } from '../lib/wall.js';
import {
  baseParts,
  baseRef,
  branchMerged,
  dirtyFiles,
  DONE_DIR,
  fetchBase,
  hasOwnCopy,
  homeConfig,
  inBase,
  isGone,
  isMerged,
  landed,
  readLiveTasks,
  readPr,
  takeLock,
  taskFor,
  taskTrees,
} from '../lib/worktrees.js';
import { run as board } from './board.js';
import { saveWork } from './work.js';

const DAY = 86_400_000;

// By name, not by config: the environment may have been renamed since.
const isPending = (status) => Boolean(status?.startsWith('pending-'));

const terminal = (cfg, task) => Boolean(statuses(cfg)[task.meta.status]?.terminal);

/** The tasks on the board with the status each should have, and `settled`: those whose file says another. */
const settle = (cfg, hasLanded, pr) => {
  const onMain = new Map(readTasks(join(cfg.root, cfg.tasksDir)).map((t) => [t.file, t]));
  const settled = [];
  const live = readLiveTasks(cfg);
  for (const task of live) {
    const { meta } = task;
    const main = onMain.get(task.file);
    const written = meta.status;
    // Closing renames the branch and adds the PR in main's file only.
    if (task.copy && main)
      for (const key of ['branch', 'url']) if (main.meta[key]) meta[key] = main.meta[key];
    // A signoff was once written to main's copy only, so it beats the worker's `pending`.
    if (main && terminal(cfg, main) && isPending(meta.status))
      Object.assign(meta, { status: main.meta.status, doneAt: main.meta.doneAt });

    const from = meta.status;
    if (from === 'ready' && hasLanded(task))
      Object.assign(meta, { status: 'done', doneAt: new Date().toISOString() });
    else if (
      from === 'done' &&
      branchTip(meta.branch, cfg.root) &&
      !hasLanded(task) &&
      branchMerged(cfg, task, pr) === false
    )
      Object.assign(meta, { status: 'ready', doneAt: undefined });
    if (meta.status !== from) settled.push({ task, from, written });
  }
  return { live, settled };
};

/** Task files in this checkout that git does not track, `own` aside: removing it would delete them. */
const heldTasks = (cfg, path, own) =>
  gitLines(['ls-files', '--others', '--', cfg.tasksDir], path)
    .map((file) => basename(file))
    .filter((name) => TASK_FILE.test(name) && name !== own);

/** What removing this worktree would lose or override, or null. */
export const inTheWay = (cfg, tree, task) => {
  const dirty = dirtyFiles(tree.path).length;
  if (dirty) return `${dirty} uncommitted change(s) — look first`;
  if (tree.locked) return 'locked';
  const others = heldTasks(cfg, tree.path, task.file).length;
  return others ? `it holds ${others} other task file(s)` : null;
};

/** Are the worktree's commits kept somewhere else? A detached head can carry some of its own. */
export const isSafe = (cfg, tree, task) => {
  if (tree.branch) return true;
  const tip = branchTip(task.meta.branch, cfg.root) ?? task.meta.gateSha;
  return isAncestor(tree.head, tip, cfg.root) || inBase(cfg, tree.head) || isMerged(cfg, tree.head);
};

const unproven = ({ id }) =>
  `task ${id}: its branch is merged, but its gate stamp does not cover it. If the work is finished: crew task ${id} set status done`;

const unclear = ({ id, meta }) =>
  meta.url
    ? `task ${id}: ready, but gh could not say whether ${meta.url} is merged`
    : `task ${id}: ready, but its branch has no work of its own. If it was done elsewhere, remove its worktree and branch, then crew task ${id} set status done`;

/** What a sweep would change and what it leaves: `run` does it, `untidy` counts it. */
const survey = (cfg, askGitHub) => {
  const asked = new Map();
  const pr = (at, url) => {
    if (!asked.has(url)) asked.set(url, askGitHub ? readPr(at, url) : null);
    return asked.get(url);
  };
  const known = new Map();
  const hasLanded = (task) => {
    if (!known.has(task.file)) known.set(task.file, landed(cfg, task, pr));
    return known.get(task.file);
  };

  const { live, settled } = settle(cfg, hasLanded, pr);
  const tasks = [...live, ...readTasks(join(cfg.root, cfg.tasksDir, DONE_DIR))];
  const local = new Set(branches(cfg.root));
  // Several tasks can share a branch: it is finished only when all of them are.
  const sharing = (task) =>
    task.meta.branch ? tasks.filter((t) => t.meta.branch === task.meta.branch) : [task];
  const finishedTask = (task) => {
    const owners = sharing(task);
    return owners.every((t) => terminal(cfg, t)) && owners.some((t) => hasLanded(t));
  };

  const preview = previewConfig(cfg)?.dir;
  const gone = [];
  const finished = [];
  const pending = [];
  const kept = [];
  const spare = [];
  // Branches a worktree that stays has out, or, when detached, still builds for.
  const held = new Set([currentBranch(cfg.root), baseParts(cfg).name]);

  for (const tree of taskTrees(cfg)) {
    if (isGone(tree)) {
      if (!tree.locked) gone.push(tree);
      continue;
    }
    // A task's folder reused for another branch is no longer that task's tree.
    const found = taskFor(cfg, tasks, tree);
    const task = found && (!tree.branch || tree.branch === found.meta.branch) ? found : null;
    if (!task) {
      const free = tree.path !== preview && !tree.locked && !heldTasks(cfg, tree.path).length;
      if (free && isMerged(cfg, tree.branch ?? tree.head) && !dirtyFiles(tree.path).length)
        spare.push(tree);
      continue;
    }

    // Signoff reads main's copy, so a waiting task's must get there while its tree stays.
    if (statuses(cfg)[task.meta.status]?.pendingEnv) {
      const refs = [tree.branch ?? tree.head];
      if (local.has(task.meta.branch)) refs.push(task.meta.branch);
      if (refs.every((ref) => isMerged(cfg, ref)) && !dirtyFiles(tree.path).length)
        pending.push({ tree, task });
      continue;
    }
    if (!sharing(task).every((t) => terminal(cfg, t))) continue;
    if (!finishedTask(task) || !isSafe(cfg, tree, task)) {
      kept.push(`${tree.path}: done, but its gate stamp does not show that this work is merged`);
      continue;
    }
    const why = inTheWay(cfg, tree, task);
    if (why) kept.push(`${tree.path}: merged, but ${why}`);
    else finished.push({ tree, task });
  }
  const leaving = new Set([...gone, ...finished.map(({ tree }) => tree)].map((tree) => tree.path));
  for (const tree of worktrees(cfg.root))
    if (!leaving.has(tree.path)) held.add(tree.branch ?? taskFor(cfg, tasks, tree)?.meta.branch);

  for (const task of live) {
    if (task.meta.status !== 'ready' || hasLanded(task)) continue;
    const merged = branchMerged(cfg, task, pr);
    if (merged) kept.push(unproven(task));
    else if (merged === null) kept.push(unclear(task));
  }

  const deletable = [];
  for (const branch of local) {
    if (held.has(branch)) continue;
    const owner = tasks.find((t) => t.meta.branch === branch);
    const sha = branchTip(branch, cfg.root);
    const deletes = owner
      ? finishedTask(owner) ||
        (sharing(owner).every((t) => terminal(cfg, t)) && isMerged(cfg, branch) && inBase(cfg, sha))
      : // No task, so no -D: count only what -d will take.
        branch.startsWith(cfg.branchPrefix) &&
        isMerged(cfg, branch) &&
        isAncestor(branch, 'HEAD', cfg.root);
    if (deletes) deletable.push({ branch, sha, owner });
  }

  const due = live.filter((task) => {
    if (!terminal(cfg, task)) return false;
    // Main's file lacks what the worker wrote until its worktree goes and the copy is brought over.
    if (task.copy && !finished.some((f) => f.task === task)) return false;
    const merged =
      !local.has(task.meta.branch) || hasLanded(task) || isMerged(cfg, task.meta.branch);
    return merged && isDue(cfg, task);
  });
  return { live, tasks, settled, gone, finished, pending, kept, spare, deletable, due };
};

/** Has a done task been done for `archiveAfterDays`? One from before `doneAt` counts from its file's last change. */
const isDue = (cfg, task) => {
  const days = cfg.archiveAfterDays;
  if (!Number.isInteger(days) || days < 0) return false;
  const at = Date.parse(task.meta.doneAt) || statSync(task.copy ?? task.path).mtimeMs;
  return Date.now() - at >= days * DAY;
};

/** What tidy would do, without doing it or asking GitHub: the digest reads this at every chat start. */
export const untidy = (config) => {
  const { gone, finished, deletable, due } = survey(homeConfig(config), false);
  return {
    worktrees: gone.length + finished.length,
    branches: deletable.length,
    tasks: due.length,
  };
};

/** One line for the digest, or null when there is nothing to tidy. */
export const untidyLine = (counts) => {
  const parts = [
    counts.worktrees && `${counts.worktrees} finished worktree(s)`,
    counts.branches && `${counts.branches} merged branch(es)`,
    counts.tasks && `${counts.tasks} done task(s) to file`,
  ].filter(Boolean);
  return parts.length ? `  Tidy: ${parts.join(', ')} — crew tidy` : null;
};

// The front page reads an id off every log line, so a removal with no task goes by its name.
export const record = (cfg, task, entry) => {
  const file = join(cfg.root, cfg.log);
  mkdirSync(dirname(file), { recursive: true });
  const id = task?.id ?? entry.work ?? basename(entry.branch ?? entry.worktree);
  const line = { at: new Date().toISOString(), event: 'tidy', id, slug: task?.meta.slug };
  appendFileSync(file, `${JSON.stringify({ ...line, ...entry })}\n`);
};

const statusIn = (path) => {
  try {
    return readTask(path).meta.status;
  } catch {
    return null;
  }
};

/** Does the task's file say done now, whatever it said when it was first read? */
const isDone = (task) => {
  // The copy goes with its worktree, and main's file is then the only one.
  const status = (task.copy && statusIn(task.copy)) ?? statusIn(task.path);
  if (task.copy && isPending(status)) return statusIn(task.path) === 'done';
  return status === 'done';
};

const writeStatus = (path, { status, doneAt }) => {
  setField(path, 'status', status);
  if (doneAt) setField(path, 'doneAt', doneAt);
  else clearField(path, 'doneAt');
};

const tidy = (cfg, { dry, sweepOnly }) => {
  const { root } = cfg;
  const say = (line) => console.log(`${dry ? 'would ' : ''}${line}`);
  const { live, tasks, settled, gone, finished, pending, kept, spare, deletable, due } = survey(
    cfg,
    true,
  );
  // Asking GitHub takes seconds, and a person or a worker can change things meanwhile.
  const stillDone = (task) => {
    const { branch } = task.meta;
    return dry || (branch ? tasks.filter((t) => t.meta.branch === branch) : [task]).every(isDone);
  };

  // 1. Statuses, before anything is removed on the strength of them.
  for (const { task, from, written } of settled) {
    const { status } = task.meta;
    say(`set    ${task.id} ${status} (was ${from})`);
    if (dry) continue;
    if (statusIn(task.copy ?? task.path) !== written) continue;
    // Both files: a worker's own copy is the one read, and main's is the one left after it.
    for (const path of [task.copy, task.path]) if (path) writeStatus(path, task.meta);
    record(cfg, task, { event: status, from });
  }

  // A task handed over before tasks had one file has its final status and notes in its worktree only.
  const keepCopy = ({ tree, task }) => {
    const theirs = join(tree.path, cfg.tasksDir, task.file);
    if (!hasOwnCopy(cfg, tree.path, task.file)) return;
    if (readFileSync(task.path, 'utf8') === readFileSync(theirs, 'utf8')) return;
    say(`keep   ${relative(root, task.path)} from the worktree`);
    if (dry) return;
    copyFileSync(theirs, task.path);
    // The worker's copy can be older than a signoff.
    writeStatus(task.path, task.meta);
    for (const key of ['branch', 'url'])
      if (task.meta[key]) setField(task.path, key, task.meta[key]);
  };
  pending.forEach((entry) => keepCopy(entry));

  // 2. Worktrees whose task is done, landed and committed.
  const stuck = new Set();
  for (const { tree, task } of finished) {
    const moved = git(['rev-parse', 'HEAD'], tree.path)?.trim() !== tree.head;
    if (moved || !stillDone(task)) {
      stuck.add(task.meta.branch);
      kept.push(`${tree.path}: changed while crew was looking at it`);
      continue;
    }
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
        record(cfg, taskFor(cfg, tasks, tree), {
          worktree: tree.path,
          branch: tree.branch,
          sha: tree.head,
        });
    }
  }

  // 3. Merged task branches no worktree still holds.
  for (const { branch, sha, owner } of deletable) {
    if (stuck.has(branch)) continue;
    if (branchTip(branch, root) !== sha || (owner && !stillDone(owner))) {
      kept.push(`${branch}: changed while crew was looking at it`);
      continue;
    }
    say(`delete branch ${branch}`);
    if (dry) continue;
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

  // 4. Works whose tasks are all done. Before filing, which takes tasks out of `live`.
  for (const work of readWorks(root)) {
    const mine = live.filter((t) => t.meta.work === work.slug);
    if (work.stage === 'closed' || !mine.length || !mine.every((t) => terminal(cfg, t))) continue;
    if (!mine.every((t) => stillDone(t))) continue;
    say(`close  work ${work.slug}`);
    if (dry) continue;
    saveWork(root, { ...work, stage: 'closed' });
    record(cfg, null, { event: 'close work', work: work.slug });
  }

  // 5. Tasks done for long enough leave the board.
  const chats = [];
  for (const task of due) {
    const to = join(root, cfg.tasksDir, DONE_DIR, task.file);
    const copyStays = task.copy && existsSync(task.copy);
    if (!dry && (copyStays || statusIn(task.path) !== 'done')) continue;
    if (existsSync(to)) {
      kept.push(`${task.file}: ${DONE_DIR}/ already has a task of that name`);
      continue;
    }
    say(`file   ${task.file} under ${cfg.tasksDir}/${DONE_DIR}/`);
    if (!dry) {
      mkdirSync(dirname(to), { recursive: true });
      renameSync(task.path, to);
      record(cfg, task, { filed: relative(root, to) });
    }
    chats.push(
      `  Task ${task.id}: ${task.title}${task.meta.session ? `  (session ${task.meta.session})` : ''}`,
    );
  }
  if (!dry && (settled.length || chats.length)) board(cfg);

  // Nobody reads what the sweep at a chat's start says; the log has what it did.
  if (sweepOnly) return 0;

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

export const run = (config, args = []) => {
  const dry = args.includes('--dry-run');
  const sweepOnly = args.includes('--worktrees');
  const cfg = homeConfig(config);
  const release = dry ? () => {} : takeLock(cfg.root);
  if (!release) {
    console.log('tidy: another crew is tidying here already');
    return 0;
  }
  try {
    if (sweepOnly && !dry) fetchBase(cfg);
    if (!baseRef(cfg)) {
      console.error(`tidy: no ${cfg.baseBranch} branch here, so nothing can be called merged`);
      return 1;
    }
    return tidy(cfg, { dry, sweepOnly });
  } finally {
    release();
  }
};
