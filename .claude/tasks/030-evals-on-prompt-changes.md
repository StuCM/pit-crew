---
id: 030
slug: evals-on-prompt-changes
status: review
branch: crew/030-evals-on-prompt-changes
model: sonnet
env: laptop
rounds: 0
work: crew-restructure
files:
  - .github/workflows/evals.yml
  - evals/README.md
  - scripts/eval-summary.js
  - test/eval-summary.test.js
---

# Run the skill evals on every change to a prompt

## Goal
A pull request that changes a skill, an agent, a hook or an eval case runs the
eval suite and shows each case's score in the run summary. A case under the
threshold fails the check.

## Why now
Every later task in this work rewrites prompts. Without this, nothing shows
whether a rewrite made the agents worse.

## Background
The suite exists (8 cases, `npm run eval`) and costs roughly $1–2 per run of
the suite. It only runs by hand through `workflow_dispatch`, so 0.2.3 → 0.2.6
changed prompts without one recorded score.

## Assumed
- Score history is the uploaded artifact of each run; no history file is stored
  in the repository.
- A pull request runs one run per case (`--runs 1`) to keep cost per push near
  $2; `workflow_dispatch` keeps its inputs for deeper runs.
- Pull requests from forks have no `ANTHROPIC_API_KEY`; the job then skips with
  a notice instead of failing.

## Existing work
None. (Not run through `crew collisions`: crew is not configured in its own
repository.)

## Graph context
None gathered; drafted in a planning chat without a scout.

## Constraints that bite here
- `--max-cost-usd` stays on every invocation.

## Approach
1. In `.github/workflows/evals.yml`, add a `pull_request` trigger with `paths:`
   `skills/**`, `agents/**`, `hooks/**`, `evals/**`, `src/commands/hook-*.js`,
   `planning/skills/**`. Keep `workflow_dispatch` and its inputs.
2. Add a `concurrency` group on the ref with `cancel-in-progress: true`, as in
   `ci.yml`.
3. Default `runs` to 1 and `threshold` to 0.8 when the trigger is
   `pull_request` (inputs are empty there).
4. First step: if `secrets.ANTHROPIC_API_KEY` is empty, write a notice to
   `$GITHUB_STEP_SUMMARY` and end the job successfully.
5. After the suite, `scripts/eval-summary.js` reads `evals/results/ci.json` and writes a table of case,
   score and pass/fail to `$GITHUB_STEP_SUMMARY`, whether the suite passed or
   failed.
6. Create `evals/README.md`: what each case checks, how to add one, how to read
   the summary, and the cost per run.

## Out of scope
- New eval cases (the worker and close cases are task 037's).
- Storing a score history in the repository.
- Changing any case's graders.

## Definition of done
- [x] the workflow has a `pull_request` trigger limited to the paths in step 1
- [ ] without the secret, the job ends successfully and says why in the summary (needs a run on GitHub)
- [x] the summary has one row per case with its score, on pass and on fail (tested in `test/eval-summary.test.js`)
- [ ] a case under the threshold fails the job (the eval CLI exits 1; needs a run on GitHub to see)
- [x] `evals/README.md` lists every case under `evals/` with one line on what it checks
- [x] no file outside `files:` is touched
- [x] commits follow the convention

## Scout requests

## Build record
Built in the planning chat, outside the loop: crew is not configured in its own
repository, so there was no worker and no gate. `npm run verify` passes (204
tests) and `claude plugin validate .` passes.

- `.github/workflows/evals.yml`: `pull_request` on prompt paths, concurrency,
  `RUNS`/`THRESHOLD` defaults of 1 and 0.8, skip with a notice when there is no
  key, summary step, artifact on every run.
- `scripts/eval-summary.js`: the summary table, from the result schema in
  Claude Code 2.1.337 (`cases[].aggregates.score|scoreWithout|delta`,
  `aggregates.casesPassed|casesTotal|overallScore`, `costUsd`, `partial`).
- `evals/README.md`: the cases, when they run, reading a run, adding a case.

Unproven until a pull request runs it on GitHub: the skip without a key, and
the summary on a real result.

## Review rounds

## Graph writes proposed
