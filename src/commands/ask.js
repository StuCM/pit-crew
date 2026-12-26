// `crew ask "<question>"`: ask the project a question.
//
// Three sources, tried in order, and the answer always says which it came from:
//
//   crew   the common questions (what needs me, what is running, what is
//          parked, where were we with X) answered from crew's own state;
//   graph  the memory graph's planner (Ceist, through `claude-memory-graph
//          ask`), which shows how it read the question and refuses rather
//          than guesses;
//   agent  a read-only agent (agents/crew-answerer.md), handed what the first
//          two found as its evidence, for what only a model can answer.
//
// `--no-agent` stops before the agent; `--json` prints the answer as data.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readWorks } from '../lib/wall.js';
import { CLAUDE, runAgent } from '../lib/agent.js';
import { agentArgs } from '../lib/wall.js';
import { digestData, workText } from './digest.js';
import { readParked } from './park.js';
import { mainRoot } from './work.js';

const USAGE = 'usage: crew ask "<question>" [--no-agent] [--json]';
const GRAPH_CLI = process.env.CREW_GRAPH_CLI || 'claude-memory-graph';
const ANSWERER = fileURLToPath(new URL('../../agents/crew-answerer.md', import.meta.url));
const ANSWERER_TOOLS = [
  'Read',
  'Glob',
  'Grep',
  'mcp__plugin_crew_crew__git_log',
  'mcp__plugin_crew_crew__git_show',
  'mcp__plugin_crew_crew__graph_chain',
  'mcp__plugin_crew_crew__graph_files',
  'mcp__plugin_crew_crew__graph_decisions',
];

const STOP = new Set(['the', 'a', 'an', 'with', 'on', 'of', 'we', 'were', 'are', 'is', 'to']);

