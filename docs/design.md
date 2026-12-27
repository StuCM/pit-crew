# Why crew is arranged this way

**The orchestrator is the main session, not a subagent.** A subagent cannot
talk to you, so making the manager one adds a relay hop and doubles the context
carried. The main loop already has the conversation, spawns agents, and merges.

**The spec is the token optimisation.** An agent dropped into a repo with a
vague task burns tens of thousands of tokens rediscovering what you already
knew — once per agent, per task. A spec naming files, call sites and a
definition of done removes that cost from every downstream agent.

**Anything that can be a script is a script.** The commit convention, the scope
check, the build, the environment ceiling, the round limit — none of these need
a model. Every rule moved out of prose and into the CLI is a rule no agent ever
pays to read again, and one it cannot decide to skip.

**The reviewer cannot edit.** An agent that can fix will fix instead of review,
and you lose the independence you spawned it for.

**Rounds are counted, not requested.** "Two rounds, then a human" held exactly
as well as the worker felt like holding it. `crew review` is a counter.

**`status: done` is not evidence.** The gate stamps the commit it passed on, and
`crew gate --check` reports whether anything but bookkeeping has landed since.
A worker that skipped the gate, or gated four commits ago, cannot be closed by
accident.

**Scope is refused, not reported.** The PreToolUse hook denies a write outside
`files:` when it happens, rather than the gate reporting it after a round has
been paid for. It fails open on anything it cannot judge — no task identifiable,
no `files:` list, a path outside the repository — because a hook that stops the
orchestrator gets switched off.

**One graph writer.** Workers and reviewers *propose* triples in the spec; only
the orchestrator commits them. Parallel worktrees cannot race.

**One chat per piece of work, and a coordinator only if you want one.** A
200-message session holds reasons badly: the context fills and the early
decisions are compressed away. So each piece of work has its own chat
(`crew work <slug> lead <id>`), which specs, runs and closes it. Leads report
through their work files, which the digest reads; nobody relays status by
message. Task ids are reserved atomically, so several leads can number tasks at
once.

**Crew no longer suggests a coordinator.** It used to say so in every chat of a
repository without one, and a side chat had to send a proposal and could not
start. In practice the work already ran in several chats side by side, so the
nudge was noise and the proposal a delay. Where there is a coordinator, chats
now tell it what they start rather than ask. They still stop for a clash, which
is the case worth waiting on.

**Crew no longer interviews you.** Every request used to open with three to five
questions, before anything was searched and however small the job, and that
became annoying. Now crew looks first, asks one question at most, and puts each
guess on the card under **I assumed**, where a wrong one is quick to spot and
correct. Being questioned at length still suits big or vague work, so crew
suggests it once there, and does it whenever you ask.

**The challenger always runs.** It could be skipped for a small task. Its points
have been good ones, so now no piece of work is approved without it.

**A dependent task waits for the merge, not for the review.** Its worktree is
cut from the base branch, so anything it builds on has to be there.

**The chat that leads the work does not implement.** It has the context and the
change looks small, so writing it is faster than specifying it, and then
nothing was gated, nothing reviewed, and there is no task to show for it.
The role hook logs every edit it makes outside the planning files.

**It does not plan unasked.** A person who wanted a card in one message must
not find themselves in a planning session, or be offered one.

**It does not dig.** Reading the history, the graph and the files is the
scout's job. A chat that searches fills with file dumps and stops being the
one that keeps track of the whole piece of work.

## Planning

Upstream of `/crew:crew-spec` is **`pit-crew-planning`**, the second plugin
in this marketplace. Six skills that turn a conversation into agent-ready work:

| skill | what it does | needs a repo |
|---|---|---|
| `brainstorm-map` | a planning chat becomes a map of what was decided, ruled out, corrected and left open | no |
| `architecture-map` | the parts that implies, how they connect, and what each is explicitly *not* | no |
| `feature-map` | the slice of an existing codebase a feature meets, every symbol verified against the file | **yes** |
| `open-threads` | works the unresolved parts as a conversation, and writes the outcome back | no |
| `agent-tasks` | task packets in dependency order — **refuses** anything unresolved | no |
| `taiga-mirror` | crew task state pushed to Taiga as a read-only board | no |

Layout is computed by Python, never emitted by a model, and the validator
refuses a node with no evidence quote, a rejected route with no stated reason,
or a symbol claimed without a real `file:line`.

### Where it meets crew

**`agent-tasks` is a pre-stage of `/crew:crew-spec`, not a peer.** It writes
`status: draft` specs with `files:`, Approach and Out of scope already lifted
from the maps, and deliberately does not run `crew collisions`, prime the
graph, or choose `model:`. It removes the blank-page work, not the gate.

**The orchestrator reads the plan at spec time** and records which part a
task builds in the spec's `part:`. When there is no plan it writes the
card without one: a map is made only when you ask.

