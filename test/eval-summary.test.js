import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarise } from '../scripts/eval-summary.js';

// The shape `claude plugin eval --json` writes, trimmed to the fields the summary reads.
const RESULT = {
  costUsd: 1.734,
  partial: false,
  suite: { threshold: 0.8 },
  cases: [
    {
      name: 'spec-asks-first',
      runsPerCase: 1,
      aggregates: { score: 1, passRate: 1, scoreWithout: 0.2, delta: 0.8 },
    },
    {
      name: 'scout-finds-prior-fix',
      runsPerCase: 1,
      aggregates: { score: 0.6, passRate: 0, scoreWithout: 0.4, delta: 0.2 },
    },
  ],
  aggregates: { casesTotal: 2, casesPassed: 1, overallScore: 0.8, overallPassRate: 0.5 },
};

test('one row per case, marked against the threshold', () => {
  const rows = summarise(RESULT)
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.startsWith('| case'));
  assert.deepEqual(rows, [
    '| spec-asks-first | 1 | 100% | 20% | +80 | ✓ |',
    '| scout-finds-prior-fix | 1 | 60% | 40% | +20 | ✗ |',
  ]);
});

test('the headline gives cases passed, the threshold, the score and the cost', () => {
  assert.match(summarise(RESULT), /1 of 2 cases at or above 80% · overall 80% · \$1\.73/);
});

test('without a baseline arm the without and delta columns are left out', () => {
  const plain = {
    ...RESULT,
    cases: [{ name: 'x', runsPerCase: 3, aggregates: { score: 0.9, passRate: 0.67 } }],
  };
  const out = summarise(plain);
  assert.match(out, /\| case \| runs \| score \|  \|/);
  assert.match(out, /\| x \| 3 \| 90% \| ✓ \|/);
});

test('a run stopped by the cost ceiling says so', () => {
  const out = summarise({ ...RESULT, partial: true, partialReason: 'cost_ceiling' });
  assert.match(out, /\*\*Partial run:\*\* cost_ceiling\./);
});

test('no result file says the run stopped before writing one', () => {
  assert.match(summarise(null), /No results: the run stopped before writing them\./);
});
