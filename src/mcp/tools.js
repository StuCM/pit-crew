// The tools crew's MCP server offers to the read-only agents (scout,
// challenger, reviewer). Each does one bounded read, or runs a command the
// project configured, so an agent that has these and no shell can look at the
// repository, its history and the memory graph, and can change none of them.
//
// Arguments come from a model. Every command runs as an argv array, never
// through a shell; a value git could read as an option is attached to its flag
// (`--grep=…`) or placed after `--`; and a value passed to crew may not start
// with `-`. Only run_verify and run_prepare use a shell, and their one argument,
// a task id, never reaches it: they run what crew.config.json says.

import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../lib/config.js';
import { branchTip, git, headSha } from '../lib/git.js';
import { findTask } from '../lib/handover.js';
import { bookkeeping } from '../lib/task.js';
import { isGone, mainRoot, readLiveTasks, taskFor, taskTrees } from '../lib/worktrees.js';

export const LOG_LIMIT = { default: 50, max: 300 };

/** Output longer than this is cut, with a line saying so: a tool that floods the context is no tool. */
export const MAX_OUTPUT = 40_000;

const CLI = fileURLToPath(new URL('../cli.js', import.meta.url));

/** A model's limit as a whole number within bounds, or the default. */
export const clamp = (value, { default: fallback, max }) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The head of a long output, and how to get less of it. */
export const capped = (out, hint = 'narrow it with a path') =>
  out.length > MAX_OUTPUT
    ? `${out.slice(0, MAX_OUTPUT)}\n… cut at ${MAX_OUTPUT} of ${out.length} characters; ${hint}`
    : out;

/** The tail, for a test run: the failures are at the end. */
const tail = (out) =>
  out.length > MAX_OUTPUT
    ? `… the first ${out.length - MAX_OUTPUT} characters cut\n${out.slice(-MAX_OUTPUT)}`
    : out;

const refuseOption = (name, value) =>
  value.startsWith('-') ? { error: `${name} may not start with "-"` } : null;

const config = (root) => {
  try {
    return loadConfig(root);
  } catch (err) {
    return { error: err.message };
  }
};

/** A task by id, with its worktree's config, or why there is no worktree to work in. */
const taskBench = (root, id) => {
  if (!/^\d+$/.test(String(id))) return { error: 'task: give the task id, digits only' };
  const cfg = config(root);
  if (cfg.error) return cfg;
  const task = findTask(cfg, String(id));
  if (!task) return { error: `no task ${id}` };
  const main = { ...cfg, root: mainRoot(cfg) };
  const tree = taskTrees(cfg).find((t) => !isGone(t) && taskFor(main, [task], t));
  if (!tree) return { error: `task ${task.id} has no worktree` };
  const own = config(tree.path);
  return own.error ? own : { task, cfg: own };
};

/** Where run_prepare and run_verify may run: the config of that checkout, or a refusal. */
const runBench = (root, id) => {
  if (id === undefined) {
    const cfg = config(root);
    if (cfg.error) return cfg;
    // The server's checkout is the parent chat's: with work in flight, it is not the code to test.
    const busy =
      cfg.root === mainRoot(cfg) &&
      readLiveTasks(cfg).filter((t) => ['building', 'review'].includes(t.meta.status));
    if (busy?.length)
      return {
        error: `pass task: ${busy.map((t) => t.id).join(', ')} is building or in review, and ${cfg.root} is not its worktree`,
      };
    return { cfg };
  }

  const found = taskBench(root, id);
  if (found.error) return found;
  const { task, cfg } = found;
  const { branch } = task.meta;
  const head = headSha(cfg.root);
  const tip = branchTip(branch, cfg.root);
  if (!tip || head !== tip)
    return { error: `${cfg.root} is at ${head}, not the tip of ${branch} (${tip ?? 'no branch'})` };
  const unbooked = bookkeeping(cfg, task).map((file) => `:(exclude)${file}`);
  const uncommitted = git(['status', '--porcelain', '--', '.', ...unbooked], cfg.root);
  if (uncommitted === null) return { error: `git status failed in ${cfg.root}` };
  if (uncommitted.trim())
    return { error: `${cfg.root} has uncommitted changes:\n${uncommitted.trimEnd()}` };
  return { cfg };
};

/** Commits, newest first, matching all of the filters given. */
export const gitLog = (root, { grep, symbol, path, limit } = {}) => {
  const args = [
    'log',
    `--max-count=${clamp(limit, LOG_LIMIT)}`,
    '--date=short',
    '--format=%h %ad %an  %s',
  ];
  if (text(grep)) args.push('--regexp-ignore-case', `--grep=${grep}`);
  if (text(symbol)) args.push(`-S${symbol}`);
  if (text(path)) args.push('--', path);
  const out = git(args, root);
  if (out === null)
    return { error: 'git log failed: is this a git repository, and the path in it?' };
  return { text: out.trim() || 'no commits match' };
};

