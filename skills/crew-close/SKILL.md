---
name: crew-close
description: Land a finished task, record what was learnt to the memory graph, and deploy or queue it. Use when a task has passed review, or the user says "merge it", "close task N", or clears a task pending an environment.
---

# Closing a task

The chat that led the work does this. Workers never land, push or deploy.

## 1. Check the status, and the stamp

Read the status from `crew digest` or `crew board --json`. For a task handed
over before tasks had one file, they read the copy its worker is still using;
for every other task they read the one file in this checkout.

- `ready` → go to step 2.
- `done` → it is already merged. Go to step 4 if what was learnt is not
  recorded yet.
- `pending-<env>` → ask whether it has been checked in that environment. If it
  has not, `crew land <id>` frees its branch to try, and that is all. Such a
  task merged and called "done" is exactly the failure the state exists to
  stop. Once it has, `crew task <id> signoff` makes it `ready`,
  or `done` if it is merged already.
- `blocked` → not yours to close. Put the disagreement to the user first.

```sh
crew gate --check .claude/tasks/<id>-<slug>.md
```

Run it as it is, from this checkout: it reads the worker's stamp and checks
it against the task's branch. `crew land` refuses on the same check.

This is not a formality. It says whether the gate passed on the code that is
actually on the branch, or whether something landed afterwards that nothing has
proved. `status: ready` is the worker's own word for it; the stamp is the
evidence. If it fails, the task goes back for another gate run — not to a
judgement call about whether it probably still passes.

## 2. Land it

```sh
crew land <id>
```

It does what the project's `land` says, without asking: `pr` pushes the branch
and opens a pull request, `branch` leaves it for the person, `merge` merges it
into `baseBranch` once `verify` has passed on the merge. Unset means `branch`.
It then removes the worktree, so the branch can be checked out here, and prints
the `git switch` for it. Never do any of this by hand with `git` or `gh`: the
command holds back what must not be published, and never moves the base branch
to something unproved.

When the person names how ("merge it", "open the PR"), pass it: `crew land <id>
merge`. Their words beat the config. Never pass a mode they did not say, except
`branch`.

It leaves some tasks on their branch and says why: a group's pilot, one with no
review, one approved before crew landed work itself, and a `pending-<env>` one.
Tell the person, and land it with a mode once they say so. After
`crew task <id> signoff`, run `crew land <id>`: a draft pull request opened for
the task is then marked ready.

If it stops, tell the person the reason it gives. Nothing was pushed, or the
base branch was not moved, unless it says otherwise. A title or card line that
names a task can be reworded with `crew task <id> edit`, then landed again; a
commit message needs the task sent back.

A task by pull request stays `ready` until the PR is merged on GitHub: the next
chat to start here marks it `done`. Step 4 waits for that too. One merged
locally in a `pr` project, or with `land` unset and an origin, stays `ready`
until the base branch is pushed, which is the person's to do.

## 3. What is cleaned up

`crew tidy` does the clean-up, and only what is safe. It marks a `ready` task
`done` when what the gate stamped is certain to be merged (a squash merge
counts), and sends a `done` one whose branch is not merged back to `ready`. It
removes a done task's worktree when that is clean and not locked, deletes the
merged branch, and marks the work closed when all its tasks are done. A done
task is filed under `.claude/tasks/done/`, off the board, after
`archiveAfterDays` (7 unless the config says otherwise).

A chat starting in the main checkout does all of this by itself, after fetching
the base branch, so a PR that lands on GitHub needs no pull and no command.
A merged `pending-<env>` task keeps its worktree until it is signed off. Anything
it would not touch it lists under **Left alone**, with why; tell the person.

`crew land` runs this by itself after a merge. `crew tidy` by hand also lists
merged, clean worktrees that belong to no task of crew's, each with its
`git worktree remove` command. It removes none of them: show the list to the
person and remove only what they say yes to.

It ends by naming the finished tasks' chats. If the task ran in its own chat
(a card), archive it with the session-archive tool if it is available. A card
returns a chip id, not a session id, so find the chat by the task's `session:`
if the worker recorded one, else with `list_sessions` by its title
`Task <id>: …`. If neither finds it, or there is no archive tool, tell the
person which chat to close.

## 4. Record what was learnt — the step that pays for itself

Start with what the work already recorded:

