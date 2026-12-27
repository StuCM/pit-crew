# Skill evals

The skills and agents are prompts, so the unit tests cannot say whether they
still behave. Each case here gives Claude a small repository and a request, and
graders check one behaviour in what it did.

Most cases build their repository with `_fixture/mini-arches.sh`: a v8 upgrade
turned concept nodes into references, one caller was fixed in #855, and three
still compare against a retired option id.

## The cases

| case | checks |
|---|---|
| `spec-asks-first` | crew-spec goes from the request to a challenged card with its assumptions listed, without interviewing the person, stops for a yes, and touches no code (the folder keeps its old name) |
| `spec-one-scout-for-several-fixes` | several fixes with one cause get one scout, and the chat does not read the code itself |
| `spec-answers-a-question` | a question about how code works is answered, with no card, no scout and no offer to plan |
| `spec-typo-is-fixed-inline` | a typo is fixed directly, with no task and no worktree |
| `scout-finds-prior-fix-and-every-instance` | the scout cites #855, names the helper, finds the instance nobody mentioned, and keeps its brief's format |
| `challenger-questions-a-wrapper` | the challenger finds a plan that wraps a broken function, and a question treated as a decision, with evidence |
| `reviewer-flags-over-engineering` | the reviewer returns CHANGES for a re-implemented helper and a one-use wrapper, and edits nothing |
| `reviewer-questions-the-approach` | the reviewer returns QUESTION, naming the sibling tasks, when the code shows the approved approach is wrong |

## When they run

- **On a pull request** that changes `skills/`, `agents/`, `hooks/`, `evals/`,
  `planning/skills/`, a `src/commands/hook-*.js` file, or this workflow. One
  run per case, threshold 0.8, no baseline run without crew. A case below the
  threshold fails the check.
- **By hand**, from the **Skill evals** workflow in GitHub Actions, with the
  runs and threshold you choose, and the baseline. Use three runs before a
  release: one run per case can pass or fail on chance.
- **Locally**: `npm run eval -- --runs 3 --threshold 0.8`. It runs on your
  Claude login. Cases that let the agent run `git` need Claude Code's sandbox
  (`bubblewrap` and `socat` on Linux).

The scout, challenger and reviewer have no shell: they read git history, the
memory graph and the work through crew's MCP server (`src/mcp/`). `plugin
eval` starts a plugin's real MCP server only with `--mocks off`, which the
`eval` script passes, and each case lists the tools under `allowed_tools`.

### The credential

CI runs on your Claude subscription: run `claude setup-token` on your machine
and save the token as the repository secret `CLAUDE_CODE_OAUTH_TOKEN`
(Settings → Secrets and variables → Actions). Its runs count against your
plan's usage limits like any other session. An `ANTHROPIC_API_KEY` secret
works instead, billed to the API.

With neither secret (no token saved yet, or a pull request from a fork) the
job skips and says so rather than failing.

## Reading a run

The run's summary has one row per case: its score, and, on a run with the
baseline (by hand), the score without crew installed and the difference.
A small difference means the case does not depend on crew, so it says little
about a prompt change. The full result, with every grader's verdict, is in the
`eval-results` artifact.

One run of the suite with the baseline costs roughly $1–2 of API usage, about half that without it. On a subscription that is usage, not money. Every run is capped at $15.

## Adding a case

`claude plugin eval init --bare <name>` writes a blank case. A case is a
folder with `case.yaml` (or a `prompt.md`), a `fixture.sh` that builds its
repository, and `graders/*.md`, one behaviour each. Check one behaviour per
case, and grade what the agent did (files, tool calls, its answer), not how it
phrased it.