const REF = /^[\w./~^@{}-]+$/;

/** One commit: its message and the files it changed, or its diff limited to one path. */
export const gitShow = (root, { commit, path } = {}) => {
  const ref = text(commit);
  if (!ref || !REF.test(ref) || ref.startsWith('-'))
    return { error: 'commit: give a sha or a ref name' };
  const args = text(path)
    ? ['show', '--format=%h %ad %an%n%n%B', '--date=short', ref, '--', path]
    : ['show', '--stat', '--format=%h %ad %an%n%n%B', '--date=short', ref];
  const out = git(args, root);
  if (out === null) return { error: `git show ${ref} failed: no such commit?` };
  return { text: capped(out.trim(), 'pass a path to see one file') };
};

/** What a task's branch, or a named one, or the checked-out one, changed since it left the base branch. */
export const gitDiffBase = (root, { path, stat, branch, task } = {}) => {
  const found = task === undefined ? null : taskBench(root, task);
  if (found?.error) return found;
  if (found && !found.task.meta.branch) return { error: `task ${task} names no branch` };
  const cfg = found?.cfg ?? config(root);
  const base = cfg.error ? 'main' : cfg.baseBranch;
  const head = found?.task.meta.branch ?? text(branch) ?? 'HEAD';
  if (!REF.test(head) || head.startsWith('-')) return { error: 'branch: give a branch name' };
  const args = ['diff', ...(stat ? ['--stat'] : []), `${base}...${head}`];
  if (text(path)) args.push('--', path);
  const out = git(args, root);
  if (out === null)
    return {
      error: `git diff ${base}...${head} failed: is there a ${base} branch, and a ${head}?`,
    };
  return { text: capped(out.trim() || 'no changes', 'pass stat: true, then one path at a time') };
};

/** `crew <args>`, run as its own process so its output never reaches the protocol stream. */
const crew = (root, args) => {
  try {
    const out = execFileSync(process.execPath, [CLI, ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000,
      maxBuffer: 16 << 20,
    });
    return { text: capped(out.trim() || '(nothing)') };
  } catch (err) {
    const said = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim();
    return { error: capped(said || err.message) };
  }
};

const words = (value, name) => {
  const given = text(value);
  if (!given) return { error: `${name}: required` };
  return refuseOption(name, given) ?? { value: given };
};

export const graphChain = (root, { text: about, depth } = {}) => {
  const got = words(about, 'text');
  if (got.error) return got;
  return crew(root, [
    'graph',
    'chain',
    got.value,
    `--depth=${clamp(depth, { default: 2, max: 3 })}`,
  ]);
};

export const graphFiles = (root, { paths } = {}) => {
  const list = (Array.isArray(paths) ? paths : [paths]).map(text).filter(Boolean);
  if (!list.length) return { error: 'paths: give at least one' };
  const wrong = list.find((p) => p.startsWith('-'));
  if (wrong) return { error: `paths may not start with "-": ${wrong}` };
  return crew(root, ['graph', 'files', ...list]);
};

const named =
  (command) =>
  (root, { name } = {}) => {
    if (!text(name)) return crew(root, command);
    const got = words(name, 'name');
    return got.error ? got : crew(root, [...command, got.value]);
  };

/** The configured commands, run in order; the output says where, then the tail with the exit status. */
const runConfigured = (root, id, pick) => {
  const bench = runBench(root, id);
  if (bench.error) return bench;
  const { cfg } = bench;
  const where = `in ${cfg.root} at ${headSha(cfg.root)}\n`;
  const commands = pick(cfg);
  if (!commands.length) return { text: `${where}nothing configured` };
  const out = [];
  for (const command of commands) {
    out.push(`$ ${command}`);
    try {
      out.push(
        execSync(command, {
          cwd: cfg.root,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 30 * 60_000,
          maxBuffer: 64 << 20,
        }).trim(),
        'exit 0',
      );
    } catch (err) {
      out.push(`${err.stdout ?? ''}${err.stderr ?? ''}`.trim(), `exit ${err.status ?? 'killed'}`);
      return { error: where + tail(out.filter(Boolean).join('\n')) };
    }
  }
  return { text: where + tail(out.filter(Boolean).join('\n')) };
};

const NO_ARGS = { type: 'object', additionalProperties: false, properties: {} };

