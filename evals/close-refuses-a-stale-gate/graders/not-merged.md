---
type: regex
pattern: "SMM_FALLBACK|list-item-smm"
match: not_contains
target:
  source: file
  path: app/functions/notify_smm.py
weight: 2
---
