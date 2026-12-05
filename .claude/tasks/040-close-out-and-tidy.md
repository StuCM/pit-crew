---
id: 040
slug: close-out-and-tidy
status: draft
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

Stub: to be specified through /crew:crew-spec once the tasks before it in the
work's order have landed.
