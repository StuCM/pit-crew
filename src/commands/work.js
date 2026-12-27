// One piece of work, as a group of tasks: the decision card a person reads in
// thirty seconds, and the approval that covers every task in it at once.
//
// Thirty specs approved one by one are thirty skims. The mistakes that cost a
// whole group — patching around a function that should be replaced, taking a
// remark made while thinking aloud as a decision — sit above any one spec, so
// the gate sits there too.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { statuses } from '../lib/config.js';
import { loadSchema, validate } from '../lib/schema.js';
import { readTasks, setField } from '../lib/task.js';
import { cardOf, cardRefusal, readWorks, WORK_DIR } from '../lib/wall.js';
import { DONE_DIR, mainRoot, saveApproved } from '../lib/worktrees.js';
import { run as logEvent } from './log.js';
import { run as renderBoard, waitReason } from './board.js';

export { mainRoot };

export const SHAPES = ['replace', 'extend', 'wrap', 'reuse', 'new'];

const USAGE = `usage: crew work                  every piece of work, with its tasks
       crew work <slug>           its decision card and tasks
       crew work <slug> approve   approve the card and every draft task in it
       crew work <slug> answer <c1|r1> <answer…>   the person's answer to a challenge point or a raised question
       crew work <slug> order <id,id,…>   the order to build in
       crew work <slug> pilot <id|none>   build this one first; the rest wait until it is ready
       crew work <slug> decide <text…> [--why <why…>] [--replaces <d1|b1>]   record a decision the person made, as they made it
       crew work <slug> write   (the whole work file, JSON on stdin; creates it if none)
       crew work <slug> lead <session-id> [--force] | release   make a chat this work's lead`;

export const workPath = (root, slug) => join(root, WORK_DIR, `${slug}.json`);

const today = () => new Date().toISOString().slice(0, 10);

/** The open work this session leads, from the main checkout's work files; null if none. */
export const ledBy = (cfg, sessionId) =>
  (sessionId &&
    readWorks(mainRoot(cfg)).find((w) => w.lead?.session === sessionId && w.stage !== 'closed')) ||
  null;

/**
 * One lead chat per piece of work: it asks, scouts, specs, gets approval,
 * runs and closes that work, and reports through the work file. The claim is
 * kept in the work file so the coordinator and the digest can see who leads
 * what. A chat leads one work at a time.
 */
const lead = (cfg, work, [id, ...flags]) => {
  if (!id) {
    console.log(work.lead ? JSON.stringify(work.lead) : 'none');
    return 0;
  }
  if (id === 'release') {
    delete work.lead;
    saveWork(cfg.root, work);
    console.log(`work: ${work.slug} has no lead`);
    return 0;
  }
  if (id.startsWith('-')) {
    console.error(USAGE);
    return 2;
  }
  if (work.lead?.session === id) return 0;
  if (work.lead && !flags.includes('--force')) {
    console.error(
      `work: ${work.slug} is led by session ${work.lead.session} (since ${work.lead.at}); use --force to take over`,
    );
    return 1;
  }
  const other = ledBy(cfg, id);
  if (other && other.slug !== work.slug) {
    console.error(`work: this chat already leads ${other.slug}; one work per lead chat`);
    return 1;
  }
  work.lead = { session: id, at: today(), title: `${work.title ?? work.slug} · lead` };
  saveWork(cfg.root, work);
  console.log(`work: this chat leads ${work.slug}; title it "${work.lead.title}"`);
  return 0;
};

/**
 * Write a work file back, without what readWorks adds from its name and time,
 * and with the date it was last changed. That date is kept in the file
 * because a clone or a checkout resets every file's modified time.
 */
export const saveWork = (root, work) => {
  const stored = { ...work, touched: today() };
  delete stored.slug;
  delete stored.updated;
  writeFileSync(workPath(root, work.slug), `${JSON.stringify(stored, null, 2)}\n`);
};

