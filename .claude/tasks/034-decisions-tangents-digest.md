---
id: 034
slug: decisions-tangents-digest
status: review
branch: crew/034-decisions-tangents-digest
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
  - src/commands/work.js
  - src/commands/park.js
  - src/commands/digest.js
  - src/commands/hook-session.js
  - src/cli.js
  - test/work.test.js
  - test/park.test.js
  - test/digest.test.js
  - test/hook-session.test.js
  - skills/crew-spec/SKILL.md
  - skills/crew-orchestrate/SKILL.md
  - skills/crew-status/SKILL.md
---

# Record decisions and tangents as they happen, and re-inject a digest

## Goal
A decision made in conversation is written down the moment it is made, a
tangent is parked without becoming a numbered task, and a session that starts,
resumes or comes back from compaction is told in a capped summary what is in
flight, what was decided and what is waiting on the person.

## Why now
The person loses track when working on several things in one chat: a tangent
starts and an earlier decision is forgotten. This is the main daily problem.

## Background
"With so much going on I lose track of what we were talking about and doing
and then we go off on a tangent on something and a previous decision is
forgotten." Saving decisions at compaction was considered and rejected: too
late, and a hook cannot judge importance. The digest is derived from files, not
a new hand-written store.

## Assumed
- Decisions after approval go in a new `decisions` list in the work file:
  `{ "at": "<ISO date>", "text": "...", "why": "..." }`. `brief.decided` stays
  as the pre-approval record.
- Parked tangents live in `.claude/crew/parked.json` as
  `{ "id": "p1", "at", "text", "from": "<slug or null>" }`, not as draft tasks.
- The SessionStart payload's `source` field (`startup`, `resume`, `clear`,
  `compact`) is what tells the hook a session came back from compaction. The
  digest is given on every source (a cleared chat needs it as much); only
  `compact` changes the lead-in, to say the digest is the record.
- The digest is capped at 60 lines; the active work (most recently changed
  work file) gets full detail, every other work one line.

## Existing work
None.

## Graph context
None gathered.

## Constraints that bite here
- The session hook must stay silent on task branches (workers) and must exit 0
  on any error, as it does now.
- Work files are read from the main checkout (`mainRoot`), not a worktree.

## Approach
1. `crew work <slug> decide "<text>" [--why "<why>"]` in `src/commands/work.js`:
   appends to `decisions` and saves with `saveWork`.
2. `src/commands/park.js`: `crew park "<text>" [--from <slug>]`,
   `crew park list`, `crew park drop <id>`, `crew park promote <id>` (prints
   the text to start a spec from and drops the entry).
3. `src/commands/digest.js`: `crew digest [slug] [--json]`. Sections, in order:
   waiting on you (approvals, blocked tasks, unanswered challenge points and
   raised questions); in flight (each work, its stage and task counts); the
   active work's last 8 decisions plus its `brief.decided`; parked count with
   the 3 newest. With a slug, that work in full. Hard cap of 60 lines, with a
   final line naming what was cut.
4. `src/commands/hook-session.js`: read `source` from the payload. For the
   orchestrator claim, or when no claim exists, append the digest to the
   context on `startup`, `resume` and `compact`. Still nothing on task branches.
5. `src/cli.js`: register `park` and `digest`, pass `source` to the hook.
6. `skills/crew-spec/SKILL.md`, "When the conversation moves": new work is
   `crew park`, not a draft stub; every decision the person makes is
   `crew work <slug> decide` straight away, in their words.
7. `skills/crew-orchestrate/SKILL.md`: after compaction, read the injected
   digest before answering; run `crew digest <slug>` before switching to a
   different piece of work.
8. `skills/crew-status/SKILL.md`: lead with `crew digest`.

## Out of scope
- The pit wall showing decisions or parked items (task 041).
- Graph writes from decisions (task 036).
- Changing how `brief.decided` is written before approval.

## Definition of done
- [x] `crew work <slug> decide` appends one entry with date, text and why, and a test reads it back
- [x] `crew park`, `list`, `drop` and `promote` each have a test on a temp repo
- [x] `crew digest` never prints more than 60 lines, tested with 20 works and 50 decisions, and its last line says what was cut
- [x] the session hook output contains the digest for `source: compact` and nothing on a task branch, both tested
- [x] the three skills describe decide, park and digest, and the stub-as-draft instruction is gone from crew-spec
- [ ] the gate passes (crew is not configured in this repository; `npm run verify` passes instead)
- [x] no file outside `files:` is touched
- [x] commits follow the convention

## Scout requests

## Build record
Built in the planning chat, outside the loop (no worker, no gate, no
reviewer). `npm run verify` passes, 221 tests, 17 of them new.

- `crew work <slug> decide <text> [--why <why>]` appends `{ at, text, why }`
  to the work file's `decisions`; the card shows them under `decided`, and
  `groupView` carries them for the pit wall.
- `crew park` / `list` / `drop` / `promote` keep tangents in
  `.claude/crew/parked.json` in the main checkout, ids never reused.
- `crew digest [slug] [--json]`: waiting on you (blocked and pending tasks,
  unanswered challenge points, open raised questions, drafts counted per
  work), in flight (open works with task counts, tasks with no work), the most
  recent work's decisions, parked. Capped at 60 lines by `fit`, which names
  what it cut. A work whose tasks are all done, or with `stage: closed`, drops
  out.
- The session hook appends the digest for the orchestrator, or any chat while
  nobody holds the claim; never for a side chat or a worker. After `compact`
  it says the digest is the record. Any failure in it leaves the hook's
  output as it was.
- Skills: crew-spec parks tangents and records decisions with `decide`;
  crew-orchestrate reads the digest after compaction and before switching
  work; crew-status starts from `crew digest`.

Not yet run: the skill evals (no credential here). The spec, typo and
question cases cover crew-spec, whose tangent section changed.

## Review rounds

## Graph writes proposed
