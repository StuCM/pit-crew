# Planning, once the person has said yes to a map

Read from crew-spec step 0, only after the person accepted the offer.

**If they say yes**, these three take inputs and write files, so you run them
once the user has agreed to the *plan*, not once per skill — do not ask again
between each:

- **feature-map** — the usual case: existing code gaining or changing
  something. Against the real repository, and persist what it proved:

  ```sh
  python3 ${CLAUDE_PLUGIN_ROOT}/planning/skills/feature-map/scripts/build_feature.py \
      <map>.json --repo . --write-back -o <out>.html
  ```

  **Never from recollection.** A framework you know well is where a
  confidently wrong signature is most likely and hardest to spot. Without
  `--write-back` the verification lives only in the HTML, so every downstream
  task blocks as unverified.

- **architecture-map** — when the question is what the pieces are, rather than
  where they go in a tree that already exists.

- **agent-tasks** — once a map holds, it emits the draft specs, and you are
  back at the first case above.

These two are conversations with the user, so you **offer and stop**, even
mid-plan:

- **brainstorm-map** — when nobody can yet say what the thing *is*. Mapping a
  conversation that never happened is worth nothing.
- **open-threads** — when a map comes back carrying open questions.
  `agent-tasks` refuses to emit a task for a part with one, and that refusal
  is the point of the whole pipeline. Put the questions to the user; do not
  answer them yourself and do not reach for `--force`.

**The maps are not a second memory.** They are the working surface for this
piece of work; the graph is the durable record. Read them here, inline what
matters, and do not teach the worker to query both.
