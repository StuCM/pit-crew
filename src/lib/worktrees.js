// Worktrees and the tasks in them: which task a worktree holds, whether its
// branch is merged, and where each task's one file is.

import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { CONFIG_PATH, loadConfig } from './config.js';
import { branches, branchTip, currentBranch, git, gitLines, isAncestor } from './git.js';
import { worktrees } from './changes.js';
import { bookkeeping, frontmatter, readTask, readTasks, TASK_FILE } from './task.js';

/** Where finished task files go: out of every view, still on disk, still holding their ids. */
export const DONE_DIR = 'done';

export const dirtyFiles = (path) => gitLines(['status', '--porcelain'], path);

export const isGone = (tree) => tree.prunable || !existsSync(tree.path);

export const baseRef = (cfg) =>
  [cfg.baseBranch, `origin/${cfg.baseBranch}`].find((ref) =>
    git(['rev-parse', '--verify', '--quiet', ref], cfg.root),
  ) ?? null;

/** The base branch's name without its remote, that remote, and its two refs: `baseBranch` may be `origin/x`. */
export const baseParts = (cfg) => {
  const { baseBranch, root } = cfg;
  const remotes = gitLines(['remote'], root);
  const prefix = branchTip(baseBranch, root)
    ? null
    : ['origin', ...remotes].find((name) => baseBranch.startsWith(`${name}/`));
  const remote = prefix ?? 'origin';
  const name = prefix ? baseBranch.slice(prefix.length + 1) : baseBranch;
  const upstream = `refs/remotes/${remote}/${name}`;
  const hasRemote =
    remotes.includes(remote) || git(['rev-parse', '--verify', '--quiet', upstream], root) !== null;
  return { name, remote, hasRemote, local: `refs/heads/${name}`, upstream };
};

