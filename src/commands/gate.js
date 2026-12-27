// The deterministic gate, and the proof that it ran.
//
// `status: done` used to be an unverified self-report: a worker could write it
// having skipped the gate, or having run it four commits ago, and nothing
// downstream could tell. The gate now stamps the commit it passed on, and
// `crew gate --check` refuses a stamp that does not match HEAD.

import { execSync } from 'node:child_process';
import { setPriority } from 'node:os';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { branchTip, git, headSha } from '../lib/git.js';
import { findTask } from '../lib/handover.js';
import { checkRed } from '../lib/red.js';
import {
  baseRef,
  inBase,
  mainRoot,
  readApproved,
  readLiveTasks,
  unprovedFiles,
} from '../lib/worktrees.js';
import { bookkeeping, declaredFiles, readTask, setField } from '../lib/task.js';
import { run as scopeCheck } from './scope-check.js';

// Commands come from crew.config.json, which a person writes. Agent-authored
// strings (a spec's files:, a branch name) never reach a shell — see lib/git.js.
export const shell = (command, cfg) => {
  console.log(`\n$ ${command}`);
  try {
    execSync(command, { cwd: cfg.root, stdio: 'inherit' });
    return true;
  } catch {
    return false;
  }
};

// Its own reader, not wall's `sections`: a `## ` line in a code block must not
// end the section early, or the items after it would go unchecked.
const definitionOfDone = (text) => {
  const lines = [];
  let fenced = false;
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const heading = !fenced && /^##\s+(.+?)\s*$/.exec(line);
    if (heading) inside = heading[1].toLowerCase() === 'definition of done';
    // Ticking an item off is not changing it.
    else if (inside) lines.push(line.replace(/^(\s*[-*] )\[x\]/i, '$1[ ]').trimEnd());
  }
  return lines.join('\n').trim();
};

const contract = (task) => ({
  'files:': declaredFiles(task).sort().join('\n'),
  'red:': String(task.meta.red ?? ''),
  'the Definition of done': definitionOfDone(task.text),
});

/** The parts of the task that no longer say what the person approved. */
export const contractChanges = (task, approved) => {
  const now = contract(task);
  const then = contract(approved);
  return Object.keys(now).filter((part) => now[part] !== then[part]);
};

export const run = (cfg, args) => {
  const check = args.includes('--check');
  const taskArg = args.find((arg) => !arg.startsWith('-'));
  if (!taskArg) {
    console.error('usage: crew gate [--check] <task-file>');
    return 2;
  }

  const task = findTask(cfg, taskArg);
  if (!task) {
    console.error(`gate: no task "${taskArg}"`);
    return 2;
  }
  if (task.filed) {
    console.error(`gate: task ${task.id} is done and filed as ${task.file}`);
    return 1;
  }
  const head = headSha(cfg.root);

  const approved = readApproved(cfg, task);
  const changed = approved ? contractChanges(task, approved) : [];
  if (changed.length) {
    console.error(`gate: ${changed.join(', ')} in ${task.file} changed since it was approved.`);
    console.error('      Put it back. If the change is right, block the task and say so;');
    console.error(`      the person approves it again: npx crew task ${task.id} approve`);
    return 1;
  }

  if (check) {
    // The orchestrator checks from the main checkout, where HEAD is the base
    // branch: what the stamp has to cover is the task's branch.
    const live = readLiveTasks(cfg).find((t) => t.id === task.id) ?? task;
    const { gate, gateSha, branch } = live.meta;
    const tip = branchTip(branch, cfg.root) ?? head;
    if (gate !== 'pass') {
      console.error(
        `gate: ${task.file} has no passing gate stamp — run \`npx crew gate\` in the worktree`,
      );
      return 1;
    }
    if (!gateSha) {
      console.error(`gate: ${task.file} is stamped pass with no commit — re-run the gate`);
      return 1;
    }

    // The stamp certifies a commit, but the worker still has to commit its own
    // bookkeeping afterwards, which moves HEAD. So the invariant is not
    // "HEAD equals the stamp" — it is "nothing but bookkeeping has moved
    // since". Anything else means code landed that the gate never saw.
    const unproved = unprovedFiles(cfg, live, tip);
    if (!unproved) {
      console.error(`gate: cannot compare the stamp ${gateSha} with the branch — re-run the gate`);
      return 1;
    }
    if (unproved.length) {
      console.error(
        `gate: ${unproved.length} file(s) changed since the gate passed on ${gateSha}:`,
      );
      for (const file of unproved) console.error(`  ${file}`);
      console.error('\n      re-run the gate — this code has not been proved');
      return 1;
    }
    console.log(`gate: stamped pass on ${gateSha} at ${live.meta.gateAt}`);
    return 0;
  }

  // Children inherit niceness, so several gates at once yield to the person's
  // own apps (a video call) instead of starving them.
  setPriority(19);

  if (!declaredFiles(task).length) {
    console.error(`gate: ${task.file} declares no files: — the spec is incomplete`);
    return 2;
  }

  for (const command of cfg.prepare) {
    if (!shell(command, cfg)) {
      console.error(
        `\ngate: \`${command}\` failed. That is the bench, not the diff — fix it first.`,
      );
      return 1;
    }
  }

  console.log('\n$ crew scope');
  if (scopeCheck(cfg, [taskArg]) !== 0) return 1;

  if (!cfg.verify) {
    console.error('\ngate: `verify` is unset in crew.config.json — nothing to prove the task with');
    return 2;
  }
  if (!shell(cfg.verify, cfg)) {
    console.error('\ngate: verify failed. Do not ask for review on work that does not build.');
    return 1;
  }

  // A stamp on a dirty tree would certify a commit that does not contain what
  // was proved. Bookkeeping is never committed, so it does not count.
  const unbooked = bookkeeping(cfg, task).map((file) => `:(exclude)${file}`);
  const uncommitted = git(['status', '--porcelain', '--', '.', ...unbooked], cfg.root);
  if (uncommitted === null) {
    console.error('\ngate: git status failed, so the work tree cannot be called clean.');
    return 1;
  }
  if (uncommitted.trim()) {
    console.error('\ngate: passed, but the work tree is dirty — commit, then run the gate again.');
    return 1;
  }

  // Last, on the clean tree: it swaps the task's source files out and back.
  const base = baseRef(cfg);
  if (base) {
    const mainCopy = join(mainRoot(cfg), task.file);
    const spec = approved ?? (existsSync(mainCopy) ? readTask(mainCopy, task.file) : task);
    const red = checkRed(cfg, task, base, bookkeeping(cfg, task), spec);
    if (!red.ok) {
      console.error(`\ngate: ${red.note}`);
      return 1;
    }
    console.log(`\ngate: ${red.note}`);
  }

  setField(task.path, 'gate', 'pass');
  // An empty branch moved on to a newer base looks, once stamped, like work fast-forwarded into it.
  if (task.meta.gateSha !== head && inBase(cfg, head)) setField(task.path, 'startSha', head);
  setField(task.path, 'gateSha', headSha(cfg.root));
  setField(task.path, 'gateAt', new Date().toISOString());
  console.log(`\ngate: passed and stamped on ${headSha(cfg.root)}`);
  return 0;
};
