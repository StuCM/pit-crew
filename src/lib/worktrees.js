// Worktrees and the tasks in them: which task a worktree holds, whether its
// branch is merged, and where each task's one file is.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { CONFIG_PATH } from './config.js';
import { branches, currentBranch, git, gitLines } from './git.js';
import { worktrees } from './changes.js';
import { frontmatter, readTask, readTasks, TASK_FILE } from './task.js';

export const dirtyFiles = (path) => gitLines(['status', '--porcelain'], path);

export const isGone = (tree) => tree.prunable || !existsSync(tree.path);

export const baseRef = (cfg) =>
  [cfg.baseBranch, `origin/${cfg.baseBranch}`].find((ref) =>
    git(['rev-parse', '--verify', '--quiet', ref], cfg.root),
  ) ?? null;

/** Is the ref's work in the base, local or origin: as an ancestor, or squashed, so merging it adds nothing? */
export const isMerged = (cfg, ref) =>
  Boolean(ref) &&
  [cfg.baseBranch, `origin/${cfg.baseBranch}`].some((base) => {
    if (git(['merge-base', '--is-ancestor', ref, base], cfg.root) !== null) return true;
    // A conflict or a missing ref exits non-zero, and reads as not merged.
    const result = git(['merge-tree', '--write-tree', base, ref], cfg.root)?.split('\n')[0];
    return Boolean(result) && result === git(['rev-parse', `${base}^{tree}`], cfg.root)?.trim();
  });

/** The name worktrees are prefixed with: the project, else the folder. */
const projectName = (cfg) =>
  cfg.project && cfg.project !== 'CHANGE-ME' ? cfg.project : basename(cfg.root);

export const worktreePath = (cfg, task) =>
  resolve(cfg.root, cfg.worktreeDir, `${projectName(cfg)}-${task.id}`);

export const taskFor = (cfg, tasks, tree) =>
  // Branch before folder name: a task's folder can be reused for another task's branch.
  tasks.find((t) => tree.branch && t.meta.branch === tree.branch) ??
  tasks.find((t) => worktreePath(cfg, t) === tree.path) ??
  null;

const readText = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

const withText = (task, text) => ({
  ...task,
  text,
  meta: frontmatter(text),
  title: /^#\s+(.+)$/m.exec(text)?.[1].trim() ?? task.file,
});

/** `{ main, trees }`: git's main checkout, null if it has none to list, and every checkout on disk. */
const checkouts = (cfg) => {
  const [first, ...rest] = worktrees(cfg.root);
  let main = first ?? null;
  if (first && !existsSync(join(first.path, '.git'))) {
    // A submodule or a bare clone: git lists its own folder first, which holds no files.
    const at = git(['config', 'core.worktree'], first.path)?.trim();
    main = at ? { ...first, path: resolve(first.path, at) } : null;
  }
  return { main, trees: [...(main ? [main] : []), ...rest].filter((t) => !isGone(t)) };
};

// The id in a folder dispatch named, or null. With no project set it used the home's folder name.
const folderId = (cfg, trees, path) => {
  const [, prefix, id] = /^(.+)-(\d{3})$/.exec(basename(path)) ?? [];
  const named =
    cfg.project && cfg.project !== 'CHANGE-ME' ? [cfg.project] : trees.map((t) => basename(t.path));
  return named.includes(prefix) ? id : null;
};

// The task a worktree was cut for, as `{ start, branch, sure }`: how its file
// name starts, its branch if known, and whether the folder's name says so.
// Null for any other checkout, git's main one included: dispatch never makes it.
const cutFor = (cfg, { main, trees }, tree) => {
  if (tree.path === main?.path) return null;
  const id = folderId(cfg, trees, tree.path);
  const tasks = readTasks(join(tree.path, cfg.tasksDir));
  if (id) {
    const own = tasks.find((t) => t.file.startsWith(`${id}-`));
    return { start: own?.file ?? `${id}-`, branch: own?.meta.branch, sure: true };
  }
  const own = tasks.find((t) => tree.branch && t.meta.branch === tree.branch);
  if (!own) return null;
  // The home can be on a task's branch too. It holds other tasks git does not
  // track; a worktree handed over the old way was given only its own.
  // shortcut: a home whose one task is also in another checkout, under the same name and
  // branch, reads as that one's worktree; goes when no task has its own copy any more.
  const tracked = new Set(
    gitLines(['ls-files', '--', cfg.tasksDir], tree.path).map((f) => basename(f)),
  );
  if (tasks.filter((t) => !tracked.has(t.file)).length > 1) return null;
  return { start: own.file, branch: own.meta.branch, sure: false };
};

// In the worktree's own git folder: git never sees it as a change, and removes it with the worktree.
const homeFile = (tree) => {
  const path = git(['rev-parse', '--git-path', 'crew-home'], tree)?.trim();
  return path ? resolve(tree, path) : null;
};

/** Record which checkout a new worktree's task lives in. */
export const setHome = (tree, home) => writeFileSync(homeFile(tree), `${home}\n`);

