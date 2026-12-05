---
id: 040
slug: close-out-and-tidy
status: done
branch: crew/040-close-out-and-tidy
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Close a piece of work off cleanly

## Goal
`crew tidy` (run by crew-close, and by hand) removes merged worktrees, deletes merged branches, moves done tasks out of the board's view, marks a work closed when all its tasks are done, and names the chats to archive. The digest reports anything left untidied.

## Background
"When a chat is archived should there be some scripts to run to tidy up closing it off and making sure the pit wall is updated?" There is no hook for a chat being archived, so the tidy runs at close and on request rather than on archive.


## Built

Under the person's pre-approval, in the orchestrator session (no worker or
reviewer).

- `crew tidy [--dry-run]`: removes worktrees that are merged and clean (first
  copying the worker's task file over the main copy, as crew-close did by
  hand), prunes worktrees gone from disk, deletes merged task branches no
  worktree holds (`git branch -d`), marks a work `closed` when all its tasks
  are done, and moves done tasks whose branch is merged or gone to
  `.claude/tasks/done/`, which no view reads. It names the finished tasks'
  chats to archive, and lists what it left alone and why (a merged worktree
  with uncommitted edits is never removed).
- The digest gets one line when there is tidying to do:
  `Tidy: 1 finished worktree(s), 2 done task(s) still on the board — crew tidy`.
- crew-close runs it after the merge instead of its manual steps.
- test/tidy.test.js, on a real repository with three worktrees (merged and
  clean, merged and edited, unmerged): the dry run changes nothing; tidy does
  exactly the safe part; the filed task keeps its id; the digest line comes
  and goes. Writing it found a bug, fixed: the worker's copy was compared
  with itself and never kept.
- Not done: running tidy when a chat is archived. There is no such hook.
