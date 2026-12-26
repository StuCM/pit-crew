// Is this project's crew installation actually wired up?
//
// Every misconfiguration used to surface as a stack trace from whichever
// script hit the missing key first — `cfg.deploy.requires` on a config with no
// deploy block being the common one. One command that reports all of it beats
// six that each crash differently.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TASK_STATE, branches, git, gitLines } from '../lib/git.js';
import { problems, statuses } from '../lib/config.js';
import { loadSchema, validate } from '../lib/schema.js';
import { readTasks } from '../lib/task.js';
import { mainRoot } from '../lib/worktrees.js';
import { WORK_DIR } from '../lib/wall.js';
import { PARKED_FILE } from './park.js';
import { onPath } from './preflight.js';
import { planPaths } from './plan.js';

const HOOKS = join('.claude', 'crew', 'githooks');
const MODS_MIN = [2, 1, 286];

/** Is a `claude --version` string older than the mods minimum? null when unparseable. */
export const tooOldForMods = (output) => {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(output).trim());
  if (!match) return null;
  const have = match.slice(1).map(Number);
  for (let i = 0; i < 3; i++) {
    if (have[i] !== MODS_MIN[i]) return have[i] < MODS_MIN[i];
  }
  return false;
};

/** TASK_STATE paths the repository tracks, and those .gitignore does not cover. */
export const taskStateLeaks = (root) => ({
  tracked: gitLines(['ls-files', '--', ...TASK_STATE], root),
  unignored: TASK_STATE.filter(
    (path) => git(['check-ignore', '-q', '--no-index', path], root) === null,
  ),
});