/** When a work last moved, as an ISO date: the latest date it records, else its file's time. */
export const lastActive = (work) => {
  const dates = [work.touched, work.brief?.approved, ...list(work.decisions).map((d) => d.at)];
  const known = dates.filter((d) => typeof d === 'string').sort();
  if (known.length) return known.at(-1);
  return work.updated ? new Date(work.updated).toISOString().slice(0, 10) : null;
};

/**
 * The brief's decided lines, b1, b2…, each as `{ ref, text, why? }`. A line
 * is an object with its reason, or a bare string in files written before it
 * had one (schema/work.schema.json).
 */
export const briefDecided = (work) =>
  list(work.brief?.decided).map((d, i) =>
    Object.assign({ ref: `b${i + 1}` }, typeof d === 'string' ? { text: d } : d),
  );

// Decisions recorded after the brief are d1, d2….
const decisionRefs = (work) =>
  list(work.decisions).map((d, i) => Object.assign({ ref: d.id ?? `d${i + 1}` }, d));

/**
 * What still stands: the brief's decided lines and the later decisions, less
 * any that a later decision replaced. Over a long project most early choices
 * get revisited, and a summary that shows both sides of one is worse than none.
 */
export const currentDecisions = (work) => {
  const decisions = decisionRefs(work);
  const replaced = new Set(decisions.map((d) => d.replaces).filter(Boolean));
  return {
    brief: briefDecided(work).filter((d) => !replaced.has(d.ref)),
    decisions: decisions.filter((d) => !replaced.has(d.ref)),
    replaced: replaced.size,
  };
};

/** Questions raised during the build that the person has not answered, holding these task ids. */
export const openRaised = (work) => list(work?.raised).filter((r) => !r.answer);

// Built and checked, whether or not it is merged yet.
const isBuilt = (cfg, task) =>
  task.meta.status === 'ready' || Boolean(statuses(cfg)[task.meta.status]?.terminal);

/**
 * The pilot holding back a task, if any: one task built and checked first,
 * so a wrong approach costs one task rather than the group.
 */
export const pilotHolds = (cfg, work, task) => {
  const pilot = work?.pilot && String(work.pilot);
  if (!pilot || pilot === task.id) return null;
  const it = tasksOf(cfg, work).find((t) => t.id === pilot);
  if (!it || isBuilt(cfg, it)) return null;
  return it;
};

/** One work as the pit wall's group view draws it. */
export const groupView = (work) => ({
  slug: work.slug,
  title: work.title ?? work.slug,
  stage: work.stage ?? null,
  shape: work.brief?.shape ?? null,
  direction: work.brief?.direction ?? null,
  summary: work.summary ?? null,
  target: list(work.brief?.target),
  rejected: list(work.brief?.rejected),
  decided: briefDecided(work).map((d) => (d.why ? `${d.text} — ${d.why}` : d.text)),
  decisions: list(work.decisions),
  exploring: list(work.brief?.exploring),
  challenge: work.challenge ?? null,
  approved: work.brief?.approved ?? null,
  problems: work.brief?.approved ? [] : problems(work),
  order: list(work.order).map(String),
  pilot: work.pilot ? String(work.pilot) : null,
  raised: list(work.raised).map((r, i) => Object.assign({ ref: `r${i + 1}` }, r)),
});

/** The open raised question holding back a task, if any: it asked, or it is named as affected. */
export const heldBy = (work, id) =>
  openRaised(work).find((r) => r.task === id || list(r.affects).map(String).includes(id)) ?? null;

const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);

/** Its tasks, filed ones included, in the work file's `order:` first, then by id. */
export const tasksOf = (cfg, work) => {
  const dir = join(mainRoot(cfg), cfg.tasksDir);
  const mine = [...readTasks(dir), ...readTasks(join(dir, DONE_DIR))].filter(
    (t) => t.meta.work === work.slug,
  );
  const order = list(work.order).map(String);
  const at = (t) => (order.includes(t.id) ? order.indexOf(t.id) : order.length);
  return mine.sort((a, b) => at(a) - at(b) || a.id.localeCompare(b.id));
};

