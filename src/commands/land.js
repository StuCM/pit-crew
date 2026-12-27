// Take a finished task where the project's `land` setting says (a pull
// request, its own branch, or the base branch) and release its worktree, so
// the branch can be checked out and tried from the main checkout.
//
// Pushing and opening a pull request are public, and the person's planning is
// not: only the title, two lines of the card and the repository's own template
// leave this machine, and anything naming a task stops it before the push.
//
// A merge is made and verified in the task's worktree first. The base branch
// moves only to a commit that passed, and only if nothing changed meanwhile.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setPriority } from 'node:os';
import { basename, join } from 'node:path';
import { worktrees } from '../lib/changes.js';
import { LAND_MODES, statuses } from '../lib/config.js';
import { branchTip, git, gitLines, headSha, isTaskState } from '../lib/git.js';
import { findTask } from '../lib/handover.js';
import { setField } from '../lib/task.js';
import { readWorks, sections } from '../lib/wall.js';
import {
  baseParts,
  branchMerged,
  dirtyFiles,
  fetchBase,
  hasOwnCopy,
  homeConfig,
  isGone,
  isMerged,
  readApproved,
  readLiveTasks,
  setHome,
  takeLock,
  taskFor,
  taskTrees,
  worktreePath,
} from '../lib/worktrees.js';
import { run as gate, shell } from './gate.js';
import { onPath } from './preflight.js';
import { inTheWay, isSafe, record, run as tidy } from './tidy.js';

const USAGE = `usage: crew land <id> [${LAND_MODES.join('|')}]`;

const UNCHECKED = 'Not checked yet: this needs a check by hand before merging.';

const say = (line) => console.log(`land: ${line}`);

const stop = (reason) => {
  console.error(`land: ${reason}`);
  return 1;
};

// lib/git.js drops what git said, and here the person needs to hear why it refused.
const attempt = (command, args, cwd) => {
  const { status, stdout, stderr, error } = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 << 20,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' },
  });
  const why = error?.message ?? (stderr.trim() || stdout.trim());
  return { ok: status === 0, out: stdout ?? '', why };
};

const countCommits = (cfg, ...range) =>
  Number(git(['rev-list', '--count', ...range], cfg.root) ?? 0);

// A sweep holds the lock for a few seconds at most.
const waitForLock = (root) => {
  for (let tries = 0; tries < 10; tries++) {
    const unlock = takeLock(root);
    if (unlock) return unlock;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  }
  return null;
};

const sharing = (tasks, task) => tasks.filter((t) => t.meta.branch === task.meta.branch);

/** Why the task is not finished, or null. */
const unfinished = (cfg, tasks, task) => {
  const { status, branch } = task.meta;
  if (status !== 'ready' && !statuses(cfg)[status]?.pendingEnv)
    return `task ${task.id} is ${status}, not ready`;
  if (!branchTip(branch, cfg.root)) return `task ${task.id} has no branch ${branch ?? ''}`.trim();
  const other = sharing(tasks, task).find(
    (t) => t !== task && !['ready', 'done'].includes(t.meta.status),
  );
  return other ? `task ${other.id} is on ${branch} too, and is ${other.meta.status}` : null;
};

// Why crew should not publish or merge this without being told to, or null.
const needsPerson = (cfg, task) => {
  if (!readApproved(cfg, task)?.meta.approvedAt)
    return 'it was approved before crew landed work itself';
  if (!Number(task.meta.rounds ?? 0)) return 'no review happened';
  const work = readWorks(cfg.root).find((w) => w.slug === task.meta.work);
  if (work?.pilot && String(work.pilot) === task.id)
    return `it is the first task of ${work.slug}, for the person to look at`;
  return null;
};

/** `{ mode, why?, draft? }`, or `{ refused }`. `given` is the mode in the person's own words. */
const chooseMode = (cfg, task, given) => {
  const env = statuses(cfg)[task.meta.status]?.pendingEnv;
  const draft = Boolean(env) && cfg.land === 'pr' && cfg.draftUnchecked === true;
  const mode = given ?? cfg.land ?? 'branch';
  if (!LAND_MODES.includes(mode))
    return { refused: `\`land\` is "${mode}", not one of ${LAND_MODES.join(', ')}` };
  if (mode === 'branch') return { mode };

  const unchecked = env && !(draft && mode === 'pr');
  const signoff = `it needs a check in ${env} first: crew task ${task.id} signoff, then land it`;
  if (given) return unchecked ? { refused: signoff } : { mode, draft };
  const why = unchecked ? signoff : needsPerson(cfg, task);
  return why ? { mode: 'branch', why } : { mode, draft };
};

