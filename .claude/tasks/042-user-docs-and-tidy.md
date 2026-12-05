---
id: 042
slug: user-docs-and-tidy
status: draft
branch: crew/042-user-docs-and-tidy
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Write the user docs and tidy the codebase

## Goal
Split the 38KB README into docs/: getting started, the daily workflow by role, the pit wall, a CLI reference and the design rationale, with a short README pointing at them. Remove what the restructure made dead (code, prompts and stale sections such as 'Nothing has run end to end'), and split hooks/register.js (1,493 lines) where it divides cleanly.

## Background
Last, so the docs describe the new flow. Also ignore __pycache__/ in .gitignore if no earlier task has.

Stub: to be specified through /crew:crew-spec once the tasks before it in the
work's order have landed.
