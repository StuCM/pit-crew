# The front door, the pit wall and the preview

## The front door

Where a day starts: what needs you, each piece of work in flight with what
it decided and what is still open, what was parked, and what happened lately.

```bash
crew front --html ~/front.html     # the page; open it in a browser
crew front --json                  # the same data, for anything else that draws it
crew digest                        # the same, as text
```

Every action on the page answers a structured question, records a decision,
or opens the conversation about one piece of work; there is no free-form box.
Since a page cannot run crew, each button copies what to run or paste: `crew
work <slug> answer c1 '…'`, `crew open 034`, `crew preview 034`, `crew park
promote p3`, or the prompt for the work's lead chat ("Talk about this" when it
has one, "Lead this" to start one). What changed since your last look is
marked. Regenerate the page to refresh it.

It is a prototype for the pit wall mod below: once it has been used for a few
days, the mod is rebuilt around it, and if you still start the day in a chat
instead, that is the thing to find out first.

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