Once you have agreed to a plan, `architecture-map`, `feature-map` and
`agent-tasks` run without asking again between each — they take inputs and
write files. `brainstorm-map` and `open-threads` stay offers even mid-plan,
because they are conversations with you: a map of a conversation that never
happened is worth nothing, and an open question the orchestrator answers alone
is the exact failure the gate exists to catch.

**The worker and the reviewer read the same part**, through `crew plan`:

```bash
npx crew plan .claude/tasks/007-mermaid-writer.md
```

```
Build script  [extend]  in the feature map — Arches 3D viewer

  Purpose     Reads the map JSON, validates it, writes the HTML.
  Why here    This is where the new output format hangs.
  Where       scripts/build_map.py

  Changing:
    modify   main  scripts/build_map.py:71
             Add a --format {html,mermaid,both} argument and branch after validation.
  Using — do not change these:
    call     build  scripts/build_map.py:8
             Untouched. The Mermaid path is a sibling of this call.

  Connected to:
    → depends "validates first" Validator
      The export must sit behind the gate, not beside it.
    ← depends "documents"       Skill instructions
```

The spec already carries the part's own purpose and boundaries. What it cannot
carry is the **neighbourhood**, and that is what keeps a worker on track: the
commonest drift is not writing the wrong code, it is writing the right code in
the wrong part, because the neighbour it belonged in was never in front of it.
The reviewer checks the diff against the same `not` list, which catches
behaviour in a permitted file that a diff alone cannot.

Workers stay hermetic — this reads JSON in the repo, no MCP and no network.
The map is a **reference, not an authority**: where it and the code disagree,
the code wins and the spec is wrong.

An open question printed on a part stops the worker. It should never get that
far — `agent-tasks` refuses to emit a task for a part with one — so it means
the gate was bypassed or the map moved on afterwards.

### The maps are not a second memory

One-directional by design. The maps are the working surface for one piece of
work; the memory graph is the durable record. At close,
`planning/scripts/graph_propose.py` turns confirmed decisions and ruled-out
routes into proposed Patterns and Constraints — it proposes, the orchestrator
commits, because one writer is still one writer. Once those have landed the
maps are disposable. Two stores drift, and a drifting store gives bad advice.

### Not everything earns a map

Crew does not offer one, so this is for you to judge. Go by blast radius, not by
the word "bug" or "feature". One file with a known cause goes straight to
`/crew:crew-spec`. Work that crosses a boundary, or a bug nobody can yet scope,
is worth asking for a map.

## The memory graph

Uses [claude-memory-graph](https://github.com/StuCM/claude-memory-graph) if it
is installed, and degrades silently if not.

The graph is read **once per piece of work**, by `crew-scout` at spec time, and
the orchestrator inlines what matters into the spec. Workers never query.

Every read is **bounded and scoped to this project**, because the store is one
graph for every project on the machine — unscoped, `traps` returned 64KB of
other projects' notes, and priming on the project node returned 648KB. The
exception is `prefs`: how someone wants work done travels between their
projects, so scoping it would hide the ones worth carrying.

`crew graph files <path...>` is the sharpest of them. It matches on the
`anchorPath` recorded against a Pattern, so once a spec's `files:` is settled
you can ask what is known about those exact paths rather than about the
subsystem in general. That is one query per task instead of one per
agent, filtered by judgement, and it keeps workers hermetic — no MCP, no
network, no dependence on a store that may not exist in CI or a container.

`crew graph chain <text>` is the one read that crosses links, and it is
`claude-memory-graph chain` underneath. It starts from the nodes that best
match the words, then at each hop follows only the open links that score best
against them — two hops by default, three at most — so a Pattern about this
project leads to the Decision that fixed it and on to the Pattern anchored
where that fix lives. It is deliberately **not** scoped to the project,
because the same fix in a sibling project is often the best lead in the store;
each line names the project it came from instead. The edges it did not follow
are counted at the end, so a reader can ask for them by narrowing the words.

Traps are the highest-value writes. *"A 403 here is the agent proxy, not the
app"* recorded once stops every future agent chasing it.

## The cost log

`crew log` appends one JSON line per task event — id, model, env, rounds,
declared files, commits. The whole system is an argument that a specified task
costs less than an unspecified one, and until now nothing measured it, so
nothing could have contradicted it.

## What this deliberately does not use

A hook framework. The scope hook is ~40 lines over the task parser the CLI
already has, and the frameworks worth considering solve a different problem:
[`claude-hook-kit`](https://github.com/StuCM/claude-memory-graph/tree/main/hook-kit)
is Python, has no `PreToolUse` in its event map, and always exits 0 with stdout
treated as injected context — so a `permissionDecision` returned through it
would reach the model as prose rather than deny the write. Its session state
and `Stop`/`PostToolUse` events are the right home for *recording* what a task
cost; they are not a way to refuse one.
