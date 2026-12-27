---
name: crew-run
description: Hand an approved task, or an approved group of them, to its own session in an isolated worktree. Use when the user says "run task N", "run the <slug> group", "start building it", or approves a spec — straight away, without asking whether to start.
---

# Handing a task to a session

Refuse to start unless `status:` is `approved`. A `draft` goes back to
`/crew:crew-spec` — the approval gate is the point of the whole system.

Once it is `approved`, start it. Do not ask the person whether to run it:
approving the spec was the go-ahead.

Each task gets **its own session and its own worktree**. This chat does not
implement, does not review, and does not watch. It hands over, then reads
the board.

## A group

"Run the `<slug>` group" means every approved task with `work: <slug>`, in
the card's order (`crew work <slug>` lists them).

- **With a pilot** (`★ pilot` on the card): dispatch the pilot alone. When
  it reaches `ready`, or `pending-<env>`, run `crew land <id>`, which frees its
  branch and no more. Give the person the `git switch` line and ask them to look
  before the rest go: the pilot exists so a wrong approach costs one task. On
  their go, `crew land <id> <the project's land setting>`.
  Dispatch refuses the others until the pilot is `ready`. Do not pass `--force`
  to get round it unless the person says so.
- **Without one**: dispatch them in order, each through the steps below,
  holding back any that collides with one already in flight.

A task dispatch refuses as held by an open question waits for the person's
answer. Say which question, and carry on with the rest.

## A task that waits for another

A task with `after:` starts once every task it names is merged, and dispatch
refuses it until then, saying which it waits for. Before you try one, run:

```sh
crew tidy --worktrees
```

That is what sees a pull request merged since this chat started. Then dispatch
it. Do this whenever a task lands, and when the person says something is merged
or asks where things stand. Start each one whose wait is over **without
asking**: it was approved with the rest.

- **Still waiting**: say in a line what it waits for, and carry on.
- **The base branch is behind**: dispatch cuts from the local one. Ask the
  person to update it, with the command, then dispatch again.

## 1. Check it can run alongside what is already in flight

Read the board. If another in-flight task declares any of the same `files:`,
**do not start this one**. If it is this work's own task, start this one when
that lands. If it is another's, that is a clash: put it to the coordinator
(`crew coordinator show`), or to the person if there is none. Two sessions
editing the same module will conflict at merge and you pay for both.

Git's half of the question — unmerged branches already carrying commits on
these files — is asked by the dispatch itself in step 2.

## 2. Worktree

```sh
crew dispatch <id> --json
```

It cuts `<worktreeDir>/<project>-<id>` on the task's `branch:` from the base
branch (the scope hook identifies the task from that branch), copies in the
crew config and the project brief, sets `status: building`, and runs
`crew board` and `crew log <task> dispatch`. The task file stays in the main
checkout: the worker's commands read and change that one file.

To restart a task whose worker crashed or was stopped, run
`crew task <id> set status approved`, then dispatch it again: it reuses the
worktree and the commits in it. Dispatch refuses a task that says `building`,
so first make sure no worker is still on it.

`collisions` in the result lists unmerged branches that already touch these
files. It never stops the dispatch — stale and backup branches would block
everything — so mention them in one line and carry on. `--force` overrides
only a pilot, an open question or an `after:` holding the task, never on your own
call.

## 3. Hand over

The JSON carries `brief`, `model`, `worktree`, `command` and `card`. The brief
is exactly this, and nothing more is added to it:

```
Use the crew-worker skill for task <main checkout>/.claude/tasks/<id>-<slug>.md.
You are in a worktree; the spec is the brief.
```

No conversation summary, no context dump. If the session needs something, it
belongs in the spec — that is the artifact that gets reused, and re-explaining
in a prompt is exactly the cost this system exists to remove.

**The task runs on its `model:`.** The spec chose it — `models.default` for
well-specified work, `models.critical` for the code the brief says must not be
wrong. A session on whatever the machine defaults to spends the critical model
on a rename, or the cheap one on the code that must not be wrong.

**Run it as a background Agent.** Workers are not meant to be intercepted:
the spec is the brief, the gate and the reviewer are the checks, and the
person sees the result once it has landed. Spawn the Agent tool with `run_in_background:
true`, `model` set to the task's `model`, and this prompt — `brief`, then
three lines, nothing else:

```
<brief>
Your worktree is <worktree>. Your shell starts elsewhere: run every command as `cd <worktree> && ...` and use absolute paths under it for every Read, Edit and Write. Edits in it outside the task's `files:` are refused, as are push, merge, land and approve.
Spawn crew-reviewer in the foreground and wait for its verdict. Do not hand back with a round open.
Change the task file only with `crew task <id> set|edit|block` and `crew review`. Finish with `git switch --detach`.
```

Then stop. You are told when the Agent finishes; read the status from
`crew board --json`, not the Agent's report — a report has said `ready` over a
file that still said `review`.

Queue `card` with `mcp__ccd_session__spawn_task` instead only when the person
asks to watch or steer the task in its own chat, and give `command` to paste
only when they ask for a terminal.

## 4. Mirror it, if the project has a board

If `.claude/taiga.json` exists, use the `taiga-mirror` skill to move the card
to In progress with a dispatch comment. One way only, and never a blocker: if
the push fails, say so in a line and carry on. The loop must not stall on a
reporting layer, for the same reason the graph degrades silently.

## 5. Then stop

The task session owns the loop from here: it implements, runs the gate, opens
its rounds with `crew review`, spawns `crew-reviewer` itself, and writes its
own status back into the task file.

**Do not poll it and do not narrate it.** Re-render the board when the user
asks where things stand, or when a session reports back.

## 6. When a session reports

The task file's `status:` tells you what happened:

- `review` → still going. Leave it.
- `ready` → the gate and review passed. Run `crew land <id>` at once, without
  asking: the project's `land` setting is the answer. It opens a pull request,
  leaves the branch or merges, and removes the worktree. Tell the person in a
  line or two what happened, with the PR's link or the `git switch` it prints.
  If it stopped, lead with its reason. Then record what was learnt:
  `/crew:crew-close`, step 4. Then start any task that waited for this one.
  **If the worker departed from the card** (its notes say the spec was wrong,
  or it built something the card does not say), run `crew land <id> branch`
  instead, say what differs, and ask.
- `done` → it is merged. Crew sets this itself. Start any task that waited for it.
- `pending-<env>` → code-complete, and only that environment can prove it. Run
  `crew land <id>` here too: it frees the branch, or opens a draft pull request
  where the project sets `draftUnchecked`. Tell the user what to check, and how
  to get it (the `git switch` it prints). The loop cannot clear this and must not pretend to.
- `blocked` → its `blocked-by:` says who stopped it and `blocked:` says why,
  in one line. Lead with that line, then the detail from **Review rounds**,
  and let the user settle it. Do not spawn another round to break the tie.
  If they settle it by changing the task, `crew task <id> approve` once they
  say yes: the gate and the scope hook hold the worker to what was last
  approved. If the task is unchanged, `crew task <id> sendback`.
- `blocked` with `blocked: question: …` → the reviewer doubts the group's
  approach. Show `crew work <slug>`, which lists the question, its
  evidence and the tasks it holds. Ask it as it stands, without arguing for
  the current plan: agreeing too quickly is the failure this exists to
  catch. Record the answer with `crew work <slug> answer r<n> "<answer>"`.
  If the approach holds, `crew task <id> sendback`. If it changed,
  update the brief and the affected tasks first, then
  `crew task <id> approve` each one the person agrees to. Dispatch
  refuses the held tasks until the question has an answer.

Re-render the board after any status change.
