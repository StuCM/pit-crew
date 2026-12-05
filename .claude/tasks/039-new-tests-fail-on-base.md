---
id: 039
slug: new-tests-fail-on-base
status: done
branch: crew/039-new-tests-fail-on-base
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Prove new tests fail on the base branch

## Goal
The gate runs the task's new or changed test files against the base branch's source and requires at least one to fail, so a test that passes on nothing cannot pass the gate.

## Background
Chosen over a coverage percentage threshold, which rewards assertion-free tests. Diff coverage as a reported number can follow if reviewers keep finding untested branches.

Stub: to be specified through /crew:crew-spec once the tasks before it in the
work's order have landed.

## Built

`src/lib/red.js`, run by the gate last, on the clean tree. It puts every
changed source file back to its base version, runs only the task's new or
changed test files with `tests.run` (config; `{files}` marks where they go),
expects at least one to fail, and restores the task's code whatever happens.
In place rather than in a fresh checkout, so installed dependencies are
there. Test paths reach the shell only as `"$@"` arguments.

- No `tests.run`: skipped, and the gate says so. No changed tests, or only
  tests changed: a note, not a failure.
- `red: none` in the task skips it for a refactor, but only if the approved
  spec in the main checkout says it: a worker cannot add it to its own copy.
- Test files by glob, with defaults for the common layouts; `tests.patterns`
  overrides.

Caveat: "fails on base" includes failing to import a module the task adds.
That is usually right (the feature is not there), but a test that fails on
base for an unrelated reason also counts. The reviewer still reads the tests.
