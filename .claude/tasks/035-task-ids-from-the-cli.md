---
id: 035
slug: task-ids-from-the-cli
status: done
branch: crew/035-task-ids-from-the-cli
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Hand out task ids from the CLI

## Goal
`crew task new <slug>` writes the next task file from the template with an id no other chat can also take, so several chats can spec at once.

## Background
Today the model picks 'the next free number' (crew-spec step 4), which is only safe while one chat writes specs. Needed before feature leads (037).


## Built

Under the person's pre-approval, in the orchestrator session (no worker or
reviewer: crew is not configured in its own repository).

- `crew task new <slug> [--work <slug>] [--title <title…>]` writes the next
  task file from the template (the project's own copy if it has one) with id,
  slug, branch and work filled in, the part placeholder removed, and prints
  its path.
- The id is reserved by making `.claude/crew/ids/<id>/` in the main checkout:
  mkdir succeeds or fails with EEXIST, so two chats never get the same id.
  The next id is above every task file, every filed one (`done/`) and every
  reservation, so an id is never reused even after its file is deleted.
- test/task-new.test.js: eight CLI processes started at once get ids
  001–008, all different; the filled file fits schema/task.schema.json.
- crew-spec step 4 uses it, and tells the model never to choose a number.
