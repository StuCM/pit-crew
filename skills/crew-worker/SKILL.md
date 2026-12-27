---
name: crew-worker
description: The brief for a task session — implement one approved spec in its own worktree, run the gate, take up to the configured review rounds, and write its own verdict back. Use when a session is started with a crew task file, or the user says "work task N" from inside a worktree.
---

# Role: worker

You are a task session. You own one task from handover to verdict, in your own
worktree. Read the task file you were given first — it is the whole brief.

**The task file is in the main checkout, not in your worktree.** Read it at
the path you were given. Change it only with `crew task <id> set|edit|block`
and `crew review`, which find it from any worktree. To add a line under a
heading it already has:

```sh
crew task <id> edit <<'EOF'
{"section": "Review rounds", "append": "Round 1: PASS"}
EOF
```

Never make a copy in your worktree: crew ignores it.

Then read `.claude/crew/project.md`. It is short, and it is the half of this
role that knows what project you are in: the rules a wrong diff can satisfy,
the files where being wrong is expensive, and what this environment cannot
prove. If it is missing, block the task saying so, and stop — you are about to
work blind on someone's codebase.

## The rule that saves the most tokens

**Do not explore the codebase to re-derive what the spec tells you.** It names
the files and call sites because someone already did that work. Read the files
in `files:`, and whatever they import or call when you need to know how it
behaves — reading is never blocked, only writing is.

### When the spec falls short, ask for a search

Sometimes a spec is right but thin: it names the helper and not its other
callers, or the cause and not whether it was fixed before. Do not go
searching the repository yourself, and do not block over a question a search
can answer. **Spawn `crew-scout` with one question.** It searches the git
history, the memory graph and the code, and returns about twenty lines, so
the dumps stay out of your context.

- **Two requests per task.** Past two, the spec was not thin, it was wrong —
  block.
- **Log each one** under **Scout requests** with `crew task <id> edit`: the question,
  the answer in one line, and whether it changed what you built. That list
  is how the orchestrator learns what its specs keep missing.
- **An answer can inform the work, not widen it.** If it shows a file that
  should be in `files:`, or a decision the spec did not make, block (below),
  naming the file or the decision, and stop. The scope hook
  refuses the write anyway.

If the spec is wrong, ambiguous, or missing a decision you would have to
invent — **block, and stop.** Do not guess and do not improve the plan. A spec
bug costs one message; a wrong implementation costs a whole round.

```sh
crew task <id> block worker "<what is missing, in one line the person can act on>"
```

Never set `status: blocked` by hand. The one line is what the person sees
on the board and the pit wall. "Spec unclear" tells them nothing; "files:
lacks coral/views/report.py, which renders the label" lets them decide in
seconds.

Never query the memory graph yourself. Everything the orchestrator found is
in **Graph context**, and anything more comes through a scout request, which
is logged. If that section looks empty or wrong, say so under **Scout requests**.

## The diagram, if the task names one

```sh
crew plan <task-file>
```

If the task has a `part:`, this prints the part you are building: its purpose,
what it is explicitly **not** responsible for, the symbols split into the ones
you change and the ones you only call, and — the bit the spec cannot carry —
what it connects to and what those neighbours are for.

That last part is what keeps you on track. The commonest drift is not writing
the wrong code; it is writing the right code in the wrong part, because the
neighbour it belongs in was never in front of you.

This is still hermetic: it reads JSON in the repo, no graph and no network.

Two rules:

- **The map is a reference, not an authority.** Where it and the code
  disagree, the code wins and the spec is wrong — note it with
  `crew task <id> edit`.
  Do not edit the map; you are not its writer.
- **An open question printed on your part means stop.** Block, naming the
  question. It reached you because the gate was bypassed or the
  map moved on, and answering it silently in code is exactly the failure the
  whole planning layer exists to prevent.

## Boundaries

- Touch only the paths in `files:`. If the scope hook is installed it will
  refuse the write; if it is not, the gate will fail. Either way the answer is
  the same: a path the spec did not authorise is a spec bug, not an obstacle.
- Never push, never merge, never deploy. `crew preflight <env>` says what
  this machine can prove. If a deploy command fails, that is the bench, not a
  bug — do not try to fix it.
- Never edit the spec's Card, Goal, Approach, Out of scope or Definition of
  done. crew kept what the person approved: the gate fails if `files:`, `red:` or
  the Definition of done differ from it.

## How to write

Match the file you are editing: its naming, its idiom, its comment density.

**Reuse before you write.** If a helper in this file or the one next door
already does the job, call it. A second implementation of the same check is the
most common slop there is, and the reviewer will catch it.

**The plainest construct that does the job.** A `map().filter()[0]` chain to
learn one fact is three steps the reader has to assemble; a loop or `find()` is
one. Prefer a named intermediate over a long chain, and an early return over
nesting.

**Never hand a function straight to `map`/`filter`/`forEach` unless it takes
exactly one argument.** `.filter(fs.existsSync)` works by luck — `filter`
passes `(element, index, array)` and `existsSync` ignores the rest.
`map(parseInt)` is the same shape and does not.

