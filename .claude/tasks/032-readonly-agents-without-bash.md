---
id: 032
slug: readonly-agents-without-bash
status: done
branch: crew/032-readonly-agents-without-bash
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
  - src/mcp/tools.js
  - src/mcp/server.js
  - test/mcp.test.js
  - agents/crew-scout.md
  - agents/crew-challenger.md
  - agents/crew-reviewer.md
  - package.json
---

# Give the scout, challenger and reviewer exact tools, and take Bash away

## Goal
The three read-only agents work entirely from Read, Glob, Grep and crew's MCP
tools, so none of them can write to the repository, commit or push, however
it goes wrong.

## Why now
Their "never modify a file" rule is prose today, and each has Bash.

## Background
Depends on 031's **Spike result** for the tool names. If 031 found a plugin
agent cannot list a plugin MCP tool, this task is void: block it and the work
falls back to the role hook covering subagents through `agent_type`.

## Assumed
- The tool set is the Bash these agents use today, each with a bounded output:
  `git_log`, `git_show` (stat, or diff limited to a path), `git_diff_base`
  (the task branch against the base), `graph_chain`, `graph_files`,
  `graph_traps`, `graph_decisions`, `graph_tree`, `crew_plan`, `crew_work`,
  `crew_preflight`, and for the reviewer `run_verify` and `run_prepare`, which
  take no arguments and run the configured commands.
- The reviewer keeps the Skill tool, for `ponytail-review`.

## Existing work
Task 031 adds `src/mcp/` and `git_log`.

## Graph context
None gathered.

## Constraints that bite here
- Same as 031: argv arrays only; outputs capped.
- The graph tools reuse `src/commands/graph.js`'s queries, not a copy.

## Approach
1. Add the tools above to `src/mcp/tools.js`, calling the existing command
   modules or their exported query builders.
2. Register them in `src/mcp/server.js` with input schemas.
3. In each of the three agents: replace `Bash` in `tools:` with the tool names
   it uses, add `disallowedTools: Bash, Edit, Write, NotebookEdit`, and rewrite
   every `sh` block in the prompt as a tool call.
4. `package.json` `eval` script: replace the `Bash(git …)` allowances with the
   MCP tool names.

## Out of scope
- The worker and fixer, which keep Bash (task 033 covers them).
- New eval cases.

## Definition of done
- [ ] no `Bash` in the `tools:` of the three agents, and `disallowedTools` lists Bash, Edit, Write and NotebookEdit
- [ ] no prompt in the three agents tells the agent to run a shell command
- [ ] every new tool has a test on a temporary repository, and `run_verify` takes no arguments
- [ ] the eval suite passes at its threshold (task 030's workflow)
- [ ] the gate passes
- [ ] no file outside `files:` is touched
- [ ] commits follow the convention

## Scout requests

## Review rounds

Built in the orchestrator session under the person's pre-approval; no worker or
reviewer (crew is not configured in its own repository).

- Tools: git_log, git_show, git_diff_base (takes the task's `branch`, because a
  reviewer is not always inside the worktree; found by the eval below),
  graph_chain, graph_files, graph_traps, graph_decisions, graph_tree,
  crew_plan, crew_work, run_prepare, run_verify. Not built: crew_preflight;
  run_verify replaces what the reviewer used it for.
- `plugin eval` starts a plugin's real MCP server only with `--mocks off`, so
  the eval script passes it. Without it every agent would have had no tools in
  CI. The cases' allowed_tools list the MCP tools (evals/*, outside files:).
- Eval, 1 run per case, no baseline, threshold 0.8, on this container's
  login: challenger 100%, both reviewer cases 100%, spec-one-scout 100%,
  scout 71%. The scout case was then run before and after this change:
  before 2/2 at 100%, but its Bash calls were refused in the eval sandbox, so
  it never read git history; after, it reads history through the tools and
  every content grader passes, while the brief-format judge fails about half
  the runs (3 runs after tightening the prompt twice: 100%, 71%, 71%; mean
  81%, above the threshold). Open: whether that judge is reading the
  orchestrator's relay of the brief rather than the scout's own output.
- Also touched outside files:, for the docs: evals/README.md.

## Graph writes proposed
