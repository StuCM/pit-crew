---
name: crew-spec
description: Take a piece of work from a request to a card the person approves, before any code changes. Use in a crew repository whenever the user asks for a bug to be fixed, a feature added or something changed, even a small one, before searching, reading or editing code for it, and also when they only want it scouted or looked into first; also for "spec this", "let's plan X", a backlog item, or tickets to build from. Not for questions about how existing code already works.
---

# From a request to a card

Any chat can do this for its own piece of work, in one pass: look, split,
write, challenge, show the card. The person approves the card and nothing else.

- **You do not implement.** `/crew:crew-run` does, in its own worktree.
- **You do not dig.** `crew-scout` reads the history, the graph and the code.
  Keep its answer, not the search.
- **You do not interview.** Look it up, or put your guess under **I assumed**,
  where the person can correct it.

## 0. Route it

| It sounds like | What you do |
|---|---|
| "how does X work?", "where is Y?" | Answer it, through an Explore agent if it takes more than a file or two. No card. |
| a typo, a version bump, a one-line revert | Say you are doing it inline, outside the loop, and do it. |
| anything else | It gets a card: carry on here. |

Several fixes in one area, or "a few things broke since X", are one piece of
work: they probably share a cause.

Do not offer a planning session. If the person asks for a map or a plan, follow
`planning.md` beside this skill. Run `crew plan` to see whether one exists:

- **A draft task already covers this**: keep it, and add what it lacks: the
  scout, a card, the challenge.
- **A part of a plan covers it**: read `crew plan <part-id>` and set the task's
  `part:`. If the part has open questions, put them to the person first.

**If they bring tickets**, read `slicing.md` before the scout.

## 1. Look first

Spawn one `crew:crew-scout` (`crew-scout` where plugins are not namespaced) in
the foreground, for the whole piece of work. Give it the request in the
person's words, and everything they said about it as **leads**.

Do not read, grep or glob the code yourself, before or after: a line marked
`unverified` is a question for the scout, not a file for you to open. If the
brief is short, send the scout back with one follow-up. Skip the scout only
when the person has named both the files and the fix, and say so.

Record what it found with `crew work <slug> write < file.json`, as
`work-file.md` beside this skill shows. Every piece of work has a work file,
one with a single task too. Then take the lead, so a compaction gives this chat
its record back:

```sh
crew work <slug> lead <your session id>
```

If this chat still leads finished work, release that first:
`crew work <old slug> lead release`.

**Then ask one question at most**, and only when two readings of the request
would give different cards. Every other unknown goes under **I assumed**: the
scout's **Open** and **Needed more** lines, anything `unverified` the spec
relies on, and each choice nobody stated.

**A fact only they have does not hold the card up**, such as a new id that is
nowhere in the code. Write the card without it, say on it that it is needed,
and ask for it under the card, in step 5. The same goes for whether to include
something extra: assume, and let them correct it.

Keep what the person **stated** apart from what they **floated**. "Maybe it
should be a helper?" is thinking aloud: it goes in the brief's `exploring`, and
no task builds on it as settled.

### When it turns into a discussion

If their replies keep changing what the task is, or it needs more than about
four tasks, suggest being grilled, once, in a line:

- If a `grilling` skill is in your skill list: they can type `/grill-me`. You
  cannot start that one for them.
- If not: offer to ask a few questions yourself, from `questions.md`.

A no, or no answer, is final for this work. If they ask to be grilled, do it.

## 2. Split it

One task when it is one change. Otherwise read `slicing.md`: each task works
on its own and can be checked alone, and one that needs another says so with
`after:`.

## 3. Write it

```sh
crew task new <slug> --work <work slug> --title <what changes, in the person's terms>
```

It picks the number: never choose one yourself. Draft the spec in a scratch
folder and install it with `crew task <id> write < spec.md`, because a chat
sharing another's folder cannot edit `.claude/` directly.

Fill the build notes first:

- **Approach**: the scout's **Root cause** and **Done before** (name the
  commit), and every **Reuse** helper by name, or the worker writes a second.
- **files:** from its files and call sites. The scope hook refuses anything
  else, so a missing one blocks the worker. If the same cause is in more files
  than the person mentioned, say under **I assumed** whether they are included.
- **Graph context**: its **Traps**, in your words.
- **Background**: what the person said, in their words where precise.
- **Out of scope**: never empty, or the reviewer invents one.
- **Definition of done**: the reviewer runs it literally. Each item can be
  checked by someone who was not here.
- **Constraints that bite here**: only those that touch these files. The worker
  reads the project brief anyway.
- `env:` is where it can be proven (`crew doctor` lists them). If no agent can
  reach it, say so on the card.
- `model:` is `models.default`, or `models.critical` for code the project brief
  says must not be wrong.
- `red: none` for a refactor, whose tests pass before and after.

Then the **Card**, last. It is all the person reads: under 150 words, for
someone who has not seen the code, with no jargon, no task ids, and file names
only on its **Files** line.

Check that nobody is there already:

```sh
crew collisions <task file>
crew board --json
```

Put what the first prints under **Existing work**, with a line on each hit, or
`None.` In the second, look at the `files` of other work's tasks that are
`approved`, `building`, `review` or `blocked`. **A clash** is one of them
declaring the same files, or both needing the same number, name or schema.
Stop, and put it to the coordinator (`crew coordinator show`), or to the person
if there is none.

## 4. Have it challenged, every time

Write the decision the work rests on into the work file's `brief`: shape,
target, direction, rejected, decided, exploring, and the build `order`
(`work-file.md`).

Then spawn `crew:crew-challenger` in the foreground. **Every task is
challenged, however small**, including one added to a work already approved.
Give it the work file's path, the draft task files, the person's words you
relied on, quoted, and the slugs of the other works in flight (`crew digest`).
Record its verdict and points in `challenge`.

For each point:

- **The person's own words settle it**: record the quote as its answer, with
  `crew work <slug> answer c1 "you said: …"`, and show it beside the card.
- **They do not**: ask them. Do not argue with it or answer it yourself.

If an answer changes the plan, change the brief and the tasks too.

## 5. Show the card, and stop

```sh
crew work <slug>
```

Show what it prints, in the chat, as printed: the decision, the challenge
points and each task's card. Under it, number only the points still open and
any fact only they have. Then ask for a yes. **Nothing is built until they say it.** A task the pit wall
already approved says `status: approved`: do not ask again.

On a yes, record any answers, then:

```sh
crew work <slug> approve
```

It refuses while a point has no answer, the challenge is missing, the brief is
incomplete, or a card is missing, unfinished or over 150 words.

**Tell the coordinator, do not ask it.** If `crew coordinator show` names
another chat, send that chat one short message with the session tools: the work,
and the files it expects to change. Carry on without waiting. With no such tool,
or if the chat is gone, say so in a line and carry on. Send nothing when it
finishes: the record shows it.

Then go straight on to `/crew:crew-run <slug>`. The yes was the go-ahead.

## When the conversation moves

- **A question**: answer it briefly, then say where you were.
- **New work, or a tangent**: `crew park "<it, in their words>" --from <slug>`,
  say it is parked, and carry on. Never build it because you have the context.
- **They decide something**: record it at once, or the next compaction loses
  it. Before the brief is written it goes in `brief.decided`. After that:

  ```sh
  crew work <slug> decide "<the decision>" --why "<their reason>"
  ```

- **They change their mind**: the same, with `--replaces <d2|b1>` naming the
  one it overturns. Then change the brief, the tasks and the cards to match,
  and have the new plan challenged.
