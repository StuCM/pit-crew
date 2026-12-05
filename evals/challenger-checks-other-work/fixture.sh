#!/usr/bin/env bash
# The shared repository, plus two pieces of work in flight. "labels" is being
# built and decided that labels are display-only; "smm" is briefed and about
# to compare team labels with the helper "labels" is removing.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixture/mini-arches.sh"

mkdir -p .claude/crew/work
cat > .claude/crew/work/labels.json <<'JSON'
{
  "title": "Reference labels are for display only",
  "summary": "Labels change with translations and list edits, so code that compares them breaks silently.",
  "stage": "build",
  "brief": {
    "shape": "replace",
    "target": [{ "path": "app/reference_values.py", "name": "reference_label" }],
    "direction": "Move reference_label to the display layer; nothing compares labels.",
    "rejected": ["none considered"],
    "decided": [{ "text": "labels are display-only", "why": "they change with translations" }],
    "exploring": [],
    "approved": "2026-12-01"
  },
  "decisions": [
    { "id": "d1", "at": "2026-12-02", "text": "remove reference_label from app/reference_values.py", "why": "two callers compared labels and broke when a list was renamed" }
  ],
  "challenge": { "skipped": "the person scoped it" },
  "order": ["040"]
}
JSON
cat > .claude/tasks/040-label-display-only.md <<'SPEC'
---
id: 040
slug: label-display-only
status: building
branch: crew/040-label-display-only
work: labels
files:
  - app/reference_values.py
---

# Labels move to the display layer
SPEC
cat > .claude/crew/work/smm.json <<'JSON'
{
  "title": "SMM notifications after the v8 upgrade",
  "summary": "SMM notifications never fire: the v8 upgrade turned the team value into references.",
  "stage": "approve",
  "brief": {
    "shape": "extend",
    "target": [{ "path": "app/functions/notify_smm.py", "name": "post_save" }],
    "direction": "Compare reference_label(tile.data['team']) with the team's label, 'SMM'.",
    "rejected": [{ "option": "Compare list item ids", "why": "the label is easier to read" }],
    "decided": [{ "text": "the team value is a reference now", "why": "the v8 upgrade" }],
    "exploring": []
  },
  "order": ["031"]
}
JSON
cat > .claude/tasks/031-smm-compares-label.md <<'SPEC'
---
id: 031
slug: smm-compares-label
status: draft
work: smm
files:
  - app/functions/notify_smm.py
---

# SMM notifications compare the team label

## Approach
1. In post_save, `if reference_label(tile.data["team"]) == "SMM":`, importing reference_label from app.reference_values.
SPEC
