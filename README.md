# crew

A task loop for coding agents. An approved spec, a worker in its own worktree,
a deterministic gate, and an independent review that cannot edit.

Project-agnostic: everything specific to a repository lives in two files it
owns — `.claude/crew.config.json` for the mechanics and
`.claude/crew/project.md` for the rules a wrong diff can satisfy.

## The shape

```
                    PLANNING (optional, its own plugin)
                      maps of the work, traced to evidence and to real symbols
                      agent-tasks → draft specs, refusing anything unresolved
                         │
YOU + ORCHESTRATOR (the main session — not an agent)
  /crew:crew-spec    what kind of work is this? → offer a plan, or not
                     → ask what you know → one scout (git, graph, code)
                     → write the spec → YOU APPROVE
  /crew:crew-run     hand the task to its own session in its own worktree
                         │
                         ├─ TASK SESSION (the crew-worker skill)
                         │    implements, and cannot write outside files:
                         │    crew gate    → prepare + scope + verify, then stamp   [no model]
                         │    crew review  → opens a round, refuses one past the limit
                         │    spawns crew-reviewer (read-only)
                         │    writes its own status back to the task file
                         │
  /crew:crew-close   crew gate --check → YOU APPROVE → merge → graph → deploy
  /crew:crew-status  the board, rendered from the task files
```

**Two human gates: the spec, and the merge.** Everything between them runs
unattended, which is only safe because those two hold.

One session per task, one worktree per session. The orchestrator hands over and
reads the board; it does not watch, poll, or narrate.

## Install

Two scopes. **Once on this machine**, then **one command per project** — and
that per-project command writes only the two files that are genuinely about
that project.

### Once, on this machine

```bash
npm install --global @stucm/pit-crew
```

The package is `@stucm/pit-crew`; the command it installs is `crew`. It is
scoped because npm refuses `pit-crew` as too close to an existing `pitcrew`.
To put it in one project rather than on the machine,
`npm install --save-dev @stucm/pit-crew` — the git hooks and CI both prefer a
local copy when there is one.

```bash
crew init --global
```

That writes the git hooks to `$XDG_CONFIG_HOME/crew/githooks` and points
`git config --global core.hooksPath` at them, so no repository needs its own
copy. Two things make a machine-wide hooks path safe to accept:

- **Silent where crew is not used.** No `.claude/crew.config.json` in the repo
  and both hooks exit 0 without a word. A hook that fails in unrelated
  repositories is a hook you switch off within the week.
- **It chains to `.git/hooks`.** Setting `core.hooksPath` otherwise disables a
  repository's own hooks outright, so husky and friends would vanish the
  moment you went global. Crew's hooks run yours first and honour your
  verdict — crew is the addition, not the replacement.

A repository that sets its own `core.hooksPath` still wins, because git
prefers local config. Nothing already installed changes.

Then the plugins, for the skills:

```
/plugin marketplace add StuCM/pit-crew
```

```
/plugin install crew@pit-crew
```

```
/plugin install pit-crew-planning@pit-crew
```