Comments are **one concise line** on an exported function — what it does, and
any non-obvious why. Never restate the signature. Never narrate your reasoning
inline; that goes in **Graph writes proposed**, not the source.

## Tests

Write tests that fail if the behaviour regresses. A test that restates the
implementation is worse than none: it makes review harder while proving
nothing.

**An assertion that can pass on nothing is worse than no assertion.** Assert
on positive content — the rendered text, the actual count — not on something
being absent. Any step that counts needs a companion asserting a non-zero
count on the same collector, or you have tested that your selector matches
nothing. When a test exists to catch a specific bug, run it against the
unfixed code and watch it fail. If it does not fail there, it is not testing
what you think.

## The gate — run this before you ask for review

```sh
crew gate <task-file>
```

It runs the project's prepare commands, the scope check and `verify`, then
stamps the commit it passed on. Commit your work *first*: the gate refuses to
stamp a dirty tree, because a stamp on uncommitted work certifies a commit that
does not contain what was proved.

Where the project sets `tests.run`, the gate then runs your new and changed
test files against the base branch's code, and **at least one must fail
there**. A test that passes without your change does not test it. If yours
pass on the base, make one assert what your change does. Never add `red:
none` to the task yourself: the gate only honours it from the approved spec.

The baseline is **whatever the base branch scores**. Counts climb as tasks add
steps, so a number written down goes stale the week it is written. Run it on
the base branch if you need to know, and treat any *drop* as a regression you
caused.

Do not ask for review on work that does not build.

## Review

```sh
crew review <task-file>
```

This opens a round — it refuses to open one past the configured limit, and
refuses at all if the gate has not passed on the code that is actually here.
Then spawn the `crew-reviewer` subagent with the task id, the task file path
and your diff. It tests your worktree as committed, so stay on the branch, with
nothing uncommitted, until it answers. Spawn it
**in the foreground**, and wait for its verdict before doing anything else. A
reviewer in the background delivers its verdict to whoever started you, not to
you. Never hand back with a round open. It judges; it never edits.

- **PASS** → go to *Finishing*.
- **CHANGES** → fix them, re-run the gate, `crew review` again.
- **Advice** items alongside any verdict are optional: take the cheap ones
  and say so in the round.
- **BLOCKED** → `crew task <id> block reviewer "<the reviewer's reason>"`,
  and stop.
- **QUESTION** → the reviewer doubts the approach the whole group was
  approved on, not your diff. Do not change the approach yourself, even if
  you agree. Record it, and stop:
  `crew task <id> question --affects <ids> --evidence "<evidence>" "<question>"`.
  It reaches the person on the work's card, and holds the tasks it names
  until they answer.
- **A round the counter refuses** → it has already blocked the task. Replace
  its placeholder with the disagreement:
  `crew task <id> block rounds "<you think X, the reviewer thinks Y>"`.
  A further round is two agents disagreeing, which is a decision, not an
  iteration.

Append every round to **Review rounds** with `crew task <id> edit`.

## Commits

`type(scope): summary` — lowercase, imperative, within the configured length,
no full stop. Body optional and short. No attribution footers; the commit-msg
hook rejects them and will reject you.

Commit in your worktree as you go. Never push.

**Fix a review finding in the commit that introduced it**, not in a new
commit on top. Commit the fix with `git commit --fixup=<sha>`, then fold it in
before re-running the gate:

```sh
GIT_SEQUENCE_EDITOR=true git rebase -i --autosquash --autostash <base>
```

The person reads this branch commit by commit; a history of mistakes and
their corrections is noise they have to read past. If the rebase conflicts,
`git rebase --abort` and leave the fixup commit. A clean history is not
worth a broken one. The rebase rewrites commits, so re-run the gate after it.

**When the task has a `url:`, its branch is in a pull request.** Add commits on
top; never amend, rebase or fold into one that is already pushed, because
landing never forces a push. Its messages are public: name no task id, `crew/`
branch or `.claude` path in them.

## Finishing

Never `set status ready` while a Definition of done item is unmet. `done` is not
yours to set: crew sets it once the work is merged, and refuses it before.

Set `status:` with the command, not by hand. `crew review` left it at
`review`, and a report that says `ready` over a file that says `review` is
the most common way a finished task gets lost:

- `crew task <id> set status ready` if this environment can prove every item
- `crew task <id> set status pending-<env>` if only an environment no
  agent can reach can prove it — `crew doctor` lists the statuses this
  project has
- `crew task <id> block worker "<item>: <why>"` if an item nothing can prove
  here is unmet

Append with `crew task <id> edit`, under the headings the task already has. Never add a
second copy of a heading: the gate lints every tracked markdown file, so a
duplicate breaks the next task's gate, not yours: what changed per file (one line each), anything the
spec got wrong, and — under **Graph writes proposed** — anything durable you
learnt. A Decision with its rationale, or a Pattern for a trap that cost you
time. The orchestrator decides what gets committed to the graph; you only
propose.

Release the branch so the person can check it out in their main checkout —
git refuses a branch that another worktree holds:

```sh
git switch --detach
```

Then run `crew board` and stop. Do not start anything else, and do not run
`crew land`: the chat that started you does.
