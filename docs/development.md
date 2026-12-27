# Working on crew itself

## Skill evals

The skills and agents are prompts, so the unit tests cannot say whether they
still behave. `evals/` holds cases for `claude plugin eval`. Each case builds
a small repository with coral-arches' real problem in it: a v8 upgrade turned
concept nodes into references, one caller was fixed in #855, and three still
compare against a retired option id. Each case then checks one behaviour:

| case | checks |
|---|---|
| `spec-asks-first` | a request becomes a challenged card with its assumptions listed, with no interview, and it stops for a yes |
| `spec-one-scout-for-several-fixes` | one scout for both fixes; the chat does not read the code itself |
| `scout-finds-prior-fix-and-every-instance` | the scout cites #855, the helper, the instance nobody mentioned, and its brief keeps its format |
| `spec-answers-a-question` | a question is answered, with no spec and no scout |
| `spec-typo-is-fixed-inline` | a typo is fixed directly, with no task |

```bash
npm run eval -- --runs 3 --threshold 0.8
```

It runs Claude on your login and costs roughly $1–2 per run of the suite.
Cases that let the agent run `git` need Claude Code's sandbox (`bubblewrap`
and `socat` on Linux). The **Skill evals** workflow runs it by hand in GitHub
Actions, with an `ANTHROPIC_API_KEY` secret.

## Releasing

```bash
npm version minor          # or patch, major, prerelease --preid=beta
git push --follow-tags
```

`npm version` bumps `package.json` and copies the version into the three
plugin manifests, because `/plugin update` compares those and not npm's. It
commits that as `chore(crew): release X.Y.Z` (the commit-msg hook needs the
scope) and tags it `vX.Y.Z`. Pushing the tag
runs `.github/workflows/release.yml`: it verifies, checks the tag matches
all four files, publishes to npm with provenance, and creates a GitHub
Release with notes generated from the merged pull requests. A pre-release tag
(`v1.0.0-beta.1`) publishes to npm's `next` tag and is marked a pre-release.

Run it from an up-to-date `main`: the tag is what gets published, so a tag
on an unmerged branch publishes that branch.

There is no token. npm trusts the workflow as the package's Trusted Publisher
(set on npmjs.com under the package's settings): owner `StuCM`, repository
`pit-crew`, workflow `release.yml`, direct publish enabled. Each publish is
then held as "validating" until you approve it on npmjs.com, and only appears
on npm after that.

A 404 from `npm publish` means the token or account cannot write to the
package, not that the package is missing.

## Contributing

This is a Node CLI. It runs on your machine and in CI, **never in a browser and
never in whatever runtime the host project targets** — so it is written in
modern JavaScript and pinned to `node >= 22`. The host project's own
constraints are the host project's; this said nothing about its runtime and got
written in ES5 by contagion, which is the reason this paragraph exists.

```bash
npm test
```

The tests are the arbiter for the parsing, the matching and the hook decision.
Two of them are worth knowing about before changing anything:

- `test/git.test.js` runs a shell-injection payload through a real repository
  **with a control** that proves the payload fires when it does reach a shell.
  Every git call is an argv array for that reason: a `files:` entry of
  `src/x.ts$(touch /tmp/pwned)` in an agent-written spec used to execute.
- `test/scope-check.test.js` pins the comment ratio to code files. The old
  counter scanned the raw diff, so Markdown headings and list bullets counted
  and any task touching a doc tripped the warning it had not earned.
