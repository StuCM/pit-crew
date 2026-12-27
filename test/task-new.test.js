import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fillTemplate, reserveId, run } from '../src/commands/task.js';
import { loadSchema, validate } from '../src/lib/schema.js';
import { frontmatter } from '../src/lib/task.js';
import { cardProblems } from '../src/lib/wall.js';
import { config, sandbox, writeTask } from './helpers.js';

const CLI = new URL('../src/cli.js', import.meta.url).pathname;

const quiet = (fn) => {
  const out = [];
  const { log, error } = console;
  console.log = console.error = (line) => out.push(String(line));
  try {
    return { code: fn(), out };
  } finally {
    Object.assign(console, { log, error });
  }
};

test('a new task takes the next id after every task and reservation, and fills the template', () => {
  const root = sandbox();
  writeTask(root, '007-old.md', '---\nid: 007\nslug: old\nstatus: done\nfiles:\n---\n');
  const cfg = config(root);
  const { code, out } = quiet(() =>
    run(cfg, [
      'new',
      'smm-labels',
      '--work',
      'smm',
      '--title',
      'SMM',
      'labels',
      'read',
      'references',
    ]),
  );
  assert.equal(code, 0);
  assert.equal(out[0], join('.claude', 'tasks', '008-smm-labels.md'));
  const text = readFileSync(join(root, out[0]), 'utf8');
  const meta = frontmatter(text);
  assert.equal(meta.id, '008');
  assert.equal(meta.slug, 'smm-labels');
  assert.equal(meta.branch, 'crew/008-smm-labels');
  assert.equal(meta.work, 'smm');
  assert.equal(meta.status, 'draft');
  assert.equal(meta.part, undefined, 'the part placeholder is removed');
  assert.match(text, /^# SMM labels read references$/m);
  assert.deepEqual(validate(loadSchema('task'), meta), []);
  assert.match(text, /^# SMM labels read references\n\n## Card\n/m, 'it opens with the card');
  assert.match(text, /^# Build notes\n\n## Goal\n/m);
  const problems = cardProblems({ text });
  assert.equal(problems.length, 5, 'each line of a new card is still to be written');
  for (const problem of problems) assert.match(problem, /placeholder/);

  quiet(() => run(cfg, ['new', 'next']));
  const second = frontmatter(readFileSync(join(root, '.claude/tasks/009-next.md'), 'utf8'));
  assert.equal(second.work, undefined, 'no --work, no work line');
});

test('an id once reserved is never handed out again, even if its file is deleted', () => {
  const root = sandbox();
  assert.equal(reserveId(root, '.claude/tasks'), '001');
  assert.equal(reserveId(root, '.claude/tasks'), '002');
  assert.deepEqual(readdirSync(join(root, '.claude/crew/ids')).toSorted(), ['001', '002']);
});

test('a bad slug is refused and reserves nothing', () => {
  const root = sandbox();
  const cfg = config(root);
  for (const args of [['new'], ['new', 'Bad Slug'], ['new', 'ok', '--work', 'No!']])
    assert.equal(quiet(() => run(cfg, args)).code, 1, args.join(' '));
  assert.deepEqual(readdirSync(join(root, '.claude/tasks')), []);
});

test('chats asking at once each get their own id', async () => {
  const root = sandbox();
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, '.claude', 'crew.config.json'), '{"project":"T","verify":"true"}');
  const once = (slug) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, 'task', 'new', slug], { cwd: root });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.on('close', () => resolve(out.trim()));
    });
  const made = await Promise.all(Array.from({ length: 8 }, (_, i) => once(`t${i}`)));
  const ids = made.map((p) => /(\d{3})-/.exec(p)?.[1]);
  assert.equal(new Set(ids).size, 8, made.join('\n'));
  assert.deepEqual(ids.toSorted(), ['001', '002', '003', '004', '005', '006', '007', '008']);
});

test('the template is filled without touching its body', () => {
  const t = 'id: NNN\nslug: x\nbranch: y\npart: <p>\nwork: <w>\nfiles:\n---\n# <Title>\n## Goal\n';
  assert.equal(
    fillTemplate(t, { id: '010', slug: 's', branch: 'crew/010-s', work: null, title: null }),
    'id: 010\nslug: s\nbranch: crew/010-s\nfiles:\n---\n# <Title>\n## Goal\n',
  );
});
