// PreToolUse hook: hold each role to what it is for (src/lib/roles.js).
//
// A worker that tries to push, merge, leave its branch or approve work is
// refused and told what to do instead. The orchestrator's rules are logged by
// default, not enforced: every line in .claude/crew/would-deny.jsonl is a
// refusal that would have happened, so its rules can be chosen from what it
// actually does.
//
// It fails open, like the scope hook: no payload, no role, or anything
// unexpected leaves the normal permission flow in charge.

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isMainCheckout } from '../lib/changes.js';
import { currentBranch } from '../lib/git.js';
import {
  checkAgentCommand,
  checkOrchestratorCommand,
  checkOrchestratorWrite,
  checkPersonOnly,
  checkWorkerCommand,
  inTaskTree,
  repoPath,
  roleFor,
  taskTreeAt,
} from '../lib/roles.js';
import { readClaim } from './orchestrator.js';
import { ledBy, mainRoot } from './work.js';

export const SHADOW_LOG = join('.claude', 'crew', 'would-deny.jsonl');

const readStdin = () => {
  try {
    return JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return null;
  }
};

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

const record = (cfg, entry) => {
  try {
    const path = join(mainRoot(cfg), SHADOW_LOG);
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(entry)}\n`);
  } catch {}
};

const refusal = (cfg, role, payload, branch) => {
  const input = payload.tool_input ?? {};
  if (payload.tool_name === 'Bash') {
    const command = input.command;
    if (typeof command !== 'string') return null;
    const found =
      role === 'worker'
        ? checkWorkerCommand(command, { root: cfg.root, own: branch })
        : checkOrchestratorCommand(command, {
            root: cfg.root,
            branch,
            baseBranch: cfg.baseBranch,
          });
    return found && { ...found, target: command };
  }
  // The scope hook already holds a worker's writes to its files: list.
  if (role === 'worker') return null;
  const target = input.file_path || input.notebook_path;
  if (typeof target !== 'string' || !target) return null;
  const path = isAbsolute(target) ? target : resolve(payload.cwd || cfg.root, target);
  const found = checkOrchestratorWrite(repoPath(cfg.root, path), cfg);
  return found && { ...found, target: repoPath(cfg.root, path) };
};

// A background agent's call, judged by the task worktree it acts on. Null if it acts on none.
const asWorker = (cfg, payload) => {
  const input = payload.tool_input ?? {};
  const cwd = payload.cwd || cfg.root;
  if (payload.tool_name !== 'Bash') {
    const target = input.file_path || input.notebook_path;
    // The scope hook holds the write itself.
    const inTask = typeof target === 'string' && taskTreeAt(cfg, resolve(cwd, target));
    return inTask ? { found: null } : null;
  }
  const treeAt = (dir) => {
    const at = taskTreeAt(cfg, dir);
    return at && { root: at.root, own: currentBranch(at.root) };
  };
  const { inTask, found } = checkAgentCommand(input.command, cwd, treeAt);
  return inTask ? { found: found && { ...found, target: input.command } } : null;
};

// Log what a role is refused, and refuse it where the config enforces that role.
const answer = (cfg, role, payload, check) => {
  // A lead is held to the orchestrator's rules unless roles.lead says otherwise.
  const mode = role && (cfg.roles?.[role] ?? cfg.roles?.orchestrator ?? 'off');
  if (!role || mode === 'off') return 0;

  const found = check();
  if (!found) return 0;

  record(cfg, {
    at: new Date().toISOString(),
    session: payload.session_id ?? null,
    ...(payload.agent_type && { agent: payload.agent_type }),
    role,
    tool: payload.tool_name,
    target: found.target,
    rule: found.rule,
    action: mode === 'enforce' ? 'denied' : 'logged',
  });
  return mode === 'enforce' ? deny(found.reason) : 0;
};

export const run = (cfg, _args, payload = readStdin()) => {
  if (!payload) return 0;
  const command = payload.tool_name === 'Bash' ? payload.tool_input?.command : null;
  const refused = checkPersonOnly(command);
  // Before the role: a worker that has detached, or an agent outside any worktree, has none.
  if (refused && (payload.agent_id || inTaskTree(cfg)))
    return answer(cfg, 'worker', payload, () => ({ ...refused, target: command }));

  // A background agent of a chat outside any task: the parent's branch says nothing about it.
  const background = Boolean(payload.agent_id) && !taskTreeAt(cfg, cfg.root);
  if (background) {
    const worker = asWorker(cfg, payload);
    if (worker) return answer(cfg, 'worker', payload, () => worker.found);
  }

  const branch = currentBranch(cfg.root);
  const leading = Boolean(ledBy(cfg, payload.session_id));
  const role = roleFor(
    cfg,
    branch,
    payload.session_id,
    readClaim(cfg),
    !background && !isMainCheckout(cfg.root),
    leading,
  );
  return answer(cfg, role, payload, () => refusal(cfg, role, payload, branch));
};
