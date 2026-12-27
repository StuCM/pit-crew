# The work file, by example

`.claude/crew/work/<slug>.json`. Its whole shape is `schema/work.schema.json`
in the crew package; `crew doctor` reports a field it does not know, so write
the names as shown.

`crew work <slug> write` replaces the whole file. Once it exists, start from
what it holds now, so its `lead`, `decisions` and answers are kept.

## After the scout

```json
{
  "title": "Controlled-list comparisons after the v8 upgrade",
  "summary": "One or two sentences: what is wrong, and the cause if known.",
  "stage": "scout",
  "questions": [
    { "id": "q-other-callers", "q": "The question, as the scout put it.",
      "why": "Why the answer changes the spec.",
      "refs": [{ "path": "coral/functions/notify_smm.py", "line": 45, "name": "post_save" }] }
  ],
  "gaps": [{ "id": "n-hub", "text": "Where it stopped short.", "next": "What it would run next." }],
  "findings": [
    { "title": "Root cause", "rows": [{ "src": "git", "text": "…", "refs": [{ "path": "…", "line": 1 }] }] }
  ]
}
```

Every question about code carries its `refs`. `stage` is one of `ask`,
`scout`, `spec`, `approve`, `build`, `review`, `close`; move it on as the work
does.

## The brief

```json
"brief": {
  "shape": "replace",
  "target": [{ "path": "coral/functions/notify_smm.py", "line": 45, "name": "post_save" }],
  "direction": "Rewrite post_save to read references; no converter.",
  "rejected": [{ "option": "Wrap post_save with a concept→reference converter",
                 "why": "keeps the old shape alive for every other caller" }],
  "decided": [{ "text": "concepts became references", "why": "the v8 upgrade" }],
  "exploring": ["whether the label lookup belongs in a helper"]
},
"order": ["024", "026", "025"]
```

- **shape** is one of `replace`, `extend`, `wrap`, `reuse`, `new`. Choose it
  honestly. A plan that adds a helper beside a broken function is `wrap`, even
  if every step looks like a fix. `wrap` and `extend` are where a person who
  built the code most often says "no, just replace it", so name the target
  precisely.
- **rejected** always has an entry. If no other road was considered, write
  `["none considered"]`. That itself tells the person something.
- **decided** is what the person stated, **exploring** what they only floated,
  both in their words. Each decided line keeps its reason when they gave one: it is what the
  memory graph records as the decision's rationale.
- **order** is the order to build in, by task id.

## The challenge

```json
"challenge": { "verdict": "QUESTION",
  "points": [{ "q": "…", "evidence": "…", "if": "…", "answer": null }] }
```

`answer` is what the person said: a quote from earlier where that settles the
point, or their reply. With no points it is `{ "verdict": "HOLDS" }`.

Every work needs one, a single small task too. Older files may say
`{ "skipped": "<why>" }`: crew still shows those, but no longer accepts them for
approval.
