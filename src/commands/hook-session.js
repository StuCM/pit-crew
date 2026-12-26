// SessionStart hook: in a repository that uses crew, tell the orchestrator
// session to route work through crew-spec before it touches code.
//
// The skill's description alone did not do it. The eval suite found Claude
// fixing a two-file bug directly in a crew repository with crew-spec in its
// skill list: no questions, no scout, no spec, no gate — the exact drift crew
// exists to stop. A line of context at the start of the session is what the
// description could not be: unconditional.
//
// A worker session is on a task branch and must implement, so it hears
// nothing from this.

import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainCheckout } from '../lib/changes.js';
import { git } from '../lib/git.js';
import { readTasks } from '../lib/task.js';
import { digestData, digestText, workText } from './digest.js';
import { readClaim } from './orchestrator.js';
import { ledBy, mainRoot } from './work.js';

export const CONTEXT = [
  'This repository uses crew (.claude/crew.config.json).',
  'Before changing any code for a bug fix, feature or other change, load the crew:crew-spec skill and follow it, however small the change looks.',
  'It decides whether the work is done inline, specified for a worker, or planned first, and it asks what the person knows before anything is searched.',
  'A question about how the code works needs no skill: answer it.',
].join(' ');

const NONE =
  'No coordinator is set for this repo. Mention this once when the person starts work that crew would spec. Suggest making this chat the coordinator, or the lead of that one piece of work; do not claim either without being told.';

// A desktop card's chat starts here in the main checkout, before it moves
// into the task's worktree, so it hears a role text it must not follow.
const WORKER =
  'If your prompt hands you a crew task for the crew-worker skill, you are its worker, not the orchestrator: enter its worktree as the prompt says and follow crew-worker instead.';

/**
 * The person's own checkout left on a task branch: the trap of testing one
 * feature and coming back to another. Said first, so it is not missed.
 */
export const wrongBranch = (cfg, branch) =>
  `Note first: the main checkout is on ${branch}, a crew task branch, not ${cfg.baseBranch}. Tell the person before changing anything: it is usually left over from trying that task. \`git switch ${cfg.baseBranch}\` puts it back; \`crew preview\` tries a task without moving this checkout at all.`;

const leadText = (cfg, work) =>
  `You lead one piece of work in ${cfg.project}: ${work.title ?? work.slug} [${work.slug}], titled ${work.lead.title ?? `${work.slug} · lead`}. Ask, scout, spec, get approval, run and close it here, through crew-spec, crew-run and crew-close; number its tasks with \`crew task new <slug> --work ${work.slug}\`. Report through the work file, not messages: decide, answer and stage are what the coordinator and the digest read. Anything outside this work: \`crew park --from ${work.slug}\`. Start with \`crew digest ${work.slug}\`.`;

const roleText = (cfg, id) => {
  const led = ledBy(cfg, id);
  if (led) return leadText(cfg, led);
  const claim = readClaim(cfg);
  if (!claim) return NONE;
  if (claim.session === id) {
    return `You are the coordinator for ${cfg.project}, titled ${claim.title}: the overview, the priorities, and starting new work. Each piece of work is led in its own chat (\`crew work <slug> lead <session-id>\`); hand a work to its lead rather than running it here, and read leads' progress from the digest, not from messages. Side chats will send you proposals: fit each against the tasks in flight, say plainly if it conflicts, and give it a task number only when it becomes a spec.`;
  }
  return `${claim.title} is the coordinator (claimed ${claim.claimed}). You are a side chat. If the person wants this chat to lead a piece of work, follow crew-orchestrate, "Leading a piece of work". Otherwise answer questions and make small inline edits (say you are doing so). Do not number tasks, write to ${cfg.tasksDir}, or run crew-run/crew-close. For anything bigger, send the coordinator a proposal (what, why, the files you think it touches) with the session tools, tell the person it was sent, and carry on. If that chat is gone, the person can make this one the coordinator.`;
};

// Puts the plugin's bin/ first on PATH for every later Bash command, so agents run `crew` as one process, not under npx.
const exportPath = () => {
  const file = process.env.CLAUDE_ENV_FILE;
  if (!file) return;
  const line = `export PATH="${fileURLToPath(new URL('../../bin', import.meta.url))}:$PATH"\n`;
  try {
    let have = '';
    try {
      have = readFileSync(file, 'utf8');
    } catch {}
    if (!have.includes(line)) appendFileSync(file, line);
  } catch {}
};

// Where things stand, for the chat that coordinates: the orchestrator, or any
// chat while nobody holds the claim. A side chat does not coordinate, so it is
// spared the lines. After a compaction this is what the summary may have lost.
const standing = (cfg, id, source) => {
  // A lead hears its own work in full, not the whole repository.
  const led = ledBy(cfg, id);
  if (led) {
    try {
      const head =
        source === 'compact'
          ? 'This conversation was just compacted. Treat this as the record of your work, and check it before answering:'
          : 'Where your work stands (crew digest ' + led.slug + '):';
      return `\n\n${head}\n${workText(cfg, led)}`;
    } catch {
      return '';
    }
  }
  const claim = readClaim(cfg);
  if (claim && claim.session !== id) return '';
  try {
    const data = digestData(cfg);
    const empty =
      !data.waiting.length && !data.works.length && !data.ungrouped.length && !data.parked.count;
    if (empty) return '';
    const lead =
      source === 'compact'
        ? 'This conversation was just compacted, so decisions made earlier in it may be missing from the summary. Treat this digest as the record, and check it before answering or switching work:'
        : 'Where things stand (crew digest; `crew digest <slug>` for one piece of work):';
    return `\n\n${lead}\n${digestText(data)}`;
  } catch {
    return '';
  }
};

const CLI = fileURLToPath(new URL('../cli.js', import.meta.url));

// Detached and unheard: the hook's stdout is its JSON, and it has ten seconds.
const startSweep = (root) => {
  try {
    spawn(process.execPath, [CLI, 'tidy', '--worktrees'], {
      cwd: root,
      detached: true,
      stdio: 'ignore',
    })
      .on('error', () => {})
      .unref();
  } catch {}
};

// By the task's `branch:` too: landing by PR renames the branch, and the prefix goes.
const isTaskBranch = (cfg, branch) =>
  branch.startsWith(cfg.branchPrefix) ||
  (branch !== cfg.baseBranch &&
    readTasks(join(mainRoot(cfg), cfg.tasksDir)).some((t) => t.meta.branch === branch));

export const run = (cfg, _args, id = null, source = null, sweep = startSweep) => {
  exportPath();
  // symbolic-ref, not rev-parse: it names the branch even before its first commit.
  const branch = git(['symbolic-ref', '--short', 'HEAD'], cfg.root)?.trim() ?? '';
  const onTask = isTaskBranch(cfg, branch);
  // A worker, in its worktree: it implements, and hears nothing from this.
  const inMain = isMainCheckout(cfg.root);
  if (onTask && !inMain) return 0;
  const idText = id ? ` Your session id is ${id}.` : '';
  const additionalContext = `${onTask ? `${wrongBranch(cfg, branch)} ` : ''}${CONTEXT} ${roleText(cfg, id)} ${WORKER}${idText}${standing(cfg, id, source)}`;
  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext },
    })}\n`,
  );
  if (source === 'startup' && inMain) sweep(mainRoot(cfg));
  return 0;
};