/** The open work a phrase names: its slug, or the most title words in common. */
export const findWork = (works, phrase) => {
  const words = phrase
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((w) => w && !STOP.has(w));
  if (!words.length) return null;
  const exact = works.find((w) => words.includes(w.slug) || phrase.toLowerCase().trim() === w.slug);
  if (exact) return exact;
  const scored = works
    .map((w) => {
      const title = `${w.slug} ${w.title ?? ''}`.toLowerCase();
      return { w, score: words.filter((word) => title.includes(word)).length };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  // Two works equally close is a guess; say so rather than pick one.
  if (!scored.length || scored[1]?.score === scored[0].score) return null;
  return scored[0].w;
};

const waitingLine = (w) =>
  w.kind === 'task'
    ? `${w.id} ${w.title}: ${w.why}`
    : w.kind === 'drafts'
      ? `${w.work}: ${w.count} draft task(s) to approve`
      : `${w.work} ${w.ref}: ${w.text}`;

/** The fixed answers, from crew's own state; null when the question is not one of them. */
export const crewAnswer = (cfg, question) => {
  const q = question.toLowerCase();
  if (/\b(needs?|waiting on|waits on|for) me\b|\bneeds my\b/.test(q)) {
    const { waiting } = digestData(cfg);
    return {
      understood: 'what is waiting on you',
      text: waiting.length ? waiting.map(waitingLine).join('\n') : 'Nothing is waiting on you.',
    };
  }
  if (/\b(running|in flight|being built|building)\b/.test(q)) {
    const { works, ungrouped } = digestData(cfg);
    const lines = [
      ...works.map(
        (w) =>
          `${w.title} [${w.slug}] (${w.stage ?? 'no stage'}): ${w.counts.running} running, ${w.counts.waiting} waiting, ${w.counts.draft} draft, ${w.counts.done} done`,
      ),
      ...ungrouped.map((t) => `${t.id} ${t.title} (${t.status})`),
    ];
    return {
      understood: 'what is in flight',
      text: lines.length ? lines.join('\n') : 'Nothing is in flight.',
    };
  }
  if (/\bparked\b/.test(q)) {
    const parked = readParked(mainRoot(cfg));
    return {
      understood: 'what is parked',
      text: parked.length
        ? parked.map((p) => `${p.id} ${p.text}${p.from ? ` (from ${p.from})` : ''}`).join('\n')
        : 'Nothing is parked.',
    };
  }
  const where =
    /\bwhere (?:were|are|was|is) (?:we|i|things) (?:with|on|at)\s+(.+?)\??$/.exec(q) ??
    /\bwhere does (.+?) stand\??$/.exec(q) ??
    /\bstatus of (.+?)\??$/.exec(q);
  if (where) {
    const works = readWorks(mainRoot(cfg));
    const work = findWork(works, where[1]);
    if (!work) return null;
    return {
      understood: `where ${work.title ?? work.slug} [${work.slug}] stands`,
      text: workText(cfg, work),
    };
  }
  return null;
};

/**
 * The graph planner's answer, or `{ refused, text }` when it could not read
 * the question exactly. `claude-memory-graph ask --explain` prints an
 * "understood" section only for a plan it composed; a fallback, a refusal or
 * a statement prints none.
 */
export const graphAnswer = (question, run = execFileSync) => {
  let out;
  try {
    out = run(GRAPH_CLI, ['ask', '--explain', question], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 60_000,
    });
  } catch {
    return null;
  }
  const direct = out.split('(direct match)\n')[1];
  if (direct !== undefined)
    return { understood: 'a record the question names', text: direct.trim() };
  const understood = /── understood ──\n\s*(.+)\n/.exec(out)?.[1]?.trim();
  const answer = out.split('── answer ──\n')[1]?.trim();
  if (!understood || answer === undefined) return { refused: true, text: out.trim() };
  // No rows falls back to a neighbourhood or a search: near, not an answer.
  if (!answer || answer.startsWith('(fallback')) return { refused: true, understood, text: answer };
  return { understood, text: answer };
};

const brief = (question, graph) =>
  [
    `Question: ${question}`,
    '',
    'What the memory graph returned:',
    graph
      ? `${graph.understood ? `(read as: ${graph.understood})\n` : ''}${graph.text}`
      : '(the graph is not available on this machine)',
  ].join('\n');

export const ask = async (
  cfg,
  question,
  { agent = true, bin = CLAUDE, graph = graphAnswer } = {},
) => {
  const fixed = crewAnswer(cfg, question);
  if (fixed) return { from: 'crew', ...fixed };
  const found = graph(question);
  if (found && !found.refused)
    return { from: 'graph', understood: found.understood, text: found.text };
  if (!agent)
    return {
      from: 'none',
      text: `Neither crew nor the graph could answer that exactly.${found ? `\n\nThe graph's nearest:\n${found.text}` : ''}`,
    };
  const reply = await runAgent(
    mainRoot(cfg),
    agentArgs(ANSWERER, 'crew-answerer', ANSWERER_TOOLS),
    brief(question, found),
    { bin },
  );
  if (reply.error) return { from: 'none', text: `The agent could not answer: ${reply.error}` };
  return { from: 'agent', text: reply.text.trim() };
};

const SOURCE = {
  crew: "from crew's own state",
  graph: "from the memory graph's planner",
  agent: 'from a read-only agent, given what crew and the graph found',
  none: 'not answered',
};

export const run = async (cfg, args = []) => {
  const question = args
    .filter((a) => !a.startsWith('--'))
    .join(' ')
    .trim();
  if (!question) {
    console.error(USAGE);
    return 2;
  }
  const answer = await ask(cfg, question, { agent: !args.includes('--no-agent') });
  if (args.includes('--json')) {
    console.log(JSON.stringify(answer, null, 2));
  } else {
    console.log(
      `(${SOURCE[answer.from]}${answer.understood ? `; read as: ${answer.understood}` : ''})`,
    );
    console.log(answer.text);
  }
  return answer.from === 'none' ? 1 : 0;
};
