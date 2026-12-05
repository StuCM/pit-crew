import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { proposedSection, run } from '../src/commands/graph.js';
import { contextFile, decisionName, split, workEntries } from '../src/lib/graph-queue.js';
import { loadSchema, validate } from '../src/lib/schema.js';
import { WORK_DIR } from '../src/lib/wall.js';
import { config, sandbox, writeTask } from './helpers.js';

const WORK = () => ({
  slug: 'smm',
  title: 'SMM labels',
  summary: 'SMM notifications never fire after v8.',
  brief: {
    approved: '2026-12-01',
    rejected: [
      { option: 'wrap post_save with a converter', why: 'keeps the old shape' },
      { option: 'none considered', why: '-' },
    ],
    decided: ['concepts became references', { text: 'use the helper', why: '#855 did' }],
  },
  decisions: [
    { id: 'd1', at: '2026-12-02', text: 'convert in post_save', why: 'one caller' },
    { id: 'd2', at: '2026-12-03', text: 'no conversion', why: 'more callers', replaces: 'd1' },
  ],
});

test('a work gives the graph its Task, its reasoned decisions with supersedes, and its rejected roads', () => {
  const { ready, held } = split(workEntries(WORK(), 'coral'));
  assert.deepEqual(
    ready.map((e) => `${e.model}: ${e.name}`),
    [
      'Task: SMM labels',
      'Decision: SMM labels: use the helper',
      'Decision: SMM labels: convert in post_save',
      'Decision: SMM labels: no conversion',
      'Pattern: Ruled out: wrap post_save with a converter',
    ],
  );
  const d2 = ready.find((e) => e.name.endsWith('no conversion'));
  assert.deepEqual(d2.links, [
    ['affects', 'Task/SMM labels'],
    ['supersedes', 'Decision/SMM labels: convert in post_save'],
  ]);
  assert.equal(d2.props.sourceDocument, '.claude/crew/work/smm.json#d2');
  assert.equal(ready[1].props.date, '2026-12-01', "a brief line is dated by the brief's approval");
  assert.deepEqual(
    held.map((h) => h.ref),
    ['b1'],
    'the graph refuses a decision without its reason',
  );
});

test('a line already replaced, or already queued, is not offered again', () => {
  const work = WORK();
  work.decisions.push({ id: 'd3', at: '2026-12-04', text: 'x', why: 'y', replaces: 'b1' });
  work.decisions[0].graph = 'f.md';
  work.brief.decided[1] = { ...work.brief.decided[1], graph: 'f.md' };
  const { ready, held } = split(workEntries(work, 'coral'));
  assert.deepEqual(held, []);
  assert.ok(!ready.some((e) => e.name.endsWith('convert in post_save')));
  assert.ok(!ready.some((e) => e.name.endsWith('use the helper')));
  const none = {
    slug: 's',
    title: 'S',
    decisions: [{ id: 'd1', text: 't', why: 'w', graph: 'f' }],
  };
  assert.deepEqual(workEntries(none, 'p'), [], 'nothing new: no file at all');
});

test('names stay within the seven words the graph asks for', () => {
  assert.equal(
    decisionName('A very long work title indeed', 'drop the converter for every single caller'),
    'A very long: drop the converter for',
  );
});

test("the file is in the graph's context format: a head line per entry, lower-case keys", () => {
  const text = contextFile(split(workEntries(WORK(), 'coral')).ready, {
    now: new Date('2026-12-05T20:31:00Z'),
    summary: 'crew: SMM labels',
  });
  assert.match(
    text,
    /^---\ncreated: 2026-12-05T20:31\ndistilled: false\nsummary: "crew: SMM labels"\n---\n\n## Key Points\n\n/,
  );
  assert.match(
    text,
    /^- \[20:31\] Decision: SMM labels: no conversion\n {2}description: no conversion\n {2}rationale: more callers\n {2}date: 2026-12-03\n {2}sourceDocument: \S+#d2\n {2}affects: Task\/SMM labels\n {2}supersedes: Decision\/SMM labels: convert in post_save$/m,
  );
  for (const line of text.split('\n').filter((l) => l.startsWith('  ')))
    assert.match(line, /^ {2}[a-z][A-Za-z]*: \S/, line);
});

test('propose --write queues once, marks what went, and keeps the work file valid', () => {
  const root = sandbox();
  const ctx = mkdtempSync(join(tmpdir(), 'crew-ctx-'));
  process.env.CLAUDE_CONTEXT_DIR = ctx;
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  const { slug, ...stored } = WORK();
  writeFileSync(join(root, WORK_DIR, `${slug}.json`), JSON.stringify(stored));
  writeTask(
    root,
    '024-a.md',
    '---\nid: 024\nslug: a\nstatus: done\nwork: smm\nfiles:\n---\n# A\n\n## Graph writes proposed\n- a trap\n\n## Next\n',
  );
  const cfg = config(root, { project: 'coral' });
  const out = [];
  const { log } = console;
  console.log = (l) => out.push(String(l));
  try {
    assert.equal(run(cfg, ['propose', 'smm', '--write']), 0);
    run(cfg, ['propose', 'smm', '--write']);
  } finally {
    console.log = log;
    delete process.env.CLAUDE_CONTEXT_DIR;
  }
  const files = readdirSync(ctx);
  assert.equal(files.length, 1, 'the second propose found nothing new');
  assert.match(files[0], /^coral__\d{4}-\d{2}-\d{2}_\d{2}-\d{2}_crew-smm\.md$/);
  const work = JSON.parse(readFileSync(join(root, WORK_DIR, 'smm.json'), 'utf8'));
  assert.equal(work.decisions[1].graph, files[0]);
  assert.deepEqual(work.brief.decided[0], 'concepts became references', 'held back: unmarked');
  assert.equal(work.brief.rejected[0].graph, files[0]);
  assert.deepEqual(validate(loadSchema('work'), work), []);
  const said = out.join('\n');
  assert.match(said, /Held back: .*\n {2}b1\. concepts became references/);
  assert.match(said, /Task 024 proposed \(yours to judge; not queued\):\n- a trap/);
  assert.match(said, /nothing new from smm/);
});

test("a task's proposed section is read up to the next heading", () => {
  assert.equal(
    proposedSection('# T\n## Graph writes proposed\n\n- one\n- two\n\n## Other\nx'),
    '- one\n- two',
  );
  assert.equal(proposedSection('# T\n## Graph writes proposed\n'), '');
  assert.equal(proposedSection('# T'), '');
});