/** `owner/name` on GitHub, or null. The configured URL: `get-url` would apply `insteadOf`. */
const githubRepo = (cfg) => {
  const url = git(['config', '--get', 'remote.origin.url'], cfg.root)?.trim() ?? '';
  // github.com-work: a host alias in ssh's config, for a second account.
  const host = String.raw`(?:https:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com(?:-[\w-]+)?`;
  return new RegExp(`^${host}[:/]([^/]+/[^/]+?)(?:\\.git)?/?$`).exec(url)?.[1] ?? null;
};

// How dispatch's branches start, as a regular expression: the prefix and a task id.
const crewBranch = (cfg) => `${cfg.branchPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\d{3}-`;

/** The first thing in `text` that belongs to crew's private planning, or null. */
export const privateMention = (cfg, id, text) => {
  const patterns = [
    /\btasks?[\s#:-]*\d{1,3}\b/i,
    // Padded with a zero it is an id; from 100 up it could be any number, unless it is this task's.
    /(?<![\w.,])0\d\d(?!\d|\.\d)/,
    new RegExp(`(?<![\\w.,#])${id}(?!\\d|\\.\\d)`),
    new RegExp(crewBranch(cfg)),
    /(?<![\w./-])crew\/\w[\w-]*/,
    /(?<!\w)\.claude(?![\w-])/,
  ];
  for (const pattern of patterns) {
    const found = pattern.exec(text);
    if (found) return found[0];
  }
  return null;
};

const cardLine = (card, label) =>
  new RegExp(`^\\*\\*${label}:\\*\\*[ \\t]*(.+(?:\\n(?!\\*\\*).+)*)`, 'm').exec(card)?.[1].trim();

/** Why this branch must not be pushed, or null. */
const unpublishable = (cfg, task, lines) => {
  const { name, local, upstream } = baseParts(cfg);
  const range = `${upstream}..refs/heads/${task.meta.branch}`;

  const unpushed = countCommits(cfg, range) - countCommits(cfg, range, `^${local}`);
  if (branchTip(name, cfg.root) && unpushed)
    return `the branch holds ${unpushed} commit(s) of ${name} that are not on origin: they are other work, and would be published with it`;

  const messages = git(['log', '--format=%B', range], cfg.root);
  // -z: git quotes an unusual path otherwise. -c: a merge shows only what it changed itself.
  const changed = git(
    ['log', '-c', '--format=', '--name-only', '--no-renames', '-z', range],
    cfg.root,
  );
  if (messages === null || changed === null) return 'git could not list what the branch adds';

  for (const [what, text] of [
    ['its title', task.title],
    ['its card', lines.join('\n')],
    ['a commit message', messages],
  ]) {
    const found = privateMention(cfg, task.id, text);
    if (found) return `${what} says "${found}", which is private to this project's planning`;
  }
  const state = changed.split('\0').find((path) => isTaskState(path.trim()));
  return state ? `its commits touch ${state.trim()}, which is never published` : null;
};

const isPushed = (cfg, branch) =>
  git(['config', '--get', `branch.${branch}.merge`], cfg.root)?.trim() === `refs/heads/${branch}` ||
  git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], cfg.root) !== null;

/** The name to push the task's branch under, renaming one crew named: `{ branch }`, or `{ why }` not to push. */
const publicBranch = (cfg, task, sharers) => {
  const { branch } = task.meta;
  const crewName = new RegExp(`^${crewBranch(cfg)}`);
  const slug = branch.replace(crewName, '');
  // Renaming a pushed branch closes its open pull request.
  if (task.meta.url || isPushed(cfg, branch))
    return slug === branch ? { branch } : { why: `origin has it as ${branch}, which names a task` };

  const range = `${baseParts(cfg).upstream}..${branch}`;
  const first = gitLines(['log', '--reverse', '--format=%s', range], cfg.root)[0] ?? '';
  const type = /^([a-z]+)(\([^)]*\))?!?:/.exec(first)?.[1];
  const known = cfg.commit.types.includes(type) ? type : cfg.commit.types[0];
  const wanted = slug === branch ? branch : `${known}/${slug}`;
  // Without the -2 this adds to a taken name, which after "task" would read as an id.
  const found = privateMention(cfg, task.id, wanted.replace(/-[2-9]$/, ''));
  if (found) return { why: `its branch name would say "${found}"` };
  if (slug === branch) return { branch };

  for (let n = 1; n < 10; n++) {
    const name = n === 1 ? wanted : `${wanted}-${n}`;
    const onOrigin = git(['ls-remote', '--heads', 'origin', `refs/heads/${name}`], cfg.root);
    if (onOrigin === null) return { why: `origin could not say whether the name ${name} is free` };
    if (onOrigin || branchTip(name, cfg.root)) continue;
    const renamed = attempt('git', ['branch', '-m', branch, name], cfg.root);
    if (!renamed.ok) return { why: `git would not rename ${branch} to ${name}: ${renamed.why}` };
    setShared(sharers, 'branch', name);
    return { branch: name };
  }
  return { why: `${wanted} and the names after it are all taken` };
};

