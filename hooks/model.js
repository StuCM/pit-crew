// The pure part of the pit wall: its palette, and the functions that turn
// crew's JSON into what the panes draw. No state and no `$`, so register.js
// keeps every value that changes, and this file can be read on its own.

// Neutrals sampled from the Desktop app (pane border, chrome); accents kept only where they carry meaning.
export const C = {
  window: '#F9F9F8',
  border: '#DDDDDD',
  card: '#FFFFFF',
  cardBorder: '#E8E8E6',
  well: '#F3F3F2',
  ink: '#1F1E1C',
  mut: '#6B6A66',
  faint: '#9B9A96',
  clay: '#C6613F',
  amb: '#9A6224',
  vio: '#735DA3',
  blue: '#3E6FA8',
  green: '#47795A',
  gray: '#8F8B83',
};

// 8-point scale in cells: Desktop draws a cell at roughly 8px, so sm is the 16px step.
export const S = { xs: 1, sm: 2, md: 3 };

export const MODELS = [
  { value: 'opus', label: 'Opus 5.5' },
  { value: 'sonnet', label: 'Sonnet 5.5' },
  { value: 'haiku', label: 'Haiku 4.5' },
];

// Desktop draws a plain Button's hover itself with no padding prop, so spaces in the label widen it.
export const pad = (label) => ' ' + label + ' ';

// A blocked task says who stopped it and why; any other waiting status, what it waits on.
export const waitText = (task, meta) =>
  task?.status === 'blocked' && task.blocked
    ? `${task.blockedBy ?? 'stopped'}: ${task.blocked}`
    : meta.waitsOnUser;

// ---- The crew list: tasks by the role working on them, drawn as plain rows.
export const SECTIONS = [
  { name: 'Scout', color: C.vio },
  { name: 'Worker', color: C.amb },
  { name: 'Reviewer', color: C.clay },
  { name: 'Done', color: C.green },
];

export const SECTION_OF = {
  draft: 'Scout',
  approved: 'Worker',
  building: 'Worker',
  review: 'Reviewer',
  blocked: 'Reviewer',
};

export const sectionOf = (status) =>
  SECTIONS.find((s) => s.name === (SECTION_OF[status] ?? 'Done'));

// Tasks by crew role, empty sections dropped; Done keeps every task still waiting on the person and the 5 newest finished.
export const buildSections = ({ statuses, tasks }) => {
  const isFinished = (t) => statuses[t.status]?.terminal;
  return SECTIONS.map(({ name, color }) => {
    const mine = tasks.filter((t) => (SECTION_OF[t.status] ?? 'Done') === name);
    const finished = mine.filter(isFinished).sort((x, y) => y.id.localeCompare(x.id));
    const shown =
      name === 'Done' ? [...mine.filter((t) => !isFinished(t)), ...finished.slice(0, 5)] : mine;
    return { name, color, tasks: shown };
  }).filter((section) => section.tasks.length);
};

// What a row's mark says at a glance: running, finished, or waiting.
export const markOf = (meta) =>
  meta.inFlight ? ['●', C.blue] : meta.terminal ? ['✔', C.green] : ['○', C.faint];

// A section's tasks in groups: those with no work first, then one group per work in the order met.
export const groupByWork = (tasks) => {
  const groups = new Map();
  for (const task of tasks) {
    const key = task.work ?? '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(task);
  }
  const loose = groups.get('') ?? [];
  groups.delete('');
  return [['', loose], ...groups].filter(([, members]) => members.length);
};

// Groups in build order with their tasks, finished groups last; tasks with no work under Ungrouped.
export const buildGroups = ({ statuses, tasks, works = [] }) => {
  const known = new Set(works.map((w) => w.slug));
  const groups = works.map((work) => {
    const mine = tasks.filter((t) => t.work === work.slug);
    const at = (t) => (work.order.includes(t.id) ? work.order.indexOf(t.id) : work.order.length);
    mine.sort((a, b) => at(a) - at(b) || a.id.localeCompare(b.id));
    return { ...work, tasks: mine };
  });
  const loose = tasks.filter((t) => !t.work || !known.has(t.work));
  if (loose.length)
    groups.push({
      slug: '',
      title: 'Ungrouped',
      order: [],
      raised: [],
      problems: [],
      tasks: loose,
    });
  const isDone = (g) => g.tasks.every((t) => statuses[t.status]?.terminal);
  return groups.filter((g) => g.tasks.length).sort((a, b) => Number(isDone(a)) - Number(isDone(b)));
};

// The counts a collapsed group shows: finished, running, and waiting on the person.
export const groupCounts = ({ statuses }, group) => {
  const count = (test) => group.tasks.filter((t) => test(statuses[t.status] ?? {})).length;
  return {
    done: count((m) => m.terminal),
    running: count((m) => m.inFlight),
    waiting: count((m) => m.waitsOnUser),
    questions: (group.raised ?? []).filter((r) => !r.answer).length,
  };
};

