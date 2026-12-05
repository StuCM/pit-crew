import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ask, crewAnswer, findWork, graphAnswer } from '../src/commands/ask.js';
import { PARKED_FILE } from '../src/commands/park.js';
import { WORK_DIR } from '../src/lib/wall.js';
import { config, sandbox, writeTask } from './helpers.js';

const spec = (id, status, work) => `---
id: ${id}
slug: t${id}
status: ${status}
work: ${work}
files:
  - src/a.py
---

# Task ${id}
`;

const setup = () => {
  const root = sandbox();
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  for (const [slug, title] of [
    ['smm', 'SMM labels'],
    ['login', 'Login retries'],
  ])
    writeFileSync(
      join(root, WORK_DIR, `${slug}.json`),
      JSON.stringify({
        title,
        stage: 'build',
        decisions: [{ id: 'd1', at: today, text: `${slug} call`, why: 'x' }],
      }),
    );
  writeTask(root, '025-b.md', spec('025', 'blocked', 'smm'));
  writeTask(root, '026-c.md', spec('026', 'building', 'login'));
  mkdirSync(join(root, '.claude', 'crew'), { recursive: true });
  writeFileSync(
    join(root, PARKED_FILE),
    JSON.stringify([{ id: 'p1', at: today, text: 'retry banner', from: 'smm' }]),
  );
  return config(root);
};

const PLANNED = `── grounding ──
  coverage: 100%
── understood ──
  Find Decisions that affect Project 'smm'.
── sparql ──
SELECT ...
── answer ──
- no converter
- keep labels`;

const FALLBACK = `── grounding ──
── understood ──
  Find Decisions mentioning 'quartz'.
── sparql ──
SELECT ...
── answer ──
(fallback: composed query returned no rows — entry-point search)
No matches.`;

test('the common questions are answered from crew, saying how they were read', () => {
  const cfg = setup();
  assert.match(crewAnswer(cfg, 'what needs me?').text, /025/);
  assert.match(crewAnswer(cfg, "what's running").text, /Login retries \[login\].*1 running/);
  assert.match(crewAnswer(cfg, 'anything parked?').text, /p1 retry banner \(from smm\)/);
  const where = crewAnswer(cfg, 'where were we with the login retries?');
  assert.equal(where.understood, 'where Login retries [login] stands');
  assert.equal(crewAnswer(cfg, 'why does the parser drop tabs?'), null);
});

test('a work is found by slug or title words, and a tie is not a guess', () => {
  const works = [
    { slug: 'smm', title: 'SMM labels' },
    { slug: 'login', title: 'Login labels' },
  ];
  assert.equal(findWork(works, 'smm').slug, 'smm');
  assert.equal(findWork(works, 'the login work').slug, 'login');
  assert.equal(findWork(works, 'labels'), null);
  assert.equal(findWork(works, 'the'), null);
});

test("the graph's answer counts only when it composed a plan that found rows", () => {
  assert.deepEqual(
    graphAnswer('q', () => PLANNED),
    {
      understood: "Find Decisions that affect Project 'smm'.",
      text: '- no converter\n- keep labels',
    },
  );
  const fell = graphAnswer('q', () => FALLBACK);
  assert.equal(fell.refused, true);
  assert.equal(
    graphAnswer('q', () => '── grounding ──\n(fallback: refused — search)\nx').refused,
    true,
  );
  assert.equal(
    graphAnswer('q', () => '── grounding ──\n(direct match)\nDecision: d').text,
    'Decision: d',
  );
  assert.equal(
    graphAnswer('q', () => {
      throw new Error('not installed');
    }),
    null,
  );
});

test('ask says where the answer came from, and hands the rest to the agent with the evidence', async () => {
  const cfg = setup();
  assert.equal((await ask(cfg, 'what needs me', { graph: () => null })).from, 'crew');
  const graphed = await ask(cfg, 'which decisions affect smm', {
    graph: () => graphAnswer('q', () => PLANNED),
  });
  assert.equal(graphed.from, 'graph');

  assert.equal((await ask(cfg, 'why tabs?', { agent: false, graph: () => null })).from, 'none');

  const seen = join(cfg.root, 'seen.txt');
  const bin = join(cfg.root, 'fake-claude');
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(seen)}, process.argv.slice(2).join(' ') + '\\n---\\n' + fs.readFileSync(0, 'utf8'));
console.log(JSON.stringify({ result: 'Because of d1.', session_id: 's' }));
`,
    { mode: 0o755 },
  );
  const answered = await ask(cfg, 'why tabs?', {
    bin,
    graph: () => graphAnswer('q', () => FALLBACK),
  });
  assert.deepEqual(answered, { from: 'agent', text: 'Because of d1.' });
  const [args, message] = readFileSync(seen, 'utf8').split('\n---\n');
  assert.match(args, /--agent crew-answerer/);
  assert.match(args, /--disallowedTools Edit Write NotebookEdit/);
  assert.match(message, /Question: why tabs\?/);
  assert.match(message, /read as: Find Decisions mentioning 'quartz'/);
});
