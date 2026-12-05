// What a piece of work gives the memory graph, as entries in the graph's own
// context-file format (claude-memory-graph hooks/context-protocol.md). A file
// of them in the context directory is the queue: the graph's `distill` applies
// it mechanically, as the store's one writer, and its upserts make a second
// copy of an entry harmless. So nothing here talks to the store.
//
// What goes, per schema/work.schema.json: the work as a Task; each decision,
// the brief's and the later ones, as a Decision with `supersedes` for a
// replacement; each rejected road as a Pattern. What was only explored,
// questioned, found or parked never goes.
//
// The graph matches resources by name, so every name carries the work's title
// ("SMM labels: drop the converter"): two works deciding the same words stay
// two decisions. An item written once records the file in its `graph` field
// and is not queued again.

import { homedir } from 'node:os';
import { join } from 'node:path';

const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);

/** One line, at most n characters. */
export const line = (text, n = 240) => {
  const flat = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length <= n ? flat : `${flat.slice(0, n - 1).trimEnd()}…`;
};

/** Where the memory graph reads context files from. */
export const contextDir = (env = process.env) =>
  env.CLAUDE_CONTEXT_DIR || join(homedir(), '.claude', 'context');

/** The first n words. The graph warns on a name over seven: a name is an identifier, the detail goes in the description. */
export const words = (text, n) => line(text).split(' ').slice(0, n).join(' ');

/** The name a decision has in the graph: the work's title, then the decision, seven words in all. */
export const decisionName = (title, text) => {
  const head = words(title, 3);
  return `${head}: ${words(text, 7 - head.split(' ').length)}`;
};

/**
 * Every entry this work owes the graph and has not yet given it, each with
 * `mark`: where in the work file to record that it went.
 */
export const workEntries = (work, project) => {
  const title = work.title ?? work.slug;
  const doc = `.claude/crew/work/${work.slug}.json`;
  const brief = work.brief ?? {};
  const decided = list(brief.decided).map((d, i) =>
    Object.assign(
      { ref: `b${i + 1}`, path: ['brief', 'decided', i] },
      typeof d === 'string' ? { text: d } : d,
      {
        at: brief.approved ?? null,
      },
    ),
  );
  const later = list(work.decisions).map((d, i) =>
    Object.assign({}, d, { ref: d.id, path: ['decisions', i] }),
  );
  const byRef = Object.fromEntries([...decided, ...later].map((d) => [d.ref, d]));

  const out = [];
  const decisions = [...decided, ...later];
  if (decisions.length || list(brief.rejected).length)
    out.push({
      model: 'Task',
      name: line(title, 90),
      props: { description: line(work.summary ?? brief.direction ?? '') },
      links: [['partOf', `Project/${project}`]],
      mark: null,
    });
  for (const d of decisions) {
    if (d.graph) continue;
    // The graph refuses a Decision without its reason, and it would be no use later.
    if (!d.why) {
      // A line already replaced needs no reason: the one replacing it carries the record.
      if (!decisions.some((x) => x.replaces === d.ref))
        out.push({ model: 'Decision', missing: 'why', ref: d.ref, text: d.text });
      continue;
    }
    const replaced = d.replaces && byRef[d.replaces];
    out.push({
      model: 'Decision',
      name: decisionName(title, d.text),
      props: {
        description: line(d.text),
        rationale: line(d.why ?? ''),
        date: d.at ?? '',
        sourceDocument: `${doc}#${d.ref}`,
      },
      links: [
        ['affects', `Task/${line(title, 90)}`],
        // Only to a decision the graph will have: one with its reason.
        ...(replaced?.why
          ? [['supersedes', `Decision/${decisionName(title, replaced.text)}`]]
          : []),
      ],
      mark: d.path,
    });
  }
  list(brief.rejected).forEach((r, i) => {
    if (typeof r === 'string' || r.graph || /^none considered$/i.test(r.option ?? '')) return;
    out.push({
      model: 'Pattern',
      name: `Ruled out: ${words(r.option, 5)}`,
      props: { description: line(r.why), sourceDocument: `${doc}#rejected${i + 1}` },
      links: [['affects', `Task/${line(title, 90)}`]],
      mark: ['brief', 'rejected', i],
    });
  });
  // The Task alone, with nothing new under it, is not worth a file.
  return out.some((e) => e.mark) ? out : out.filter((e) => e.missing);
};

/** Entries ready to queue, and the decisions held back for want of a reason. */
export const split = (entries) => ({
  ready: entries.filter((e) => !e.missing),
  held: entries.filter((e) => e.missing),
});

/** A context file holding these entries, as the graph's distill reads it. */
export const contextFile = (entries, { now = new Date(), summary }) => {
  const iso = now.toISOString();
  const time = iso.slice(11, 16);
  const body = entries.map((e) =>
    [
      `- [${time}] ${e.model}: ${e.name}`,
      ...Object.entries(e.props)
        .filter(([, v]) => v)
        .map(([k, v]) => `  ${k}: ${v}`),
      ...e.links.map(([relation, target]) => `  ${relation}: ${target}`),
    ].join('\n'),
  );
  return [
    '---',
    `created: ${iso.slice(0, 16)}`,
    'distilled: false',
    `summary: ${JSON.stringify(line(summary, 120))}`,
    '---',
    '',
    '## Key Points',
    '',
    ...body,
    '',
  ].join('\n');
};

/** The file name: the graph takes the project from what comes before `__`. */
export const contextName = (project, slug, now = new Date()) =>
  `${project.replace(/[^\w.-]+/g, '-')}__${now
    .toISOString()
    .slice(0, 16)
    .replace(/[T:]/g, (c) => (c === 'T' ? '_' : '-'))}_crew-${slug}.md`;
