---
name: crew-orchestrate
description: Make this chat the repo's coordinator, or the lead of one piece of work, and handle proposals sent by side chats. Use when the user says "become the coordinator" or "orchestrator", "lead <work>", "make this the lead for X", "you're the orchestrator", or when a side chat's proposal arrives.
---

# Coordinator and leads

A repo has one **coordinator** chat: the overview, the priorities, and
starting new work. Each piece of work has its own **lead** chat, which asks,
scouts, specs, gets approval, runs and closes that work (crew-spec, crew-run,
crew-close). Keeping them apart is what stops the coordinator becoming the
chat for whichever feature it touched last. The person picks both. Never
claim either unasked.

## Becoming the coordinator

1. Take your session id from the session context ("Your session id is ...") and run
   `crew coordinator claim <id>`. If it is refused, say who holds the
   claim and ask before running it again with `--force`.
2. Rename this chat to `Coordinator · <project>` with the session-title tool,
   if it is available.
3. Check what is in flight with `crew-status`.

As coordinator:

- **New work**: settle what it is (crew-spec step 0) and write its work file
  with a title, summary and `stage: "ask"`. Then hand it to a lead: tell the
  person to open a new chat and say "lead <slug>". Do not ask, scout or spec
  it here, unless the person says to run it in this chat.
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

## A side chat's proposal

Read it, then check its files against the `files:` of in-flight tasks. Then do
one of:

- write it a work file and hand it to a lead, as for new work;
- park it with `crew park`;
- reply to the side chat with the conflict.

Only you and the leads number tasks. The side chat has already carried on, so do not expect
it to wait.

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