const CLAUDE_MDS = ['CLAUDE.md', join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md'];

/** CLAUDE.md files at root that exist without `@AGENTS.md`, so AGENTS.md never loads. */
export const agentsImportGaps = (root) => {
  if (!existsSync(join(root, 'AGENTS.md'))) return [];
  return CLAUDE_MDS.filter(
    (file) =>
      existsSync(join(root, file)) &&
      !readFileSync(join(root, file), 'utf8').includes('@AGENTS.md'),
  );
};

const RESTATED = /\b\d+\.\d+(?:\.\d+)?[a-z]*\d*\b|:\d{4,5}\b|\bport \d{2,5}\b/i;

/** Brief lines outside code fences that state a version or port without citing a backticked source. */
export const briefRestatedValues = (text) => {
  const hits = [];
  let fenced = false;
  text.split('\n').forEach((line, i) => {
    if (line.trimStart().startsWith('```')) fenced = !fenced;
    if (fenced || line.includes('`')) return;
    const match = RESTATED.exec(line);
    if (match) hits.push({ line: i + 1, value: match[0] });
  });
  return hits;
};

const readJsonFile = (path) => {
  try {
    return { value: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (err) {
    return { error: err.message };
  }
};

/**
 * Work files, the parked list and task frontmatter that do not fit their
 * schemas in schema/. These files are the project's memory, and the digest
 * and the graph read them for years; a field written under the wrong name is
 * a decision that silently goes missing.
 */
export const memoryProblems = (root, tasksDir) => {
  const out = [];
  const report = (file, found) => {
    for (const problem of found.slice(0, 5)) out.push(`${file}: ${problem}`);
    if (found.length > 5) out.push(`${file}: … ${found.length - 5} more`);
  };
  const dir = join(root, WORK_DIR);
  const works = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json')) : [];
  for (const name of works) {
    const file = join(WORK_DIR, name);
    const { value, error } = readJsonFile(join(root, file));
    report(file, error ? [`not JSON: ${error}`] : validate(loadSchema('work'), value));
  }
  if (existsSync(join(root, PARKED_FILE))) {
    const { value, error } = readJsonFile(join(root, PARKED_FILE));
    report(PARKED_FILE, error ? [`not JSON: ${error}`] : validate(loadSchema('parked'), value));
  }
  for (const task of readTasks(join(root, tasksDir)))
    report(join(tasksDir, task.file), validate(loadSchema('task'), task.meta));
  return out;
};

export const run = (cfg) => {
  const main = mainRoot(cfg);
  const notes = [];
  const fails = [];

  for (const problem of problems({ ...cfg, root: main })) fails.push(problem);

  const leaks = taskStateLeaks(cfg.root);
  if (leaks.tracked.length) {
    fails.push(
      `crew task state is tracked by git (${leaks.tracked.length} file(s), e.g. ${leaks.tracked[0]})`,
    );
    notes.push(`  fix: git rm -r --cached --ignore-unmatch ${TASK_STATE.join(' ')}`);
  }
  if (leaks.unignored.length) {
    notes.push(`note: .gitignore does not cover ${leaks.unignored.join(', ')}`);
    notes.push('  fix: crew init --only tasks');
  }

  // `crew init --global` sets this to an absolute path outside the repo, so
  // resolving against the root rather than joining to it is the difference
  // between "wired up" and a spurious failure in every project.
  const hooksPath = (git(['config', '--get', 'core.hooksPath'], cfg.root) || '').trim();
  const hooksDir = hooksPath ? resolve(cfg.root, hooksPath) : null;
  if (!hooksDir) {
    fails.push('git has no core.hooksPath — the commit convention is advice only');
    notes.push(`  fix: crew init --global   (once, for every repo)`);
    notes.push(`   or: git config core.hooksPath ${HOOKS}`);
  } else if (!existsSync(hooksDir)) {
    fails.push(`core.hooksPath is "${hooksPath}", which does not exist`);
  } else if (!existsSync(join(hooksDir, 'commit-msg'))) {
    fails.push(`core.hooksPath is "${hooksPath}" but has no commit-msg hook`);
  }

  if (!existsSync(join(cfg.root, cfg.projectBrief))) {
    fails.push(`no ${cfg.projectBrief} — the roles have no project rules to include`);
  }

  const briefPath = join(cfg.root, cfg.projectBrief);
  if (existsSync(briefPath)) {
    for (const { line, value } of briefRestatedValues(readFileSync(briefPath, 'utf8'))) {
      notes.push(`note: ${cfg.projectBrief}:${line} states ${value}; name where it lives instead`);
    }
  }

  for (const file of agentsImportGaps(cfg.root)) {
    notes.push(`note: AGENTS.md is skipped because ${file} exists without importing it`);
    notes.push(`  fix: add a line "@AGENTS.md" to ${file}`);
  }

  // A note, never a failure: the loop works without a planning layer, and
  // most one-file fixes should not have one.
  if (planPaths(cfg).length) {
    notes.push(`note: planning layer at ${cfg.plansDir} — \`crew plan\` reads it`);
  }

  const settings = join(cfg.root, '.claude', 'settings.json');
  if (existsSync(settings)) {
    if (!readFileSync(settings, 'utf8').includes('crew hook scope')) {
      notes.push('note: no PreToolUse scope hook in .claude/settings.json — scope creep is');
      notes.push('      caught at the gate rather than prevented. See `crew init --hook`.');
    }
  }

  // Only what an environment says it needs. Falling back to deploy.requires
  // told every project that its laptop was missing the sideload tools.
  for (const [name, env] of Object.entries(cfg.environments)) {
    if (env.reachableFromAgents === false) continue;
    const missing = (env.requires || []).filter((bin) => !onPath(bin));
    if (missing.length)
      notes.push(`note: ${name} cannot run: ${missing.join(', ')} is not on PATH`);
  }

  if (!onPath('claude')) {
    notes.push('note: claude is not on PATH — cannot check the version mods need');
  } else {
    let version = '';
    try {
      version = execFileSync('claude', ['--version'], { encoding: 'utf8' });
    } catch {}
    if (tooOldForMods(version))
      fails.push(
        `Claude Code ${version.trim()} is too old for mods — mods need 2.1.286+; Desktop bundles its own copy, update the app`,
      );
  }

  const known = statuses(cfg);
  const live = new Set(branches(cfg.root));

  for (const task of readTasks(join(main, cfg.tasksDir))) {
    if (!known[task.meta.status]) {
      fails.push(
        `${task.file}: status "${task.meta.status}" is not one of ${Object.keys(known).join(', ')}`,
      );
    }
    // Only while the branch is still around. A task whose branch is gone was
    // merged and cleaned up, and reporting its missing stamp is 20 lines of
    // history telling you nothing you can act on.
    const { status, gate, branch } = task.meta;
    if (['ready', 'done'].includes(status) && gate !== 'pass' && live.has(branch)) {
      notes.push(
        `note: ${task.file} is ${status} with no gate stamp — run \`crew gate\` before closing it`,
      );
    }
  }

  for (const problem of memoryProblems(main, cfg.tasksDir)) fails.push(problem);

  console.log(`crew: ${cfg.project || '(unnamed project)'} at ${cfg.root}`);
  console.log(`verify: ${cfg.verify || '(unset)'}`);
  console.log(`statuses: ${Object.keys(known).join(', ')}`);
  console.log('');

  for (const note of notes) console.log(note);
  if (!fails.length) {
    console.log(notes.length ? '' : 'nothing wrong.');
    return 0;
  }

  console.error(`\n${fails.length} problem(s):\n`);
  for (const fail of fails) console.error(`  ${fail}`);
  return 1;
};