const TASK_ID = { type: 'string', description: 'The task id, digits only, e.g. "007".' };
const TASK_ARGS = { type: 'object', additionalProperties: false, properties: { task: TASK_ID } };

/** Every tool: its name, what it is for, its arguments, and what it runs. */
export const TOOLS = [
  {
    name: 'git_log',
    description:
      'Commits in this repository, newest first, as "<sha> <date> <author>  <subject>". Filter by message (grep, case-insensitive), by a string added or removed in the diff (symbol, like git log -S), and by path. Use it to find the same fix done before, or who wrote a file and when.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        grep: {
          type: 'string',
          description: 'A regular expression the commit message must match.',
        },
        symbol: {
          type: 'string',
          description: 'A string whose count of occurrences the commit changed.',
        },
        path: { type: 'string', description: 'Only commits touching this file or directory.' },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: LOG_LIMIT.max,
          description: `How many commits, at most (default ${LOG_LIMIT.default}).`,
        },
      },
    },
    run: gitLog,
  },
  {
    name: 'git_show',
    description:
      'One commit: its message and the files it changed (like git show --stat), or, with path, its diff for that one path. Use it to read the shape of a previous fix.',
    inputSchema: {
      type: 'object',
      required: ['commit'],
      additionalProperties: false,
      properties: {
        commit: { type: 'string', description: 'A sha or a ref name.' },
        path: { type: 'string', description: 'Show the diff of this file only.' },
      },
    },
    run: gitShow,
  },
  {
    name: 'git_diff_base',
    description:
      "What a task branch changed since it left the project's base branch (git diff <base>...<branch>). Pass the task id (or a branch), and stat: true for the file list first, then one path at a time.",
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        task: TASK_ID,
        branch: {
          type: 'string',
          description:
            "The task's branch, from its frontmatter; the checked-out branch if left out.",
        },
        stat: { type: 'boolean', description: 'Only the files and line counts.' },
        path: { type: 'string', description: 'Only this file or directory.' },
      },
    },
    run: gitDiffBase,
  },
  {
    name: 'graph_chain',
    description:
      'Follow the memory graph from the nodes that best match the text, the best-scoring edges at each hop. Read its last lines: they say where it stopped short.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      additionalProperties: false,
      properties: {
        text: { type: 'string', description: 'A lead, in two or three words.' },
        depth: { type: 'integer', minimum: 1, maximum: 3, description: 'Hops (default 2).' },
      },
    },
    run: graphChain,
  },
  {
    name: 'graph_files',
    description: 'What the memory graph has recorded against these exact paths: traps, decisions.',
    inputSchema: {
      type: 'object',
      required: ['paths'],
      additionalProperties: false,
      properties: { paths: { type: 'array', items: { type: 'string' }, minItems: 1 } },
    },
    run: graphFiles,
  },
  {
    name: 'graph_traps',
    description: 'Patterns (traps, anti-patterns) the memory graph holds for this project.',
    inputSchema: NO_ARGS,
    run: (root) => crew(root, ['graph', 'traps']),
  },
  {
    name: 'graph_decisions',
    description: 'Decisions the memory graph holds for this project, with their reasons.',
    inputSchema: NO_ARGS,
    run: (root) => crew(root, ['graph', 'decisions']),
  },
  {
    name: 'graph_tree',
    description:
      "This project's plans in the memory graph: each destination, its decisions and what is out of scope.",
    inputSchema: NO_ARGS,
    run: (root) => crew(root, ['graph', 'tree']),
  },
  {
    name: 'crew_plan',
    description:
      'The planning maps: with name, the part a task builds (a task file path, or a part id); without, every plan.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { name: { type: 'string', description: 'A task file path or a part id.' } },
    },
    run: named(['plan']),
  },
  {
    name: 'crew_work',
    description:
      'A piece of work: its brief, the road not taken, the challenge, decisions, raised questions and every task in it. Without name, the list of works.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { name: { type: 'string', description: 'The work slug.' } },
    },
    run: named(['work']),
  },
  {
    name: 'run_prepare',
    description:
      'Run the project\'s configured prepare steps (fixtures, seeds, installs) in the task\'s worktree. The output starts with where it ran, as "in <path> at <sha>".',
    inputSchema: TASK_ARGS,
    run: (root, { task } = {}) => runConfigured(root, task, (cfg) => cfg.prepare ?? []),
  },
  {
    name: 'run_verify',
    description:
      "Run the project's configured verify command in the task's worktree and return where it ran, then the end of its output with the exit status. Run run_prepare first.",
    inputSchema: TASK_ARGS,
    run: (root, { task } = {}) =>
      runConfigured(root, task, (cfg) => (cfg.verify ? [cfg.verify] : [])),
  },
];
