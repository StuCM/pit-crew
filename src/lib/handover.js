// What every route that hands a task over has to agree on: which task an
// argument means, where its worktree goes, and the brief its session starts
// with, so the brief does not depend on which route started the session.

import { existsSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { readTask, readTasks, TASK_FILE } from './task.js';
import { DONE_DIR, inFlightCopy, mainRoot, taskPath } from './worktrees.js';

/**
 * A task by id (`7`, `007`), file name or path, read from its one file whichever checkout asks.
 * One filed as done has `filed: true`: it can be read, and nothing may change it. Null if none.
 */
export const findTask = (cfg, arg) => {
  if (arg == null || arg === '') return null;
  const text = String(arg);
  const main = mainRoot(cfg);
  // `file` stays relative to the tasks folder's own checkout: git pathspecs are built from it.
  const load = (name) => {
    const path = taskPath(cfg, name);
    const filed = join(main, cfg.tasksDir, DONE_DIR, name);
    if (existsSync(path) || !existsSync(filed)) return readTask(path, join(cfg.tasksDir, name));
    return { ...readTask(filed, join(cfg.tasksDir, DONE_DIR, name)), filed: true };
  };
  if (/^\d+$/.test(text)) {
    const id = text.padStart(3, '0');
    const withId = (dir) => readTasks(dir).find((task) => task.id === id);
    const found = withId(join(main, cfg.tasksDir)) ?? withId(join(main, cfg.tasksDir, DONE_DIR));
    return found ? load(found.file) : null;
  }
  const path = resolve(cfg.root, text);
  const inTasks = [cfg.root, main].some((root) =>
    [resolve(root, cfg.tasksDir), resolve(root, cfg.tasksDir, DONE_DIR)].includes(dirname(path)),
  );
  try {
    if (inTasks || TASK_FILE.test(text)) return load(basename(path));
    const file = relative(cfg.root, path);
    // A path outside the checkout breaks the gate's pathspecs, and it would read a dirty tree as clean.
    return file.startsWith('..') ? null : readTask(path, file);
  } catch {
    return null;
  }
};

export const branchFor = (cfg, task) =>
  task.meta.branch || `${cfg.branchPrefix}${task.id}-${task.meta.slug || 'task'}`;

export const modelFor = (cfg, task) => task.meta.model || cfg.models.default;

/** Exactly the brief crew-run hands over, and nothing more. */
export const briefFor = (cfg, task) =>
  `Use the crew-worker skill for task ${inFlightCopy(cfg, task) ?? task.path}. ` +
  'You are in a worktree; the spec is the brief.';

/**
 * The desktop card for a task. Its session starts in the main checkout and the
 * card can set neither folder nor model, so the prompt moves the session into
 * the worktree first — the scope hook finds the task from the branch there.
 */
export const cardFor = (cfg, task, worktree) => {
  const title = `Task ${task.id}: ${task.title}`;
  const model = modelFor(cfg, task);
  return {
    title: title.length > 58 ? `${title.slice(0, 57)}…` : title,
    tldr:
      `Builds task ${task.id} in its own worktree, ${basename(worktree)}, on ${branchFor(cfg, task)}. ` +
      'Start it on your machine, without a fresh worktree: it moves into its own.',
    prompt: [
      `Task ${task.id}: ${task.title}. You are the crew worker for this task.`,
      '',
      `1. Before anything else, enter the task's worktree: load the EnterWorktree tool and call it with \`path: ${JSON.stringify(worktree)}\`. Do not read or change anything in the checkout you started in.`,
      `2. The spec chose the model \`${model}\`. If you are running on another, switch this session to it now (load \`mcp__ccd_session_mgmt__set_session_model\` and call it for this session); only if that tool is unavailable, tell the person in one line to \`/model\`.`,
      `3. ${briefFor(cfg, task)}`,
    ].join('\n'),
  };
};
