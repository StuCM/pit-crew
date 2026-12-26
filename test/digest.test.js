import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { digestData, digestText, fit, MAX_LINES, run } from '../src/commands/digest.js';
import { PARKED_FILE } from '../src/commands/park.js';
import { WORK_DIR } from '../src/lib/wall.js';
import { config, sandbox, writeTask } from './helpers.js';

const spec = (id, status, work, extra = '') => `---
id: ${id}
slug: t${id}
status: ${status}
${work ? `work: ${work}\n` : ''}${extra}files:
  - src/a.py
---

# Task ${id}
`;

const writeWork = (root, slug, work) => {
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  writeFileSync(join(root, WORK_DIR, `${slug}.json`), JSON.stringify(work));
};

const call = (cfg, args) => {
  const out = [];
  const { log, error } = console;
  console.log = (line) => out.push(...String(line).split('\n'));
  console.error = (line) => out.push(line);
  try {
    return { code: run(cfg, args), out };
  } finally {
    Object.assign(console, { log, error });
  }
};

const setup = () => {
  const root = sandbox();
  writeWork(root, 'smm', {
    title: 'SMM labels',
    stage: 'build',
    brief: { decided: ['concepts became references'] },
    decisions: [{ at: '2026-12-01', text: 'no converter', why: 'one caller' }],
    challenge: { points: [{ q: 'Replace post_save?', answer: null }] },
    raised: [{ q: 'Is the helper wrong too?', task: '025', affects: ['026'] }],
  });
  writeTask(root, '024-a.md', spec('024', 'done', 'smm'));
  writeTask(
    root,
    '025-b.md',
    spec('025', 'blocked', 'smm', 'blocked: needs a migration\nblocked-by: worker\n'),
  );
  writeTask(root, '026-c.md', spec('026', 'draft', 'smm'));
  writeTask(root, '030-d.md', spec('030', 'building', null));
  mkdirSync(join(root, '.claude', 'crew'), { recursive: true });
  writeFileSync(
    join(root, PARKED_FILE),
    JSON.stringify([{ id: 'p1', at: '2026-12-02', text: 'retry banner', from: 'smm' }]),
  );
  return config(root);
};

test('waiting on you lists the blocked task, the open challenge, the raised question and the drafts', () => {
  const text = digestText(digestData(setup()));
  assert.match(text, /⚑ 025 Task 025 — worker: needs a migration/);
  assert.match(text, /⚑ SMM labels c1: Replace post_save\?/);
  assert.match(text, /⚑ SMM labels r1: Is the helper wrong too\?/);
  assert.match(text, /⚑ SMM labels: 1 draft task\(s\) not yet approved/);
});

test('in flight, decided and parked come from the files', () => {
  const text = digestText(digestData(setup()));
  assert.match(text, /SMM labels \[smm\] — build: 0 running, 1 waiting, 1 draft, 1 done/);
  assert.match(text, /030 Task 030 — building \(no work\)/);
  assert.match(text, /concepts became references {3}\(from the brief\)/);
  assert.match(text, /2026-12-01 {2}no converter — one caller/);
  assert.match(text, /p1 {2}retry banner {3}\(from smm\)/);
});

test('a work whose tasks are all done drops out of the digest', () => {
  const root = sandbox();
  writeWork(root, 'old', { title: 'Old', stage: 'build' });
  writeTask(root, '001-a.md', spec('001', 'done', 'old'));
  const data = digestData(config(root));
  assert.deepEqual(data.works, []);
  assert.equal(data.active, null);
});

test('a project years deep stays under 60 lines, each section capped with what it left out', () => {
  const root = sandbox();
  const decisions = Array.from({ length: 50 }, (_, i) => ({ at: '2026-12-01', text: `d${i}` }));
  for (let i = 0; i < 20; i++) {
    const slug = `w${String(i).padStart(2, '0')}`;
    writeWork(root, slug, {
      title: slug,
      stage: 'build',
      brief: { decided: Array.from({ length: 10 }, (_, j) => `b${j}`) },
      decisions,
      challenge: { points: [{ q: `q for ${slug}` }] },
    });
  }
  const text = digestText(digestData(config(root)));
  const lines = text.split('\n');
  assert.ok(lines.length <= MAX_LINES, `${lines.length} lines`);
  assert.match(text, /… 5 more: crew board, or crew digest <slug>/);
  assert.match(text, /… 10 more: crew work/);
  assert.match(text, /b2 {3}\(from the brief\)\n {2}… 7 more: crew digest w\d\d/);
  assert.match(text, /… 45 earlier: crew digest w\d\d\n {2}2026-12-01 {2}d45/);
});