// Every task on the branch, in each file it has: a worker's old copy is read before the main one.
const setShared = (sharers, key, value) => {
  for (const task of sharers) {
    for (const path of [task.path, task.copy]) if (path) setField(path, key, value);
    task.meta[key] = value;
  }
};

const openPr = (cfg, task, sharers, draft) => {
  const { name, remote, upstream } = baseParts(cfg);
  const repo = githubRepo(cfg);
  if (!repo) return stop('origin is not a GitHub repository, so there is nowhere to open a PR');
  if (!onPath('gh')) return stop('gh is not installed, and it is what opens the PR');
  if (remote !== 'origin') return stop(`the base branch is on ${remote}, not origin`);
  if (git(['rev-parse', '--verify', '--quiet', upstream], cfg.root) === null)
    return stop(`origin has no ${name} to open a PR against`);

  const card = sections(task.text).Card ?? '';
  const lines = ['What changes', 'How to check'].flatMap((label) => {
    const text = cardLine(card, label);
    return text ? [`**${label}:** ${text}`] : [];
  });
  const why = unpublishable(cfg, task, lines);
  if (why) return stop(`${why}. Nothing was pushed`);

  const gh = (...args) => attempt('gh', [...args, '--repo', repo], cfg.root);
  const fields = 'url,isDraft,isCrossRepository,body';
  const listed = gh('pr', 'list', '--head', task.meta.branch, '--state', 'open', '--json', fields);
  if (!listed.ok) return stop(`gh could not look for a PR: ${listed.why}. Nothing was pushed`);
  // --head matches a fork's branch of the same name too.
  const open = JSON.parse(listed.out).find((pr) => !pr.isCrossRepository);

  const { branch, why: unnamed } = publicBranch(cfg, task, sharers);
  if (unnamed) return stop(`${unnamed}. Nothing was pushed`);
  const pushed = attempt('git', ['push', '-u', 'origin', branch], cfg.root);
  if (!pushed.ok) return stop(`git push of ${branch} failed: ${pushed.why}`);

  if (open) {
    setShared(sharers, 'url', open.url);
    say(`pushed ${branch} to ${open.url}`);
    if (draft) return 0;
    const line = open.body.indexOf(UNCHECKED);
    if (line >= 0) {
      const body = open.body.slice(0, line).trimEnd() + open.body.slice(line + UNCHECKED.length);
      // Not `gh pr edit`: older versions fail on it, asking GitHub for the project boards it retired.
      const at = `repos/${repo}/pulls/${open.url.split('/').at(-1)}`;
      const edited = attempt('gh', ['api', '-X', 'PATCH', at, '-f', `body=${body}`], cfg.root);
      if (!edited.ok) return stop(`gh could not edit the body of ${open.url}: ${edited.why}`);
    }
    if (!open.isDraft) return 0;
    const ready = gh('pr', 'ready', open.url);
    if (!ready.ok) return stop(`gh could not mark ${open.url} ready: ${ready.why}`);
    say('it was a draft, and is ready for review now');
    return 0;
  }

  // From the base branch as published: a checkout's file may have private edits.
  const template = git(['show', `${upstream}:.github/pull_request_template.md`], cfg.root)?.trim();
  const body = [...lines, template, draft && UNCHECKED].filter(Boolean).join('\n\n');
  if (!lines.length)
    say(`the spec has no card, so the PR says only ${template ? 'the template' : 'its title'}`);
  const pr = ['pr', 'create', '--base', name, '--head', branch, '--title', task.title];
  const created = gh(...pr, '--body', body, ...(draft ? ['--draft'] : []));
  const url = /https:\/\/\S+\/pull\/\d+/.exec(created.out)?.[0];
  if (!created.ok || !url)
    return stop(`${branch} is pushed, but gh opened no PR: ${created.why}. Land it again to retry`);
  setShared(sharers, 'url', url);
  say(`opened ${draft ? 'a draft, ' : ''}${url}`);
  return 0;
};

