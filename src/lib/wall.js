// What the pit wall shows, read from the files the loop already keeps. The
// task files stay the source of truth; wall.json adds only the chats and
// suggestions a person makes on them.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { declaredFiles } from './task.js';
import { mainRoot, readLiveTasks } from './worktrees.js';

export const WORK_DIR = join('.claude', 'crew', 'work');
export const STATE_FILE = join('.claude', 'crew', 'wall.json');
const MAX_BYTES = 512 * 1024;
const HIDDEN = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build']);

/**
 * A repo-relative path, resolved and checked to stay inside the repository —
 * symlinks included — or null. Every path a caller names goes through this.
 */
export const safePath = (root, rel) => {
  if (typeof rel !== 'string' || rel.includes('\0')) return null;
  const top = realpathSync(root);
  const full = resolve(top, rel.replace(/^\/+/, ''));
  if (full !== top && !full.startsWith(top + sep)) return null;
  // A path that does not exist yet can still sit under a symlink that leads
  // out, so check the nearest part of it that does exist.
  let probe = full;
  while (!existsSync(probe)) probe = dirname(probe);
  const real = realpathSync(probe);
  if (real !== top && !real.startsWith(top + sep)) return null;
  return probe === full ? real : full;
};

/** `## Heading` → body, for the sections of a task file. */
export const sections = (text) => {
  const out = {};
  let name = null;
  for (const line of text.replace(/^---[\s\S]*?\n---\n?/, '').split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      name = heading[1];
      out[name] = [];
    } else if (name) out[name].push(line);
  }
  for (const key of Object.keys(out)) {
    out[key] = out[key]
      .join('\n')
      .replace(/<!--[\s\S]*?-->/g, '')
      .trim();
  }
  return out;
};

// The five labelled lines of a card, the part of a task the person approves.
const CARD_LINES = ['What changes', 'How to check', 'I assumed', "Won't do", 'Files'];
const CARD_WORDS = 150;

/** The task's card, or ''. Cut at `# Build notes`, which `sections` would take in. */
export const cardOf = (task) => (sections(task.text).Card ?? '').split(/^# /m)[0].trim();

/** One labelled line of a card, with the lines it wraps onto. */
export const cardLine = (card, label) =>
  new RegExp(`^\\*\\*${label}:\\*\\*[ \\t]*(.+(?:\\n(?!\\*\\*).+)*)`, 'm').exec(card)?.[1].trim();

/** What keeps the card from being approved; empty when nothing does. */
export const cardProblems = (task) => {
  const card = cardOf(task);
  if (!card) return ['it has no `## Card`'];
  const out = [];
  for (const label of CARD_LINES) {
    const text = cardLine(card, label);
    if (!text) out.push(`its card has no **${label}:** line`);
    else if (/^<[\s\S]*>$/.test(text))
      out.push(`its **${label}:** line is still the template's placeholder`);
  }
  const words = card.split(/\s+/).length;
  if (words > CARD_WORDS) out.push(`its card is ${words} words, over ${CARD_WORDS}`);
  return out;
};

/** Why a draft cannot be approved, one line each with how to fix it; empty when it can. */
export const cardRefusal = (task) =>
  cardProblems(task).map(
    (problem) => `task ${task.id}: ${problem} — add or fix it with \`crew task ${task.id} write\``,
  );

/** The items of a markdown list, or the body as one item if it is prose. */
export const items = (body = '') => {
  // A bare `-` is the template's empty list item, not content.
  const lines = body.split('\n').filter((line) => !['', '-'].includes(line.trim()));
  const listed = lines
    .map((line) => /^\s*(?:[-*]|\d+\.)\s+(?:\[[ x]\]\s+)?(.*)$/.exec(line)?.[1])
    .filter(Boolean);
  if (listed.length) return listed;
  return lines.length ? [lines.join('\n').trim()] : [];
};

// `path/to/file.py` or `path/to/file.py:78`, as a spec writes them. Only paths
// that exist are kept, so prose that happens to contain a slash is not a link.
const MENTION = /(?<![\w/.-])((?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]+)(?::(\d+))?/g;

export const mentions = (root, text) => {
  const found = new Map();
  for (const [, path, line] of text.matchAll(MENTION)) {
    const key = `${path}:${line ?? ''}`;
    if (found.has(key)) continue;
    const full = safePath(root, path);
    if (full && existsSync(full)) found.set(key, { path, line: line ? Number(line) : null });
  }
  return [...found.values()];
};

/** One task as the pit wall draws it. */
export const taskView = (root, task) => {
  const part = sections(task.text);
  const card = cardOf(task);
  const assumed = items(part.Assumed);
  const files = declaredFiles(task).map((path) => {
    const full = safePath(root, path);
    return { path, exists: Boolean(full && existsSync(full)) };
  });
  const declared = new Set(files.map((f) => f.path));
  return {
    id: task.id,
    file: relative(root, task.path),
    slug: task.meta.slug ?? '',
    title: task.title,
    status: task.meta.status ?? 'draft',
    model: task.meta.model ?? null,
    env: task.meta.env ?? null,
    branch: task.meta.branch ?? null,
    part: task.meta.part ?? null,
    work: task.meta.work ?? null,
    blocked: task.meta.blocked ?? null,
    blockedBy: task.meta['blocked-by'] ?? null,
    files,
    goal: part.Goal ?? '',
    background: part.Background ?? '',
    card,
    assumed: assumed.length ? assumed : items(cardLine(card, 'I assumed')),
    approach: items(part.Approach),
    outOfScope: items(part['Out of scope']),
    done: items(part['Definition of done']),
    scoutRequests: items(part['Scout requests']),
    reviewRounds: part['Review rounds'] ?? '',
    mentions: mentions(root, task.text).filter((m) => !declared.has(m.path) || m.line),
  };
};

const readJson = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fallback;
  }
};

