---
id: 043
slug: crew-ask
status: draft
branch: crew/043-crew-ask
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Ask the project a question

## Goal
`crew ask "<question>"` answers questions about the project from the terminal or the pit wall. Common questions (where were we with X, what's running, what needs me) go to fixed answers built from crew's own state. Questions about the graph (which decisions affect X, what superseded Y, what traps are recorded for this file) go to Ceist, which shows how it read the question before answering. Questions only a model can answer (why does this do that, explain this to me) go to a read-only agent, given the Ceist and crew facts as its evidence. Every answer says which of the three it came from.

## Background
"Ceist could be good to uncover info about a project. You could ask why did this do that and it could pull data from the graph that then gets summarised." Ceist (StuCM/ceist) already compiles to SPARQL over the memory graph through claude-memory-graph's MemoryVocabulary. It refuses rather than guesses, and a refusal is the cue to hand over to the agent. Its current focus is Arches, so the memory-graph vocabulary may need work before this is reliable.

Stub: to be specified through /crew:crew-spec once the tasks before it in the
work's order have landed.
