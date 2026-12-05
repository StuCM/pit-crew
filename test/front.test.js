import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { frontData, frontHtml, run } from '../src/commands/front.js';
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

const NOW = new Date('2026-12-05T10:00:00Z');

const setup = () => {
  const root = sandbox();
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  writeFileSync(
    join(root, WORK_DIR, 'smm.json'),
    JSON.stringify({
      title: 'SMM labels',
      stage: 'build',
      brief: { decided: ['concepts became references'], exploring: ['a cache'] },
      decisions: [
        { id: 'd1', at: '2026-12-01', text: 'no converter', why: 'one caller' },
        { id: 'd2', at: '2026-12-03', text: 'keep <b>it</b>', why: "it's used", replaces: 'b1' },
      ],
      challenge: {
        points: [
          { q: 'Replace post_save?', answer: null },
          { q: 'Done?', answer: 'yes' },
        ],
      },
      raised: [{ q: 'Is the helper wrong too?', task: '025' }],
    }),
  );
  writeTask(root, '024-a.md', spec('024', 'done', 'smm'));
  writeTask(
    root,
    '025-b.md',
    spec('025', 'blocked', 'smm', 'blocked: needs a migration\nblocked-by: worker\n'),
  );
  mkdirSync(join(root, '.claude', 'crew'), { recursive: true });
  writeFileSync(
    join(root, PARKED_FILE),
    JSON.stringify([{ id: 'p1', at: '2026-12-02', text: 'retry banner', from: 'smm' }]),
  );
  const cfg = config(root);
  writeFileSync(
    join(root, cfg.log),
    `${JSON.stringify({ at: '2026-12-04T09:00:00Z', event: 'blocked', id: '025', slug: 'b' })}\nnot json\n${JSON.stringify({ at: '2026-01-01T00:00:00Z', event: 'old', id: '001' })}\n`,
  );
  return cfg;
};

test('the data carries each work in flight with what stands, what is open and its tasks', () => {
  const data = frontData(setup(), NOW);
  const smm = data.works.find((w) => w.slug === 'smm');
  assert.deepEqual(
    smm.decided.map((d) => d.ref),
    ['d1', 'd2'],
    'b1 was replaced, so it is not shown',
  );
  assert.equal(smm.replaced, 1);
  assert.deepEqual(smm.open, [
    { ref: 'c1', text: 'Replace post_save?' },
    { ref: 'r1', text: 'Is the helper wrong too?' },
  ]);
  assert.deepEqual(smm.exploring, ['a cache']);
  assert.equal(smm.parked[0].id, 'p1');
  assert.deepEqual(
    smm.tasks.map((t) => [t.id, t.status, t.why]),
    [
      ['024', 'done', null],
      ['025', 'blocked', 'worker: needs a migration'],
    ],
  );
  assert.ok(data.waiting.some((w) => w.kind === 'task' && w.id === '025'));
});

test('lately is the last two weeks of the log, decisions and parking, newest first', () => {
  const { recent } = frontData(setup(), NOW);
  assert.deepEqual(
    recent.map((r) => r.what),
    [
      'blocked: task 025 b',
      'decided in SMM labels: keep <b>it</b>',
      'parked p1: retry banner',
      'decided in SMM labels: no converter',
    ],
  );
});

test('the page escapes what it shows, and every action is a command to copy', () => {
  const html = frontHtml(frontData(setup(), NOW));
  assert.ok(html.includes('keep &lt;b&gt;it&lt;/b&gt;'));
  assert.ok(!html.includes('<b>it</b>'));
  assert.ok(html.includes('data-copy="crew park promote p1"'));
  assert.ok(html.includes('data-ref="c1"'));
  assert.ok(html.includes('crew digest smm'));
  const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  assert.doesNotThrow(() => new Function(script), 'the page script parses');
  const sq = new Function(`${/const sq=.*;/.exec(script)[0]} return sq;`)();
  assert.equal(sq("it's $x"), `'it'\\''s $x'`, 'answers are shell-quoted');
});

test('run writes the page, prints json, and needs a file for --html', () => {
  const cfg = setup();
  const file = join(cfg.root, 'front.html');
  const { log, error } = console;
  const out = [];
  console.log = (l) => out.push(String(l));
  console.error = (l) => out.push(String(l));
  try {
    assert.equal(run(cfg, ['--html', file]), 0);
    assert.ok(readFileSync(file, 'utf8').startsWith('<!doctype html>'));
    assert.equal(run(cfg, ['--html']), 2);
    out.length = 0;
    assert.equal(run(cfg, ['--json']), 0);
    assert.equal(JSON.parse(out.join('\n')).project, cfg.project);
  } finally {
    Object.assign(console, { log, error });
  }
});
