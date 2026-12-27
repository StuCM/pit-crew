---
name: crew-status
description: Show the state of every task and what is worth doing next. Use when the user asks where things stand, what is in flight, what is waiting on them, or what to pick up.
---

# Where things stand

Cheap and mechanical. Start from the digest — do not read task bodies, and do
not spawn anything.

A `ready` task that has not been landed (it has no `url:`, and still has its
worktree) finished in its own chat, or its chat was closed. If this chat led the
work, or is the coordinator, or nobody leads it, run `crew land <id>` for it, as
`/crew:crew-run` step 6 says, before you report. Leave work another chat leads
to that chat.

```sh
crew digest
```

It already says what is waiting on the person, what is in flight, what was
decided in the most recent piece of work, and what is parked, in at most 60
lines. For one piece of work in full, `crew digest <slug>`. For the per-task
table, and to refresh `BOARD.md`:

```sh
crew board
git worktree list
```

For the approved tasks that wait for another to be merged:

```sh
grep -A4 '^after:' .claude/tasks/*.md
```

The board is generated from the task files' frontmatter, so it cannot drift
from what the sessions have actually written. A status it marks *(unknown)* is
a typo in a task file, not a new state.

Then, in a couple of lines each, the things the user actually wants:

- **Waiting on them** — specs in `draft` needing approval, tasks that are
  `ready` and wait on their branch or in a pull request to be merged, anything in a
  `pending-<env>` state needing an environment no agent can reach, anything
  escalated after the last review round. Put this first. It is the only
  category they can act on right now.
- **In flight** — what is building or in review, and whether it has been
  sitting longer than it should.
- **Waiting on a merge** — each approved task whose `after:` names one that is
  not `done`, and which. If that one is `ready`, merging it is the person's to
  do: say so under **Waiting on them**. If all it names are `done` and this chat
  leads the work, start it, as `/crew:crew-run` says.
- **Next** — what you would pick up, and why. Ground it in the project's
  backlog order rather than in what looks easiest.

## Housekeeping worth flagging

- Worktrees `crew tidy --dry-run` lists as left alone or yours to remove. Crew
  clears the merged ones itself when a chat starts; offer to go through these.
- Tasks `ready` or `done` with no gate stamp — run `crew doctor`, which names
  them. Crew cannot tell that such a task is merged, so it keeps its worktree.
- More than two tasks pending the same unreachable environment — that queue is
  backing up, and a batch is worth one trip rather than four.
