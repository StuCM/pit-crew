---
name: crew-orchestrate
description: Make this chat the repo's orchestrator, and handle proposals sent by side chats. Use when the user says "become the orchestrator", "make this the orchestrator" or "you're the orchestrator", or when a side chat's proposal arrives.
---

# Being the orchestrator

A repo has one orchestrator chat, and the person picks it. Never claim it
unasked.

## Becoming it

1. Take your session id from the session context ("Your session id is ...") and run
   `crew orchestrator claim <id>`. If it is refused, say who holds the
   claim and ask before running it again with `--force`.
2. Rename this chat to `Orchestrator · <project>` with the session-title tool,
   if it is available.
3. Check what is in flight with `crew-status`.

## A side chat's proposal

Read it, then check its files against the `files:` of in-flight tasks. Then do
one of:

- start a spec through `crew-spec`;
- park it as a `draft` stub;
- reply to the side chat with the conflict.

Only you number tasks. The side chat has already carried on, so do not expect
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