const setUp = (path) => existsSync(join(path, CONFIG_PATH));

const findHome = (cfg) => {
  const pointer = homeFile(cfg.root);
  const told = pointer && readText(pointer)?.trim();
  if (told && existsSync(told)) return told;

  const all = checkouts(cfg);
  const { main, trees } = all;
  const here = trees.find((t) => t.path === cfg.root) ?? {
    path: cfg.root,
    branch: currentBranch(cfg.root),
  };
  const task = cutFor(cfg, all, here);
  // The folder is enough: a home keeps it when every task in it is filed as done.
  if (!task && existsSync(join(here.path, cfg.tasksDir))) return here.path;

  const holding = (list, { start = '', branch } = {}) =>
    list.filter((tree) =>
      readTasks(join(tree.path, cfg.tasksDir)).some(
        (t) => t.file.startsWith(start) && (!branch || t.meta.branch === branch),
      ),
    );
  const pick = (list) => (list.find((t) => t.branch === cfg.baseBranch) ?? list[0])?.path;
  const homes = trees.filter((t) => !cutFor(cfg, all, t));
  const found =
    (task && pick(holding(homes, task))) ??
    // Only its branch said it was cut for a task, and no other checkout has that task.
    (task && !task.sure ? here.path : null) ??
    (task && pick(holding(homes, { start: task.start }))) ??
    pick(holding(homes));
  if (found) return found;

  // No tasks anywhere yet: the checkout crew was set up in.
  if (!folderId(cfg, trees, here.path) && setUp(here.path) && !(main && setUp(main.path)))
    return here.path;
  return main?.path ?? trees.find((t) => t.branch === cfg.baseBranch)?.path ?? cfg.root;
};

/**
 * The checkout that holds the task and work files, whichever worktree the
 * command runs in. Not always git's main one: a project can live in a linked
 * worktree. `home` is set by callers that ask for many tasks at once.
 */
export const mainRoot = (cfg) => cfg.home ?? findHome(cfg);

/** The worktrees a task could be in: never the home, nor git's main checkout. */
export const taskTrees = (cfg) => {
  const home = mainRoot(cfg);
  return worktrees(cfg.root)
    .slice(1)
    .filter((t) => t.path !== home);
};

export const APPROVED_DIR = join('.claude', 'crew', 'approved');

// By the file's number, not the `id:` inside it, which a worker could change.
const approvedPath = (cfg, name) =>
  join(mainRoot(cfg), APPROVED_DIR, `${TASK_FILE.exec(name)?.[1] ?? basename(name, '.md')}.md`);

/** The task as the person approved it, or null if it was approved before crew kept a copy. */
export const readApproved = (cfg, task) => {
  const path = approvedPath(cfg, basename(task.file));
  return existsSync(path) ? readTask(path, task.file) : null;
};

/**
 * Does this worktree hold the task's real file, as every worktree did before
 * tasks had one file? Never once there is an approved copy, so a file a worker
 * recreates cannot take over; a tracked copy nobody changed does not count.
 */
export const hasOwnCopy = (cfg, tree, name) => {
  const rel = join(cfg.tasksDir, name);
  return (
    !existsSync(approvedPath(cfg, name)) &&
    existsSync(join(tree, rel)) &&
    gitLines(['status', '--porcelain', '--ignored', '--', rel], tree).length > 0
  );
};

/** Where the task called `name` is read and written: the main checkout, unless this worktree has its own copy. */
export const taskPath = (cfg, name) =>
  join(hasOwnCopy(cfg, cfg.root, name) ? cfg.root : mainRoot(cfg), cfg.tasksDir, name);

/** The task's own copy in its worktree, or null if the main checkout has its only file. */
export const inFlightCopy = (cfg, task, trees = taskTrees(cfg)) => {
  const name = basename(task.file);
  const main = { ...cfg, root: mainRoot(cfg) };
  const tree = trees.find((t) => !isGone(t) && taskFor(main, [task], t));
  return tree && hasOwnCopy(cfg, tree.path, name) ? join(tree.path, cfg.tasksDir, name) : null;
};

/** Keep the task as it is now as the approved one. False, and nothing kept, while a worktree has its own copy. */
export const saveApproved = (cfg, task) => {
  if (inFlightCopy(cfg, task)) return false;
  const path = approvedPath(cfg, basename(task.file));
  mkdirSync(dirname(path), { recursive: true });
  copyFileSync(task.path, path);
  return true;
};

/** Every task from the main checkout, with a worktree's own copy winning while it has one. */
export const readLiveTasks = (config) => {
  const cfg = { ...config, home: mainRoot(config) };
  const trees = taskTrees(cfg);
  const local = branches(cfg.root);
  return readTasks(join(cfg.home, cfg.tasksDir)).map((task) => {
    if (!local.includes(task.meta.branch)) return task;
    const copy = inFlightCopy(cfg, task, trees);
    const text = copy && readText(copy);
    return text ? withText(task, text) : task;
  });
};
