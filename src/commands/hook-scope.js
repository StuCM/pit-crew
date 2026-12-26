// PreToolUse hook: refuse a write outside the task's declared files, at the
// moment it is attempted.
//
// `crew scope` catches the same thing, but only after the work is done and a
// round has been paid for. This turns the contract from a report into a wall.
//
// It fails OPEN by design. A hook that cannot identify the task must not block
// anything — the orchestrator session works on the base branch and edits task
// files, and a hook that stopped it would be turned off within the hour.

import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { currentBranch } from '../lib/git.js';
import { findTask as lookUp } from '../lib/handover.js';
import { taskForBranch, taskTreeAt, within } from '../lib/roles.js';
import { bookkeeping, declaredFiles, inScope } from '../lib/task.js';
import { APPROVED_DIR, mainRoot, readApproved } from '../lib/worktrees.js';

const allow = () => 0;

const deny = (reason) => {
  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    })}\n`,
  );
  return 0;
};

const readStdin = () => {
  try {
    return JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * Which task is this session working on? The one whose `branch:` is checked
 * out here; CREW_TASK overrides for a worktree checked out some other way.
 */
export const findTask = (cfg, branch) =>
  lookUp(cfg, process.env.CREW_TASK || taskForBranch(cfg, branch));

// A background edit in no task's worktree cannot be tied to a task, so it stays
// allowed, except for crew's records: an agent changes those only through crew.
const outsideTask = (cfg, path) => {
  const home = mainRoot(cfg);
  if (![cfg.tasksDir, APPROVED_DIR].some((dir) => within(join(home, dir), path))) return allow();
  return deny(
    `${path} is one of crew's records, which a background agent does not edit directly. ` +
      'Use `crew task <id> set|edit|block`, or `crew task new` for a new one.',
  );
};

export const run = (cfg, _args, payload = readStdin()) => {
  if (!payload) return allow();

  const target = payload.tool_input?.file_path || payload.tool_input?.notebook_path;
  if (typeof target !== 'string' || !target) return allow();

  const path = isAbsolute(target) ? target : resolve(payload.cwd || cfg.root, target);
  // A background agent's cwd is its parent's, so its task comes from the file it edits.
  let at = cfg;
  if (payload.agent_id && !taskTreeAt(cfg, cfg.root)) {
    at = taskTreeAt(cfg, path);
    if (!at) return outsideTask(cfg, path);
  }

  const task = findTask(at, currentBranch(at.root));
  if (!task) return allow();

  const declared = declaredFiles(readApproved(at, task) ?? task);
  if (!declared.length) return allow();

  // Anything outside the repository is not this contract's business.
  const rel = relative(at.root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) return allow();

  if (inScope(rel, declared) || bookkeeping(at, task).includes(rel)) return allow();

  return deny(
    `${rel} is not in the files: list of ${task.file}.\n\n` +
      `Declared: ${declared.join(', ')}\n\n` +
      `If the spec is wrong, stop: \`npx crew task ${task.id} block scope "${rel} is needed because …"\`. ` +
      'Do not widen the scope on your own — that is the one decision the spec gate exists to hold.',
  );
};