test('work untouched past recentDays folds into one line, but what it waits on still shows', () => {
  const root = sandbox();
  writeWork(root, 'new', { title: 'New', stage: 'build', touched: '2026-12-01' });
  writeWork(root, 'old', {
    title: 'Old',
    stage: 'spec',
    touched: '2024-02-03',
    challenge: { points: [{ q: 'Still wanted?' }] },
  });
  writeWork(root, 'older', { title: 'Older', stage: 'spec', touched: '2023-01-01' });
  writeTask(root, '040-a.md', spec('040', 'draft', 'old'));
  const data = digestData(config(root), new Date('2026-12-05'));
  assert.deepEqual(
    data.works.map((w) => w.slug),
    ['new'],
  );
  assert.equal(data.active.slug, 'new');
  const text = digestText(data);
  assert.match(
    text,
    /2 quieter piece\(s\) of work, untouched for over 30 days \(the oldest since 2023-01-01\): crew work/,
  );
  assert.match(text, /⚑ Old c1: Still wanted\?/);
  assert.doesNotMatch(text, /draft task\(s\) not yet approved/);
});

test('replaced decisions leave the digest; the work view says how many it hid', () => {
  const root = sandbox();
  writeWork(root, 'smm', {
    title: 'SMM',
    stage: 'build',
    brief: { decided: ['wrap it'] },
    decisions: [
      { id: 'd1', at: '2026-12-01', text: 'use a converter' },
      { id: 'd2', at: '2026-12-02', text: 'replace post_save', replaces: 'b1' },
      { id: 'd3', at: '2026-12-03', text: 'no converter', replaces: 'd1' },
    ],
  });
  const cfg = config(root);
  const text = digestText(digestData(cfg));
  assert.doesNotMatch(text, /wrap it|use a converter/);
  assert.match(text, /replace post_save/);
  const { out } = call(cfg, ['smm']);
  assert.match(out.join('\n'), /\(2 replaced, hidden: crew work smm has the history\)/);
});

test('fit keeps whole sections while they fit, and names each one it cut', () => {
  const out = fit(
    [
      ['a', ['1', '2']],
      ['b', ['3', '4', '5']],
      ['c', ['6']],
    ],
    4,
  );
  assert.deepEqual(out, [
    '1',
    '2',
    '3',
    '  (cut: 2 line(s) of b, 1 line(s) of c — run crew digest <slug>)',
  ]);
});

test('digest <slug> shows one work in full, and an unknown slug is an error', () => {
  const cfg = setup();
  const { code, out } = call(cfg, ['smm']);
  assert.equal(code, 0);
  const text = out.join('\n');
  assert.match(text, /^SMM labels \[smm\] — build/);
  assert.match(text, /025 {2}blocked {3}Task 025 — worker: needs a migration/);
  assert.match(text, /Parked from here\n {2}p1 {2}retry banner/);
  assert.equal(call(cfg, ['nope']).code, 1);
});

test('--json gives the same data the text is made from', () => {
  const { out } = call(setup(), ['--json']);
  const data = JSON.parse(out.join('\n'));
  assert.equal(data.active.slug, 'smm');
  assert.equal(data.parked.count, 1);
  assert.deepEqual(
    data.waiting.map((w) => w.kind),
    ['task', 'challenge', 'question', 'drafts'],
  );
});

test('a ready task waits on the person, is counted there, and keeps its work open', () => {
  const root = sandbox();
  writeWork(root, 'w', { title: 'W', stage: 'build', touched: new Date().toISOString() });
  writeTask(root, '001-a.md', spec('001', 'ready', 'w'));
  writeTask(root, '002-b.md', spec('002', 'done', 'w'));
  const data = digestData(config(root));
  assert.deepEqual(
    data.waiting.map((w) => [w.id, w.why]),
    [['001', 'passed; waiting to be merged']],
  );
  assert.deepEqual(data.works[0].counts, { draft: 0, running: 0, waiting: 1, done: 1 });
});
