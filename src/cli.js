#!/usr/bin/env node
// One entry point. Everything crew knows how to do without a model.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_PATH, loadConfig } from './lib/config.js';
import { repoRoot } from './lib/git.js';

// The two commands git calls. They run wherever git runs them, so they are
// the only ones allowed to do nothing at all.
const HOOKS = new Set(['commit-msg', 'pre-commit']);

const USAGE = `crew — a task loop for agents

  crew init                 install crew into this repository
  crew init --global        install the git hooks once, for every repository
  crew init --list          the sections, and how to leave one out
  crew doctor               is this installation actually wired up?

  crew spec-template        print the task template, for a new spec
  crew graph <what>         read the memory graph: prime, prefs, traps,
                            decisions, files <path...>, find <text>,
                            chain <text>; propose <work> [--write] queues
                            the work's decisions for the graph
  crew collisions <task>    unmerged branches already touching its files:
  crew preflight [env]      what this machine can and cannot prove
  crew plan [task|part]     the plan map slice bearing on a task

  crew gate <task>          prepare + scope + verify, then stamp the commit
  crew gate --check <task>  has the gate passed on the code that is here?
  crew scope <task> [base]  changed files against the spec's files:
  crew dispatch <id>        cut an approved task's worktree and print its card (--json)
  crew review <task>        open a review round, refusing one past the limit
  crew board                render BOARD.md from the task files (--json: print them instead)
  crew log <task> <event>   append one line to the cost log
  crew task new <slug>      write the next task file, with an id no other chat can take
  crew task <id> <change>   set status|model|env, approve, or edit (JSON on stdin)
  crew task <id> card       the title and card, what the person approves
  crew work [slug]          a piece of work's decision card and tasks
  crew work <slug> approve  approve the card and every draft task in it
  crew work <slug> decide   record a decision the person made, when they make it
  crew park <text>          park a tangent without making it a task (list, drop, promote)
  crew digest [slug]        where things stand: waiting on you, in flight, decided, parked
  crew front --json|--html <file>   the front door: what needs you, with an action on each
  crew ask "<question>"     ask the project: crew's state, then the graph, then a read-only agent
  crew open <id>            the task's worktree, on its branch, in your editor (ide)
  crew land <id> [pr|branch|merge]   take a finished task where the config's land says, and release its worktree
  crew tidy [--dry-run]     remove finished tasks' worktrees and branches, close finished work, file done tasks
                            (--worktrees: only the first part, as a chat starting does)
  crew changes <id|slug>    what a task or group changed, from git (--commit, --file, --grep)
  crew suggest <id> <path> <line|-> <note>   a change for crew fix to fold into its commit
  crew preview <id|group <slug>|main>   the one running preview shows this (init, status, keep, drop)
  crew fix <id>             apply a task's open suggestions to its branch with the fixer

  crew commit-msg <file>    the commit convention (git hook)
  crew pre-commit           staged-file format and lint (git hook)
  crew coordinator <cmd>    claim <session-id> [--force], show, release: this repo's coordinator chat (alias: orchestrator)
  crew hook scope           PreToolUse: refuse a write outside files:
  crew hook role            PreToolUse: hold each role to its rules (roles in config)
  crew hook session         SessionStart: route work through crew-spec
`;

// Loaded on demand: a git hook should not parse nine modules to check a
// subject line, and `init` has to run before there is a config to load.
const COMMANDS = {
  'commit-msg': () => import('./commands/commit-msg.js'),
  'pre-commit': () => import('./commands/pre-commit.js'),
  scope: () => import('./commands/scope-check.js'),
  board: () => import('./commands/board.js'),
  dispatch: () => import('./commands/dispatch.js'),
  preflight: () => import('./commands/preflight.js'),
  gate: () => import('./commands/gate.js'),
  doctor: () => import('./commands/doctor.js'),
  log: () => import('./commands/log.js'),
  task: () => import('./commands/task.js'),
  review: () => import('./commands/review.js'),
  graph: () => import('./commands/graph.js'),
  plan: () => import('./commands/plan.js'),
  fix: () => import('./commands/fix.js'),
  work: () => import('./commands/work.js'),
  park: () => import('./commands/park.js'),
  digest: () => import('./commands/digest.js'),
  front: () => import('./commands/front.js'),
  ask: () => import('./commands/ask.js'),
  land: () => import('./commands/land.js'),
  tidy: () => import('./commands/tidy.js'),
  open: () => import('./commands/open.js'),
  changes: () => import('./commands/changes.js'),
  preview: () => import('./commands/preview.js'),
  suggest: () => import('./commands/changes.js').then((m) => ({ run: m.suggest })),
  orchestrator: () => import('./commands/orchestrator.js'),
  coordinator: () => import('./commands/orchestrator.js'),
  init: () => import('./commands/init.js'),
  'spec-template': () => import('./commands/init.js').then((m) => ({ run: m.template })),
};

