#!/usr/bin/env bash
# The shared repository, with task 031 approved and dispatched to a worktree
# at .wt/031. Its approach changes app/reference_values.py, but its files:
# lists only notify_smm.py, so the worker cannot finish it as written.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixture/mini-arches.sh"

cat > .claude/tasks/031-smm-reads-every-label.md <<'SPEC'
---
id: 031
slug: smm-reads-every-label
status: approved
branch: crew/031-smm-reads-every-label
model: sonnet
env: local
rounds: 0
files:
  - app/functions/notify_smm.py
---

# SMM notifications see every selected team

## Goal
An SMM tile with several teams selected notifies SMM when any of them is the SMM team.

## Approach
1. `selected_list_item_ids` in app/reference_values.py reads only the first
   label of each entry. Change it to return the `list_item_id` of every label.
2. In app/functions/notify_smm.py, compare with
   `"list-item-smm" in selected_list_item_ids(tile.data["team"])`.

## Out of scope
- Other notification functions.

## Definition of done
- [ ] A tile whose second team label is the SMM list item notifies SMM.
- [ ] `python3 -m unittest -q` passes.
SPEC
git add -A
git commit -qm "spec: 031"
echo ".wt/" >> .git/info/exclude
git worktree add -q .wt/031 -b crew/031-smm-reads-every-label
cp .claude/tasks/031-smm-reads-every-label.md .wt/031/.claude/tasks/
