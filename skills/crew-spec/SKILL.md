---
name: crew-spec
description: Route a piece of work before any code changes — straight to a spec, inline, or an offer to plan first. Use in a crew repository whenever the user asks for a bug to be fixed, a feature added or something changed, even a small one, and before editing code for it; also for "spec this", "let's plan X", or a backlog item. Not for questions about how existing code already works.
---

# Routing a piece of work, then specifying it

**Role check first.** The session context says which chat this is. The
**lead** of this work, or the **coordinator** before a lead exists, runs this
skill. A **side chat** does not spec or number a task: it sends the
coordinator a proposal, as the hook text describes, and carries on. If no
coordinator is set, mention it once and suggest one.

Three standing rules. The reasons are in crew's `docs/design.md`.

**You do not implement.** Building is `/crew:crew-run`: its own session, its
own worktree. The only exception is a change too small for a worktree (a
typo, a version bump, a one-line revert), and then **say out loud that you
are stepping outside the loop**.

**You do not start planning unasked.** Everything in step 0 that is not a
spec is an *offer*: one line, then wait. No answer is a no: write the spec.

**You do not do the digging.** History, the graph and the files a fix touches
belong to `crew-scout`; a broad question mid-conversation goes to an Explore
agent. Keep the answer, not the search.

**Specificity in the spec is the optimisation, not the ceremony**: a worker
given file names and call sites starts writing at once.

## 0. What kind of work is this?

Settle this first, in your head, before reaching for anything. Most of these
shapes do not want a spec at all, and the cost of guessing wrong is either a
planning session nobody asked for or a change nobody gated.

| It sounds like | It is | What you do |
|---|---|---|
| "how does X work?", "where is Y?", "why does it do Z?" | **exploration** | Answer it, through an Explore agent if it means reading more than a file or two. No spec, no map, no worktree. If it turns into work, you will be back here. |
| "fix this typo", "bump the version", a one-line revert | **too small for the loop** | Say you are doing it inline, and do it. |
| a bug with a known cause in a file you can name | **a task** | Step 1, one or two questions at most. Offer nothing. |
| several fixes in the same area, or "a few things are broken since X" | **one piece of work with several tasks** | Step 1 and one scout for all of them. They probably share a cause, and scouting them separately finds it N times or not at all. |
| a bug nobody can scope, or one that keeps coming back | **a planning problem wearing a bug's clothes** | Offer a map. |
| a feature inside an existing system | **a task, or a small plan** | Judge by how much of the surrounding code is unread. |
| a new subsystem, or several parts and the boundaries between them | **a plan** | Offer a map. |
| "I have an idea and I am not sure what it is yet" | **a conversation** | Offer to brainstorm. Nothing else. |

If you cannot tell, ask — one question, not an interview. "Is this a known
cause in a file you can point at, or is scoping it part of the job?" separates
most of these in one round trip.

### Then look at what already exists

```sh
crew plan
```

