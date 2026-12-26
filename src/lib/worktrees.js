// Worktrees and the tasks in them: which task a worktree holds, whether its
// branch is merged, and each task as its worker last left it.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { branches, git, gitLines } from './git.js';
import { worktrees } from './changes.js';
import { frontmatter, readTasks } from './task.js';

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

export const taskFor = (cfg, tasks, tree) =>
  // Branch before folder name: a task's folder can be reused for another task's branch.
  tasks.find((t) => tree.branch && t.meta.branch === tree.branch) ??
  tasks.find((t) => resolve(cfg.root, cfg.worktreeDir, `${cfg.project}-${t.id}`) === tree.path) ??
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

/** The tasks as workers have left them: the worktree copy, else an unmerged task's own branch, over the main checkout's. */
export const readLiveTasks = (cfg) => {
  const tasks = readTasks(join(cfg.root, cfg.tasksDir));
  const local = branches(cfg.root);
  const trees = worktrees(cfg.root);
  return tasks.map((task) => {
    const branch = task.meta.branch;
    if (!local.includes(branch)) return task;
    const rel = `${cfg.tasksDir}/${task.file}`;
    const tree = trees.find((t) => taskFor(cfg, [task], t));
    // Before the merged check: a just-dispatched branch has no commits, so it
    // counts as merged while its worktree copy already says building.
    const edited = tree && !isGone(tree) && readText(join(tree.path, rel));
    if (edited) return withText(task, edited);
    if (isMerged(cfg, branch)) return task;
    const text = git(['show', `${branch}:${rel}`], cfg.root);
    return text ? withText(task, text) : task;
  });
};
