---
id: 041
slug: pit-wall-flow-view
status: draft
branch: crew/041-pit-wall-flow-view
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
---

# Make the pit wall the front door, with chat attached to the work

## Goal
The pit wall is where a day starts and work is organised: what needs you,
answered in place; what happened since you last looked; each piece of work
with its stage, its decision ledger and its parked tangents; and a "talk about
this" on any of them that takes you to that work's chat, already briefed.
Chat stays for conversation, but it is reached from the work rather than being
where the work lives.

## Background
"Not to remove chat but ... not make it the central focus. The pit wall
becomes this new way of interacting at the start, organising, seeing what
needs doing, going to when I need to speak with someone about what's happened,
how something works." "Pit wall was the start but it always seems the pure
chat is easier to work with." The current wall shows task rows, the least
useful layer; it lags behind chat and answers nothing chat cannot.

Mod API (Claude Code 2.1.337 types): panes now have scrolling regions
(`overflowY: "scroll"`, up to 4 per tree) and Input, Select, Link and Markdown
elements, so the README's "Known limit" is out of date. A mod can send a
message to another session (`$.session.send({ to: { sessionId } })`), submit a
prompt in its own, read its session's context usage with a breakdown
(`$.session.usage`), and compact with instructions. No call was found that
opens or focuses another chat in the app; spawning one is the model's job
(dispatch cards, session tools).

Works in the terminal as well as the mod: each view is a crew command with --json
first, and the mod draws that JSON. Mod panes also draw on the terminal
surface.

Rules for the design: every interaction on the wall is answering a structured
question, ordering or deciding, or opening a chat anchored to an object. No
free-form composing on the wall: that is what chat is for.

Prototype first: a clickable HTML mock fed by real `crew digest --json`
output, used for a few days, before the mod is rebuilt. If the person still
starts in chat, find out why before building.

Depends on 034 (decisions, parked, digest) and 040 (tidy).

## Built so far: the prototype

`crew front --json` is the data and `crew front --html <file>` the page
(`src/commands/front.js`), built on `digestData` so the terminal, the page and
a later mod read the same thing. Sections: needs you, in flight (each work
with what stands, replaced count, open questions, exploring, parked from it,
tasks), parked, lately (two weeks of the log, decisions and parking), and the
tidy count. Since your last look is marked from localStorage.

No free-form composing: every button copies a crew command (answer c1/r1,
open, preview, promote, drop, tidy, digest) or a "talk about this" prompt for
the work's chat. Answers are shell-quoted.

Still open, and the person's call: use the page for a few days. If they still
start in chat, find out why before the mod is rebuilt. Status stays draft
until then.
