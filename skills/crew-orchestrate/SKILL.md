---
name: crew-orchestrate
description: Make this chat the repo's coordinator, or the lead of one piece of work, and handle the heads-ups and clashes other chats send. Use when the user says "become the coordinator" or "orchestrator", "lead <work>", "make this the lead for X", "you're the orchestrator", or when another chat sends a heads-up or a clash.
---

# Coordinator and leads

Any chat can take a piece of work from start to finish, and is then its
**lead**: it scouts, specs, gets approval, runs and closes that work
(crew-spec, crew-run, crew-close). No coordinator is needed for that.

A repo can also have one **coordinator** chat, for when several pieces of work
run at once: the overview, the priorities, splitting a big idea across chats,
and settling clashes. The person asks for one. Never claim it unasked, and do
not suggest it.

## Becoming the coordinator

1. Take your session id from the session context ("Your session id is ...") and run
   `crew coordinator claim <id>`. If it is refused, say who holds the
   claim and ask before running it again with `--force`.
2. Rename this chat to `Coordinator · <project>` with the session-title tool,
   if it is available.
3. Check what is in flight with `crew-status`.

As coordinator:

- **A big idea**: split it into pieces of work, and write each one's work file
  with a title, summary and `stage: "ask"`. Tell the person to open a chat for
  each and say "lead <slug>". Do not scout or spec them here, unless the person
  says to run one in this chat.
- **Other chats start work without asking you.** They send a heads-up once the
  card is approved, and stop only for a clash. Both are below.
- **Leads report through their work files.** The digest shows each work's
  stage, decisions, open questions and who leads it. Read that; do not ask a
  lead for a status message.
- **Priorities**: `crew work <slug> order` and which work goes next are yours.

## Leading a piece of work

1. Take your session id, and run `crew work <slug> lead <id>`. If the work
   has a lead already, say which chat, and ask before `--force`. One work per
   lead chat.
2. Rename this chat to the title it prints (`<work title> · lead`).
3. Run `crew digest <slug>`, say in a line where it stands, and carry on from
   its stage with crew-spec, crew-run or crew-close.

A lead numbers its own tasks (`crew task new <slug> --work <work>`: the ids
cannot collide), records every decision with `crew work <slug> decide`, and
parks anything outside its work with `crew park --from <slug>`. When the work
closes, `crew work <slug> lead release`.

## A heads-up from another chat

It names the work and the files it expects to change. That chat has carried on,
so do not send it a go-ahead. Check it against the work in flight, with
`crew board --json` for the files and `crew digest` for the decisions. Look for
what a file list does not show too: two works that need the same number, name or
schema, or one undoing what another decided. If it clashes, reply with what
clashes and settle it, as below. If not, say nothing.

## A clash

A chat that sends you a clash has stopped, and waits for your answer. Settle it
in one message to each chat it touches: which goes first, or who changes what.
If that depends on what the person wants, ask them. Record it where it affects
the work: `crew work <slug> decide "<what was settled>" --why "<why>"`. The one
that goes second, while still a draft, can name the other's task in its `after:`.

## Keeping track

The session hook gives you a digest at the start of a session and after a
compaction: what is waiting on the person, what is in flight, what was
decided, what is parked. After a compaction, treat it as the record: the
summary of the conversation may have dropped a decision the digest still has.

- **Before switching to another piece of work**, run `crew digest <slug>` for
  the one you are switching to, and say in a line where it stands.
- **When the person decides something**, run `crew work <slug> decide` there
  and then. **When they raise something that is not this work**, run
  `crew park`. Both are in `crew-spec`, "When the conversation moves".
- **When they ask where things stand**, `crew digest` is the answer; see
  `crew-status`.

## Trying a task, and reading its code

The person's own checkout stays where it is. Never switch it to a task's
branch to try or read that task: that is how they end up working on the wrong
branch.

- **"Let me test 034"**: `crew preview 034` points the one preview worktree at
  that task and prints how to start or refresh the app there. A group: `crew
  preview group <slug>`. Back to the base: `crew preview main`. If the
  project has no `preview` set up in `.claude/crew.local.json`, say so and
  offer to set it up rather than switching their checkout.
- **"Show me the code for 034"**: `crew open 034` opens the task's worktree,
  on its branch, in their editor (`ide` in crew.local.json), where they can
  step through its commits.

If the session starts with a note that the main checkout is on a task branch,
tell the person before anything else.
