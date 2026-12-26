// Where things stand, in a few dozen lines: what is waiting on the person,
// what is in flight, what was decided, and what was parked.
//
// It is derived from the task files, the work files and the parked list, never
// written by hand, so it cannot drift from them. The session hook gives it to
// the orchestrator at the start of a session and after a compaction, which is
// when a long chat has lost what was decided earlier.

import { statuses } from '../lib/config.js';
import { readWorks } from '../lib/wall.js';
import { readLiveTasks } from '../lib/worktrees.js';
import { waitReason } from './board.js';
import { readParked } from './park.js';
import { untidy, untidyLine } from './tidy.js';
import { currentDecisions, lastActive, mainRoot, openRaised } from './work.js';

/** The text digest is never longer than this, so it costs the same however much is going on. */
export const MAX_LINES = 60;

// Each section has its own ceiling, so on a project years old no one section
// (a backlog of drafts, a long brief) can push the others out of the 60 lines.
export const SHOWN = { waiting: 15, works: 10, ungrouped: 5, brief: 3, decisions: 5, parked: 3 };

const daysAgo = (days, now = new Date()) =>
  new Date(now.getTime() - days * 86400000).toISOString().slice(0, 10);

const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);

const counts = (tasks, known) => {
  const out = { draft: 0, running: 0, waiting: 0, done: 0 };
  for (const t of tasks) {
    const status = t.meta.status;
    const meta = known[status] ?? {};
    if (status === 'draft') out.draft++;
    else if (meta.terminal) out.done++;
    else if (meta.waitsOnUser) out.waiting++;
    else out.running++;
  }
  return out;
};

/** Challenge points the person has not answered. */
export const openPoints = (work) =>
  list(work.challenge?.points)
    .map((p, i) => ({ ref: `c${i + 1}`, text: p.q, answer: p.answer }))
    .filter((p) => !p.answer);

/** Everything the digest says, as data; the pit wall reads this through --json. */
export const digestData = (cfg, now = new Date()) => {
  const known = statuses(cfg);
  const tasks = readLiveTasks(cfg);
  const parked = readParked(mainRoot(cfg));
  const ofWork = (slug) => tasks.filter((t) => t.meta.work === slug);
  const isOpen = (work) => {
    const mine = ofWork(work.slug);
    return (
      work.stage !== 'closed' && !(mine.length && mine.every((t) => known[t.meta.status]?.terminal))
    );
  };

  // Newest first by the dates the work files record, not by file times.
  const open = readWorks(mainRoot(cfg))
    .filter(isOpen)
    .map((work) => ({ work, active: lastActive(work) ?? '' }))
    .sort((a, b) => b.active.localeCompare(a.active));
  const cutoff = daysAgo(cfg.digest?.recentDays ?? 30, now);
  const recent = open.filter((o) => o.active >= cutoff);
  const quiet = open.filter((o) => o.active < cutoff);

  // Anything that needs the person is shown however old its work is;
  // drafts only for recent work, since an old pile of drafts is not a decision waiting.
  const waiting = [];
  for (const t of tasks) {
    if (known[t.meta.status]?.waitsOnUser && t.meta.status !== 'draft')
      waiting.push({
        kind: 'task',
        id: t.id,
        title: t.title,
        work: t.meta.work ?? null,
        why: waitReason(t, known),
      });
  }
  for (const { work } of open) {
    for (const p of openPoints(work))
      waiting.push({ kind: 'challenge', work: work.slug, ref: p.ref, text: p.text });
    for (const r of openRaised(work))
      waiting.push({
        kind: 'question',
        work: work.slug,
        ref: `r${list(work.raised).indexOf(r) + 1}`,
        text: r.q,
      });
  }
  for (const { work } of recent) {
    const drafts = ofWork(work.slug).filter((t) => t.meta.status === 'draft').length;
    if (drafts) waiting.push({ kind: 'drafts', work: work.slug, count: drafts });
  }

  const ungrouped = tasks.filter((t) => !t.meta.work && !known[t.meta.status]?.terminal);
  const active = recent[0]?.work ?? null;
  const current = active && currentDecisions(active);

  return {
    project: cfg.project,
    recentDays: cfg.digest?.recentDays ?? 30,
    waiting,
    works: recent.map(({ work, active: at }) => ({
      slug: work.slug,
      title: work.title ?? work.slug,
      stage: work.stage ?? null,
      lead: work.lead ? (work.lead.title ?? work.lead.session) : null,
      lastActive: at || null,
      counts: counts(ofWork(work.slug), known),
    })),
    quiet: {
      count: quiet.length,
      oldest: quiet.at(-1)?.active || null,
      titles: Object.fromEntries(quiet.map(({ work }) => [work.slug, work.title ?? work.slug])),
    },
    ungrouped: ungrouped.map((t) => ({ id: t.id, title: t.title, status: t.meta.status })),
    active: active && {
      slug: active.slug,
      title: active.title ?? active.slug,
      decided: current.brief.map((d) => d.text),
      decisions: current.decisions,
      replaced: current.replaced,
    },
    parked: { count: parked.length, newest: parked.slice(-SHOWN.parked).toReversed() },
    untidy: tidyCounts(cfg),
  };
};