```sh
crew graph propose <work slug>            # see it
crew graph propose <work slug> --write    # queue it
```

It turns the work's decisions (the brief's and every `decide` since, with
`supersedes` for a replacement) and its rejected roads into entries in the
memory graph's own context format. `--write` puts them in the graph's context
directory, where its `distill` applies them as the store's one writer, and
marks each item so it is never queued twice. A decision with no reason is held
back, because the graph refuses one: get the reason from the person, record it
with `crew work <slug> decide … --why … --replaces <ref>`, and propose again.

It also prints each task's **Graph writes proposed**, unqueued. Those are the
workers' suggestions, and the rest of this step is you deciding which are
durable and committing them. If it says `closed with no graph writes`, tell
the person: a piece of work that taught nothing durable is worth noticing.

Workers and reviewers only propose; you decide what is durable and commit it.
One writer keeps parallel worktrees from racing, and keeps the graph clean
enough that recall is worth reading.

Use the existing ontology. Do not invent relations — the link tool will list
the valid ones if you get it wrong, and extending is for when nothing fits.

- **Decision** — a choice with `rationale` and `date`. Link `affects` to the
  Project, `madeBy` to the person, `supersedes` to the decision it replaces.
  The chain is the value: a decision with no `supersedes` and no rationale is a
  note, not a decision.
- **Pattern** — a recurring approach, an anti-pattern, or **a trap**. Traps are
  the highest-value thing you can write: *"a sideload with no device paired is
  the bench, not the code"*. Describe the symptom in the words an agent would
  see, because that is what future recall matches on.
- **Constraint** — a hard rule that must not be violated. `appliesTo` the
  Project.
- **Preference** — how this person wants work done. Commit style, comment
  density, review tone. These are the ones that travel between projects.

Write nothing that is merely what the diff did. The diff is already the record.
Write the *why*, the *superseding*, and the *dead ends*.

Then add a line to the project's `decisionsFile` for anything a human would
want to read without the graph running. The graph owns the links; the file owns
the prose; neither restates the other.

### If this task came from a plan

The maps hold outcomes nobody has written down yet — the routes that were
ruled out and why, and the boundaries each part was given. Those are Patterns
and Constraints, and they are the writes that pay for themselves:

```sh
python3 ${CLAUDE_PLUGIN_ROOT}/planning/scripts/graph_propose.py <plan.json>
```

(The two plugins ship from one repository, so `planning/` sits inside crew's
plugin root. If crew was installed from npm alone there is no plugin root and
no planning layer either — skip this step.)

Decisions and out-of-scope items should already be in the graph, recorded as
they were made, so this mostly catches what was not: the ruled-out routes and
part boundaries. To find a plan again, go Project -> `<project> planning` ->
the plan (`crew graph tree`).

It proposes; it never writes. Read what comes back, keep what is durable, and
commit it yourself — you are still the only writer.

Only confirmed outcomes qualify. An option that was floated, or a question
still open, is not a decision, and a graph full of maybes gives bad advice.

Before you do, compare what was built against what the part said. The
worker's write-up says what the spec got wrong; the reviewer checked the diff
against the part's `not` list. **Where the code and the map diverged, the map
was wrong, and why it was wrong is the most valuable thing this task
produced** — a boundary drawn in the wrong place, or a symbol that was not
where the map said. Write that as a Pattern. A map that was simply right
teaches nothing and needs no entry.

**Then the maps are disposable.** Once what was learnt is in the graph, the
plan has done its job. Leaving both is how you end up with two stores that
drift, and crew queries one.

## 5. Deploy, or say why not

```sh
crew preflight <env>
```

If it reports the environment is unreachable, **stop**. Do not attempt the
deploy, do not diagnose the failure, do not try another way. Report to the user
that it is merged and waiting. Three agents each solving deployment is the
problem this gate exists to prevent.

## 6. Mirror the close

If the project has `.claude/taiga.json`, use `taiga-mirror` to move the card to
Done with a closing comment naming the commits and what the gate proved. A
`pending-<env>` task goes to the ready-for-test status, **never** to Done — a
mirror that collapsed that distinction would undo the only thing the status
exists for.

## 7. Next

Start any approved task whose `after:` was waiting for this one, as
`/crew:crew-run` says. Then tell the user what is now unblocked, and what you
would pick up next and why. That judgement is the job — it is why they talk to
this chat, and not to an agent.