const treesFor = (cfg, task, sharers) =>
  taskTrees(cfg).filter(
    (tree) =>
      !isGone(tree) &&
      (!tree.branch || tree.branch === task.meta.branch) &&
      taskFor(cfg, sharers, tree),
  );

/** Merge `tip` onto the commit `base` in the worktree at `path` and prove it: `{ sha }`, or `{ why }`. */
const tryMerge = (cfg, task, tip, base, path) => {
  const { name } = baseParts(cfg);
  const moved = attempt('git', ['switch', '--detach', base], path);
  if (!moved.ok) return { why: `its worktree could not move to ${name}: ${moved.why}` };

  const merged = attempt('git', ['merge', '--no-ff', '-m', `Merge ${task.title}`, tip], path);
  if (!merged.ok) {
    const conflicts = gitLines(['diff', '--name-only', '--diff-filter=U'], path);
    git(['merge', '--abort'], path);
    if (conflicts.length) return { why: `it conflicts with ${name} in ${conflicts.join(', ')}` };
    return { why: `git would not make the merge: ${merged.why}` };
  }
  const sha = headSha(path);
  for (const command of [...cfg.prepare, cfg.verify])
    if (!shell(command, { ...cfg, root: path }))
      return { why: `\`${command}\` failed on the merge with ${name}` };
  return { sha };
};

/** Move the base branch from `base` to the proved merge: `{}`, `{ again }` if it has moved on, or `{ why }`. */
const moveBase = (cfg, task, { tip, base, sha }) => {
  const { name, local } = baseParts(cfg);
  const unlock = waitForLock(cfg.root);
  if (!unlock) return { why: 'another crew is tidying here' };
  try {
    // Verify takes minutes: the person or a worker can have changed any of this since.
    const tasks = readLiveTasks(cfg);
    const now = tasks.find((t) => t.file === task.file);
    const same = ['status', 'branch', 'gate', 'gateSha'].every(
      (key) => now?.meta[key] === task.meta[key],
    );
    if (!same || unfinished(cfg, tasks, now) || branchTip(task.meta.branch, cfg.root) !== tip)
      return { why: 'the task or its branch changed while the merge was being checked' };
    if (branchTip(name, cfg.root) !== base) return { again: true };

    const holder = worktrees(cfg.root).find((tree) => tree.branch === name && !isGone(tree));
    if (!holder) {
      const set = attempt('git', ['update-ref', local, sha, base], cfg.root);
      return set.ok ? {} : { why: `git would not move ${name}: ${set.why}` };
    }
    // Autostash would move the person's changes; without the last flag git overwrites an ignored file.
    const flags = ['--ff-only', '--no-autostash', '--no-overwrite-ignore'];
    const set = attempt('git', ['merge', ...flags, sha], holder.path);
    return set.ok ? {} : { why: `git would not update ${holder.path}: ${set.why}` };
  } finally {
    unlock();
  }
};

const mergeIntoBase = (cfg, task, sharers) => {
  const { name, local, upstream } = baseParts(cfg);
  if (!branchTip(cfg.baseBranch, cfg.root))
    return stop(`baseBranch is ${cfg.baseBranch}, which is not a local branch to merge into`);
  if (!cfg.verify) return stop('`verify` is unset, so nothing can prove the merge');
  const behind = countCommits(cfg, `${local}..${upstream}`);
  if (behind)
    return stop(`${name} is ${behind} commit(s) behind origin's: bring it up to date first`);

  const { branch } = task.meta;
  const tip = branchTip(branch, cfg.root);
  const [tree] = treesFor(cfg, task, sharers);
  const path = tree?.path ?? worktreePath(cfg, task);
  if (tree) {
    const dirty = dirtyFiles(path).length;
    if (dirty) return stop(`${path} has ${dirty} uncommitted change(s) — look first`);
    if (!isSafe(cfg, tree, task))
      return stop(
        `${path} is on commit ${tree.head}, which no branch has. If it is not needed: git -C '${path}' switch --detach ${branch}`,
      );
  } else {
    if (existsSync(path)) return stop(`${path} already exists and is not this task's worktree`);
    const added = attempt('git', ['worktree', 'add', '--detach', path, tip], cfg.root);
    if (!added.ok) return stop(`git worktree add ${path} failed: ${added.why}`);
    setHome(path, cfg.root);
  }

  // As the gate does: verify yields to the person's own apps.
  setPriority(19);
  let result = { again: true };
  for (let tries = 0; result.again && tries < 3; tries++) {
    const base = branchTip(name, cfg.root);
    result = tryMerge(cfg, task, tip, base, path);
    if (result.sha) result = moveBase(cfg, task, { tip, base, sha: result.sha });
  }
  if (result.again) result.why = `${name} kept moving while the merge was being checked`;
  if (result.why) {
    // The tree was clean before, so what is here is what verify wrote, unless the task was
    // sent back meanwhile and a worker is in it again.
    const untouched = findTask(cfg, task.file)?.meta.status === task.meta.status;
    git(['switch', '--detach', ...(untouched ? ['--discard-changes'] : []), tip], path);
    return stop(`not merged: ${result.why}`);
  }

  say(`merged into ${name}`);
  const ahead = countCommits(cfg, `${upstream}..${local}`);
  if (ahead) say(`${name} is ${ahead} commit(s) ahead of origin's; crew never pushes it`);
  sweep(cfg, task);
  return 0;
};