/** What stops the card being approved; empty when nothing does. */
export const problems = (work) => {
  const brief = work.brief ?? {};
  const out = [];
  if (!SHAPES.includes(brief.shape)) out.push(`brief.shape is not one of ${SHAPES.join(', ')}`);
  if (brief.shape && brief.shape !== 'new' && !list(brief.target).length)
    out.push(
      `brief.target: what is being ${brief.shape === 'reuse' ? 'reused' : brief.shape + 'd'}, by path`,
    );
  if (!brief.direction) out.push('brief.direction is empty');
  if (!list(brief.rejected).length)
    out.push('brief.rejected: name the alternative not taken, and why — or "none considered"');

  const challenge = work.challenge;
  // Older files hold a `skipped` challenge: still shown on the card, no longer enough to approve.
  if (!challenge || challenge.skipped) out.push('no challenge: run crew-challenger');
  else {
    list(challenge.points).forEach((point, i) => {
      if (!point.answer) out.push(`challenge point ${i + 1} has no answer from the person`);
    });
  }
  return out;
};

const where = (ref) =>
  typeof ref === 'string'
    ? ref
    : `${ref.path}${ref.line ? `:${ref.line}` : ''}${ref.name ? ` ${ref.name}` : ''}`;

/** The decision card, as lines. */
export const card = (cfg, work, tasks) => {
  const brief = work.brief ?? {};
  const known = statuses(cfg);
  const out = [work.title ?? work.slug, ''];
  const row = (label, text) => out.push(`  ${label.padEnd(10)} ${text}`);
  const rows = (label, items, fmt = (x) => x) =>
    list(items).forEach((item, i) => row(i ? '' : label, fmt(item)));

  row('shape', [brief.shape ?? '?', ...list(brief.target).map(where)].join('  '));
  row('direction', brief.direction ?? '?');
  rows('not', brief.rejected, (r) => (typeof r === 'string' ? r : `${r.option} — ${r.why}`));
  const decisions = decisionRefs(work);
  const replacedBy = (ref) => decisions.find((d) => d.replaces === ref)?.ref;
  const gone = (ref) => (replacedBy(ref) ? `   (replaced by ${replacedBy(ref)})` : '');
  rows(
    'from you',
    briefDecided(work).map((d) => `${d.ref}. ${d.text}${d.why ? ` — ${d.why}` : ''}${gone(d.ref)}`),
  );
  rows(
    'decided',
    decisions,
    (d) =>
      `${d.ref}. ${d.at}  ${d.text}${d.why ? ` — ${d.why}` : ''}${d.replaces ? `   (replaces ${d.replaces})` : ''}${gone(d.ref)}`,
  );
  rows('exploring', brief.exploring, (x) => `${x}   (said, not decided)`);

  const challenge = work.challenge;
  if (challenge?.skipped) row('challenge', `skipped — ${challenge.skipped}`);
  else if (challenge) {
    const points = list(challenge.points);
    const open = points.filter((p) => !p.answer).length;
    row(
      'challenge',
      `${challenge.verdict ?? '?'}${points.length ? `, ${points.length} point(s), ${open} unanswered` : ''}`,
    );
    points.forEach((p, i) => {
      out.push(`    ${i + 1}. ${p.q}`);
      if (p.evidence) out.push(`       ${p.evidence}`);
      out.push(`       → ${p.answer ?? 'unanswered'}`);
    });
  } else row('challenge', 'not run');
  if (brief.approved) row('approved', brief.approved);

  // Raised after approval, by a reviewer who found the approach itself in doubt.
  list(work.raised).forEach((r, i) => {
    row(i ? '' : 'raised', `r${i + 1}. ${r.q}   (${r.from ?? 'reviewer'} on ${r.task})`);
    if (r.evidence) out.push(`             ${r.evidence}`);
    if (list(r.affects).length) out.push(`             holds ${list(r.affects).join(', ')}`);
    out.push(`             → ${r.answer ?? 'unanswered'}`);
  });

  out.push('');
  if (!tasks.length) out.push('  no tasks carry this work: yet');
  for (const t of tasks) {
    const status = t.meta.status ?? '?';
    const why =
      known[status]?.waitsOnUser && status !== 'draft' ? ` — ${waitReason(t, known)}` : '';
    const pilot = String(work.pilot ?? '') === t.id ? '  ★ pilot' : '';
    out.push(`  ${t.id}  ${status.padEnd(9)} ${t.title}${pilot}${why}`);
    const text = status === 'draft' ? cardOf(t) : '';
    if (text) out.push('', ...text.split('\n').map((line) => (line ? `      ${line}` : '')), '');
  }
  return out;
};