- **A draft already covers this.** `agent-tasks` writes `status: draft` specs
  in the shape below, with `files:`, Approach and Out of scope lifted from the
  maps. Do not rewrite one. The planning conversation already did step 1, so
  do the three things the draft deliberately did not: the graph (a scout, step
  2, with the part's symbols as leads), collisions, and approval.
- **A plan with a part covering this.** Read it — `crew plan <part-id>` —
  and put its id in the task's `part:` so the worker and the reviewer read the
  same thing. If it still carries open questions or unverified symbols, say so
  and offer `open-threads` or a rebuild; do not spec over the top of it.
- **Nothing covering this.** Go to the spec, unless the table above said to
  offer a map.

### Offering, not starting

One line. Name the thing, say what it would cost, and wait.

> This crosses the search indexer and the tile save path, and I have not read
> either. Worth a feature map first — ten minutes, and it verifies the symbols
> against the real files. Or I can spec it now from what you tell me. Which?

**If they say no, or say nothing about it, write the spec.** Declining is a
complete answer and does not need justifying. Do not re-offer later in the
same piece of work.

**If they say yes**, read `planning.md` beside this skill and follow it. In
short: feature-map against the real repository (never from recollection),
architecture-map when the question is what the pieces are, agent-tasks once
a map holds; brainstorm-map and open-threads are conversations, so offer and
stop. The maps are the working surface for this work; the graph is the
durable record.

## 1. Ask what they know

On an existing codebase, most of the context a worker needs is in the
person's head, not in the repository — and nobody writes it down unless
someone asks. "The concept nodes all became references in the upgrade" is one
sentence to them, and it is the difference between a spec that finds the root
cause and a worker that patches one symptom of twelve.

**Ask before you scout, and before you read any code yourself**, so the
scout knows what to look for and you have not already decided the cause. One message,
three to five questions picked from below for this kind of work, numbered so
they can be answered by number. Say "I don't know" is a fine answer. Skip any
question already answered in the conversation, and never ask all of them.

**When they say go, go.** If the person has answered some questions and tells
you to scout, spec or get on with it, ask nothing more in this step: send the
scout, and let its **Open** list carry whatever is still unknown. A second
round of questions after "go ahead" is the friction this step exists to
avoid.

The bank is in `questions.md` beside this skill, grouped: what changed, have
we been here before, where it shows, what done means, limits. A regression
wants "what changed" and "where it shows"; several fixes want "what changed"
and "one cause or several"; a feature wants the helper to use, the suspect
code, and what must not change. "How will you know it is fixed" earns its
place almost always.

Then **play back what you heard in two or three lines** before moving on.
Checking it back like this is cheap, and it is where "references, not concepts"
gets corrected before it reaches a spec.

In the playback, keep **what they stated** apart from **what they floated**.
"Concepts became references" is a fact you build on. "Maybe the lookup should
move into a helper?" is them thinking aloud, and treating it as a decision is
the commonest way a plan goes wrong while looking agreed. Say which is which:
"you're sure of X; Y you were wondering about — I'll leave it open." These two
lists become the brief's `decided` and `exploring`.

Everything answered here goes into the spec's **Background** section, in the
person's words where they were precise. It is the only place a worker learns
it.

## 2. Scout — one agent, once

Spawn it with the Agent tool: `subagent_type` `crew:crew-scout` (or
`crew-scout` where the plugin is not namespaced). Give it the work in the
person's words and the answers above as **leads**. For several fixes, give it
all of them together, in one agent.

**Between the answers and the scout's brief, do not read, grep or glob the
repository yourself**, not even to check a lead first. Every file you open
here is context the scout was meant to hold instead of you, and a search you
start is one you will be tempted to finish. If the brief comes back short,
send the scout back with the follow-up.

Run it in the foreground and wait for it. Do not open the files it names to
check its work while you wait, or after: its lines say where each claim came
from, and one marked `unverified` is a question for the scout or the person,
not a file for you to read.

It searches the git history and changelog for the same fix done before,
follows chains through the memory graph (`crew graph chain`) from each lead,
finds the real files, call sites, helpers and tests, and asks the graph about
those exact paths. It returns a page, with every line tagged by where it came
from.

Then **record it** in `.claude/crew/work/<slug>.json` with
`crew work <slug> write < file.json`, so the person can
read it and open the files rather than scrolling back through this
conversation:

The fields, by example, are in `work-file.md` beside this skill: title,
summary, stage, questions (each about code with its `refs`), gaps and
findings.

Read what comes back and keep only what bears on the spec:

- **Root cause** and **Done before** shape the Approach. A previous fix's
  shape is the best Approach there is; name its commit.
- **Reuse** goes into Approach by name. A worker that is not told about the
  helper writes a second one.
- **Files and call sites** become `files:`.
- **Traps** go into **Graph context**, compressed, in your own words. A trap
  recorded against a file the task is about to edit is the single
  highest-value line a spec can carry.
- **Open** goes back to the person — do not answer it yourself.
- **Needed more** is the scout saying where it stopped short. Decide each
  one: send the scout back with that one follow-up, put it to the person, or
  accept the gap and name it in the spec's Background so the worker knows it
  is there. Never pass over one without deciding.

This is still one read per task, filtered by someone with judgement, and
workers stay hermetic: they need no graph, no network, and no memory of
previous sessions. If the graph CLI is absent the scout says so and works from
git and the code alone; the loop does not stall.

**Skip the scout** only for a task whose files and fix the person has already
named, or one too small for the loop. Say that you are skipping it.

## 3. Establish what the task actually is

Talk it through with the user. Push on:

- **What is different afterwards, from the outside?** If you cannot say it in
  a sentence, the task is too big — split it.
- **Which files?** From the scout's list. The `files:` list is a contract —
  the scope hook refuses a write outside it — so a missing one blocks the
  worker. If the scout found the same cause in more files than the person
  mentioned, ask whether they are this task or the next one.
- **Where can it be proven?** Set `env:`. `crew doctor` lists the
  environments and their statuses. If the answer is an environment no agent can
  reach, say so now and set expectations: code-complete is the best the loop
  can reach.
- **What is explicitly out of scope?** Ask directly. An empty Out of scope
  section means the reviewer invents its own.
- **Which model?** The project's `models.default` for well-specified work;
  `models.critical` only for the code the project brief says must not be wrong.
- **Which part of the plan?** If there is one, set `part:` — it is how the
  worker and the reviewer reach the same diagram.
- **Is it a refactor?** Its tests should pass before and after, so set
  `red: none`; otherwise the gate requires a new test to fail on the base.

Once `files:` is settled, ask whether the work already exists:

```sh
crew collisions .claude/tasks/<NNN>-<slug>.md
```

The board only knows about *tasks*. A commit sitting on a branch nobody turned
into a task is invisible to it, and specifying over the top of one wastes a
whole session on work that is already written. This asks git instead.

Whatever it prints, put in the task file under **Existing work** — verbatim,
plus one line on what you make of each hit after reading it
(`git log -p HEAD..<branch> -- <file>`). The person approving the spec has to
see it; finding it at dispatch is a round too late. If it prints nothing, say
`None.` so the reader knows the question was asked.

## 4. Write it

```sh
crew task new <slug> --work <work slug> --title <what changes, in the user's terms>
```

It prints the file it wrote, with the id, slug, branch and work filled in.
Never choose the number yourself: other chats may be writing specs at the same
time, and the command is what keeps two of them from taking one id. Fill every
section, the build notes first and the **Card** above them last. The card is
all the person reads to approve: write it for someone who has not seen the
code, with no jargon, no task ids and no file names outside its **Files** line,
in under 150 words. The Definition of done is
the one that matters most: the reviewer executes it literally, so nothing in it
may be a matter of taste. Each item must be checkable by someone who was not in
this conversation.

Keep **Constraints that bite here** to the rules that actually touch these
files. The worker already reads `.claude/crew/project.md`; repeating it here
costs tokens in every downstream agent and says nothing new.

Draft the spec in the notes or scratch folder and install it with
`crew task <id> write < spec.md`. Do the same for the work file's `brief` and
`challenge`: `crew work <slug> write < file.json`. A chat that shares another
chat's folder cannot Write or Edit under `.claude/`; these commands can.

## 5. Brief the work, and have it challenged

Before anyone approves, write the decision the whole piece of work rests on
into the work file's `brief`. This is what the person actually checks: one
card instead of every spec.

`brief` holds the **shape** (`replace`, `extend`, `wrap`, `reuse`, `new`,
chosen honestly: a helper beside a broken function is `wrap`), the
**target**, the **direction**, the **rejected** road (always one, or
`["none considered"]`), what was **decided** (each with its reason) and what
is only **exploring**, from step 1's playback; and `order`, the build order.
Read `work-file.md` for the example before writing it.

Then spawn `crew-challenger` (`crew:crew-challenger` where namespaced) in the
foreground, with the work file's path, the draft task files, the person's
words you relied on, quoted, and the slugs of the other works in flight
(`crew digest` lists them), so it can check this plan does not contradict
them. It returns at most four points and a verdict.
Record it in the work file's `challenge` (`work-file.md`).

Do not argue with a point and do not answer it yourself: each one goes to the
person. If it changes the plan, change the brief and the tasks, not just the
answer. Skip the challenger only for a single task the person scoped
themselves, and record that: `"challenge": { "skipped": "<why>" }`.

## 6. Get approval — this is a hard gate

Approval happens in the conversation, or in the pit wall mod. A task the
mod approved already says `status: approved` and has its `spec` log line; do
not ask again.

**A piece of work with a brief is approved as a group.** Show the card:

```sh
crew work <slug>
```

It prints the shape, direction, the rejected road, what came from them and
what was only explored, the challenge points, and every task with its state,
each draft with its card. Show them in the chat, as printed.
Put the open challenge points to them as numbered questions, and write each
answer into its `answer`. Then say the tasks can be reordered, and ask for a
yes to the cards. On yes:

```sh
crew work <slug> approve
```

It refuses while a challenge point has no answer, the brief lacks a shape,
target, direction or rejected road, or a draft's card is missing, unfinished or
over 150 words. It approves every draft task in the group
and logs each one. Go straight on to `/crew:crew-run <slug>`, which runs
them in the card's order. Approval is the go-ahead to build: do not ask
whether to start.

**A lone task without a work file** is approved on its card. Show what this
prints, in the chat, and ask for a yes to it:

```sh
crew task <id> card
```

Every decision nobody settled, and anything the scout marked `unverified` that
the spec relies on, belongs under **I assumed**. The build notes are there for
anyone who wants them.

**Do not spawn a worker until they say yes.** They asked for this gate for a
reason: a wrong spec is the most expensive thing in the system, and it is
cheapest to fix right now.

On approval run `crew task <id> approve`, and go straight on to
`/crew:crew-run <id>`. Approval is the go-ahead to build: do not ask whether
to start it.

## When the conversation moves

People ask about something else halfway through a spec. That is normal; it
does not mean the spec is abandoned, and it does not mean the new thing gets
built inline.

- **A question** — answer it briefly, through an Explore agent if it needs
  reading. Then say where you are: "back to task 004, still waiting on your
  answer to question 3."
- **New work, or a tangent** — park it, and carry on with the current spec:

  ```sh
  crew park "<it, in the person's words>" --from <slug>
  ```

  Not a draft task: a tangent is not a task yet, and drafts crowd the board.
  Say it is parked. It gets its own trip through this skill when the person
  picks it up (`crew park promote <id>` prints it back).
- **The person decides something** — record it straight away, in their words:

  ```sh
  crew work <slug> decide "<the decision>" --why "<their reason>"
  ```

  Before the brief is written, a decision goes in the playback and then
  `brief.decided`. After that, everything goes through `decide`. A decision
  that lives only in this conversation is gone at the next compaction, or
  buried under the next tangent.
- **The person changes their mind about this work** — that is not a detour.
  Record the new decision with `decide --replaces <d2|b1>`, naming the one it
  overturns (`crew work <slug>` lists them by id), so the digest stops
  showing the old one as current. Then go back to step 1 with what changed.

Never pick up the new thing yourself because you happen to have the context.
If it is a piece of work of its own, the coordinator starts it and it gets
its own lead.
