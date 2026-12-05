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
  checkOrchestratorCommand,
  checkOrchestratorWrite,
  checkWorkerCommand,
  repoPath,
  roleFor,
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

export const run = (cfg, _args, payload = readStdin()) => {
  if (!payload) return 0;
  const branch = currentBranch(cfg.root);
  const leading = Boolean(ledBy(cfg, payload.session_id));
  const role = roleFor(
    cfg,
    branch,
    payload.session_id,
    readClaim(cfg),
    !isMainCheckout(cfg.root),
    leading,
  );
  // A lead is held to the orchestrator's rules unless roles.lead says otherwise.
  const mode = role && (cfg.roles?.[role] ?? cfg.roles?.orchestrator ?? 'off');
  if (!role || mode === 'off') return 0;

  const found = refusal(cfg, role, payload, branch);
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
