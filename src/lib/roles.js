// What each role may do, beyond the `files:` contract the scope hook holds.
//
// A worker builds one task on its own branch: it never pushes, merges, moves
// to another branch or approves work, all of which belong to the person. The
// orchestrator coordinates; what it should never do is not yet known, so its
// rules start as a log of what they would have refused (`roles.orchestrator:
// "log"`), and are enforced only once that log shows them to be right.
//
// Command matching splits a shell line into its simple commands and reads the
// words. It catches mistakes; a determined agent could get past it, and it is
// not meant as a security boundary.

import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { worktrees } from './changes.js';
import { statuses } from './config.js';
import { git } from './git.js';
import { branchFor } from './handover.js';
import { readTasks } from './task.js';
import { mainRoot, taskFor, taskPath, taskTrees } from './worktrees.js';

const SEPARATORS = /(&&|\|\||;|\||\n|\$\(|`|\(|\))/;

const wordsOf = (part) => {
  const words = part
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
  let i = 0;
  while (i < words.length && /^[A-Za-z_]\w*=/.test(words[i])) i++;
  return words.slice(i);
};

// Where `cd` or `git -C` would land, or null if the words alone do not say.
const towards = (dir, to) => {
  if (to === '-' || /[$*?]/.test(to)) return null;
  const path = to.replace(/^~(?=\/|$)/, homedir());
  if (isAbsolute(path)) return path;
  return dir && resolve(dir, path);
};

// Each simple command with the folder in force for it. A `cd` in brackets ends with them.
const commandsIn = (line, cwd) => {
  const out = [];
  const outer = [];
  let dir = cwd;
  for (const [i, part] of String(line ?? '')
    .split(SEPARATORS)
    .entries()) {
    if (i % 2) {
      if (part === '(' || part === '$(') outer.push(dir);
      else if (part === ')' && outer.length) dir = outer.pop();
      continue;
    }
    const words = wordsOf(part);
    if (!words.length) continue;
    out.push({ words, dir });
    if (words[0] === 'cd') {
      const to = words.slice(1).find((w) => w === '-' || !w.startsWith('-'));
      dir = towards(dir, to ?? '~');
    }
  }
  return out;
};

/** The simple commands in a shell line, each as its words, with leading `VAR=value` dropped. */
export const commands = (line) => commandsIn(line, null).map((c) => c.words);

// git's own options before the subcommand: `git -C dir push`, `git -c k=v merge`.
const gitArgs = (words) => {
  if (words[0] !== 'git') return null;
  let i = 1;
  while (i < words.length && words[i].startsWith('-')) {
    i += ['-C', '-c', '--git-dir', '--work-tree'].includes(words[i]) ? 2 : 1;
  }
  return words.slice(i);
};

// The folder a git command acts in: each `-C` moves on from the one before.
const gitDir = (words, dir) => {
  let at = dir;
  for (let i = 1; i < words.length && words[i].startsWith('-'); i++) {
    if (words[i] === '-C') at = towards(at, words[i + 1] ?? '');
    if (['-C', '-c', '--git-dir', '--work-tree'].includes(words[i])) i++;
  }
  return at;
};

// `crew …`, `npx crew …`, `npx --no-install crew …`, `node …/cli.js …`.
const crewArgs = (words) => {
  const at = words.findIndex(
    (w, i) => /(^|\/)crew$/.test(w) || w === '@stucm/pit-crew' || (i && /(^|\/)cli\.js$/.test(w)),
  );
  if (at < 0) return null;
  const before = words.slice(0, at);
  const launcher = before.every(
    (w) => ['npx', 'node', 'pnpm', 'yarn', 'exec'].includes(w) || w.startsWith('-'),
  );
  return launcher ? words.slice(at + 1) : null;
};

const isBranch = (root, name) =>
  git(['show-ref', '--verify', '--quiet', `refs/heads/${name}`], root) !== null ||
  git(['show-ref', '--verify', '--quiet', `refs/remotes/${name}`], root) !== null;

const HEAD_RELATIVE = /^(HEAD|@)([~^]\d*)*$|^ORIG_HEAD$/;

const rule = (name, reason) => ({ rule: name, reason });

// Landing, approving and signing off are for the person's own chats, wherever the command would run.
const personOnly = (words) => {
  const [noun, , verb, key, value] = crewArgs(words) ?? [];
  if (noun === 'land')
    return rule(
      'worker-land',
      'A worker does not land its task. Hand back; the chat that ran the task lands it, from the main checkout.',
    );
  const approves =
    ((noun === 'task' || noun === 'work') && verb === 'approve') ||
    (noun === 'task' && verb === 'signoff') ||
    (noun === 'task' && verb === 'set' && key === 'status' && value === 'approved');
  if (approves)
    return rule(
      'worker-approve',
      'Approval and sign-off are the person’s, never a worker’s. If the spec is wrong, block the task and say why.',
    );
  return null;
};

/** Why no subagent and no worker may run this shell line, or null. */
export const checkPersonOnly = (line) => {
  for (const words of commands(line)) {
    const refusal = personOnly(words);
    if (refusal) return refusal;
  }
  return null;
};

/**
 * Why a worker may not run this simple command, or null. `own` is the task's
 * branch, which it may always return to.
 */
const workerRefusal = (words, { root, own }) => {
  const g = gitArgs(words);
  if (g) {
    const [sub, ...rest] = g;
    const first = rest.find((w) => !w.startsWith('-'));
    if (sub === 'push')
      return rule(
        'worker-push',
        'A worker does not push. Run the gate and hand back; the person merges and pushes.',
      );
    if (sub === 'merge' || sub === 'pull')
      return rule(
        'worker-merge',
        `A worker does not ${sub}. If the task needs work from another branch, block it: npx crew task <id> block scope "<why>".`,
      );
    if (sub === 'switch' || sub === 'checkout') {
      if (rest.includes('--detach') || (sub === 'switch' && rest.includes('-d'))) return null;
      if (rest.includes('--')) return null; // restoring files, not moving
      const creates = rest.some((w) =>
        ['-c', '-C', '-b', '-B', '--create', '--orphan'].includes(w),
      );
      const target = first;
      if (creates || (target && target !== own && (sub === 'switch' || isBranch(root, target))))
        return rule(
          'worker-branch',
          `A worker stays on its task branch${own ? ` (${own})` : ''}. To finish, \`git switch --detach\`; anything that needs another branch goes back to the person.`,
        );
      return null;
    }
    if (sub === 'branch' && rest.some((w) => ['-d', '-D', '--delete'].includes(w)))
      return rule('worker-branch-delete', 'A worker does not delete branches; close-out does.');
    if (sub === 'reset' && rest.includes('--hard') && first && !HEAD_RELATIVE.test(first))
      return rule(
        'worker-reset',
        `A worker resets only within its own history (HEAD~n), not to ${first}.`,
      );
    return null;
  }

  return personOnly(words);
};

