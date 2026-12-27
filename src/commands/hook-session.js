// SessionStart hook: in a repository that uses crew, tell the session
// to route work through crew-spec before it touches code.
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
  'When the person wants a bug fixed, a feature added or anything else changed, load the crew:crew-spec skill before you search, read or edit any code, however small the change looks, and also when they only want it looked into first.',
  'It decides whether the work is done inline or gets a card the person approves first, and it sends a scout to do the looking.',
  'A question about how the code works needs no skill: answer it.',
].join(' ');

const WHOLE =
  'can take a piece of work from start to finish: spec it, run it and land it, through crew-spec, crew-run and crew-close. When you take one on, run `crew work <slug> lead <session-id>`, so that a compaction gives you its record back.';

const CLASH =
  'Stop only for a clash: another task in flight declares the same files, or both need the same number, name or schema. Put that to the coordinator, or to the person if that chat is gone.';

// A desktop card's chat starts here in the main checkout, before it moves
// into the task's worktree, so it hears a role text it must not follow.
const WORKER =
  'If your prompt hands you a crew task for the crew-worker skill, you are its worker and nothing else: enter its worktree as the prompt says and follow crew-worker instead.';

/**
 * The person's own checkout left on a task branch: the trap of testing one
 * feature and coming back to another. Said first, so it is not missed.
 */
export const wrongBranch = (cfg, branch) =>
  `Note first: the main checkout is on ${branch}, a crew task branch, not ${cfg.baseBranch}. Tell the person before changing anything: it is usually left over from trying that task. \`git switch ${cfg.baseBranch}\` puts it back; \`crew preview\` tries a task without moving this checkout at all.`;

const leadText = (cfg, work) =>
  `You lead one piece of work in ${cfg.project}: ${work.title ?? work.slug} [${work.slug}], titled ${work.lead.title ?? `${work.slug} · lead`}. Ask, scout, spec, get approval, run and close it here, through crew-spec, crew-run and crew-close; number its tasks with \`crew task new <slug> --work ${work.slug}\`. Report progress through the work file, not messages: decide, answer and stage are what the digest reads. Anything outside this work: \`crew park --from ${work.slug}\`. Start with \`crew digest ${work.slug}\`.`;

const roleText = (cfg, id) => {
  const led = ledBy(cfg, id);
  const claim = readClaim(cfg);
  const coordinates = Boolean(id) && claim?.session === id;
  if (led && !coordinates) {
    const tell = claim
      ? ` ${claim.title} is the coordinator: tell it what you are starting once a card is approved, do not ask, and carry on. ${CLASH}`
      : '';
    return `${leadText(cfg, led)}${tell}`;
  }
  if (!claim) return `This chat ${WHOLE}`;
  if (coordinates) {
    const alsoLeads = led ? ` ${leadText(cfg, led)}` : '';
    return `You are the coordinator for ${cfg.project}, titled ${claim.title}: the overview, the priorities, splitting a big idea across chats, and settling clashes, including ones a file list does not show. Each piece of work is led in its own chat (\`crew work <slug> lead <session-id>\`); read its progress from the digest, not from messages. Nobody has to ask you before starting. A chat sends you a heads-up once its card is approved, and carries on: check it against the work in flight, and reply only if it clashes. A chat that stops and sends you a clash is waiting: settle it, or put it to the person.${alsoLeads}`;
  }
  return `${claim.title} is the coordinator (claimed ${claim.claimed}). You are a side chat, and ${WHOLE} Tell the coordinator, do not ask: once the card is approved, send it one short heads-up with the session tools (the work, and the files it expects to change), and carry on without waiting. If there is no such tool, or that chat is gone, say so in a line and carry on. ${CLASH}`;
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
  const claim = readClaim(cfg);
  if (led && claim?.session !== id) {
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
