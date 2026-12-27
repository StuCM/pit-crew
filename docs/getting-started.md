# Getting started

Install crew, set up a project, and take one task from spec to merge. The
daily flow after that is in [workflow.md](workflow.md).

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
any orchestrator. See [Planning](design.md#planning).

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


### Without the global step

`crew init` on a machine with no global hooks path writes the hooks into
`.claude/crew/githooks` and points the repository's `core.hooksPath` at them,
exactly as before. Nothing about the global scope is required.

### Optional: the memory graph

[claude-memory-graph](https://github.com/StuCM/claude-memory-graph) is used if
it is installed and degrades silently if it is not. See
[The memory graph](design.md#the-memory-graph).

## A first task, end to end

```bash
crew doctor                # everything wired?
```

Then, in Claude Code, ask for it in any chat, in your own words or with the
command. That chat takes it from start to finish:

```
/crew:crew-spec add the retry banner to the player
```

It sends a scout to read the code, writes `.claude/tasks/001-retry-banner.md`,
has the plan challenged, shows you a card and **stops**. The card says what
changes, how to check it, and what it assumed: correct anything that is wrong.
It asks only what you alone can answer. Your yes sets `status: approved`, and
the build starts:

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

When the task reads `ready`:

```
/crew:crew-close 001
```

Which checks the gate stamp still holds and runs `crew land`. That does what
`land` in the config says: `"pr"` opens a pull request, `"merge"` merges into the
base branch, and `"branch"`, or no setting, leaves the work on its branch for you.
Then it removes the worktree, so you can `git switch` to the branch and try it.
See [how finished work lands](workflow.md#how-finished-work-lands).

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
