---
id: 031
slug: mcp-spike
status: done
branch: crew/031-mcp-spike
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
  - src/mcp/server.js
  - src/mcp/tools.js
  - test/mcp.test.js
  - .claude-plugin/plugin.json
  - agents/crew-scout.md
---

# Ship one crew tool over MCP and prove a plugin agent can use it

## Goal
The crew plugin starts an MCP server with one tool, `git_log`, and `crew-scout`
can call it from its `tools:` list. The name Claude Code gives the tool, and
whether a plugin agent may list it, are recorded in this file.

## Why now
Task 032 removes Bash from the read-only agents and depends on both facts.
This is the cheapest way to find out.

## Background
"Could we build all the tools they need, disallow bash and just let them run a
series of tools?" Per the docs, plugin agents honour `tools:` and
`disallowedTools:`, but ignore `mcpServers` and `hooks` in their frontmatter,
so the server must be declared in the plugin manifest.

## Assumed
- No runtime dependency: the package has none today, so the server is a
  hand-written stdio JSON-RPC loop (`initialize`, `tools/list`, `tools/call`)
  rather than the MCP SDK. If the protocol details make that unreasonable,
  block and say so: adding a dependency is a decision for the person.
- `git_log` takes `grep`, `symbol` (`-S`), `path` and `limit` (default 50,
  maximum 300), and runs git with an argv array, never a shell.
- The scout keeps Bash in this task; only 032 removes it.

## Existing work
None.

## Graph context
None gathered.

## Constraints that bite here
- Every git call is an argv array (see `test/git.test.js`): arguments come
  from a model.
- `src/` ships in the npm package, so the server must work from the installed
  package as well as the plugin root.

## Approach
1. `src/mcp/tools.js`: `gitLog(root, { grep, symbol, path, limit })` returning
   text, through `src/lib/git.js`.
2. `src/mcp/server.js`: read newline-delimited JSON-RPC on stdin, answer
   `initialize`, `tools/list` and `tools/call`, write to stdout, log only to
   stderr. The repository root is the process's working directory.
3. `.claude-plugin/plugin.json`: `"mcpServers": { "crew": { "command": "node",
   "args": ["${CLAUDE_PLUGIN_ROOT}/src/mcp/server.js"] } }`.
4. `test/mcp.test.js`: spawn the server, run the handshake, list the tools,
   call `git_log` on a temporary repository, and pass a `grep` containing
   `$(touch x)` to check nothing runs.
5. In a real Claude Code session with the plugin installed: find the name the
   tool is listed under, add it to `crew-scout`'s `tools:`, spawn the scout and
   ask it to use the tool. Record the name, the Claude Code version and the
   result under **Spike result** below.

## Out of scope
- Any other tool (task 032).
- Removing Bash from any agent.

## Definition of done
- [ ] `test/mcp.test.js` covers the handshake, `tools/list`, a `git_log` call and the injection attempt
- [ ] `limit` above 300 is capped at 300, tested
- [ ] **Spike result** records the tool's full name, the Claude Code version, and whether the scout called it, with the scout's output line
- [ ] `crew-scout`'s `tools:` lists the tool by that name
- [ ] the gate passes
- [ ] no file outside `files:` is touched
- [ ] commits follow the convention

## Spike result

- **Name:** `mcp__plugin_crew_crew__git_log`, which matches the documented form
  `mcp__plugin_<plugin>_<server>__<tool>`.
- **Claude Code 2.1.337.** Through `claude mcp list` the server connects. The
  client first probes `server/discover` with the 2026-07-28 revision; on
  method-not-found it falls back to `initialize` with `2025-11-25`, which the
  server now names among its versions. Then `notifications/initialized` and
  `tools/list`. Nothing else is required of a tools-only server.
- **A plugin agent can list and call it.** `claude -p --plugin-dir <crew>`
  spawned `crew:crew-scout` with the tool in its `tools:`. The scout's own
  transcript (subagents/agent-….jsonl, isSidechain) holds the three
  `mcp__plugin_crew_crew__git_log` entries, so it was the scout that called it,
  not the main session. Its answer:
  `TOOL-OK b7b644c 2026-12-05 t  fix: concepts became references in the v8 upgrade`.
  Cost $0.02.
- The server reads `CLAUDE_PROJECT_DIR` for the repository, because the docs do not
  say what working directory a plugin's server starts in.

## Scout requests

## Review rounds

Built in the orchestrator session under the person's pre-approval; no worker or
reviewer (crew is not configured in its own repository). test/mcp.test.js
covers the handshake over a real stdio process, tools/list, git_log filters,
the limit cap and the injection attempts. npm run verify passes.

## Graph writes proposed
