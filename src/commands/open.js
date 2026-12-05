// `crew open <id>`: a task's code in your editor, on its own branch, without
// moving your own checkout.
//
// A finished worker detaches its worktree (`git switch --detach`) so the
// branch is free for the person; this puts the worktree back on the branch so
// the editor's git history is the task's commits. A task with a branch and no
// worktree gets one, where dispatch would have put it. The editor comes from
// `ide` in .claude/crew.local.json (`"ide": "zed"`); without one, the path is
// printed.

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { worktrees } from '../lib/changes.js';
import { branches, git } from '../lib/git.js';
import { dirtyFiles, isGone, readLiveTasks, taskFor } from '../lib/worktrees.js';

const USAGE = 'usage: crew open <task id> [--print]';

/** The task's worktree, made or put back on its branch where that is safe; `{ path, note }` or `{ error }`. */
export const prepare = (cfg, id) => {
  const task = readLiveTasks(cfg).find((t) => t.id === String(id));
  if (!task) return { error: `no task ${id}` };
  const branch = task.meta.branch;
  const local = branches(cfg.root);
  const trees = worktrees(cfg.root);
  const tree = trees.slice(1).find((t) => !isGone(t) && taskFor(cfg, [task], t));

  if (!tree) {
    if (!local.includes(branch))
      return { error: `task ${task.id} has no branch yet (${branch}): nothing to open` };
    const holder = trees.find((t) => t.branch === branch);
    if (holder) return { path: holder.path, note: `${branch} is checked out in ${holder.path}` };
    const path = resolve(cfg.root, cfg.worktreeDir, `${cfg.project}-${task.id}`);
    if (git(['worktree', 'add', path, branch], cfg.root) === null)
      return { error: `git would not add a worktree for ${branch} at ${path}` };
    return { path, note: `made a worktree for ${branch}` };
  }

  if (tree.branch || !local.includes(branch)) return { path: tree.path };
  const holder = trees.find((t) => t.branch === branch);
  if (holder) return { path: tree.path, note: `left detached: ${holder.path} has ${branch}` };
  if (dirtyFiles(tree.path).length)
    return { path: tree.path, note: 'left detached: it has uncommitted changes' };
  if (git(['switch', branch], tree.path) === null)
    return { path: tree.path, note: `left detached: git would not switch it to ${branch}` };
  return { path: tree.path, note: `switched it back to ${branch}` };
};

export const run = (cfg, args = []) => {
  const id = args.find((a) => !a.startsWith('--'));
  if (!id) {
    console.error(USAGE);
    return 2;
  }
  const got = prepare(cfg, id);
  if (got.error) {
    console.error(`open: ${got.error}`);
    return 1;
  }
  if (got.note) console.log(`open: ${got.note}`);
  if (args.includes('--print') || !cfg.ide) {
    console.log(got.path);
    if (!cfg.ide && !args.includes('--print'))
      console.log('open: set "ide" in .claude/crew.local.json (e.g. "zed") to open it there');
    return 0;
  }
  // The editor outlives this command: started on its own, not waited for.
  const [command, ...rest] = String(cfg.ide).split(/\s+/);
  try {
    const child = spawn(command, [...rest, got.path], { detached: true, stdio: 'ignore' });
    child.on('error', () =>
      console.error(`open: could not run ${command}; the path is ${got.path}`),
    );
    child.unref();
  } catch {
    console.error(`open: could not run ${command}; the path is ${got.path}`);
    return 1;
  }
  console.log(`open: ${got.path} in ${command}`);
  return 0;
};