/** Why a worker may not run this shell line, or null. */
export const checkWorkerCommand = (line, context) => {
  for (const words of commands(line)) {
    const refusal = workerRefusal(words, context);
    if (refusal) return refusal;
  }
  return null;
};

/**
 * A background agent's shell line, each command held to the worktree it runs in:
 * its hook's `cwd` is the parent chat's. `treeAt` gives `{ root, own }` for a
 * folder in a task worktree, else null. `inTask` says any command ran in one.
 */
export const checkAgentCommand = (line, cwd, treeAt) => {
  let inTask = false;
  for (const { words, dir } of commandsIn(line, cwd)) {
    const g = gitArgs(words);
    if (!g && !crewArgs(words)) continue;
    const at = g ? gitDir(words, dir) : dir;
    const tree = at && treeAt(at);
    if (!tree) continue;
    inTask = true;
    const found = workerRefusal(words, tree);
    if (found) return { inTask, found };
  }
  return { inTask, found: null };
};

/** Is `path` the folder `dir` or inside it? */
export const within = (dir, path) => {
  const rel = relative(dir, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/**
 * The config as seen from the task worktree holding `path`, or null: the home,
 * git's main checkout and a worktree on no task's branch are nobody's.
 */
export const taskTreeAt = (cfg, path) => {
  const trees = worktrees(cfg.root);
  let tree = null;
  // The longest match: a worktree under .claude/worktrees sits inside the main checkout.
  for (const t of trees)
    if (within(t.path, path) && t.path.length > (tree?.path.length ?? 0)) tree = t;
  const home = mainRoot(cfg);
  if (!tree || tree === trees[0] || tree.path === home) return null;
  const at = { ...cfg, root: tree.path, home };
  return taskForBranch(at, tree.branch) ? at : null;
};

const inDir = (rel, dir) => {
  const clean = dir.replace(/\/+$/, '');
  return rel === clean || rel.startsWith(clean + sep) || rel.startsWith(clean + '/');
};

/**
 * Why the orchestrator should not write this repository-relative path, or
 * null. It writes plans, specs, work files and the repository's own notes;
 * code belongs to a task.
 */
export const checkOrchestratorWrite = (rel, cfg) => {
  if (rel.startsWith('..')) return null;
  const own = [cfg.tasksDir, join('.claude', 'crew'), cfg.plansDir].filter(Boolean);
  if (own.some((dir) => inDir(rel, dir))) return null;
  if (!rel.includes('/') && !rel.includes(sep) && rel.endsWith('.md')) return null;
  return rule(
    'orchestrator-implements',
    `The orchestrator does not edit ${rel}: spec it as a task, or fix it inline only if it is a typo-sized change the person asked for.`,
  );
};

/** Why the orchestrator should not run this shell line, or null. */
export const checkOrchestratorCommand = (line, { root, branch, baseBranch }) => {
  for (const words of commands(line)) {
    const g = gitArgs(words);
    if (g?.[0] !== 'commit' || branch !== baseBranch) continue;
    const merging = git(['rev-parse', '-q', '--verify', 'MERGE_HEAD'], root) !== null;
    if (!merging)
      return rule(
        'orchestrator-commits',
        `The orchestrator does not commit to ${baseBranch} outside a merge: the change belongs on a task branch.`,
      );
  }
  return null;
};

/** The task file a branch belongs to, by its `branch:` field, or null. */
export const taskForBranch = (cfg, branch) => {
  if (!branch || branch === cfg.baseBranch) return null;
  const tasks = readTasks(join(mainRoot(cfg), cfg.tasksDir));
  // Several tasks can share a branch: the one being worked on, else one not finished.
  const mine = tasks.filter((t) => branchFor(cfg, t) === branch);
  const task =
    mine.find((t) => t.meta.status === 'building') ??
    mine.find((t) => t.meta.status === 'review') ??
    mine.find((t) => !statuses(cfg)[t.meta.status]?.terminal) ??
    // Finished, and still in its worktree. The home on a finished task's branch is the person's.
    (mainRoot(cfg) === cfg.root ? null : mine[0]);
  return task ? taskPath(cfg, task.file) : null;
};

/** Is this checkout a task's worktree, on its branch or detached as a finished worker leaves it? */
export const inTaskTree = (cfg) => {
  const home = { ...cfg, root: mainRoot(cfg) };
  const tree = taskTrees(home).find((t) => t.path === cfg.root);
  return Boolean(tree && taskFor(home, readTasks(join(home.root, cfg.tasksDir)), tree));
};

/**
 * Which role this session plays: a worker on a task branch in a worktree, the
 * orchestrator when it holds the claim, otherwise none, and a session with no
 * role is left alone. A worker always runs in a worktree: the main checkout on
 * a task branch is the person trying the work, not a worker.
 */
export const roleFor = (cfg, branch, sessionId, claim, inWorktree = true, leading = false) => {
  if (inWorktree && taskForBranch(cfg, branch)) return 'worker';
  if (sessionId && claim?.session === sessionId) return 'orchestrator';
  if (leading) return 'lead';
  return null;
};

/** The path relative to the repository, with forward slashes. */
export const repoPath = (root, path) => relative(root, path).split(sep).join('/');
