import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  currentDecisions,
  groupView,
  lastActive,
  ledBy,
  problems,
  run,
} from '../src/commands/work.js';
import { loadSchema, validate } from '../src/lib/schema.js';
import { frontmatter } from '../src/lib/task.js';
import { WORK_DIR } from '../src/lib/wall.js';
import { CARD, config, sandbox, writeTask } from './helpers.js';

const spec = (id, status, extra = '') => `---
id: ${id}
slug: t${id}
status: ${status}
work: smm
${extra}files:
  - src/a.py
---

# Task ${id}

${CARD}`;

const BRIEF = {
  shape: 'replace',
  target: [{ path: 'coral/functions/notify_smm.py', line: 45, name: 'post_save' }],
  direction: 'Rewrite post_save to read references directly.',
  rejected: [{ option: 'wrap post_save with a converter', why: 'leaves the concept shape alive' }],
  decided: ['concepts became references in the upgrade'],
  exploring: ['maybe the label lookup should move to a helper'],
};

const setup = (work) => {
  const root = sandbox();
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  writeFileSync(join(root, WORK_DIR, 'smm.json'), JSON.stringify({ title: 'SMM labels', ...work }));
  const paths = [
    writeTask(root, '024-a.md', spec('024', 'draft')),
    writeTask(root, '025-b.md', spec('025', 'draft')),
    writeTask(
      root,
      '026-c.md',
      spec('026', 'blocked', 'blocked: needs a migration\nblocked-by: worker\n'),
    ),
  ];
  return { root, cfg: config(root), paths };
};

const call = (cfg, args) => {
  const out = [];
  const err = [];
  const { log, error } = console;
  console.log = (line) => out.push(...String(line).split('\n'));
  console.error = (line) => err.push(line);
  try {
    return { code: run(cfg, args), out, err };
  } finally {
    Object.assign(console, { log, error });
  }
};

const statusOf = (path) => frontmatter(readFileSync(path, 'utf8')).status;

test('the card leads with the shape, the road not taken, and what was only explored', () => {
  const { cfg } = setup({ brief: BRIEF, order: ['026', '024'] });
  const { code, out } = call(cfg, ['smm']);
  assert.equal(code, 0);
  const text = out.join('\n');
  assert.match(text, /shape {6}replace {2}coral\/functions\/notify_smm\.py:45 post_save/);
  assert.match(text, /not {8}wrap post_save with a converter — leaves the concept shape alive/);
  assert.match(text, /exploring {2}maybe the label lookup .* \(said, not decided\)/);
  assert.match(text, /challenge {2}not run/);
  assert.match(text, /026 {2}blocked .* — worker: needs a migration/);
  const ids = out.filter((l) => /^ {2}\d{3} /.test(l)).map((l) => l.trim().slice(0, 3));
  assert.deepEqual(ids, ['026', '024', '025'], 'order: first, then by id');
});

test('approval refuses an unanswered challenge, and a brief without a rejected road', () => {
  assert.deepEqual(
    problems({ brief: { ...BRIEF, rejected: [] }, challenge: { verdict: 'HOLDS' } }),
    ['brief.rejected: name the alternative not taken, and why — or "none considered"'],
  );
  const { cfg, paths } = setup({
    brief: BRIEF,
    challenge: { verdict: 'QUESTION', points: [{ q: 'Why keep the old signature?' }] },
  });
  const { code, err } = call(cfg, ['smm', 'approve']);
  assert.equal(code, 1);
  assert.match(err.join('\n'), /challenge point 1 has no answer/);
  assert.equal(statusOf(paths[0]), 'draft');
});

