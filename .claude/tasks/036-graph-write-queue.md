---
id: 036
slug: graph-write-queue
status: draft
branch: crew/036-graph-write-queue
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Queue graph writes, and say when a close wrote none

## Goal
`crew graph propose <task>` turns a task's Graph writes proposed, Scout requests and work-file decisions into a queue of proposed writes; committing it is one locked step; crew-close reports a task closed with zero writes. Graph context lines carry node ids so close can mark each used or stale.

## Background
Reads are fine; writes depend on the orchestrator remembering a long prose step. The one-writer rule moves from 'one chat' to 'one lock', so feature leads can close their own work.

Stub: to be specified through /crew:crew-spec once the tasks before it in the
work's order have landed.
