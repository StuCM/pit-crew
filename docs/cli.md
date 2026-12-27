# The crew CLI

`crew` with no arguments prints the short form of this. Agents call `crew`
directly: the session hook puts the plugin's `bin/` on PATH.

## Setting up

| | |
|---|---|
| `crew init` | install into a repository; safe to re-run |
| `crew init --global` | the git hooks once, for every repository on the machine |
| `crew init --list` | the sections, and how to leave one out |
| `crew doctor` | is this installation wired up, and do the work files, parked list and task files match their schemas? |
| `crew preflight [env]` | what this machine can and cannot prove |
| `crew coordinator claim <session-id> [--force]` / `show` / `release` | this repository's coordinator chat (`crew orchestrator` is the same command) |

## Where things stand

| | |
|---|---|
| `crew digest [slug] [--json]` | what is waiting on you, in flight, decided and parked; with a slug, that one work in full |
| `crew front --json` / `--html <file>` | the front door: the digest with each work's decisions, open questions, tasks and recent activity, and an action on each |
| `crew ask "<question>" [--no-agent] [--json]` | answered from crew's state, then the memory graph's planner, then a read-only agent; says which |
| `crew board [--json]` | render `BOARD.md` from the task files |
| `crew work` | every piece of work, with its task count and state |
| `crew changes <id\|slug>` | what a task or group changed, read from git: files, commits, `--commit <sha>`, `--file <path>`, `--grep <text>` |

## A piece of work

| | |
|---|---|
| `crew work <slug>` | its decision card (shape, direction, the road not taken, the challenge) and its tasks in build order, each draft with its card |
| `crew work <slug> lead <session-id> [--force]` / `release` | make a chat this work's lead; one lead per work, one work per lead |
| `crew work <slug> decide <text> [--why <why>] [--replaces <d1\|b1>]` | record a decision as the person makes it |
| `crew work <slug> answer <c1\|r1> <answer>` | the person's answer to a challenge point or a raised question |
| `crew work <slug> approve` | approve the card and every draft task in it; refuses while a challenge point is unanswered, or a draft's card is missing, unfinished or over 150 words |
| `crew work <slug> order <id,…>` / `pilot <id\|none>` | the build order, and the one task built first while the rest wait |
| `crew park <text> [--from <slug>]` / `list` / `drop <id>` / `promote <id>` | a tangent kept without making it a task |

## A task

| | |
|---|---|
| `crew task new <slug> [--work <slug>] [--title <title>]` | write the next task file, with an id no other chat can take |
| `crew spec-template` | the task template |
| `crew task <id> card` | the title and the card, nothing else |
| `crew task <id> approve` / `set <status\|model\|env> <value>` | approve it (a draft needs a finished card), or set one field; `done` is refused while the task's branch is not merged |
| `crew task <id> signoff` / `sendback` | sign off a `pending-<env>` task (`ready`, or `done` if it is merged), or send a blocked one back to build |
| `crew task <id> edit` | change the spec from JSON on stdin: `{"old","new"}` or `{"section","append"}` |
| `crew task <id> write` | replace a draft spec with the markdown on stdin, checked against the task schema |
| `crew work <slug> write` | write the work file from JSON on stdin, checked against the work schema |
| `crew task <id> block <who> <reason>` | stop a task, saying who stopped it and why |
| `crew task <id> question [--affects ids] <q>` | a reviewer's doubt about the group's approach: blocks the task and puts the question on the work's card |
| `crew plan [task\|part]` | the plan map slice bearing on a task |
| `crew collisions <task>` | unmerged branches already touching its `files:` |
| `crew dispatch <id> [--json]` | cut an approved task's worktree and print its card; refused until every task its `after:` names is merged |
| `crew gate <task>` | prepare, scope, verify, the new tests against the base (`tests.run`), then stamp the commit |
| `crew gate --check <task>` | does the stamp cover the code on the task's branch? Works from the main checkout |
| `crew scope <task> [base]` | changed files against the spec's `files:` |
| `crew review <task>` | open a review round, refusing one past the limit |
| `crew suggest <id> <path> <line\|-> <note>` | a change for the fixer, aimed at the commit that wrote that line |
| `crew fix <id>` | apply a task's open suggestions to its branch with the fixer |
| `crew open <id> [--print]` | the task's worktree, on its branch, in your editor (`ide` in crew.local.json) |
| `crew preview init` / `<id>` / `group <slug>` / `main` | the one running preview: create it, or point it at a task, a group merged over the base, or the base |
| `crew preview status` / `keep [--to <id>]` / `drop` | the edits made in the preview; fold them into the task's commits, or throw them away |
| `crew land <id> [pr\|branch\|merge]` | take a finished task where `land` says: open a pull request, leave the branch, or merge it into `baseBranch`; then remove its worktree. A mode given here overrides the config. See [workflow.md](workflow.md#how-finished-work-lands) |
| `crew tidy [--dry-run]` | mark merged tasks `done`, remove their worktrees and branches, close finished work, file tasks done for `archiveAfterDays` under `done/`; lists other merged, clean worktrees for you to remove |
| `crew tidy --worktrees` | the same after fetching the base branch, listing nothing; a chat starting in the main checkout runs this by itself |
| `crew log <task> <event>` | append one line to the cost log |

`crew land` removes a finished task's worktree when nothing is uncommitted, it is
not locked, and its commits are on the task's branch or the base; the branch stays.
`crew tidy` removes one only when its task is `done`, the commit its gate stamped
is in the base branch (origin's, or with `land` set to `merge` or `branch` the local one too; a
squash merge included), nothing is uncommitted and it is not locked. Ignored files inside, such as `node_modules` or a copied
`.env`, go with it. A merged task still `pending-<env>` keeps its worktree,
and its task file is copied to the main checkout so it can be signed off. Each change is a line in `.claude/crew/log.jsonl`, a
removal with the sha to restore a branch from. Only one tidy runs at a time in a
project: a second one stops at once. A filed task can still be read by its id, but no
command changes it.

## The memory graph

| | |
|---|---|
| `crew graph prime` / `prefs` / `constraints` / `traps` / `decisions` | what the graph holds for this project |
| `crew graph files <path…>` / `find <text>` / `chain <text> [--depth=N]` | what it has against these paths, or around this text |
| `crew graph propose <work> [--write]` | the work's decisions as graph entries; `--write` queues them for the graph's next distill |

## Hooks

Installed by `crew init`; not for running by hand.

| | |
|---|---|
| `crew commit-msg <file>` | the commit convention (git hook) |
| `crew pre-commit` | staged-file format and lint (git hook) |
| `crew hook scope` | PreToolUse: refuse a worker's write outside `files:` |
| `crew hook role` | PreToolUse: hold each role to its rules (`roles` in config) |
| `crew hook session` | SessionStart: the role text and the digest for this chat |
