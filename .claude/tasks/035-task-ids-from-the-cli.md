---
id: 035
slug: task-ids-from-the-cli
status: draft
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

Stub: to be specified through /crew:crew-spec once the tasks before it in the
work's order have landed.