export const readState = (root) => readJson(join(root, STATE_FILE), {});

export const writeState = (root, state) => {
  const path = join(root, STATE_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
};

/**
 * Every piece of work recorded in this repository, newest first. Each one is
 * `.claude/crew/work/<slug>.json`, and a task joins it with `work: <slug>`.
 */
export const readWorks = (root) => {
  const found = [];
  const dir = join(root, WORK_DIR);
  let names = [];
  try {
    names = readdirSync(dir).filter((name) => /^[\w-]+\.json$/.test(name));
  } catch {}
  for (const name of names) {
    const work = readJson(join(dir, name), null);
    if (work)
      found.push({ ...work, slug: name.slice(0, -5), updated: statSync(join(dir, name)).mtimeMs });
  }
  return found.sort((a, b) => b.updated - a.updated);
};

/** Everything the pit wall needs in one read. */
export const snapshot = (cfg) => ({
  project: cfg.project,
  models: cfg.models,
  works: readWorks(mainRoot(cfg)),
  tasks: readLiveTasks(cfg).map((task) => taskView(cfg.root, task)),
  state: readState(cfg.root),
});

/** A file's lines, for the viewer. Refuses directories, binaries and giants. */
export const readSource = (root, rel) => {
  const full = safePath(root, rel);
  if (!full || !existsSync(full)) return { error: 'not found' };
  const info = statSync(full);
  if (info.isDirectory()) return { error: 'a directory' };
  const buffer = readFileSync(full).subarray(0, MAX_BYTES);
  if (buffer.includes(0)) return { error: 'a binary file' };
  return {
    path: relative(realpathSync(root), full),
    lines: buffer.toString('utf8').split(/\r?\n/),
    truncated: info.size > MAX_BYTES,
  };
};

/** One directory level, folders first, without the noise nobody browses. */
export const listDir = (root, rel = '') => {
  const full = safePath(root, rel || '.');
  if (!full || !existsSync(full) || !statSync(full).isDirectory()) return { error: 'not found' };
  const top = realpathSync(root);
  const entries = readdirSync(full, { withFileTypes: true })
    .filter((entry) => !HIDDEN.has(entry.name))
    .map((entry) => ({
      name: entry.name,
      path: relative(top, join(full, entry.name)),
      dir: entry.isDirectory(),
    }))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  return { path: relative(top, full), entries };
};

// The fixer edits, commits and rewrites its own branch. Nothing else: no
// push, no other git verbs, no shell beyond the gate.
const FIXER_TOOLS = [
  'Read',
  'Grep',
  'Glob',
  'Edit',
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git add:*)',
  'Bash(git commit:*)',
  'Bash(git rebase:*)',
  'Bash(crew gate:*)',
  'Bash(npx crew gate:*)',
];

/**
 * One of crew's agents as a `claude -p` invocation. Its own agent file is the
 * prompt, so the caller talks to exactly the agent the loop spawns, with only
 * the tools listed here, whatever the caller's settings allow. The message
 * goes in on stdin, where nothing in it can be read as a flag.
 */
export const agentArgs = (agentFile, name, tools, sessionId) => {
  const text = readFileSync(agentFile, 'utf8');
  const meta = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
  const field = (key) => new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(meta)?.[1]?.trim();
  const prompt = text.replace(/^---\n[\s\S]*?\n---\n/, '').trim();
  const agents = { [name]: { description: field('description') ?? name, prompt } };
  const args = [
    '-p',
    '--output-format',
    'json',
    '--agents',
    JSON.stringify(agents),
    '--agent',
    name,
    '--model',
    field('model') ?? 'sonnet',
    '--permission-mode',
    'dontAsk',
    '--allowedTools',
    ...tools,
  ];
  if (!tools.some((t) => t === 'Edit' || t.startsWith('Edit(')))
    args.push('--disallowedTools', 'Edit', 'Write', 'NotebookEdit');
  if (sessionId) args.push('--resume', sessionId);
  return args;
};

export const fixerArgs = (agentFile) => agentArgs(agentFile, 'crew-fixer', FIXER_TOOLS);