/** Bring origin's base branch up to date. Any failure is ignored: the next sweep asks again. */
export const fetchBase = (cfg) => {
  const { name, remote, hasRemote } = baseParts(cfg);
  if (!hasRemote) return;
  git(['fetch', '--quiet', remote, name], cfg.root, {
    timeout: 20_000,
    // Nobody is there to answer a password window either.
    env: { GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never' },
  });
};

/** Is the ref's work in the base: as an ancestor, or squashed, so merging it adds nothing? `land` says which base counts. */
export const isMerged = (cfg, ref) => {
  if (!ref) return false;
  const { hasRemote, local, upstream } = baseParts(cfg);
  const localCounts = ['branch', 'merge'].includes(cfg.land) || !hasRemote;
  const bases = localCounts ? [local, upstream] : [upstream];
  return bases.some((base) => {
    if (isAncestor(ref, base, cfg.root)) return true;
    // Commits that cancel out would also add nothing, and nobody merged them.
    if (git(['diff', '--quiet', `${base}...${ref}`], cfg.root) !== null) return false;
    // A conflict or a missing ref exits non-zero, and reads as not merged.
    const result = git(['merge-tree', '--write-tree', base, ref], cfg.root)?.split('\n')[0];
    return Boolean(result) && result === git(['rev-parse', `${base}^{tree}`], cfg.root)?.trim();
  });
};

/** Is this commit already in the base, local or origin's, whatever `land` says? */
export const inBase = (cfg, sha) => {
  const { local, upstream } = baseParts(cfg);
  return [local, upstream].some((base) => isAncestor(sha, base, cfg.root));
};

/** A pull request as GitHub has it, or null when gh cannot say. */
export const readPr = (cfg, url) => {
  try {
    const out = execFileSync('gh', ['pr', 'view', url, '--json', 'state,baseRefName,headRefOid'], {
      cwd: cfg.root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 20_000,
    });
    return JSON.parse(out);
  } catch {
    return null;
  }
};

/**
 * Is this commit of the task's merged: true, false, or null when only its pull
 * request could say and it did not. Git alone misses a squash merge once later
 * commits touch the same lines.
 */
const mergeState = (cfg, task, sha, pr) => {
  if (isMerged(cfg, sha)) return true;
  if (!/^https:\/\/\S+\/pull\/\d+/.test(task.meta.url ?? '')) return false;
  const found = pr(cfg, task.meta.url);
  if (!found) return null;
  if (found.state !== 'MERGED' || found.baseRefName !== baseParts(cfg).name) return false;
  if (git(['cat-file', '-e', `${found.headRefOid}^{commit}`], cfg.root) === null) return null;
  return isAncestor(sha, found.headRefOid, cfg.root);
};

/** Files that changed between the gate's stamp and `tip`, bookkeeping aside; null if git cannot compare them. */
export const unprovedFiles = (cfg, task, tip) => {
  const out = git(['diff', '--name-only', `${task.meta.gateSha}..${tip}`], cfg.root);
  if (out === null) return null;
  const allowed = bookkeeping(cfg, { file: join(cfg.tasksDir, basename(task.file)) });
  return out.split('\n').filter((file) => file && !allowed.includes(file));
};

const hasCommitsSince = (cfg, start, sha) =>
  gitLines(['rev-list', '-1', `${start}..${sha}`], cfg.root).length > 0;

// Git cannot tell a branch with no commits from one fast-forwarded into the base.
const hasOwnWork = (cfg, task, sha) => {
  if (task.meta.startSha) return hasCommitsSince(cfg, task.meta.startSha, sha);
  const { local, upstream } = baseParts(cfg);
  return ![local, upstream].some((base) =>
    gitLines(['rev-list', '--first-parent', base], cfg.root).includes(sha),
  );
};

/**
 * Is it certain that what the gate passed is merged? The sweep deletes a
 * worktree on this, so anything unclear is a no. It judges the stamp, not the
 * branch: that may be deleted already, or have no work on it yet.
 */
export const landed = (cfg, task, pr = readPr) => {
  const { gate, gateSha, branch } = task.meta;
  if (gate !== 'pass' || !gateSha) return false;
  const sha = git(['rev-parse', '--verify', '--quiet', `${gateSha}^{commit}`], cfg.root)?.trim();
  if (!sha) return false;
  const tip = branchTip(branch, cfg.root);
  if (tip && unprovedFiles(cfg, task, tip)?.length !== 0) return false;
  return hasOwnWork(cfg, task, sha) && mergeState(cfg, task, sha, pr) === true;
};

/** Is the task's branch merged: true, false, or null when that is unclear. For a deleted branch, its stamp answers. */
export const branchMerged = (cfg, task, pr = readPr) => {
  const { branch, gateSha, startSha } = task.meta;
  const sha = branchTip(branch, cfg.root) ?? gateSha;
  // No branch and no stamp: it was done without a worker.
  if (!sha) return true;
  if (startSha && !hasCommitsSince(cfg, startSha, sha)) return null;
  return mergeState(cfg, task, sha, pr);
};

// In the works' folder because every project already ignores that.
const LOCK_FILE = join('.claude', 'crew', 'work', 'tidy.lock');
const LOCK_STALE = 10 * 60_000;

/**
 * Take the lock that settling, removing, filing and landing share. Returns the
 * function that releases it, or null while something else holds it.
 */
export const takeLock = (root) => {
  const path = join(root, LOCK_FILE);
  mkdirSync(dirname(path), { recursive: true });
  // shortcut: two runs finding the same stale lock in the same instant could both take it;
  // every step re-checks before it changes anything. Use an OS lock if that stops being true.
  const age = Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
  if (age > LOCK_STALE) rmSync(path, { force: true });
  try {
    writeFileSync(path, `${process.pid}\n`, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') return null;
    throw error;
  }
  return () => {
    if (readText(path) === `${process.pid}\n`) rmSync(path, { force: true });
  };
};

/** The name worktrees are prefixed with: the project, else the folder. */
const projectName = (cfg) =>
  cfg.project && cfg.project !== 'CHANGE-ME' ? cfg.project : basename(cfg.root);

export const worktreePath = (cfg, task) =>
  resolve(cfg.root, cfg.worktreeDir, `${projectName(cfg)}-${task.id}`);

export const taskFor = (cfg, tasks, tree) =>
  // Branch before folder name: a task's folder can be reused for another task's branch.
  tasks.find((t) => tree.branch && t.meta.branch === tree.branch) ??
  tasks.find((t) => worktreePath(cfg, t) === tree.path) ??
  null;

const readText = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

const withText = (task, text) => ({
  ...task,
  text,
  meta: frontmatter(text),
  title: /^#\s+(.+)$/m.exec(text)?.[1].trim() ?? task.file,
});

/** `{ main, trees }`: git's main checkout, null if it has none to list, and every checkout on disk. */
const checkouts = (cfg) => {
  const [first, ...rest] = worktrees(cfg.root);
  let main = first ?? null;
  if (first && !existsSync(join(first.path, '.git'))) {
    // A submodule or a bare clone: git lists its own folder first, which holds no files.
    const at = git(['config', 'core.worktree'], first.path)?.trim();
    main = at ? { ...first, path: resolve(first.path, at) } : null;
  }
  return { main, trees: [...(main ? [main] : []), ...rest].filter((t) => !isGone(t)) };
};

// The id in a folder dispatch named, or null. With no project set it used the home's folder name.
const folderId = (cfg, trees, path) => {
  const [, prefix, id] = /^(.+)-(\d{3})$/.exec(basename(path)) ?? [];
  const named =
    cfg.project && cfg.project !== 'CHANGE-ME' ? [cfg.project] : trees.map((t) => basename(t.path));
  return named.includes(prefix) ? id : null;
};

// The task a worktree was cut for, as `{ start, branch, sure }`: how its file
// name starts, its branch if known, and whether the folder's name says so.
// Null for any other checkout, git's main one included: dispatch never makes it.
const cutFor = (cfg, { main, trees }, tree) => {
  if (tree.path === main?.path) return null;
  const id = folderId(cfg, trees, tree.path);
  const tasks = readTasks(join(tree.path, cfg.tasksDir));
  if (id) {
    const own = tasks.find((t) => t.file.startsWith(`${id}-`));
    return { start: own?.file ?? `${id}-`, branch: own?.meta.branch, sure: true };
  }
  const own = tasks.find((t) => tree.branch && t.meta.branch === tree.branch);
  if (!own) return null;
  // The home can be on a task's branch too. It holds other tasks git does not
  // track; a worktree handed over the old way was given only its own.
  // shortcut: a home whose one task is also in another checkout, under the same name and
  // branch, reads as that one's worktree; goes when no task has its own copy any more.
  const tracked = new Set(
    gitLines(['ls-files', '--', cfg.tasksDir], tree.path).map((f) => basename(f)),
  );
  if (tasks.filter((t) => !tracked.has(t.file)).length > 1) return null;
  return { start: own.file, branch: own.meta.branch, sure: false };
};

// In the worktree's own git folder: git never sees it as a change, and removes it with the worktree.
const homeFile = (tree) => {
  const path = git(['rev-parse', '--git-path', 'crew-home'], tree)?.trim();
  return path ? resolve(tree, path) : null;
};

/** Record which checkout a new worktree's task lives in. */
export const setHome = (tree, home) => writeFileSync(homeFile(tree), `${home}\n`);

const setUp = (path) => existsSync(join(path, CONFIG_PATH));

const findHome = (cfg) => {
  const pointer = homeFile(cfg.root);
  const told = pointer && readText(pointer)?.trim();
  if (told && existsSync(told)) return told;

  const all = checkouts(cfg);
  const { main, trees } = all;
  const here = trees.find((t) => t.path === cfg.root) ?? {
    path: cfg.root,
    branch: currentBranch(cfg.root),
  };
  const task = cutFor(cfg, all, here);
  // The folder is enough: a home keeps it when every task in it is filed as done.
  if (!task && existsSync(join(here.path, cfg.tasksDir))) return here.path;

  const holding = (list, { start = '', branch } = {}) =>
    list.filter((tree) =>
      readTasks(join(tree.path, cfg.tasksDir)).some(
        (t) => t.file.startsWith(start) && (!branch || t.meta.branch === branch),
      ),
    );
  const pick = (list) => (list.find((t) => t.branch === cfg.baseBranch) ?? list[0])?.path;
  const homes = trees.filter((t) => !cutFor(cfg, all, t));
  const found =
    (task && pick(holding(homes, task))) ??
    // Only its branch said it was cut for a task, and no other checkout has that task.
    (task && !task.sure ? here.path : null) ??
    (task && pick(holding(homes, { start: task.start }))) ??
    pick(holding(homes));
  if (found) return found;

  // No tasks anywhere yet: the checkout crew was set up in.
  if (!folderId(cfg, trees, here.path) && setUp(here.path) && !(main && setUp(main.path)))
    return here.path;
  return main?.path ?? trees.find((t) => t.branch === cfg.baseBranch)?.path ?? cfg.root;
};

/**
 * The checkout that holds the task and work files, whichever worktree the
 * command runs in. Not always git's main one: a project can live in a linked
 * worktree. `home` is set by callers that ask for many tasks at once.
 */
export const mainRoot = (cfg) => cfg.home ?? findHome(cfg);

/** The home checkout's config: a worktree's copy is from dispatch, and may lack that checkout's local settings. */
export const homeConfig = (cfg) => {
  const root = mainRoot(cfg);
  return root !== cfg.root && setUp(root) ? loadConfig(root) : { ...cfg, root };
};

/** The worktrees a task could be in: never the home, nor git's main checkout. */
export const taskTrees = (cfg) => {
  const home = mainRoot(cfg);
  return worktrees(cfg.root)
    .slice(1)
    .filter((t) => t.path !== home);
};

export const APPROVED_DIR = join('.claude', 'crew', 'approved');

// By the file's number, not the `id:` inside it, which a worker could change.
const approvedPath = (cfg, name) =>
  join(mainRoot(cfg), APPROVED_DIR, `${TASK_FILE.exec(name)?.[1] ?? basename(name, '.md')}.md`);

/** The task as the person approved it, or null if it was approved before crew kept a copy. */
export const readApproved = (cfg, task) => {
  const path = approvedPath(cfg, basename(task.file));
  return existsSync(path) ? readTask(path, task.file) : null;
};

/**
 * Does this worktree hold the task's real file, as every worktree did before
 * tasks had one file? Never once there is an approved copy, so a file a worker
 * recreates cannot take over; a tracked copy nobody changed does not count.
 */
export const hasOwnCopy = (cfg, tree, name) => {
  const rel = join(cfg.tasksDir, name);
  return (
    !existsSync(approvedPath(cfg, name)) &&
    existsSync(join(tree, rel)) &&
    gitLines(['status', '--porcelain', '--ignored', '--', rel], tree).length > 0
  );
};

/** Where the task called `name` is read and written: the main checkout, unless this worktree has its own copy. */
export const taskPath = (cfg, name) =>
  join(hasOwnCopy(cfg, cfg.root, name) ? cfg.root : mainRoot(cfg), cfg.tasksDir, name);

/** The task's own copy in its worktree, or null if the main checkout has its only file. */
export const inFlightCopy = (cfg, task, trees = taskTrees(cfg)) => {
  const name = basename(task.file);
  const main = { ...cfg, root: mainRoot(cfg) };
  const tree = trees.find((t) => !isGone(t) && taskFor(main, [task], t));
  return tree && hasOwnCopy(cfg, tree.path, name) ? join(tree.path, cfg.tasksDir, name) : null;
};

/** Keep the task as it is now as the approved one. False, and nothing kept, while a worktree has its own copy. */
export const saveApproved = (cfg, task) => {
  if (inFlightCopy(cfg, task)) return false;
  const path = approvedPath(cfg, basename(task.file));
  mkdirSync(dirname(path), { recursive: true });
  copyFileSync(task.path, path);
  return true;
};

/** Every task from the main checkout, with a worktree's own copy winning while it has one; `copy` is that file. */
export const readLiveTasks = (config) => {
  const cfg = { ...config, home: mainRoot(config) };
  const trees = taskTrees(cfg);
  const local = branches(cfg.root);
  return readTasks(join(cfg.home, cfg.tasksDir)).map((task) => {
    if (!local.includes(task.meta.branch)) return task;
    const copy = inFlightCopy(cfg, task, trees);
    const text = copy && readText(copy);
    return text ? Object.assign(withText(task, text), { copy }) : task;
  });
};
