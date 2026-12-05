---
id: 043
slug: crew-ask
status: done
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

## Built

`crew ask "<question>" [--no-agent] [--json]` (`src/commands/ask.js`), and
the `crew-answerer` agent. Every answer says which source it came from.

1. **crew**: what needs me, what is running, what is parked, and "where were
   we with X" (X matched to a work by slug or title words; a tie is not
   guessed, it falls through).
2. **graph**: `claude-memory-graph ask --explain`. It counts only when the
   planner composed a plan ("understood" section) that found rows, or named a
   record directly. Its fallback (no rows, refused, low coverage) is treated
   as a refusal and handed on. Checked against the real planner's output.
3. **agent**: `claude -p` as `crew-answerer`, read-only, given the question
   and whatever the graph returned, told to say "the record does not say"
   rather than guess.

Caveats:
- The graph is one store for every project; `memory_ask` is not scoped to
  this one, so a graph answer can come from another project. Scoping needs a
  change in the memory graph's planner, not here.
- The agent's MCP tools exist only where the crew plugin is installed;
  without them it has Read, Glob and Grep.
- Parsing the planner's `--explain` text is tied to its current format; a
  `--json` output on `claude-memory-graph ask` would be the robust fix.
- Not on the front-door page yet: a page cannot run it.
