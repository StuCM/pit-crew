---
id: 036
slug: graph-write-queue
status: done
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

## Built

Under the person's pre-approval, in the orchestrator session (no worker or
reviewer).

- The queue is a context file in the memory graph's own format
  (hooks/context-protocol.md), written to its context directory
  (`CLAUDE_CONTEXT_DIR`, else ~/.claude/context). The graph's `distill` applies
  it mechanically as the store's one writer, and its upserts make a repeat
  harmless, so the "one locked step" is distill rather than a lock of crew's.
- `crew graph propose <work> [--write]` (src/lib/graph-queue.js): the mapping
  below. `--write` marks each queued item's `graph` field with the file name,
  so nothing is queued twice; a second file in the same minute gets `-2`.
- Checked against the real thing: claude-memory-graph a0f1205 installed in a
  scratch venv, the queued file distilled into a scratch store. All landed,
  with the `supersedes` and `affects` links; a second distill updated rather
  than duplicated. That run found two things, both now handled:
  - distill refuses a Decision with no rationale. Such a line is held back,
    with the `decide --why --replaces` command to give it one; once replaced it
    is dropped from the queue.
  - names over seven words draw a warning; names are capped at seven, with
    the full text in the description.
- Workers' **Graph writes proposed** sections are printed, never queued.
- crew-close step 4 starts from it, and says when a work closed with no writes.
- Not done: graph context lines carrying node ids so close can mark each used
  or stale. It needs ids from the graph's query output that crew does not
  read today; left for when it is wanted.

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