// Only a group with a draft task has anything left to approve.
export const needsApproval = (group) =>
  group.slug && !group.approved && group.tasks.some((t) => t.status === 'draft');

export const raisedText = (r) => {
  const holds = r.affects?.length ? ` · holds ${r.affects.join(', ')}` : '';
  return `? ${r.ref} ${r.from ?? 'reviewer'} on ${r.task}: ${r.q}${holds}`;
};

// Where a scroll by `by` leaves the window's first row: never past the point where the window stays full.
export const nextTop = (top, by, total, count) =>
  Math.max(0, Math.min(top + by, Math.max(total - count, 0)));

export const MAX_FILES = 10;

export const MAX_COMMITS = 6;

export const MAX_HITS = 8;

// Every diff line of the files shown, with the line numbers a cut hunk needs to be redrawn from anywhere.
export const diffRows = (files) => {
  const rows = [];
  for (const file of files) {
    rows.push({ kind: 'file', path: file.path, file });
    file.hunks.forEach((hunk, h) => {
      const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(hunk.header);
      let a = Number(at?.[1] ?? 1);
      let b = Number(at?.[2] ?? 1);
      for (const line of hunk.lines) {
        rows.push({ kind: line.kind, text: line.text, a, b, hunk: file.path + '#' + h });
        if (line.kind !== '+') a++;
        if (line.kind !== '-') b++;
      }
    });
  }
  return rows;
};

// The rows a window shows, as file markers and hunks that parse: each run of lines gets its own @@ header.
export const windowParts = (rows, top, count) => {
  const parts = [];
  let run = null;
  for (const row of rows.slice(top, top + count)) {
    if (row.kind === 'file') {
      run = null;
      parts.push({ kind: 'file', path: row.path, file: row.file });
      continue;
    }
    if (!run || run.hunk !== row.hunk) {
      run = {
        kind: 'code',
        hunk: row.hunk,
        path: row.hunk.split('#')[0],
        a: row.a,
        b: row.b,
        lines: [],
      };
      parts.push(run);
    }
    run.lines.push(row);
  }
  for (const part of parts) {
    if (part.kind !== 'code') continue;
    const old = part.lines.filter((l) => l.kind !== '+').length;
    const now = part.lines.filter((l) => l.kind !== '-').length;
    part.source = [
      `@@ -${part.a},${old} +${part.b},${now} @@`,
      ...part.lines.map((l) => l.kind + l.text),
    ].join('\n');
  }
  return parts;
};

// Agreement is what approval signs; context informs it; the build record is appended by the worker later.
export const AGREEMENT = new Set([
  'Goal',
  'Assumed',
  'Approach',
  'Out of scope',
  'Definition of done',
]);

export const CONTEXT = new Set([
  'Why now',
  'Background',
  'Existing work',
  'Graph context',
  'The part this builds',
  'Constraints that bite here',
]);

export const tierOf = (heading) =>
  AGREEMENT.has(heading) ? 'agreement' : CONTEXT.has(heading) ? 'context' : 'record';

// One block per list item, numbered step or paragraph, so a multi-line step reads as one thing.
export const parseSpec = (source) => {
  const [, front = '', body = source] = source.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
  const meta = Object.fromEntries([...front.matchAll(/^(\w+): (.+)$/gm)].map((m) => [m[1], m[2]]));
  const files = [...front.matchAll(/^ {2}- (.+)$/gm)].map((m) => m[1]);
  const text = body.replace(/<!--[\s\S]*?-->/g, '');
  const title = (text.match(/^# (.+)$/m) ?? [])[1] ?? meta.slug;
  const sections = [];
  for (const chunk of text.split(/^## /m).slice(1)) {
    const [heading, ...rest] = chunk.split('\n');
    const blocks = [];
    let current = null;
    for (const line of rest) {
      const isItem = /^(\s{0,1}[-*] |\d+\. )/.test(line);
      if (!line.trim()) {
        current = null;
        continue;
      }
      if (isItem || !current) {
        current = { text: line };
        blocks.push(current);
      } else {
        current.text += '\n' + line;
      }
    }
    sections.push({ heading: heading.trim(), tier: tierOf(heading.trim()), blocks });
  }
  return { meta, files, title, sections };
};

export const TABS = [
  { tier: 'agreement', label: 'Spec' },
  { tier: 'context', label: 'Context' },
  { tier: 'record', label: 'Build record' },
];

export const where = (ref) =>
  typeof ref === 'string'
    ? ref
    : `${ref.path}${ref.line ? `:${ref.line}` : ''}${ref.name ? ` ${ref.name}` : ''}`;

export const firstSentence = (text) =>
  /^.*?(?:[.!?](?=\s)|$)/s.exec(text.trim())[0].replace(/\s+/g, ' ');
