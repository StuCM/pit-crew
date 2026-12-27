# crew

A task loop for coding agents. An approved spec, a worker in its own worktree,
a deterministic gate, and an independent review that cannot edit.

Project-agnostic: everything specific to a repository lives in two files it
owns — `.claude/crew.config.json` for the mechanics and
`.claude/crew/project.md` for the rules a wrong diff can satisfy.

## The shape

```
YOU — one gate: the spec. How finished work lands is a setting
 │
COORDINATOR (one chat per repository)
 │   the overview, the priorities; starts each piece of work and hands it on
 │
LEAD (one chat per piece of work)
 │  /crew:crew-spec    what kind of work is this? → ask what you know
 │                     → one scout (git, graph, code) → the specs
 │                     → the challenger questions the plan → YOU APPROVE
 │  /crew:crew-run     each task to its own session in its own worktree
 │        │
 │        ├─ WORKER (the crew-worker skill), one per task
 │        │    builds inside files: — the scope hook refuses anything else
 │        │    crew gate   → prepare + scope + verify + new tests fail on base,
 │        │                  then stamp the commit                [no model]
 │        │    crew review → spawns crew-reviewer (read-only), counted rounds
 │        │
 │  /crew:crew-close   crew land: PR, branch or merge, as `land` says → graph
 │
FRONT DOOR   crew front / crew digest: what needs you, in flight, decided, parked
```

**One human gate: the spec.** After it, a task is built, checked and reviewed
unattended, and `crew land` does what the project's `land` setting says: open a
pull request, merge it, or leave it on its branch for you, which is the default.
Decisions are kept in the work file as they are made, so a compaction or a new
chat loses nothing.

## Install

```bash
npm install --global @stucm/pit-crew
crew init --global          # the git hooks, once per machine
```

In Claude Code:

```
/plugin marketplace add StuCM/pit-crew
/plugin install crew@pit-crew
```

Then in each project: `crew init`, and `/crew:crew-setup` in Claude Code.

## The docs

| | |
|---|---|
| [Getting started](docs/getting-started.md) | install, the first task end to end, and the configuration |
| [The daily workflow](docs/workflow.md) | the coordinator, the leads, the workers and you; the slash commands; what each role may do |
| [The pit wall](docs/pit-wall.md) | the front door, the pit wall mod and the preview |
| [The CLI](docs/cli.md) | every `crew` command |
| [Why it is arranged this way](docs/design.md) | the design rationale, planning, the memory graph, the cost log |
| [Working on crew](docs/development.md) | skill evals, releasing, contributing |

## Known gaps

- **Taiga status names are conventional guesses.** `New` / `Ready` /
  `In progress` / `Ready for test` / `Done` vary by instance, and a status
  that does not exist fails the push quietly. Check them before the first
  run with a Taiga board.
- **The front door is a prototype** (`crew front --html`): its buttons copy a
  command or a chat prompt rather than acting. The mod is to be rebuilt around
  it once the page has been used for a while.