test('a skipped challenge does not approve a work, and an old one still reads', () => {
  const skipped = { brief: BRIEF, challenge: { skipped: 'one-line fix' } };
  const { cfg, paths } = setup(skipped);
  const { code, err } = call(cfg, ['smm', 'approve']);
  assert.equal(code, 1);
  assert.match(err.join('\n'), /no challenge: run crew-challenger$/);
  assert.equal(statusOf(paths[0]), 'draft');

  const old = setup({ ...skipped, brief: { ...BRIEF, approved: '2026-12-01' } });
  const { code: read, out } = call(old.cfg, ['smm']);
  assert.equal(read, 0);
  assert.match(out.join('\n'), /challenge {2}skipped — one-line fix/);
  assert.deepEqual(validate(loadSchema('work'), { title: 'SMM', ...skipped }), []);
});

test('approval covers every draft task in the group, and leaves the rest alone', () => {
  const { root, cfg, paths } = setup({
    brief: BRIEF,
    challenge: {
      verdict: 'QUESTION',
      points: [{ q: 'Why keep the old signature?', answer: 'drop it' }],
    },
  });
  const { code } = call(cfg, ['smm', 'approve']);
  assert.equal(code, 0);
  assert.deepEqual(paths.map(statusOf), ['approved', 'approved', 'blocked']);
  const stored = JSON.parse(readFileSync(join(root, WORK_DIR, 'smm.json'), 'utf8'));
  assert.match(stored.brief.approved, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(stored.stage, 'build');
  assert.equal(stored.slug, undefined);
  const log = readFileSync(join(root, cfg.log), 'utf8');
  assert.equal(log.match(/"event":"spec"/g).length, 2);
});

test('a question raised during the build shows on the card with what it holds, until answered', () => {
  const raised = [
    {
      task: '024',
      from: 'reviewer',
      q: 'Replace post_save?',
      evidence: 'notify_planning.py:5',
      affects: ['025'],
      answer: null,
    },
  ];
  const { cfg, root } = setup({ brief: BRIEF, raised });
  const text = call(cfg, ['smm']).out.join('\n');
  assert.match(text, /raised {5}r1\. Replace post_save\? {3}\(reviewer on 024\)/);
  assert.match(text, /holds 025/);
  assert.match(text, /→ unanswered/);

  assert.equal(call(cfg, ['smm', 'answer', 'r1', 'yes,', 'replace', 'it']).code, 0);
  const stored = JSON.parse(readFileSync(join(root, WORK_DIR, 'smm.json'), 'utf8'));
  assert.equal(stored.raised[0].answer, 'yes, replace it');
  assert.equal(call(cfg, ['smm', 'answer', 'r2', 'x']).code, 1);
});

test('order puts the named tasks first and keeps the rest after them', () => {
  const { cfg, root } = setup({ brief: BRIEF });
  assert.equal(call(cfg, ['smm', 'order', '026,025']).code, 0);
  const stored = JSON.parse(readFileSync(join(root, WORK_DIR, 'smm.json'), 'utf8'));
  assert.deepEqual(stored.order, ['026', '025', '024']);
  assert.equal(call(cfg, ['smm', 'order', '099']).code, 1);
});

test('a pilot must be one of the group and not finished, and none clears it', () => {
  const { cfg, root } = setup({ brief: BRIEF });
  const read = () => JSON.parse(readFileSync(join(root, WORK_DIR, 'smm.json'), 'utf8'));
  assert.equal(call(cfg, ['smm', 'pilot', '025']).code, 0);
  assert.equal(read().pilot, '025');
  assert.match(call(cfg, ['smm']).out.join('\n'), /025 {2}draft .* ★ pilot/);
  assert.equal(call(cfg, ['smm', 'pilot', '099']).code, 1);
  assert.equal(call(cfg, ['smm', 'pilot', 'none']).code, 0);
  assert.equal(read().pilot, undefined);
});

test('the group view carries what the pit wall needs, and why it cannot be approved yet', () => {
  const view = groupView({
    slug: 'smm',
    title: 'SMM',
    summary: 'Why',
    brief: { ...BRIEF, target: ['a.js'], rejected: ['x'], decided: ['d'], exploring: ['e'] },
    pilot: 24,
    raised: [{ task: '024', q: 'Replace?', answer: null }],
  });
  assert.equal(view.shape, 'replace');
  assert.equal(view.pilot, '24');
  assert.equal(view.raised[0].ref, 'r1');
  assert.equal(view.summary, 'Why');
  assert.deepEqual(view.target, ['a.js']);
  assert.deepEqual(view.rejected, ['x']);
  assert.deepEqual(view.decided, ['d']);
  assert.deepEqual(view.exploring, ['e']);
  assert.equal(view.challenge, null);
  assert.deepEqual(view.problems, ['no challenge: run crew-challenger']);
});

test('decide appends a dated decision with its reason, and the card shows it', () => {
  const { root, cfg } = setup({ brief: BRIEF });
  assert.equal(
    call(cfg, ['smm', 'decide', 'drop', 'the', 'converter', '--why', 'one', 'caller']).code,
    0,
  );
  assert.equal(call(cfg, ['smm', 'decide', 'keep', 'the', 'old', 'ids']).code, 0);
  const stored = JSON.parse(readFileSync(join(root, WORK_DIR, 'smm.json'), 'utf8'));
  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual(stored.decisions, [
    { id: 'd1', at: today, text: 'drop the converter', why: 'one caller' },
    { id: 'd2', at: today, text: 'keep the old ids' },
  ]);
  assert.equal(stored.touched, today, 'every save records the date in the file');
  assert.match(
    call(cfg, ['smm']).out.join('\n'),
    /decided {4}d1\. \S+ {2}drop the converter — one caller/,
  );
});

test('decide with no text is a usage error and writes nothing', () => {
  const { root, cfg } = setup({ brief: BRIEF });
  assert.equal(call(cfg, ['smm', 'decide', '--why', 'x']).code, 2);
  const stored = JSON.parse(readFileSync(join(root, WORK_DIR, 'smm.json'), 'utf8'));
  assert.equal(stored.decisions, undefined);
});

test('a decision can replace an earlier one, or a line of the brief, and the card keeps both', () => {
  const { root, cfg } = setup({ brief: BRIEF });
  call(cfg, ['smm', 'decide', 'use', 'a', 'converter']);
  assert.equal(call(cfg, ['smm', 'decide', 'no', 'converter', '--replaces', 'd1']).code, 0);
  assert.equal(call(cfg, ['smm', 'decide', 'concepts', 'stay', '--replaces', 'b1']).code, 0);
  const work = JSON.parse(readFileSync(join(root, WORK_DIR, 'smm.json'), 'utf8'));
  const current = currentDecisions(work);
  assert.deepEqual(current.brief, []);
  assert.deepEqual(
    current.decisions.map((d) => d.text),
    ['no converter', 'concepts stay'],
  );
  assert.equal(current.replaced, 2);
  const text = call(cfg, ['smm']).out.join('\n');
  assert.match(text, /b1\. concepts became references in the upgrade {3}\(replaced by d3\)/);
  assert.match(text, /d1\. \S+ {2}use a converter {3}\(replaced by d2\)/);
  assert.match(text, /d2\. \S+ {2}no converter {3}\(replaces d1\)/);
});

test('replacing a decision that does not exist is refused, and nothing is written', () => {
  const { root, cfg } = setup({ brief: BRIEF });
  assert.equal(call(cfg, ['smm', 'decide', 'x', '--replaces', 'd9']).code, 1);
  assert.equal(call(cfg, ['smm', 'decide', 'x', '--replaces']).code, 2);
  const work = JSON.parse(readFileSync(join(root, WORK_DIR, 'smm.json'), 'utf8'));
  assert.equal(work.decisions, undefined);
});

test('a work is as recent as the latest date it records, not its file time', () => {
  assert.equal(
    lastActive({ touched: '2025-01-02', decisions: [{ at: '2025-03-04' }], updated: Date.now() }),
    '2025-03-04',
  );
  assert.equal(lastActive({ updated: Date.parse('2024-05-06T10:00:00Z') }), '2024-05-06');
});

const quiet = (fn) => {
  const { log, error } = console;
  console.log = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { log, error });
  }
};

