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

## What goes to the graph (settled with the schemas, schema/work.schema.json)

Checked against claude-memory-graph's base.ttl (a0f1205).

| work file | graph |
|---|---|
| the work (`title`, `summary`) | `Task`, `partOf` the Project |
| `decisions[]` (`text`, `why`, `at`) | `Decision` (`description`, `rationale`, `date`), `affects` the Task; name is the text cut to a line |
| `brief.decided[]` (`text`, `why`) | `Decision` dated by `brief.approved`, `affects` the Task |
| `replaces: d1` / `b1` | `supersedes` the replaced Decision. Not `invalidated`: that means it was never true |
| `brief.rejected[]` | `Pattern` "Ruled out: …", as graph_propose.py does for plans |
| an answered challenge point or raised question | only when it changed the plan, and then it is also a `decide`, so it goes as that Decision |
| `exploring`, `questions`, `gaps`, `findings`, parked items | never: said or found, not decided |

Keys: the graph matches resources by name only (`store.find_resource`), so two
works deciding the same words would merge and a reworded one would duplicate.
Each write is keyed `<slug>#<ref>` (`sourceDocument`), and the node it made is
stored back in the item's `graph` field, which the schema already allows; a
line with `graph` set is never written again.
