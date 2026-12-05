---
id: 044
slug: testing-queue
status: draft
branch: crew/044-testing-queue
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Test any feature in one running app, without touching your own checkout

## Goal
You never switch your own checkout to test or read someone else's work. "Test
it" (a pit wall button, or asking in chat) points the one running copy of the
app at that feature, rebuilds only what the change needs, and lists what to
check; pass or fail goes back to the task. "Open it" opens that task's
worktree in your IDE, so you can step through its commits. Nothing starts a
second copy of the app.

## Background
"I'm working on one branch, then switching to another feature, need to test
it, then go back to the other: I'm on the wrong branch." "I don't want to start
new instances for each branch as this slows the machine." "Might need to save
a prompt to explain how each project runs."

What exists: `crew preview <id> | group <slug> | main` points one detached
worktree at a task, a group merged over the base, or the base; `overlay` lays
untracked set-up files and a patch over every switch; `afterSwitch` runs a
rebuild only when matching files changed; it refuses to switch while the
preview has edits; Keep folds edits made there into the task's commits. The
pit wall has preview buttons on tasks and groups.

What is missing:
- Set-up. `preview` lives in `.claude/crew.local.json`, written by hand;
  crew-setup never asks about it, so a project has no preview until someone
  knows to write one. The knowledge of how a project runs belongs in that
  config (start, overlay, afterSwitch, a URL to check it is up), with a few
  lines of notes in project.md for what cannot be scripted, rather than in a
  prompt.
- Chat. No skill mentions the preview, so "let me test 034" in chat does not
  use it.
- The server. crew prints the start command and expects it to be left
  running; nothing says whether it is up, or when a rebuild after a switch has
  finished.
- What to check. The Definition of done items only a person can prove are not
  shown at the switch, and there is no pass or fail to record.
- Opening the code. No `crew open <id>` for the task's worktree in the IDE
  (an `ide` command in crew.local.json, `zed` for this person: `zed <worktree>`).
  Zed steps through the commits itself, so opening the worktree on the
  task's branch is enough. A finished worker leaves its worktree detached
  (`git switch --detach`), so `crew open` switches that worktree back to the
  task's branch first, unless another worktree holds it.
- The wrong-branch trap. Nothing warns when your own checkout is sitting on a
  crew task branch.

Before specifying: the person has not used `crew preview` yet. Set it up on
one real project first and note what gets in the way; that decides this
task's order.

## Built so far

Under the person's pre-approval, the parts that do not wait on trying
`crew preview` (status stays draft: the rest does wait).

- `crew open <id>`: the task's worktree in the editor named by `ide` in
  crew.local.json (`"zed"`). A worktree a finished worker left detached is put
  back on the task's branch, unless it has uncommitted changes or another
  worktree holds the branch (then it says so and leaves it). A branch with no
  worktree gets one where dispatch would put it. Without `ide` it prints the
  path. test/open.test.js, on real worktrees.
- The wrong-branch trap: a session starting in the main checkout on a task
  branch is told so first, with `git switch <base>` and `crew preview` as the
  way out. That checkout is no longer taken for a worker either, by the
  session hook or the role hook (a worker always runs in a worktree), so the
  person there is not refused a push.
- crew-orchestrate: "test it" in chat goes to `crew preview`, "show me the
  code" to `crew open`, and never to switching the person's checkout.

Still waiting for the person to set up preview on one real project: preview
set-up in crew-setup, server status after a switch, the Definition of done
items to check shown at the switch, and pass/fail back to the task.
