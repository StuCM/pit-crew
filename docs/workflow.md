# The daily workflow

Who does what, once crew is installed ([getting-started.md](getting-started.md)).

## The chats

- **You.** One gate is always yours: approving a spec (or a piece of work's
  card). Every task opens with a **card** of five short lines (what changes, how
  to check, what was assumed, what it won't do, files), and that is what you
  approve; `crew task <id> card` shows it, and the build notes under it are for
  the worker. What happens to finished work is a setting, `land`, so everything
  after the approval can run unattended. You also
  answer what the challenger and the reviewer raise, and decide what goes
  next.
- **The coordinator**, one chat per repository (`crew coordinator claim
  <session-id>`, titled `Coordinator · <project>`). It keeps the overview and
  the priorities, and starts new work: it settles what kind of work a request
  is, writes the work file, and hands it to a lead. It reads progress from the
  digest, not from messages.
- **A lead**, one chat per piece of work (`crew work <slug> lead
  <session-id>`, titled `<work> · lead`). It asks what you know, sends the
  scout, writes the specs, has the plan challenged, gets your approval, runs
  the tasks and closes them. It records every decision in the work file as you
  make it, and parks anything outside its work.
- **A worker**, one session per task, in its own worktree. It builds the spec
  inside `files:`, runs the gate, and spawns the reviewer. It never pushes,
  merges, lands or approves.
- **Side chats**: questions and small inline edits. Anything bigger goes to
  the coordinator as a proposal.

## A day

1. Start at the front door: `crew front --html ~/front.html` and open it, or
   `crew digest` in a terminal. What needs you comes first: tasks waiting on a
   decision, open challenge points and raised questions, drafts to approve.
2. Answer in place. Each answer is a command (`crew work <slug> answer c1 …`)
   the page copies for you, or a line in that work's lead chat.
3. To pick a piece of work up, go to its lead chat ("Talk about this" on the
   page names it), or start one ("Lead this").
4. To try a task: `crew preview <id>`. To read its code: `crew open <id>`.
   Your own checkout never moves.
5. To ask about the project: `crew ask "where were we with the labels?"`.
6. When a task is `ready`, its lead runs `crew land <id>`, which does what the
   project's `land` setting says and removes the worktree, then tells you.
7. Once it is merged, crew marks it `done` and removes its worktree the next
   time a chat starts in the project; `crew tidy` does it at once. After
   `archiveAfterDays` (7) the task moves to `.claude/tasks/done/`.

### How finished work lands

```json
"land": "pr", "draftUnchecked": false
```

| `land` | what `crew land <id>` does |
|---|---|
| `"pr"` | renames the branch for reviewers (`fix/<slug>`, or `fix/<slug>-2` if that is taken), pushes it and opens a pull request on `origin` |
| `"branch"` | leaves the work on its branch for you to merge |
| `"merge"` | merges it into `baseBranch` once `verify` passes on the merge, and never pushes |
| unset | the same as `"branch"` |

It checks the gate stamp first. Whatever the mode, the worktree is removed
at the end, so `git switch <branch>` works in your own checkout. One with uncommitted
changes stays, and it says so. To change a task after that, set it `approved`
and `crew dispatch` it: it gets a worktree again, on the same branch.

Naming a mode (`crew land 7 merge`, or telling the chat "merge it") overrides
the setting for that task. Without one, some tasks stay on their branch whatever
the setting: the pilot of a group, one no reviewer saw, one approved before crew
landed work itself, and one that is `pending-<env>`. With `"land": "pr"` and
`"draftUnchecked": true` a pending task gets a draft pull request instead, marked
ready for review, and its "Not checked yet" line removed, when it is landed again
after `crew task <id> signoff`.

**What a pull request holds.** The task's title, the card's **What changes** and
**How to check** lines, and `.github/pull_request_template.md` as the base branch
has it. Landing stops before it pushes anything if the title, those lines or a
commit message names a task id, a `crew/` branch or a `.claude` path, if a
commit touched crew's own files, or if the branch holds commits of the base
branch that you have not pushed. A branch name with a task id in it is never pushed.

**What a merge protects.** It is made and verified in the task's worktree first.
After a conflict, a failed `verify`, or a local base that is behind origin's, the
base branch has not moved. If your checkout has changes in the way, git
refuses and they stay as they are.

### `ready` and `done`

A worker finishes at `ready`: the gate and the review passed. Only a merge makes
a task `done`, and crew sets it. `crew task <id> set status done` is refused
while the task's branch exists and is not merged.

What counts as merged is the config's `land`. With `"pr"`, or unset, origin's
base branch must have the work, so trying a merge locally finishes nothing. With
`"merge"` or `"branch"`, or no origin, the local base branch counts too. Crew goes by the
commit the gate stamped, and when it cannot be sure (no stamp, commits since the
stamp, a branch with no work on it) it leaves the task `ready` and the worktree
where it is. `crew tidy` lists those under **Left alone**. A task with a `url:` to
its pull request is also looked up with `gh`, because git alone misses a squash
merge once later commits touch the same lines.

## What is recorded where

| | where | read by |
|---|---|---|
| a piece of work: the scout's findings, the brief, the challenge, decisions, its lead | `.claude/crew/work/<slug>.json` | the digest, the front door, the lead after a compaction |
| a task: the spec, its status, the gate stamp | `.claude/tasks/<id>-<slug>.md` in the checkout you run crew from, whichever worktree changes it; the text you approved is kept in `.claude/crew/approved/<id>.md` | the board, the gate, the reviewer |
| tangents | `.claude/crew/parked.json` | the digest |
| what was decided, for later projects | the memory graph, via `crew graph propose` at close | the scout and the challenger |

A decision that lives only in a chat is gone at the next compaction. The
session hook gives the coordinator the digest, and a lead its own work, at the
start of every session and after every compaction.

## The slash commands

Plugin skills are namespaced by the plugin, so the skills are
`/crew:<name>`. They also trigger from their descriptions — asking "spec this"
or "where do things stand" reaches the same place without typing a command.

Agents call `crew` directly, not `npx crew`: the session hook puts the plugin's
`bin/` on PATH, which saves the `npm exec` wrapper (~86 MB) per running command.

**Installing this does not turn every session into a coordinator.** Nothing
here fires on a question about how existing code works; `crew-spec` is scoped
to the moment a piece of *work* starts, and its first job is to decide what
kind of work it is. Exploration gets answered. A typo gets fixed inline, out
loud. Only a real task reaches a spec, and only a task that earns one is
offered a plan.

| command | who runs it | what it does |
|---|---|---|
| `/crew:crew-orchestrate` | you | make this chat the coordinator, or the lead of one piece of work ("lead smm") |
| `/crew:crew-setup` | you + the coordinator | fill in this project's config and brief by reading the repository; run it once, after `crew init` |
| `/crew:crew-spec` | you + the lead | work out what kind of work this is, offer a plan if it earns one, ask what you already know, send one scout, write the spec, **stop for your approval** |
| `/crew:crew-run` | the lead | check collisions, cut the worktree, hand the task to its own session, then stop; land it when it finishes |
| `/crew:crew-status` | the coordinator | render the board; what is waiting on you, what is in flight, what to pick up |
| `/crew:crew-close` | the lead | land the task as you say or the config does, write the graph, deploy or queue |
| `crew-worker` | the task session | not for you to invoke — it is the brief `/crew:crew-run` hands over |
| `crew-scout` | the lead | a read-only agent that finds prior fixes, helpers, call sites and graph chains before a spec is written |
| `crew-challenger` | the lead | a read-only agent that questions a piece of work's approach before you approve it: building around code that should be replaced, the wrong shape, or something you only floated taken as decided |
| `crew-reviewer` | the task session | a read-only agent, spawned by the worker after the gate passes |
| `crew-fixer` | `crew fix` | applies a task's open suggestions to its branch, each folded into the commit that wrote the line |
| `crew-answerer` | `crew ask` | a read-only agent for questions crew's state and the graph's planner cannot answer exactly, given what they found as evidence |

The two skills you never call yourself are the point of the design: the worker
owns its loop from handover to verdict, and the reviewer is spawned by the
worker, not by you.

The reviewer tests the task's own code: its tools take the task id and run in
that task's worktree, and say where and at which commit. They refuse to run when
there is no worktree, when it is not on the tip of the task's branch, or when it
has uncommitted changes. Without an id, they also refuse in the checkout that
holds the tasks while any task is building or in review.

With the planning plugin installed there is one more command,
`/pit-crew-planning:plan-init`, plus six skills that trigger by asking —
"map this conversation", "let's work through the open threads", "turn the plan
into tasks". See [Planning](#planning).

## What each role may do

The scope hook holds a worker to its `files:`. The role hook holds each role
to the rest of its job:

- **A worker** may not push, merge or pull, move to another branch (it may
  `git switch --detach` and return to its own), delete a branch, reset to
  something outside its own history, or approve a task or a piece of work.
  It is refused, and told what to do instead. Neither a worker nor any
  subagent, in whatever folder, may run `crew land`, approve or sign off.
- **The coordinator, and each work's lead,** are never refused by default. Each edit to code (outside
  `.claude/tasks/`, `.claude/crew/`, `.claude/plans/` and the root `*.md`
  files) and each commit to the base branch outside a merge is recorded in
  `.claude/crew/would-deny.jsonl` instead. Once that log shows the rules are
  right, turn them on.

Both hooks hold a background worker too. Its calls carry its parent chat's
folder, so its task is found from the worktree each edit or command acts on:
the file's path, or the `cd` or `git -C` on the command's own line. Any
background agent acting in a task's worktree is held as that task's worker;
you, the coordinator and lead chats are not. Outside a task's worktree, a
background agent may not edit `.claude/tasks/` or `.claude/crew/approved/`
directly. An edit there to other files is allowed, and so is anything whose
folder cannot be worked out.

```json
"roles": { "worker": "enforce", "orchestrator": "log", "lead": "log" }
```

Each is `enforce`, `log` or `off`. `orchestrator` is the coordinator; `lead`, unset, follows it. The rules read the shell line word by word,
which catches mistakes; they are not a security boundary.

> **Check `.gitignore` before you trust the scope hook.** A repo that ignores
> `.claude/*` with an allowlist keeps `settings.json` local, so the hook never
> reaches the worktree where it matters — and `crew doctor` cannot tell the
> difference between that and a hook that is working.