/** Settle a merged task as a chat's start would, or say what it waits for. */
const sweep = (cfg, task) => {
  tidy(cfg, ['--worktrees']);
  if (findTask(cfg, task.file)?.meta.status === 'done') say(`task ${task.id} is done`);
  else if (!isMerged(cfg, task.meta.gateSha))
    say(`task ${task.id} becomes done once ${baseParts(cfg).name} is pushed`);
};

/** Remove the task's worktree, or free its branch and say why the worktree stays. */
const release = (cfg, task, sharers) => {
  const { branch } = task.meta;
  const unlock = waitForLock(cfg.root);
  if (!unlock) {
    say('its worktree stays: another crew is tidying here. Land it again to release it');
    return;
  }
  try {
    for (const tree of treesFor(cfg, task, sharers)) {
      let why = inTheWay(cfg, tree, task);
      if (!why && hasOwnCopy(cfg, tree.path, task.file)) why = "it holds the task's own file";
      if (!why && !isSafe(cfg, tree, task)) why = `no branch has its commit ${tree.head}`;
      if (!why && git(['worktree', 'remove', tree.path], cfg.root) === null)
        why = 'git would not remove it';
      if (!why) {
        record(cfg, task, { worktree: tree.path, branch, sha: tree.head });
        say(`removed worktree ${tree.path}`);
        continue;
      }
      if (tree.branch) git(['switch', '--detach'], tree.path);
      say(`worktree ${tree.path} stays: ${why}`);
    }
  } finally {
    unlock();
  }
};

export const run = (config, args = []) => {
  const [id, given, ...extra] = args;
  if (!id || extra.length || (given && !LAND_MODES.includes(given))) {
    console.error(USAGE);
    return 2;
  }
  const cfg = homeConfig(config);
  const found = findTask(cfg, id);
  if (!found) return stop(`no task ${id}`);
  if (found.filed) return stop(`task ${found.id} is done and filed as ${found.file}`);

  const tasks = readLiveTasks(cfg);
  const task = tasks.find((t) => t.file === basename(found.file));
  if (!task) return stop(`${id} is not a task in ${cfg.tasksDir}`);
  const why = unfinished(cfg, tasks, task);
  if (why) return stop(why);
  if (gate(cfg, ['--check', join(cfg.tasksDir, task.file)]) !== 0) return 1;
  const choice = chooseMode(cfg, task, given);
  if (choice.refused) return stop(choice.refused);

  const { mode, draft } = choice;
  const sharers = sharing(tasks, task);
  if (mode !== 'branch') fetchBase(cfg);

  let code = 0;
  const { name } = baseParts(cfg);
  const inEitherBase = isMerged({ ...cfg, land: 'merge' }, branchTip(task.meta.branch, cfg.root));
  if (inEitherBase || (task.meta.url && branchMerged(cfg, task))) {
    say(`its work is already in ${name}`);
    sweep(cfg, task);
  } else if (mode === 'pr') code = openPr(cfg, task, sharers, draft);
  else if (mode === 'merge') code = mergeIntoBase(cfg, task, sharers);
  else say(`left on its branch${choice.why ? `: ${choice.why}` : ''}`);

  release(cfg, task, sharers);
  const { branch } = task.meta;
  if (branchTip(branch, cfg.root)) say(`to try it: git switch ${branch}`);
  return code;
};
