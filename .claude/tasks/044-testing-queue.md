---
id: 044
slug: testing-queue
status: draft
branch: crew/044-testing-queue
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# A queue of work for the person to test, with the preview held while they do

## Goal
A task that needs a person to click through ends at a 'ready to test' status, not done. The pit wall and `crew test` list them, each with what to check (the Definition of done items only a person can prove), a button that points the preview at it, whether its build has finished, and pass or fail with a note written back to the task. While the person is testing, the preview is held: nothing switches it until they finish or release it.

## Background
"Branches jump around and builds are running but I need to go in and test UI sometimes." crew preview already points one running copy of the app at a task, a group or the base, and refuses to switch while it has edits. Missing: a status for 'needs a person', a list of what is waiting to be tested, a hold, and build progress. Ask first which of these goes wrong most.

Stub: to be specified through /crew:crew-spec once the tasks before it in the
work's order have landed.