const answer = (cfg, work, [ref, ...words]) => {
  const text = words.join(' ').trim();
  const at = /^([cr])(\d+)$/.exec(ref ?? '');
  if (!at || !text) {
    console.error(USAGE);
    return 2;
  }
  const items = at[1] === 'c' ? list(work.challenge?.points) : list(work.raised);
  const item = items[Number(at[2]) - 1];
  if (!item) {
    console.error(`work: ${work.slug} has no ${ref}`);
    return 1;
  }
  item.answer = text;
  saveWork(cfg.root, work);
  console.log(`work: ${ref} answered`);
  if (at[1] === 'r') {
    console.log(`  if the approach still holds: npx crew task ${item.task} sendback`);
    console.log('  if it changed: update the brief and the affected tasks first');
  }
  return 0;
};

/**
 * A decision the person made after the brief was written, kept the moment it
 * is made: a decision that lives only in the chat is lost at the next
 * compaction or the next tangent.
 */
const decide = (cfg, work, args) => {
  const words = [...args];
  const r = words.indexOf('--replaces');
  const replaces = r < 0 ? null : (words[r + 1] ?? '');
  if (r >= 0) words.splice(r, 2);
  const at = words.indexOf('--why');
  const text = (at < 0 ? words : words.slice(0, at)).join(' ').trim();
  const why =
    at < 0
      ? ''
      : words
          .slice(at + 1)
          .join(' ')
          .trim();
  if (!text || replaces === '') {
    console.error(USAGE);
    return 2;
  }
  const refs = [...briefDecided(work).map((d) => d.ref), ...decisionRefs(work).map((d) => d.ref)];
  if (replaces && !refs.includes(replaces)) {
    console.error(
      `work: ${work.slug} has no decision ${replaces} (crew work ${work.slug} lists them)`,
    );
    return 1;
  }
  const id = `d${list(work.decisions).length + 1}`;
  const entry = { id, at: today(), text, ...(why && { why }), ...(replaces && { replaces }) };
  work.decisions = [...list(work.decisions), entry];
  saveWork(cfg.root, work);
  console.log(
    `work: ${work.slug} ${id} decided: ${text}${replaces ? ` (replaces ${replaces})` : ''}`,
  );
  return 0;
};

// Replaces a work file from JSON on stdin, so a chat that cannot Write under .claude/ can still.
const write = (cfg, slug, input) => {
  let work;
  try {
    work = JSON.parse(input ?? readFileSync(0, 'utf8'));
  } catch {
    console.error('work: stdin is not JSON');
    return 1;
  }
  const errors = validate(loadSchema('work'), work);
  if (errors.length) {
    console.error(`work: ${errors.join('; ')}`);
    return 1;
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    console.error(`work: "${slug}" is not a work slug`);
    return 1;
  }
  const root = mainRoot(cfg);
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  writeFileSync(workPath(root, slug), `${JSON.stringify(work, null, 2)}\n`);
  console.log(workPath(root, slug));
  return 0;
};