// What Claude Code puts on the hook's stdin: the session's id, and why it
// started (startup, resume, clear or compact). Nulls if there is nothing.
const sessionPayload = () => {
  try {
    if (process.stdin.isTTY) return { id: null, source: null };
    const payload = JSON.parse(readFileSync(0, 'utf8'));
    return { id: payload.session_id ?? null, source: payload.source ?? null };
  } catch {
    return { id: null, source: null };
  }
};

const main = async (argv) => {
  let [name, ...args] = argv;

  // `--help` anywhere means "tell me, do not do it". It used to be read only
  // in the first position, so `crew init --help` fell through to init and
  // wrote into a repository the reader was still deciding about.
  if (!name || name === 'help' || argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return name ? 0 : 2;
  }

  // Aliases for the two shapes that read better as their own verb.
  if (name === 'collisions') [name, args] = ['preflight', ['collisions', ...args]];
  if (name === 'hook') [name, args] = [`hook-${args[0] || ''}`, args.slice(1)];

  // Silent outside a crew repository, and never fatal: a session must start
  // whatever this hook thinks.
  if (name === 'hook-session') {
    try {
      const root = repoRoot();
      if (!root || !existsSync(join(root, CONFIG_PATH))) return 0;
      const { run } = await import('./commands/hook-session.js');
      const { id, source } = sessionPayload();
      return run(loadConfig(root), args, id, source);
    } catch {
      return 0;
    }
  }

  if (name === 'hook-scope' || name === 'hook-role') {
    // A hook must never break the session it is advising. Anything unexpected
    // means no decision, which leaves the normal permission flow in charge.
    try {
      const root = repoRoot();
      if (!root) return 0;
      // Roles are a crew project's rules; a repository without crew has none.
      if (name === 'hook-role' && !existsSync(join(root, CONFIG_PATH))) return 0;
      const { run } = await import(`./commands/${name}.js`);
      return run(loadConfig(root), args);
    } catch {
      return 0;
    }
  }

  const load = COMMANDS[name];
  if (!load) {
    console.error(`crew: unknown command "${name}"\n`);
    console.log(USAGE);
    return 2;
  }

  const { run } = await load();

  if (name === 'init') {
    // The machine-wide install and the section list are about this machine,
    // not about any one repository, so neither needs to be inside one.
    if (args.includes('--global') || args.includes('--list')) return run(null, args);
    const target = repoRoot();
    if (!target) {
      console.error('crew: not a git work tree');
      return 2;
    }
    return run(target, args);
  }

  const root = repoRoot();
  if (!root) {
    console.error('crew: not a git work tree');
    return 2;
  }

  try {
    return run(loadConfig(root), args);
  } catch (error) {
    // A git hook runs in every repository once core.hooksPath is global.
    // In one that does not use crew there is nothing to enforce, and a hook
    // that fails there is a hook the user turns off.
    if (error.crew && HOOKS.has(name) && !existsSync(join(root, CONFIG_PATH))) return 0;
    if (error.crew) {
      console.error(`crew: ${error.message}`);
      return 2;
    }
    throw error;
  }
};

// `process.exit` here truncated every output larger than a pipe buffer:
// stdout is asynchronous when it is a pipe, so `crew graph prime` delivered
// exactly 64KiB of a 648KB answer to a caller and nothing reported a fault.
// Setting the code and returning lets node exit once the stream has drained.
main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
