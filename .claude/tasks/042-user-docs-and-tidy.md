---
id: 042
slug: user-docs-and-tidy
status: done
branch: crew/042-user-docs-and-tidy
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Write the user docs and tidy the codebase

## Goal
Split the 38KB README into docs/: getting started, the daily workflow by role, the pit wall, a CLI reference and the design rationale, with a short README pointing at them. Remove what the restructure made dead (code, prompts and stale sections such as 'Nothing has run end to end'), and split hooks/register.js (1,493 lines) where it divides cleanly.

## Background
Last, so the docs describe the new flow. Also ignore __pycache__/ in .gitignore if no earlier task has.

Stub: to be specified through /crew:crew-spec once the tasks before it in the
work's order have landed.

## Built

**Docs.** README 41 KB → 3 KB: the shape (now with the coordinator, leads
and the front door), a four-line install, a table of the docs, known gaps.
- `docs/getting-started.md`: install, the first task, configuration
- `docs/workflow.md` (new): the chats and who does what, a day, what is
  recorded where, the slash commands, what each role may do
- `docs/pit-wall.md`: the front door (new), the pit wall mod, the preview
- `docs/cli.md`: rewritten; the old table was missing every command added in
  this work
- `docs/design.md`: the rationale, planning, the memory graph, the cost log
- `docs/development.md`: evals, releasing, contributing

Stale lines removed: "Nothing has run end to end", "the CLI is not on npm
yet" (0.2.6 is published). docs/ added to the npm package.

**Dead code.** Removed, each with no caller since `crew serve` was retired
(075182b): `fileSides`, `openPr`, `pruneWorktrees`, `listWorktrees`,
`checkoutInMain`, `backToBase`, `removeWorktree` and their helpers
(worktrees.js 250 → 63 lines), with `test/worktrees.test.js`, which tested
only those. `checkoutInMain` moved the main checkout onto a task branch, the
trap 044 exists to stop. Also `pluginToolName`, unused since 031.

**register.js** 1,493 → 1,254 lines. The pure part (palette, the board and
group builders, the diff window, the spec parser) moved to `hooks/model.js`
(relative ES imports are supported in a hooks module). The panes stay
together: every one of them writes the same module state (`log`, `doc`,
`board`), and imported bindings are read-only, so splitting them needs a
shared state object first. That is a refactor, not a split, and was left.
The mod's 38 tests pass and `claude plugin validate` is unchanged.

`__pycache__/` was already in .gitignore.

Found on the way: crew-close read the task status from the main checkout's
copy, which is the spec as approved, not the worker's status. Step 1 now
reads it from the digest or board.
