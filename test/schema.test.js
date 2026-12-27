import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { memoryProblems } from '../src/commands/doctor.js';
import { PARKED_FILE, run as park } from '../src/commands/park.js';
import { run as taskCommand } from '../src/commands/task.js';
import { briefDecided, groupView, run as work } from '../src/commands/work.js';
import { loadSchema, validate } from '../src/lib/schema.js';
import { readTasks } from '../src/lib/task.js';
import { WORK_DIR } from '../src/lib/wall.js';
import { config, sandbox, writeTask } from './helpers.js';

const quiet = (fn) => {
  const { log, error } = console;
  console.log = console.error = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { log, error });
  }
};

const spec = (id, status = 'draft') => `---
id: ${id}
slug: t${id}
status: ${status}
work: smm
files:
  - src/a.py
---

# Task ${id}
`;

test('every schema in schema/ is named for its file', () => {
  for (const name of readdirSync(new URL('../schema/', import.meta.url))) {
    const schema = loadSchema(name.replace('.schema.json', ''));
    assert.ok(schema.$id.endsWith(`/schema/${name}`), name);
  }
});

test('the validator names the field that is wrong, and passes what fits', () => {
  const schema = {
    type: 'object',
    required: ['id'],
    additionalProperties: false,
    properties: {
      id: { type: 'string', pattern: '^d\\d+$' },
      at: { $ref: '#/definitions/date' },
      tags: { type: 'array', items: { type: 'string' } },
      shape: { enum: ['a', 'b'] },
      either: { anyOf: [{ type: 'string' }, { type: 'object', required: ['text'] }] },
    },
    definitions: { date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } },
  };
  assert.deepEqual(
    validate(schema, { id: 'd1', at: '2026-01-02', tags: ['x'], either: { text: 'y' } }),
    [],
  );
  assert.deepEqual(validate(schema, { id: 'x', at: 'today', tags: [1], shape: 'c', extra: 1 }), [
    'id: "x" does not match ^d\\d+$',
    'at: "today" does not match ^\\d{4}-\\d{2}-\\d{2}$',
    'tags[0]: expected string, found integer',
    'shape: "c" is not one of a, b',
    'extra: not a known field',
  ]);
  assert.deepEqual(validate(schema, { either: {} }), ['id: missing', 'either.text: missing']);
});

test('every file crew writes fits its schema', () => {
  const root = sandbox();
  const cfg = config(root);
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  writeFileSync(
    join(root, WORK_DIR, 'smm.json'),
    JSON.stringify({
      title: 'SMM',
      stage: 'spec',
      brief: {
        shape: 'replace',
        target: [{ path: 'a.py', line: 4, name: 'f' }],
        direction: 'Rewrite f.',
        rejected: [{ option: 'wrap f', why: 'keeps the old shape' }],
        decided: [{ text: 'concepts are references', why: 'the v8 upgrade' }, 'old form'],
        exploring: ['a helper'],
      },
      challenge: { verdict: 'QUESTION', points: [{ q: 'Why?', evidence: 'a.py:4', answer: null }] },
    }),
  );
  writeTask(root, '024-a.md', spec('024'));
  writeTask(root, '025-b.md', spec('025', 'building'));
  quiet(() => {
    work(cfg, ['smm', 'answer', 'c1', 'because']);
    work(cfg, ['smm', 'decide', 'drop', 'it', '--why', 'one caller', '--replaces', 'b2']);
    work(cfg, ['smm', 'order', '024,025']);
    work(cfg, ['smm', 'pilot', '024']);
    work(cfg, ['smm', 'approve']);
    taskCommand(cfg, ['025', 'question', 'Replace it?']);
    park(cfg, ['a', 'tangent', '--from', 'smm']);
    park(cfg, ['another']);
  });
  const stored = JSON.parse(readFileSync(join(root, WORK_DIR, 'smm.json'), 'utf8'));
  assert.equal(stored.raised.length, 1, 'the question reached the work file');
  assert.equal(stored.decisions.length, 1);
  assert.deepEqual(validate(loadSchema('work'), stored), []);
  assert.deepEqual(
    validate(loadSchema('parked'), JSON.parse(readFileSync(join(root, PARKED_FILE), 'utf8'))),
    [],
  );
  for (const t of readTasks(join(root, cfg.tasksDir)))
    assert.deepEqual(validate(loadSchema('task'), t.meta), [], t.file);
  assert.deepEqual(memoryProblems(root, cfg.tasksDir), []);
});

test('after: is one task id or a list of them', () => {
  const root = sandbox();
  const read = (after) => {
    writeTask(root, '024-a.md', spec('024').replace('files:', `${after}\nfiles:`));
    return validate(loadSchema('task'), readTasks(join(root, '.claude', 'tasks'))[0].meta);
  };
  assert.deepEqual(read('after: 023'), []);
  assert.deepEqual(read('after:\n  - 022\n  - 023'), []);
  assert.equal(read('after: 022, 023').length > 0, true);
  assert.equal(read('after:\n  - the first one').length > 0, true);
});

test('doctor names a misnamed field, a bad id and a broken file', () => {
  const root = sandbox();
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  writeFileSync(
    join(root, WORK_DIR, 'a.json'),
    JSON.stringify({ title: 'A', decision: [{ text: 'x' }] }),
  );
  writeFileSync(join(root, WORK_DIR, 'b.json'), '{ not json');
  writeFileSync(
    join(root, PARKED_FILE),
    JSON.stringify([{ id: '1', at: '2026-01-01', text: 'x' }]),
  );
  writeTask(root, '001-x.md', '---\nid: 001\nslug: x\nstatus: draft\nfile:\n  - a\n---\n');
  const found = memoryProblems(root, '.claude/tasks');
  assert.ok(found.includes('.claude/crew/work/a.json: decision: not a known field'), found);
  assert.ok(found.some((p) => p.startsWith('.claude/crew/work/b.json: not JSON')));
  assert.ok(found.includes('.claude/crew/parked.json: [0].id: "1" does not match ^p\\d+$'), found);
  assert.ok(found.includes('.claude/tasks/001-x.md: files: missing'), found);
  assert.ok(found.includes('.claude/tasks/001-x.md: file: not a known field'), found);
});

test('a brief decision is read with its reason, and a bare string still reads', () => {
  const w = { brief: { decided: ['old form', { text: 'new form', why: 'a reason' }] } };
  assert.deepEqual(briefDecided(w), [
    { ref: 'b1', text: 'old form' },
    { ref: 'b2', text: 'new form', why: 'a reason' },
  ]);
  assert.deepEqual(groupView({ slug: 's', ...w }).decided, ['old form', 'new form — a reason']);
});