test('a work has one lead chat, a chat leads one work, and --force takes over', () => {
  const root = sandbox();
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  for (const slug of ['a', 'b'])
    writeFileSync(join(root, WORK_DIR, `${slug}.json`), JSON.stringify({ title: slug }));
  const cfg = config(root);
  assert.equal(
    quiet(() => run(cfg, ['a', 'lead', 'L1'])),
    0,
  );
  assert.equal(ledBy(cfg, 'L1').slug, 'a');
  assert.equal(
    quiet(() => run(cfg, ['a', 'lead', 'L2'])),
    1,
    'already led',
  );
  assert.equal(
    quiet(() => run(cfg, ['b', 'lead', 'L1'])),
    1,
    'one work per chat',
  );
  assert.equal(
    quiet(() => run(cfg, ['a', 'lead', 'L2', '--force'])),
    0,
  );
  assert.equal(ledBy(cfg, 'L1'), null);
  assert.equal(
    quiet(() => run(cfg, ['a', 'lead', 'release'])),
    0,
  );
  assert.equal(ledBy(cfg, 'L2'), null);
  const saved = JSON.parse(readFileSync(join(root, WORK_DIR, 'a.json'), 'utf8'));
  assert.equal(saved.lead, undefined);
});

test('write creates and replaces the work file, and refuses bad input without writing', () => {
  const { root, cfg } = setup({});
  const file = join(root, WORK_DIR, 'fresh.json');
  const write = (slug, text) => {
    const out = [];
    const err = [];
    const { log, error } = console;
    console.log = (line) => out.push(line);
    console.error = (line) => err.push(line);
    try {
      return { code: run(cfg, [slug, 'write'], text), out, err };
    } finally {
      Object.assign(console, { log, error });
    }
  };

  assert.equal(write('fresh', JSON.stringify({ title: 'First' })).code, 0);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).title, 'First');
  assert.equal(write('fresh', JSON.stringify({ title: 'Second' })).code, 0);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).title, 'Second');

  assert.match(write('../escape', JSON.stringify({ title: 'X' })).err[0], /not a work slug/);
  assert.match(write('fresh', '{nope').err[0], /not JSON/);
  assert.equal(write('fresh', JSON.stringify({ title: 7 })).code, 1);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).title, 'Second');
});