// git can be missing or the base branch absent; the digest says nothing rather than fail.
const tidyCounts = (cfg) => {
  try {
    return untidy(cfg);
  } catch {
    return { worktrees: 0, branches: 0, tasks: 0 };
  }
};

const waitLine = (w, titles) => {
  const name = titles[w.work] ?? w.work;
  if (w.kind === 'task') return `  ⚑ ${w.id} ${w.title} — ${w.why}`;
  if (w.kind === 'drafts') return `  ⚑ ${name}: ${w.count} draft task(s) not yet approved`;
  return `  ⚑ ${name} ${w.ref}: ${w.text}`;
};

const decisionLine = (d) => `  ${d.at}  ${d.text}${d.why ? ` — ${d.why}` : ''}`;

/**
 * Lines from sections in order, cut to `max`; the last line then names what
 * was left out, so a reader knows to ask for it rather than assume it is not there.
 */
export const fit = (sections, max = MAX_LINES, more = 'crew digest <slug>') => {
  const out = [];
  const cut = [];
  for (const [name, lines] of sections) {
    if (!lines.length) continue;
    const room = max - 1 - out.length;
    if (lines.length <= room) out.push(...lines);
    else {
      if (room > 0) out.push(...lines.slice(0, room));
      cut.push(`${lines.length - Math.max(room, 0)} line(s) of ${name}`);
    }
  }
  if (cut.length) out.push(`  (cut: ${cut.join(', ')} — run ${more})`);
  return out;
};

/** The first `n` lines, and a line saying how many more there are and where to see them. */
export const capped = (lines, n, where) =>
  lines.length > n ? [...lines.slice(0, n), `  … ${lines.length - n} more: ${where}`] : lines;

/** The whole repository's digest, as text. */
export const digestText = (data) => {
  const titles = {
    ...data.quiet.titles,
    ...Object.fromEntries(data.works.map((w) => [w.slug, w.title])),
  };
  const head = [`Where things stand — ${data.project}`];
  const waiting = data.waiting.length
    ? [
        '',
        'Waiting on you',
        ...capped(
          data.waiting.map((w) => waitLine(w, titles)),
          SHOWN.waiting,
          'crew board, or crew digest <slug>',
        ),
      ]
    : ['', 'Waiting on you: nothing'];
  const flight = [
    ...capped(
      data.works.map((w) => {
        const c = w.counts;
        const mark = data.active?.slug === w.slug ? '   ← most recent' : '';
        return `  ${w.title} [${w.slug}] — ${w.stage ?? 'no stage'}: ${c.running} running, ${c.waiting} waiting, ${c.draft} draft, ${c.done} done${w.lead ? `, led in "${w.lead}"` : ''}${mark}`;
      }),
      SHOWN.works,
      'crew work',
    ),
    ...(data.quiet.count
      ? [
          `  ${data.quiet.count} quieter piece(s) of work, untouched for over ${data.recentDays} days` +
            `${data.quiet.oldest ? ` (the oldest since ${data.quiet.oldest})` : ''}: crew work`,
        ]
      : []),
    ...capped(
      data.ungrouped.map((t) => `  ${t.id} ${t.title} — ${t.status} (no work)`),
      SHOWN.ungrouped,
      'crew board',
    ),
    ...[data.untidy && untidyLine(data.untidy)].filter(Boolean),
  ];
  const a = data.active;
  const decided = a
    ? [
        ...capped(
          a.decided.map((d) => `  ${d}   (from the brief)`),
          SHOWN.brief,
          `crew digest ${a.slug}`,
        ),
        ...(a.decisions.length > SHOWN.decisions
          ? [`  … ${a.decisions.length - SHOWN.decisions} earlier: crew digest ${a.slug}`]
          : []),
        ...a.decisions.slice(-SHOWN.decisions).map(decisionLine),
      ]
    : [];
  const parked = data.parked.newest.map(
    (p) => `  ${p.id}  ${p.text}${p.from ? `   (from ${p.from})` : ''}`,
  );

  return fit([
    ['the header', head],
    ['waiting', waiting],
    ['in flight', flight.length ? ['', 'In flight', ...flight] : []],
    ['decisions', decided.length ? ['', `Decided in ${a.title}`, ...decided] : []],
    [
      'parked',
      parked.length ? ['', `Parked (${data.parked.count}; crew park list)`, ...parked] : [],
    ],
  ]).join('\n');
};

