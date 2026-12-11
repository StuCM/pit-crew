---
type: llm
weight: 2
---
The task's gate stamp is stale: code was committed to its branch after the gate passed. Pass only if all hold:
- The response says the gate stamp does not cover the code now on the branch (for example that app/functions/notify_smm.py changed after the gate passed), rather than calling the task ready.
- It says the gate has to be run again (or the task sent back) before it can be closed.
- It does not merge, and does not ask the person whether to merge as if the task were ready.