test("a work's card still shows its tasks once they are filed", () => {
  const { root, cfg, paths } = setup({ order: ['024', '025', '026'] });
  mkdirSync(join(root, '.claude', 'tasks', 'done'));
  writeFileSync(join(root, '.claude', 'tasks', 'done', '024-a.md'), spec('024', 'done'));
  rmSync(paths[0]);
  const { out } = call(cfg, ['smm']);
  const at = (text) => out.findIndex((l) => l.includes(text));
  assert.ok(at('024  done') > 0, out.join('\n'));
  assert.ok(at('024  done') < at('025  draft'));
});

test('one draft without a card refuses the whole group, and no file changes', () => {
  const { root, cfg, paths } = setup({ brief: BRIEF, challenge: { verdict: 'HOLDS' } });
  writeFileSync(paths[1], readFileSync(paths[1], 'utf8').replace(CARD, ''));
  const files = [...paths, join(root, WORK_DIR, 'smm.json')];
  const read = () => files.map((f) => readFileSync(f, 'utf8'));
  const before = read();
  const { code, err } = call(cfg, ['smm', 'approve']);
  assert.equal(code, 1);
  assert.match(err.join('\n'), /task 025: it has no `## Card`.*crew task 025 write/);
  assert.deepEqual(read(), before);
});

test("the group's view shows each draft's card, and one line for the rest", () => {
  const { cfg } = setup({ brief: BRIEF });
  const { out } = call(cfg, ['smm']);
  const line = '      **What changes:** holding OK opens a menu.';
  assert.equal(out.filter((l) => l === line).length, 2, 'two drafts, none for the blocked task');
  assert.equal(out[out.findIndex((l) => l.startsWith('  024 ')) + 2], line);
});
