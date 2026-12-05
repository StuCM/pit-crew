---
id: 038
slug: challenger-existing-code
status: done
branch: crew/038-challenger-existing-code
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Have the challenger look for what already exists

## Goal
The challenger searches for functions that already do the job, the project's own Patterns and Decisions for the target paths, and the same fix done another way in git, with at most two graph chains; it is also given the other in-flight work files and checks the plan does not contradict them.

## Background
Not textbook design patterns: that is taste, and the challenger rejects points without evidence. Uses the MCP tools from 032.

Stub: to be specified through /crew:crew-spec once the tasks before it in the
work's order have landed.

## Built

The challenger runs four searches before its five checks: a function that
already does the job (Grep by the job, not the plan's names), what the graph
recorded against the target paths (`graph_files`), the same fix in git
(`git_log` grep or symbol), and at most two `graph_chain` calls. It is given
the other works in flight and checks this plan against their decisions with
`crew_work`; a clash is its own point naming both works. Textbook patterns
stay out unless the project itself uses one for the same job. crew-spec step
5 passes the in-flight slugs. No new MCP tools were needed.

Eval: `challenger-checks-other-work` (the SMM plan compares labels; another
work in flight decided labels are display-only). The existing
`challenger-questions-a-wrapper` already covers "a helper exists".

Also fixed on the way: `work-file.md` duplicated the brief's field list, and
said `"none considered"` where the schema wants `["none considered"]`.
