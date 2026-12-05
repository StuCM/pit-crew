// Turns `claude plugin eval --json` output into a Markdown table for a CI run's summary.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const pct = (n) => (typeof n === 'number' ? `${Math.round(n * 100)}%` : '–');
const signed = (n) => (typeof n === 'number' ? `${n >= 0 ? '+' : ''}${Math.round(n * 100)}` : '–');

/** The summary for one eval result; `null` when the run wrote no result. */
export const summarise = (result) => {
  if (!result) return '## Skill evals\n\nNo results: the run stopped before writing them.\n';

  const threshold = result.suite?.threshold ?? 1;
  const cases = result.cases ?? [];
  const totals = result.aggregates ?? {};
  const ablated = cases.some((c) => typeof c.aggregates?.scoreWithout === 'number');

  const head = ablated
    ? ['case', 'runs', 'score', 'without crew', 'delta', '']
    : ['case', 'runs', 'score', ''];
  const lines = [
    '## Skill evals',
    '',
    `${totals.casesPassed ?? 0} of ${totals.casesTotal ?? cases.length} cases at or above ${pct(threshold)}` +
      ` · overall ${pct(totals.overallScore)} · $${(result.costUsd ?? 0).toFixed(2)}`,
  ];
  if (result.partial)
    lines.push('', `**Partial run:** ${result.partialReason ?? 'stopped early'}.`);
  lines.push('', `| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`);

  for (const c of cases) {
    const a = c.aggregates ?? {};
    const mark = (a.score ?? 0) >= threshold ? '✓' : '✗';
    const row = ablated
      ? [c.name, c.runsPerCase, pct(a.score), pct(a.scoreWithout), signed(a.delta), mark]
      : [c.name, c.runsPerCase, pct(a.score), mark];
    lines.push(`| ${row.join(' | ')} |`);
  }
  return `${lines.join('\n')}\n`;
};

const read = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(summarise(read(process.argv[2] ?? 'evals/results/ci.json')));
}
