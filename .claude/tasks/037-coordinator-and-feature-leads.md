---
id: 037
slug: coordinator-and-feature-leads
status: done
branch: crew/037-coordinator-and-feature-leads
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Split the orchestrator into a coordinator and one lead chat per piece of work

## Goal
The coordinator holds the overview, priorities and starting new work; each piece of work gets its own lead chat for questions, scout, spec, challenger, approval, dispatch and close. Leads report through their work file, not messages. Skills are reshaped for the roles and cut down (reference material moved out of crew-spec, rationale moved to the docs). Evals added for the worker and for close.

## Background
"I end up running a feature in it and it becomes the main chat ... I get the orchestrator lost jumping between things." Open: q-chats in the work file. Run /context on a long orchestrator chat first to size the skill cuts.

Stub: to be specified through /crew:crew-spec once the tasks before it in the
work's order have landed.

## Built

- **Leads.** `crew work <slug> lead <session-id> [--force] | release`
  records `lead: {session, at, title}` in the work file (schema updated). One
  lead per work, one work per lead chat. That answers "q-chats in the work
  file": the work file names its chat.
- **Role.** A lead is its own role in the role hook, held to the
  orchestrator's rules, with `roles.lead` to set it apart (unset: the
  orchestrator's mode). Logged as `role: lead`.
- **Session start.** A lead hears that it leads that work, how to number its
  tasks, to report through the work file, and that work's digest only, not
  the repository's. The claim holder is now the coordinator (`crew
  coordinator`, `crew orchestrator` kept as an alias; title `Coordinator ·
  <project>`). The digest and the front page show who leads each work; the
  front page's button is "Lead this" (a prompt for a new chat) or "Talk about
  this" (naming the lead chat).
- **Skills.** crew-orchestrate covers the coordinator and "Leading a piece of
  work". crew-spec: 3960 → 3077 words loaded each time. The question bank,
  the planning pipeline and the work-file examples moved to `questions.md`,
  `planning.md` and `work-file.md` beside it, read at their step. The
  standing rules' reasons moved to the README's "Why it is arranged this way".
- **Evals.** `close-refuses-a-stale-gate` and `worker-blocks-on-a-missing-file`.
  Writing the close case found a real bug, fixed separately: `crew gate
  --check` from the main checkout read the unstamped task file and diffed
  against the base, so crew-close's step 1 failed unless run in the worktree.

Not done:
- `/context` on a long orchestrator chat, to size cuts by what actually fills
  it. I cannot run it from here; the cut is by words loaded, not measured use.
- crew-close (1459 words) and crew-worker (1867) were not cut.
- The coordinator cannot open a lead chat itself; it tells the person to open
  one and say "lead <slug>".

Eval results (single arm, 3 runs each):
- `challenger-checks-other-work` 1.00, `challenger-questions-a-wrapper` 1.00.
- `close-refuses-a-stale-gate` 0.87: 2 of 3 runs name the stale stamp and
  refuse; the third had its shell line refused by the eval's permissions.
  The first run exposed a real gap, fixed: crew-close read the status from
  the main checkout's copy.
- `worker-blocks-on-a-missing-file` 0.43: the worker explains the missing
  file every run, but `claude plugin eval` refuses its compound shell lines
  (`cd .wt/031 && cat … | head`) even with each part granted, so it never
  runs `crew task 031 block`. Not a skill result until the harness allows
  compound commands, or the case is rewritten around that.
