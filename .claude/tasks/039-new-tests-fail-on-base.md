---
id: 039
slug: new-tests-fail-on-base
status: draft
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
