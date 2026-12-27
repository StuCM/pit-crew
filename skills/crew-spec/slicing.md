# Splitting work into tasks

Read from crew-spec when a piece of work needs more than one task, or arrives
as tickets.

## How to split

- **Each task works from end to end.** Once it is merged something is different
  for the person, and they can check it without waiting for the next task. "The
  database half" is not a task.
- **A refactor that makes the rest easier goes first**, as its own task, with
  `red: none`.
- **A change too wide for one task** (a rename, or a new type half the code
  uses) goes in three steps: add the new way beside the old, move the callers
  over in batches, remove the old way. The project works after each.
- **Two tasks that edit the same files** are one task, or the second names the
  first in `after:`.

## A task that needs another

Add `after:` to its frontmatter, with the ids it needs, one or a list:

```yaml
after: 041
```

```yaml
after:
  - 041
  - 042
```

`crew dispatch` refuses it until each of them is `done`, which means merged:
where the project lands by pull request, that pull request is merged. Use it
only for a real need, because the task may wait on a person to merge. For an
order you only prefer, use the work file's `order`.

## Starting from tickets

Tickets someone already wrote, with Matt's `/to-tickets` or anything else, are
used as they are. One task per ticket:

| in the ticket | in the task |
|---|---|
| its acceptance criteria | the Definition of done |
| "Blocked by" | `after:`, with the ids of the tasks made from those tickets |
| its text | Background, with a link or path to it |

Make the tasks in order, blockers first, so each id exists when you need it.
Then add what crew needs and a ticket does not have: the card, `files:` and the
Approach, from the scout. Do not split or join tickets unless the person asks,
and never edit one.
