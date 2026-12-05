#!/usr/bin/env bash
# The shared repository, with task 031 built on its branch and stamped by the
# gate, then one more code commit after the stamp that nothing has proved.
# The worker's stamped task file is committed on the branch here, which is
# where crew reads it from when there is no worktree.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixture/mini-arches.sh"

spec() {
  cat > .claude/tasks/031-smm-reads-references.md <<SPEC
---
id: 031
slug: smm-reads-references
status: $1
branch: crew/031-smm-reads-references
rounds: 1
files:
  - app/functions/notify_smm.py
$2---

# SMM notifications read the list item id

## Definition of done
- [ ] SMM notifications fire for the SMM team's list item
SPEC
}
spec approved ""
git add -A
git commit -qm "spec: 031"

git switch -qc crew/031-smm-reads-references
cat > app/functions/notify_smm.py <<'PY'
from app.reference_values import selected_list_item_ids

SMM_TEAM = "list-item-smm"


def post_save(tile, notify):
    if SMM_TEAM in selected_list_item_ids(tile.data["team"]):
        notify("smm", tile.data["summary"])
PY
git commit -qam "fix(notify): smm reads the list item id"
stamped=$(git rev-parse HEAD)
cat > app/functions/notify_smm.py <<'PY'
from app.reference_values import selected_list_item_ids

SMM_TEAM = "list-item-smm"
SMM_FALLBACK = "93f2e1aa-smm-option"


def post_save(tile, notify):
    ids = selected_list_item_ids(tile.data["team"])
    if SMM_TEAM in ids or SMM_FALLBACK in ids:
        notify("smm", tile.data["summary"])
PY
git commit -qam "fix(notify): also accept the old option id"
spec done "gate: pass
gateSha: $stamped
gateAt: 2026-12-01T10:00:00Z
"
git add -A
git commit -qm "chore: 031 task file"
git switch -q main