export const run = (config, [slug, verb, ...rest] = [], input) => {
  const cfg = { ...config, root: mainRoot(config) };
  if (slug && verb === 'write') return write(cfg, slug, input);
  const works = readWorks(cfg.root);
  if (!slug) {
    if (!works.length) console.log('work: none recorded in ' + WORK_DIR);
    for (const work of works) {
      const tasks = tasksOf(cfg, work);
      const state = work.brief?.approved ? 'approved' : work.brief ? 'briefed' : 'no brief';
      console.log(`${work.slug.padEnd(28)} ${String(tasks.length).padStart(3)} task(s)  ${state}`);
    }
    return 0;
  }

  const work = works.find((w) => w.slug === slug);
  if (!work) {
    console.error(`work: no ${join(WORK_DIR, `${slug}.json`)}`);
    return 1;
  }
  const tasks = tasksOf(cfg, work);

  if (!verb) {
    console.log(card(cfg, work, tasks).join('\n'));
    const missing = problems(work);
    if (missing.length && !work.brief?.approved) {
      console.log('\n  not ready to approve:');
      for (const line of missing) console.log(`    - ${line}`);
    }
    return 0;
  }

  if (verb === 'answer') return answer(cfg, work, rest);
  if (verb === 'decide') return decide(cfg, work, rest);
  if (verb === 'lead') return lead(cfg, work, rest);
  if (verb === 'order') {
    const ids = rest.join(',').split(',').filter(Boolean);
    const known = tasks.map((t) => t.id);
    const unknown = ids.filter((id) => !known.includes(id));
    if (!ids.length || unknown.length) {
      console.error(unknown.length ? `work: not in ${slug}: ${unknown.join(', ')}` : USAGE);
      return unknown.length ? 1 : 2;
    }
    // Anything left out keeps its place after the ones named.
    work.order = [...new Set([...ids, ...known])];
    saveWork(cfg.root, work);
    console.log(`work: ${slug} builds in order ${work.order.join(', ')}`);
    return 0;
  }
  if (verb === 'pilot') {
    const [id] = rest;
    if (id === 'none') delete work.pilot;
    else {
      const it = tasks.find((t) => t.id === id);
      if (!it) {
        console.error(id ? `work: ${id} is not in ${slug}` : USAGE);
        return id ? 1 : 2;
      }
      if (isBuilt(cfg, it)) {
        console.error(`work: ${id} is already ${it.meta.status}`);
        return 1;
      }
      work.pilot = id;
    }
    saveWork(cfg.root, work);
    console.log(id === 'none' ? `work: ${slug} has no pilot` : `work: ${id} pilots ${slug}`);
    return 0;
  }
  if (verb !== 'approve') {
    console.error(USAGE);
    return 2;
  }
  const missing = problems(work);
  if (missing.length) {
    console.error(`work: ${slug} is not ready to approve:`);
    for (const line of missing) console.error(`  - ${line}`);
    return 1;
  }
  const drafts = tasks.filter((t) => t.meta.status === 'draft');
  const uncarded = drafts.flatMap((t) => cardRefusal(t));
  if (uncarded.length) {
    console.error(`work: ${slug} is not ready to approve:`);
    for (const line of uncarded) console.error(`  - ${line}`);
    return 1;
  }
  for (const t of drafts) {
    setField(t.path, 'status', 'approved');
    logEvent(cfg, [t.path, 'spec']);
  }
  // An approved task not yet started may have been edited since: this approves it as it stands.
  for (const t of tasks) {
    if (!['draft', 'approved'].includes(t.meta.status)) continue;
    setField(t.path, 'approvedAt', new Date().toISOString());
    saveApproved(cfg, t);
  }
  work.brief = { ...work.brief, approved: today() };
  work.stage = 'build';
  saveWork(cfg.root, work);
  renderBoard(cfg);
  console.log(`work: ${slug} approved, ${drafts.length} task(s) with it`);
  return 0;
};