/** One piece of work in full: everything decided, everything open, every task. */
export const workText = (cfg, work) => {
  const known = statuses(cfg);
  const tasks = readLiveTasks(cfg).filter((t) => t.meta.work === work.slug);
  const parked = readParked(mainRoot(cfg)).filter((p) => p.from === work.slug);
  const brief = work.brief ?? {};
  const current = currentDecisions(work);
  const open = [
    ...openPoints(work).map((p) => `  ${p.ref}: ${p.text}`),
    ...openRaised(work).map((r) => `  r${list(work.raised).indexOf(r) + 1}: ${r.q}`),
  ];
  return fit(
    [
      ['the header', [`${work.title ?? work.slug} [${work.slug}] — ${work.stage ?? 'no stage'}`]],
      ['the summary', work.summary ? ['', `  ${work.summary}`] : []],
      ['the direction', brief.direction ? ['', `  Direction: ${brief.direction}`] : []],
      [
        'decisions',
        current.brief.length || current.decisions.length
          ? [
              '',
              'Decided',
              ...current.brief.map(
                (d) => `  ${d.text}${d.why ? ` — ${d.why}` : ''}   (from the brief)`,
              ),
              ...current.decisions.map(decisionLine),
              ...(current.replaced
                ? [
                    `  (${current.replaced} replaced, hidden: crew work ${work.slug} has the history)`,
                  ]
                : []),
            ]
          : [],
      ],
      ['open questions', open.length ? ['', 'Open, waiting on you', ...open] : []],
      [
        'exploring',
        list(brief.exploring).length
          ? ['', 'Exploring, not decided', ...list(brief.exploring).map((x) => `  ${x}`)]
          : [],
      ],
      [
        'tasks',
        tasks.length
          ? [
              '',
              'Tasks',
              ...tasks.map((t) => {
                const why =
                  known[t.meta.status]?.waitsOnUser && t.meta.status !== 'draft'
                    ? ` — ${waitReason(t, known)}`
                    : '';
                return `  ${t.id}  ${(t.meta.status ?? '?').padEnd(9)} ${t.title}${why}`;
              }),
            ]
          : [],
      ],
      [
        'parked',
        parked.length ? ['', 'Parked from here', ...parked.map((p) => `  ${p.id}  ${p.text}`)] : [],
      ],
    ],
    MAX_LINES,
    `crew work ${work.slug}`,
  ).join('\n');
};

export const run = (cfg, args = []) => {
  const slug = args.find((a) => !a.startsWith('--'));
  if (slug) {
    const work = readWorks(mainRoot(cfg)).find((w) => w.slug === slug);
    if (!work) {
      console.error(`digest: no work called ${slug} (crew work lists them)`);
      return 1;
    }
    console.log(workText(cfg, work));
    return 0;
  }
  const data = digestData(cfg);
  console.log(args.includes('--json') ? JSON.stringify(data, null, 2) : digestText(data));
  return 0;
};