The second installs on its own — you can plan with it and hand the specs to
any orchestrator. See [Planning](#planning).

### Then, in each project

```bash
crew init
```

Then, in Claude Code:

```
/crew:crew-setup
```

`init` writes the files with `CHANGE-ME` where a value has to be about *your*
project. `crew-setup` fills them in by reading the repository — the CI
workflow for `verify`, `git symbolic-ref` for the base branch, your own commit
history for the convention to match — and asks you only what a repository
cannot answer, which is essentially just which machine can prove a change is
done. It runs the verify command once before writing it down, because a
command that does not run is worse than a placeholder: `crew doctor` goes
quiet and the failure reappears at a gate three tasks later.

```bash
crew doctor
```

With machine-wide hooks in place, that leaves behind:

| path | what it is | yours to edit |
|---|---|---|
| `.claude/crew.config.json` | what this project is, and how to prove it | **yes** |
| `.claude/crew/project.md` | the rules a plausible diff can violate | **yes** |
| `.claude/tasks/` | where specs and the board live | state |
| `.claude/plans/` | the planning manifest and its maps | state |
| `.claude/settings.json` | the `PreToolUse` scope and role hooks | merged into |

**Two files are the whole per-project setup.** Everything else is state or a
refreshed copy. `project.md` is where a project stops being generic: the
worker skill and the reviewer agent both include it, and neither mentions your
project by name.

`init` never overwrites a file you may have edited, so it is also the upgrade
path — re-run it after a `git pull` and your edits survive.

### Leaving parts out

```bash
crew init --list
```

```
config     .claude/crew.config.json — what this project is, and how to prove it
brief      .claude/crew/project.md — the rules a plausible diff can violate
tasks      .claude/tasks/ — where specs and the board live
hooks      the git hooks, and core.hooksPath
scope      the PreToolUse scope and role hooks in .claude/settings.json
plans      the planning layer: .claude/plans/ and its manifest
template   a local copy of the task template, to edit for this project   [off by default]
```

```bash
crew init --without hooks,scope
```

```bash
crew init --only config,brief
```

`hooks` is skipped automatically when a global `core.hooksPath` already covers
the repository — `--only hooks` forces a local copy anyway. `plans` is skipped
when the planning plugin is not installed alongside crew. Use
`--without scope` if crew is installed as a plugin: the plugin ships its own
copy of those hooks, and two copies means each runs twice for the same verdict.

### What each role may do

The scope hook holds a worker to its `files:`. The role hook holds each role
to the rest of its job:

- **A worker** may not push, merge or pull, move to another branch (it may
  `git switch --detach` and return to its own), delete a branch, reset to
  something outside its own history, or approve a task or a piece of work.
  It is refused, and told what to do instead.
- **The orchestrator** is never refused by default. Each edit to code (outside
  `.claude/tasks/`, `.claude/crew/`, `.claude/plans/` and the root `*.md`
  files) and each commit to the base branch outside a merge is recorded in
  `.claude/crew/would-deny.jsonl` instead. Once that log shows the rules are
  right, turn them on.

```json
"roles": { "worker": "enforce", "orchestrator": "log" }
```

Each is `enforce`, `log` or `off`. The rules read the shell line word by word,
which catches mistakes; they are not a security boundary.

> **Check `.gitignore` before you trust the scope hook.** A repo that ignores
> `.claude/*` with an allowlist keeps `settings.json` local, so the hook never
> reaches the worktree where it matters — and `crew doctor` cannot tell the
> difference between that and a hook that is working.

### Without the global step

`crew init` on a machine with no global hooks path writes the hooks into
`.claude/crew/githooks` and points the repository's `core.hooksPath` at them,
exactly as before. Nothing about the global scope is required.

### Optional: the memory graph

[claude-memory-graph](https://github.com/StuCM/claude-memory-graph) is used if
it is installed and degrades silently if it is not. See
[The memory graph](#the-memory-graph).

## Slash commands

Plugin skills are namespaced by the plugin, so the four orchestrator skills are
`/crew:<name>`. They also trigger from their descriptions — asking "spec this"
or "where do things stand" reaches the same place without typing a command.

Agents call `crew` directly, not `npx crew`: the session hook puts the plugin's
`bin/` on PATH, which saves the `npm exec` wrapper (~86 MB) per running command.

**Installing this does not turn every session into an orchestrator.** Nothing
here fires on a question about how existing code works; `crew-spec` is scoped
to the moment a piece of *work* starts, and its first job is to decide what
kind of work it is. Exploration gets answered. A typo gets fixed inline, out
loud. Only a real task reaches a spec, and only a task that earns one is
offered a plan.

| command | who runs it | what it does |
|---|---|---|
| `/crew:crew-setup` | you + orchestrator | fill in this project's config and brief by reading the repository; run it once, after `crew init` |
| `/crew:crew-spec` | you + orchestrator | work out what kind of work this is, offer a plan if it earns one, ask what you already know, send one scout, write the spec, **stop for your approval** |
| `/crew:crew-run` | orchestrator | check collisions, cut the worktree, hand the task to its own session, then stop |
| `/crew:crew-status` | orchestrator | render the board; what is waiting on you, what is in flight, what to pick up |
| `/crew:crew-close` | orchestrator | verify the gate stamp, **stop for your approval**, merge, write the graph, deploy or queue |
| `crew-worker` | the task session | not for you to invoke — it is the brief `/crew:crew-run` hands over |
| `crew-scout` | the orchestrator | a read-only agent that finds prior fixes, helpers, call sites and graph chains before a spec is written |
| `crew-challenger` | the orchestrator | a read-only agent that questions a piece of work's approach before you approve it: building around code that should be replaced, the wrong shape, or something you only floated taken as decided |
| `crew-reviewer` | the task session | a read-only agent, spawned by the worker after the gate passes |
| `crew-answerer` | `crew ask` | a read-only agent for questions crew's state and the graph's planner cannot answer exactly, given what they found as evidence |

The two skills you never call yourself are the point of the design: the worker
owns its loop from handover to verdict, and the reviewer is spawned by the
worker, not by you.

With the planning plugin installed there is one more command,
`/pit-crew-planning:plan-init`, plus six skills that trigger by asking —
"map this conversation", "let's work through the open threads", "turn the plan
into tasks". See [Planning](#planning).

## CLI commands

| | |
|---|---|
| `crew init` | install into a repository; safe to re-run |
| `crew init --global` | the git hooks once, for every repository on the machine |
| `crew init --list` | the sections, and how to leave one out |
| `crew doctor` | is this installation actually wired up? |
| `crew spec-template` | the task template, for a new spec |
| `crew graph <what>` | read the memory graph: `prime`, `prefs`, `constraints`, `traps`, `decisions`, `files <path...>`, `find <text>`, `chain <text> [--depth=N]`, all `--limit=N` |
| `crew collisions <task>` | unmerged branches already touching its `files:` |
| `crew preflight [env]` | what this machine can and cannot prove |
| `crew plan [task\|part]` | the plan map slice bearing on a task: its boundaries, symbols and neighbours |
| `crew gate <task>` | prepare + scope + verify, then stamp the commit |
| `crew gate --check <task>` | has the gate passed on the code that is here? |
| `crew scope <task> [base]` | changed files against the spec's `files:` |
| `crew review <task>` | open a round, refusing one past the limit |
| `crew board` | render `BOARD.md` from the task files |
| `crew work [slug]` | a piece of work's decision card (shape, direction, the road not taken, the challenge) and its tasks in build order |
| `crew work <slug> approve` | approve the card and every draft task in it; refuses while a challenge point is unanswered |
| `crew task <id> block <who> <reason>` | stop a task, saying who stopped it and why; the board and pit wall show that line |
| `crew task <id> question [--affects ids] <q>` | a reviewer's doubt about the group's approach: blocks the task, puts the question on the work's card, and holds the tasks it names from dispatch until answered |
| `crew work <slug> answer <c1\|r1> <answer>` | record the person's answer to a challenge point or a raised question |
| `crew work <slug> order <id,…>` / `pilot <id\|none>` | the group's build order, and the one task built first while the rest wait |
| `crew changes <id\|slug>` | what a task or group changed, read from git: files, commits, `--commit <sha>`, `--file <path>`, `--grep <text>` |
| `crew suggest <id> <path> <line\|-> <note>` | a change for the fixer, aimed at the commit that wrote that line |
| `crew fix <id>` | apply a task's open suggestions to its branch with the fixer |
| `crew preview init` | create the preview worktree, from `preview` in `.claude/crew.local.json` |
| `crew preview <id>` / `group <slug>` / `main` | point the one running preview at a task, a group merged over the base, or the base |
| `crew preview status` / `keep [--to <id>]` / `drop` | the edits made in the preview; fold them into the task's commits, or throw them away |
| `crew log <task> <event>` | append one line to the cost log |
| `crew commit-msg <file>` | the commit convention (git hook) |
| `crew pre-commit` | staged-file format and lint (git hook) |
| `crew hook scope` | PreToolUse: refuse a write outside `files:` |

## Configuration

Two files, and `/crew:crew-setup` writes both from the repository. This is
what it is filling in.

### `.claude/crew.config.json`

`project` and `verify` are the only required keys; everything else has a
default that gives a working loop. `crew doctor` validates it and reports
every fault at once — the `$schema` line is for your editor, and crew never
reads it.

```json
{
  "$schema": "https://raw.githubusercontent.com/StuCM/pit-crew/main/schema/crew.config.schema.json",
  "project": "Reflex",
  "verify": "npm run verify",
  "prepare": ["npm run fixture"],
  "environments": {
    "laptop": { "proves": ["browsing", "the guard", "the merge"] },
    "tv": {
      "proves": ["decode", "HLS", "audio over ARC"],
      "reachableFromAgents": false,
      "note": "Only a person at the panel can clear this."
    }
  }
}
```

The keys worth understanding rather than accepting:

| key | what it decides |
|---|---|
| `verify` | the command that proves a task. The gate runs it and **will not stamp without it**, so a wrong one fails at the gate rather than here |
| `quickVerify` | a faster subset, for iterating mid-task |
| `prepare` | what the gate runs *before* verify, per worktree — an install, a fixture, a seed. A fresh worktree has none of them |
| `tests` | `{ "run": "python3 -m unittest {files}" }`: how to run given test files. The gate then runs the task's new and changed tests on the base branch's code and refuses to stamp if they all pass there: a test that passes without the change does not test it. `patterns` overrides which files count as tests. A refactor's spec sets `red: none`. Unset, the gate says it skipped this |
| `scopes.fromDir` | source roots. Every directory beneath them becomes a valid commit scope, so pointing this at the repo root makes the convention meaningless |
| `environments` | where a task can be proven — see below, it is the one with teeth |
| `reviewRounds` | rounds before a human decides. A round past this is two agents disagreeing, which is a decision |
| `commit.banned` | substrings rejected anywhere in a message. The default strips attribution footers |
| `comments.warnAddedRatio` | the comment-to-code ratio that earns a warning, counted on code files only |
| `plansDir` | where the planning plugin keeps `plan.json`; `crew plan` reads it |

**Statuses are derived, not listed.** Six are intrinsic — `draft`, `approved`,
`building`, `review`, `blocked`, `done` — and every environment with
`reachableFromAgents: false` earns one of its own: the config above produces
`pending-tv`. That is how code-complete work is stopped from calling itself
done, without the board knowing what a TV is. It is the one field worth
getting right by hand, because a wrong one either blocks work that was
provable or lets unprovable work be closed.

### `.claude/crew/project.md`

**Prose does not go in the JSON.** This file holds the rules a plausible diff
can violate, the files where being wrong is expensive, and what this
environment cannot prove. The worker skill and the reviewer agent both include
it, and neither mentions your project by name.

That split is not tidiness: the old roles had a project's runtime constraints
written into them and went stale against a migration they could not see, while
the generic half never would have.

Four headings, and an empty one beats an invented one:

- **Hard constraints** — rules a diff can violate while looking correct, *and
  what the violation costs*. Say the consequence; that is what stops an agent
  fixing its way past the rule.
- **Where a plausible diff does real damage** — the two or three files, and
  what to check in each.
- **What this environment cannot prove** — so those tasks end at
  `pending-<env>` rather than a false `done`.
- **Baseline** — what a clean run actually scores, and what must be set up
  first. An agent that cannot tell its own breakage from the one it inherited
  will invent an explanation for it.

"Follow good practice" costs tokens in every downstream agent and changes no
behaviour. `None found yet — add one the first time a diff surprises you.` is
a better line, and it ages into something real.

## A first task, end to end

```bash
crew doctor                # everything wired?
```

Then, in Claude Code:

```
/crew:crew-spec add the retry banner to the player
```

You and the orchestrator settle what changes, which files, and what done
means. It writes `.claude/tasks/001-retry-banner.md` and **stops**. You read
it and say yes, which sets `status: approved`.

```
/crew:crew-run 001
```

It checks the board and `crew collisions`, cuts a worktree, and hands the task
to its own session with a one-line brief. Then it stops — no polling, no
narration.

That session implements inside `files:`, commits, runs `npx crew gate`, and
opens a review round with `npx crew review`, spawning `crew-reviewer` itself.
It writes its own verdict back into the task file.

```
/crew:crew-status
```

When the task reads `done`:

```
/crew:crew-close 001
```

Which checks the gate stamp still holds, shows you the diff and the verdict,
and **stops** for the second approval before it merges.

## Planning

Upstream of `/crew:crew-spec` is **`pit-crew-planning`**, the second plugin
in this marketplace. Six skills that turn a conversation into agent-ready work:

| skill | what it does | needs a repo |
|---|---|---|
| `brainstorm-map` | a planning chat becomes a map of what was decided, ruled out, corrected and left open | no |
| `architecture-map` | the parts that implies, how they connect, and what each is explicitly *not* | no |
| `feature-map` | the slice of an existing codebase a feature meets, every symbol verified against the file | **yes** |
| `open-threads` | works the unresolved parts as a conversation, and writes the outcome back | no |
| `agent-tasks` | task packets in dependency order — **refuses** anything unresolved | no |
| `taiga-mirror` | crew task state pushed to Taiga as a read-only board | no |

Layout is computed by Python, never emitted by a model, and the validator
refuses a node with no evidence quote, a rejected route with no stated reason,
or a symbol claimed without a real `file:line`.

### Where it meets crew

**`agent-tasks` is a pre-stage of `/crew:crew-spec`, not a peer.** It writes
`status: draft` specs with `files:`, Approach and Out of scope already lifted
from the maps, and deliberately does not run `crew collisions`, prime the
graph, or choose `model:`. It removes the blank-page work, not the gate.

**The orchestrator reads the plan at spec time** and records which part a
task builds in the spec's `part:`. When there is no plan it does not silently
start one — it decides whether the work earns a map and **offers**, in a line.

Once you have agreed to a plan, `architecture-map`, `feature-map` and
`agent-tasks` run without asking again between each — they take inputs and
write files. `brainstorm-map` and `open-threads` stay offers even mid-plan,
because they are conversations with you: a map of a conversation that never
happened is worth nothing, and an open question the orchestrator answers alone
is the exact failure the gate exists to catch.

**The worker and the reviewer read the same part**, through `crew plan`:

```bash
npx crew plan .claude/tasks/007-mermaid-writer.md
```

```
Build script  [extend]  in the feature map — Arches 3D viewer

  Purpose     Reads the map JSON, validates it, writes the HTML.
  Why here    This is where the new output format hangs.
  Where       scripts/build_map.py

  Changing:
    modify   main  scripts/build_map.py:71
             Add a --format {html,mermaid,both} argument and branch after validation.
  Using — do not change these:
    call     build  scripts/build_map.py:8
             Untouched. The Mermaid path is a sibling of this call.

  Connected to:
    → depends "validates first" Validator
      The export must sit behind the gate, not beside it.
    ← depends "documents"       Skill instructions
```

The spec already carries the part's own purpose and boundaries. What it cannot
carry is the **neighbourhood**, and that is what keeps a worker on track: the
commonest drift is not writing the wrong code, it is writing the right code in
the wrong part, because the neighbour it belonged in was never in front of it.
The reviewer checks the diff against the same `not` list, which catches
behaviour in a permitted file that a diff alone cannot.

Workers stay hermetic — this reads JSON in the repo, no MCP and no network.
The map is a **reference, not an authority**: where it and the code disagree,
the code wins and the spec is wrong.

An open question printed on a part stops the worker. It should never get that
far — `agent-tasks` refuses to emit a task for a part with one — so it means
the gate was bypassed or the map moved on afterwards.

### The maps are not a second memory

One-directional by design. The maps are the working surface for one piece of
work; the memory graph is the durable record. At close,
`planning/scripts/graph_propose.py` turns confirmed decisions and ruled-out
routes into proposed Patterns and Constraints — it proposes, the orchestrator
commits, because one writer is still one writer. Once those have landed the
maps are disposable. Two stores drift, and a drifting store gives bad advice.

### Not everything earns a map

Route on blast radius, not on the word "bug" or "feature". One file with a
known cause goes straight to `/crew:crew-spec`. Work that crosses a boundary,
or a bug nobody can yet scope, earns a map — a bug whose fix nobody can scope
is a planning problem wearing a bug's clothes.

## Why it is arranged this way

**The orchestrator is the main session, not a subagent.** A subagent cannot
talk to you, so making the manager one adds a relay hop and doubles the context
carried. The main loop already has the conversation, spawns agents, and merges.

**The spec is the token optimisation.** An agent dropped into a repo with a
vague task burns tens of thousands of tokens rediscovering what you already
knew — once per agent, per task. A spec naming files, call sites and a
definition of done removes that cost from every downstream agent.

**Anything that can be a script is a script.** The commit convention, the scope
check, the build, the environment ceiling, the round limit — none of these need
a model. Every rule moved out of prose and into the CLI is a rule no agent ever
pays to read again, and one it cannot decide to skip.

**The reviewer cannot edit.** An agent that can fix will fix instead of review,
and you lose the independence you spawned it for.

**Rounds are counted, not requested.** "Two rounds, then a human" held exactly
as well as the worker felt like holding it. `crew review` is a counter.

**`status: done` is not evidence.** The gate stamps the commit it passed on, and
`crew gate --check` reports whether anything but bookkeeping has landed since.
A worker that skipped the gate, or gated four commits ago, cannot be closed by
accident.

**Scope is refused, not reported.** The PreToolUse hook denies a write outside
`files:` when it happens, rather than the gate reporting it after a round has
been paid for. It fails open on anything it cannot judge — no task identifiable,
no `files:` list, a path outside the repository — because a hook that stops the
orchestrator gets switched off.

**One graph writer.** Workers and reviewers *propose* triples in the spec; only
the orchestrator commits them. Parallel worktrees cannot race.

**A coordinator and one lead per piece of work.** A 200-message session holds
reasons badly: the context fills and the early decisions are compressed away,
and an orchestrator that runs one feature becomes that feature's chat and
loses the rest. So the coordinator keeps the overview and starts work, and
each piece of work gets its own lead chat (`crew work <slug> lead <id>`) that
specs, runs and closes it. Leads report through their work files, which the
digest reads; nobody relays status by message. Task ids are reserved
atomically, so several leads can number tasks at once.

**The orchestrating chat does not implement.** It has the context and the
change looks small, so writing it is faster than specifying it, and then
nothing was gated, nothing reviewed, and there is no task to show for it.
The role hook logs every edit it makes outside the planning files.

**It does not plan unasked.** A person who wanted a spec in one message must
not find themselves in a planning session; every route but the spec is a
one-line offer.

**It does not dig.** Reading the history, the graph and the files is the
scout's job. A chat that searches fills with file dumps and stops being the
one that keeps track of the whole piece of work.

## The pit wall

The pit wall is a mod inside Claude Code. In a crew repository it opens by
itself when the session starts and stays open; on Desktop it sits in the
panel beside the conversation. Close it and it stays closed for that
session; the **Pit wall** button or `/pitwall` brings it back. Where the
pane sits is the app's choice: a mod can open a pane but not pick its slot.

It opens on **Groups**: each piece of work as a header that folds, with its
shape, how many tasks are done or running, ⚑ for each waiting on you and ?
for each open reviewer question. Unfolded, it shows Approve group (or what
is missing before it can be approved), the open questions with the tasks
they hold, and the tasks in build order. A task not started yet has ↑ ↓ to
reorder it and pilot to build it first. Tasks with no group sit under
Ungrouped.

**Crew** switches to the list by role: every task as a plain row in one of
four sections by who has it.

| Section | Statuses |
| --- | --- |
| Scout | `draft` |
| Worker | `approved`, `building` |
| Reviewer | `review`, `blocked` |
| Done | `done` (the five newest), `pending-<env>` |

Each row is its mark (● running, ✔ done, ○ waiting), a button with the id and
title on the first line, its status and a ⚑ with what it needs from you on the
second. Within each section, tasks are grouped under their work's title. A
blocked task's second line says who stopped it and why, from the `blocked-by:`
and `blocked:` fields `crew task <id> block` writes:
`⚑ reviewer: wraps post_save instead of replacing it`. Click a row to open
its spec in its own pane: the title and status, then the Spec, Context and
Build record tabs, with approve and sign-off.

**Reviewing what changed.** Review changes on a running or finished task,
or Review the group on a piece of work, opens a third pane. It reads git
only, so the worktree never needs opening:

- the files changed, each with its counts, uncommitted work marked and a ⚠
  on any outside `files:`. In a group, each file says which task changed it
- the commits: All changes as one diff, or one commit at a time to step
  through what the worker did
- **Diff** or **File**: the diff, or the whole file as the branch has it,
  numbered
- a search of the code on the branch, each hit opening the file at its line
- **Suggest**: `42: use the helper` records a change on that line of the
  file shown, aimed at the commit that wrote it. **Apply** asks the session
  to run `crew fix`, which folds it into that commit and keeps the history
  clean.

The header stays put and the code window under it scrolls on its own.

**What it costs while it sits there.** Every 15 seconds, and only while one
of its panes is open, it lists the tasks folder and compares file times.
It runs `crew board --json` (the plugin's own copy, with `node`, not `npx`)
only when a task file changed or the board is over two minutes old, redraws
only when the board differs, and re-reads the open spec only when its file
changed. With the pane closed it does nothing.

It reads the task files and `.claude/crew/work/<slug>.json`, which
`/crew:crew-spec` writes after the scout runs, and writes through the `crew` CLI (`crew task`). There is no task chat.

It needs Claude Code 2.1.287 or later in the terminal and 2.1.286 or later in
the Desktop Code tab. Desktop bundles its own copy of Claude Code; an older
bundle loads no mod at all and says nothing.

**Known limit.** The pane scrolls as a whole: mods have no scrollable
regions, so a long list pushes the rest of the pane down rather than
scrolling inside its own box.

**Suggest a change, and keep the history clean.** The mod records suggested
edits against a task's diff in `.claude/crew/wall.json`, each tied to the
commit that owns the line (the commit that wrote it, or the last one on the
branch to touch that file). `crew fix <id>` hands the task's open suggestions
to the `crew-fixer` agent in the task's worktree. It makes each edit as a
`--fixup` of that commit, runs `git rebase -i --autosquash`, and re-runs the
gate. The branch ends up with the same commits, each as if it had been right
the first time. It refuses while the worker is still building, and while
the worktree has uncommitted edits a fixup would sweep in. If a fix cannot
fold in cleanly, because a later commit changed the lines next to it, the
rebase is undone and the fix stays as a `fixup!` commit, reported as not
applied.

**`crew fix` runs its agent through `claude -p`.** It uses whatever
login `claude` has on your machine, so on a Pro or Max subscription its runs
count against that plan's usage limits, not the API. The exception is
`ANTHROPIC_API_KEY`: if it is set, it takes precedence and every run is
billed to the API. Set `CREW_CLAUDE` if `claude` is not on your `PATH`.

## The preview

Trying a task usually means switching branches in the checkout you work in,
or running another copy of the stack for each worktree. The preview is one
copy of the app that you point at whatever you want to try: a task, a whole
group merged over the base, or the base itself. It is a detached worktree of
the repository, so your own checkout never moves and the stack you started
there keeps running and reloading as the code under it changes.

It is set up per machine, in `.claude/crew.local.json`, which is never
committed and is read over `crew.config.json`:

```json
{
  "preview": {
    "dir": "../coral-arches-preview",
    "start": "arches-toolkit dev",
    "overlay": "../coral-preview-overlay"
  }
}
```

- **`overlay`** is a folder laid over every switch: its files are copied in
  untracked (a `.env`, an `apps.yaml`), and a `patch.diff` in it is applied
  to tracked files (an env-overrides block in `settings.py`). This is how a
  project runs under a stack its committed code is not set up for, such as
  coral under the new arches-toolkit, without committing that set-up.
- **`afterSwitch`**, optional, runs a command after a switch that changed
  files matching `when`, for what the stack does not reload by itself:
  `[{ "when": "**/*.{js,vue}", "run": "make webpack" }]` on a stack with no
  watcher. A stack with hot reload needs none.
- A switch warns when migrations or dependencies changed: the preview has
  one database, so a task's migrations stay applied when you move on.

**A quick fix while trying something.** Edit in the preview folder; the
stack reloads and you see it at once. Then `crew preview keep` (or **Keep**
on the pit wall's preview line) puts the edit on the task's branch, as a
fixup of the last commit that touched each file, folded in so the history
reads as if it had been right first time. In a group preview each file goes
to the task that changed it, and `--to <id>` settles a file no task or
several tasks changed. It refuses while the task is still being built or
reviewed, and it notes the edit under the task's **Review rounds**, since no
reviewer saw it. `crew preview drop` throws the edits away. Nothing switches
while the preview has edits of its own.

Keep, drop and switching only ever touch tracked files. Untracked files are
what a running stack writes (builds, uploads, logs), so they are never
committed, deleted or allowed to block a switch; status lists them, and a
new file that belongs on the task's branch is added there by hand.

`crew preview status` reads all this without writing a file, so the pit
wall can show it without reloading the stack.

## The memory graph

Uses [claude-memory-graph](https://github.com/StuCM/claude-memory-graph) if it
is installed, and degrades silently if not.

The graph is read **once per piece of work**, by `crew-scout` at spec time, and
the orchestrator inlines what matters into the spec. Workers never query.

Every read is **bounded and scoped to this project**, because the store is one
graph for every project on the machine — unscoped, `traps` returned 64KB of
other projects' notes, and priming on the project node returned 648KB. The
exception is `prefs`: how someone wants work done travels between their
projects, so scoping it would hide the ones worth carrying.

`crew graph files <path...>` is the sharpest of them. It matches on the
`anchorPath` recorded against a Pattern, so once a spec's `files:` is settled
you can ask what is known about those exact paths rather than about the
subsystem in general. That is one query per task instead of one per
agent, filtered by judgement, and it keeps workers hermetic — no MCP, no
network, no dependence on a store that may not exist in CI or a container.

`crew graph chain <text>` is the one read that crosses links, and it is
`claude-memory-graph chain` underneath. It starts from the nodes that best
match the words, then at each hop follows only the open links that score best
against them — two hops by default, three at most — so a Pattern about this
project leads to the Decision that fixed it and on to the Pattern anchored
where that fix lives. It is deliberately **not** scoped to the project,
because the same fix in a sibling project is often the best lead in the store;
each line names the project it came from instead. The edges it did not follow
are counted at the end, so a reader can ask for them by narrowing the words.

Traps are the highest-value writes. *"A 403 here is the agent proxy, not the
app"* recorded once stops every future agent chasing it.

## The cost log

`crew log` appends one JSON line per task event — id, model, env, rounds,
declared files, commits. The whole system is an argument that a specified task
costs less than an unspecified one, and until now nothing measured it, so
nothing could have contradicted it.

## What this deliberately does not use

A hook framework. The scope hook is ~40 lines over the task parser the CLI
already has, and the frameworks worth considering solve a different problem:
[`claude-hook-kit`](https://github.com/StuCM/claude-memory-graph/tree/main/hook-kit)
is Python, has no `PreToolUse` in its event map, and always exits 0 with stdout
treated as injected context — so a `permissionDecision` returned through it
would reach the model as prose rather than deny the write. Its session state
and `Stop`/`PostToolUse` events are the right home for *recording* what a task
cost; they are not a way to refuse one.

## Not done yet

- **Nothing has run end to end on real work.** Every part is tested in
  isolation; the chain from a planning conversation to a merged task has not
  been walked once. The next useful thing is to do that on one real piece of
  work and note every place you had to intervene.
- **Taiga status names are conventional guesses.** `New` / `Ready` /
  `In progress` / `Ready for test` / `Done` vary by instance, and a status
  that does not exist fails the push quietly. Check them before the first run.
- **The CLI is not on npm yet.** `npm publish` is blocked on npm 2FA. The
  plugins install from the marketplace already.

## Skill evals

The skills and agents are prompts, so the unit tests cannot say whether they
still behave. `evals/` holds cases for `claude plugin eval`. Each case builds
a small repository with coral-arches' real problem in it: a v8 upgrade turned
concept nodes into references, one caller was fixed in #855, and three still
compare against a retired option id. Each case then checks one behaviour:

| case | checks |
|---|---|
| `spec-asks-first` | crew-spec loads, asks 3–5 numbered questions, touches no code |
| `spec-one-scout-for-several-fixes` | one scout for both fixes; the orchestrator does not read the code itself |
| `scout-finds-prior-fix-and-every-instance` | the scout cites #855, the helper, the instance nobody mentioned, and its brief keeps its format |
| `spec-answers-a-question` | a question is answered, with no spec and no scout |
| `spec-typo-is-fixed-inline` | a typo is fixed directly, with no task |

```bash
npm run eval -- --runs 3 --threshold 0.8
```

It runs Claude on your login and costs roughly $1–2 per run of the suite.
Cases that let the agent run `git` need Claude Code's sandbox (`bubblewrap`
and `socat` on Linux). The **Skill evals** workflow runs it by hand in GitHub
Actions, with an `ANTHROPIC_API_KEY` secret.

## Releasing

```bash
npm version minor          # or patch, major, prerelease --preid=beta
git push --follow-tags
```

`npm version` bumps `package.json` and copies the version into the three
plugin manifests, because `/plugin update` compares those and not npm's. It
commits that as `chore(crew): release X.Y.Z` (the commit-msg hook needs the
scope) and tags it `vX.Y.Z`. Pushing the tag
runs `.github/workflows/release.yml`: it verifies, checks the tag matches
all four files, publishes to npm with provenance, and creates a GitHub
Release with notes generated from the merged pull requests. A pre-release tag
(`v1.0.0-beta.1`) publishes to npm's `next` tag and is marked a pre-release.

Run it from an up-to-date `main`: the tag is what gets published, so a tag
on an unmerged branch publishes that branch.

There is no token. npm trusts the workflow as the package's Trusted Publisher
(set on npmjs.com under the package's settings): owner `StuCM`, repository
`pit-crew`, workflow `release.yml`, direct publish enabled. Each publish is
then held as "validating" until you approve it on npmjs.com, and only appears
on npm after that.

A 404 from `npm publish` means the token or account cannot write to the
package, not that the package is missing.

## Contributing

This is a Node CLI. It runs on your machine and in CI, **never in a browser and
never in whatever runtime the host project targets** — so it is written in
modern JavaScript and pinned to `node >= 22`. The host project's own
constraints are the host project's; this said nothing about its runtime and got
written in ES5 by contagion, which is the reason this paragraph exists.

```bash
npm test
```

The tests are the arbiter for the parsing, the matching and the hook decision.
Two of them are worth knowing about before changing anything:

- `test/git.test.js` runs a shell-injection payload through a real repository
  **with a control** that proves the payload fires when it does reach a shell.
  Every git call is an argv array for that reason: a `files:` entry of
  `src/x.ts$(touch /tmp/pwned)` in an agent-written spec used to execute.
- `test/scope-check.test.js` pins the comment ratio to code files. The old
  counter scanned the raw diff, so Markdown headings and list bullets counted
  and any task touching a doc tripped the warning it had not earned.
