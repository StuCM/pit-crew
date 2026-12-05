---
id: 033
slug: role-hook
status: done
branch: crew/033-role-hook
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
  - src/lib/roles.js
  - src/commands/hook-role.js
  - src/cli.js
  - src/lib/config.js
  - schema/crew.config.schema.json
  - hooks/hooks.json
  - src/commands/init.js
  - test/roles.test.js
  - test/hook-role.test.js
  - test/init.test.js
---

# Refuse a worker's dangerous commands, and log what the orchestrator does

## Goal
A worker session cannot push, merge, switch to another branch or approve work,
whether it tries through git or crew, and is told what to do instead. The
orchestrator is never refused, but every edit or command the proposed
orchestrator rules would have refused is logged, so the real rules can be
chosen from evidence.

## Why now
Agents do things by mistake that their prompts forbid, and only `files:` is
enforced today. The person cannot yet name the orchestrator's mistakes, so
that half starts as a log.

## Background
"Sometimes they do things by mistake and giving each role permissions could
stop this happening." "I more see the orchestrator doing things, can't think
what right now." The read-only agents lose Bash in task 032, so they are not
covered here.

## Assumed
- The role comes from state crew already has: a task branch → worker; the
  payload's `session_id` equal to the orchestrator claim → orchestrator;
  anything else → no role, allow. `agent_type` is not needed.
- A compound command is split on `&&`, `||`, `;`, `|` and newlines, and leading
  `VAR=value` assignments are stripped, before each part is matched. This
  catches mistakes; it is not a security boundary.
- Config: `roles.orchestrator` is `"log"` (default), `"enforce"` or `"off"`;
  `roles.worker` is `"enforce"` (default) or `"off"`.
- The shadow log is `.claude/crew/would-deny.jsonl` in the main checkout, one
  line per refusal that would have happened: time, session, tool, the command
  or path, and the rule.

## Existing work
None.

## Graph context
None gathered.

## Constraints that bite here
- Fail open: an unreadable payload, no config, no identifiable role → allow,
  exactly as `hook-scope.js` does. A hook that stops normal work gets turned off.
- Workers must still run `git switch --detach` (crew-worker finishing step) and
  the fixer `git switch <its own task branch>`.
- The existing `crew hook scope` keeps its job; this does not replace it.

## Approach
1. `src/lib/roles.js`: `roleFor(cfg, branch, sessionId)` and
   `checkCommand(role, command, task)` / `checkWrite(role, path, cfg)`, each
   returning `null` or `{ rule, reason }`.
2. Worker command rules: `git push`; `git merge`; `git checkout <branch>` or
   `git switch <branch>` to any branch but the task's own (`--detach` allowed);
   `git branch -D|-d`; `git reset --hard <ref>` where ref is not HEAD-relative;
   `crew task <id> approve`; `crew work <slug> approve`; `crew task <id> set
   status approved`. Each reason names what to do instead.
3. Orchestrator rules (logged, not enforced, by default): Edit/Write to a path
   outside `tasksDir`, `.claude/crew/`, `.claude/plans/` and `*.md` at the
   repository root; `git commit` on the base branch outside a merge.
4. `src/commands/hook-role.js`: read the payload, take `tool_input.command` for
   Bash and `file_path`/`notebook_path` for writes, call roles.js, deny in the
   same JSON shape as `hook-scope.js`, or append to the shadow log.
5. `hooks/hooks.json`: add `crew hook role` on matcher `Bash|Edit|Write|NotebookEdit`.
6. `src/commands/init.js`: add the role hook to `.claude/settings.json` beside
   the scope hook, in the same section and with the same idempotence check.
7. `src/lib/config.js` and the schema: the `roles` defaults.

## Out of scope
- The scout, challenger and reviewer (task 032 removes their Bash).
- Showing the shadow log anywhere (the digest or pit wall can read it later).
- Telling subagents apart through `agent_type`.

## Definition of done
- [ ] on a task branch, `git push`, `git merge x`, `git switch main`, `crew work s approve` and `cd x && git push` are each denied, tested through `hook-role.js` with a payload
- [ ] on a task branch, `git switch --detach`, `git switch <own branch>`, `git commit -m x` and `npm test` are allowed, tested
- [ ] with the orchestrator claim and the default config, an Edit to `src/x.js` is allowed and appends one line to the shadow log, tested
- [ ] with `roles.orchestrator: "enforce"` the same Edit is denied, tested
- [ ] an unparseable payload, a missing config and a session with no role all allow, tested
- [ ] `crew init` adds the role hook once and keeps it on a re-run, tested
- [ ] the gate passes
- [ ] no file outside `files:` is touched
- [ ] commits follow the convention

## Scout requests

## Review rounds

Built in the orchestrator session under the person's pre-approval ("continue on
with each task I preapprove"); no worker or reviewer, since crew is not
configured in its own repository. Every item in the Definition of done has a
test (test/roles.test.js, test/hook-role.test.js, test/init.test.js), npm run
verify passes, and the hook was run end to end through the CLI with a piped
payload: a worker's `git push` denied, `npm test` allowed, silent without a
config. Also touched outside files:, for the docs: README.md.

## Graph writes proposed
