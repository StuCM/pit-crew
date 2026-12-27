// Changes one task file on a person's say-so: a frontmatter field, approval,
// or a body edit. The pit wall mod writes through here because `$.fs.write`
// is not atomic and knows nothing of the frontmatter fence.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { statuses } from '../lib/config.js';
import { branchTip } from '../lib/git.js';
import { findTask } from '../lib/handover.js';
import { clearField, frontmatter, readTask, readTasks, setField } from '../lib/task.js';
import { loadSchema, validate } from '../lib/schema.js';
import { cardOf, cardRefusal, taskView } from '../lib/wall.js';
import { run as logEvent } from './log.js';
import { run as renderBoard } from './board.js';
import { templateText } from './init.js';
import { openRaised, saveWork } from './work.js';
import { branchMerged, DONE_DIR, inFlightCopy, mainRoot, saveApproved } from '../lib/worktrees.js';
import { readWorks } from '../lib/wall.js';

// Who can stop a task. The pit wall and the board show this beside the
// reason, so "blocked" on its own never reaches the person again.
export const BLOCKERS = ['worker', 'reviewer', 'rounds', 'scope', 'challenger', 'person'];

const USAGE = `usage: crew task new <slug> [--work <slug>] [--title <title…>]
       crew task <id> set <status|model|env> <value>
       crew task <id> card       (the title and the card, nothing else)
       crew task <id> approve    (again after changing an approved or blocked one)
       crew task <id> signoff    (from a pending-<env> status)
       crew task <id> sendback   (from blocked)
       crew task <id> block <who> <reason…>   (who: ${BLOCKERS.join('|')})
       crew task <id> question [--affects 025,026] [--evidence <text>] <question…>
                            (a reviewer's doubt about the group's approach)
       crew task <id> edit    (JSON on stdin: {"old","new"} or {"section","append"})
       crew task <id> write   (a whole draft spec, markdown on stdin)`;
const FENCE = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;
const MODEL_ID = /^(opus|sonnet|haiku|claude-[a-z0-9.-]+)$/;

// `--affects a,b --evidence text words…`: the flags, then the question.
const questionArgs = (rest) => {
  const out = { affects: [], evidence: null, words: [] };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--affects') out.affects = (rest[++i] ?? '').split(',').filter(Boolean);
    else if (rest[i] === '--evidence') out.evidence = rest[++i] ?? null;
    else out.words.push(rest[i]);
  }
  return out;
};

const oneLine = (words) => words.join(' ').replace(/\s+/g, ' ').trim();

const refuse = (reason) => {
  console.error(`task: ${reason}`);
  return 1;
};

const count = (text, part) => text.split(part).length - 1;

const checkField = (cfg, key, value) => {
  if (!['status', 'model', 'env'].includes(key)) return `cannot set "${key}"`;
  // setField writes the value verbatim, so a newline would end the frontmatter early.
  if (!/^[\w.-]+$/.test(value ?? '')) return `"${value}" is not a single word`;
  if (key === 'status' && !statuses(cfg)[value])
    return `unknown status "${value}" — known: ${Object.keys(statuses(cfg)).join(', ')}`;
  if (key === 'model' && !Object.values(cfg.models).includes(value) && !MODEL_ID.test(value))
    return `"${value}" is not a configured model or a model id`;
  return null;
};

/** The body with one edit applied, or `{ error }`. */
export const editBody = (body, change) => {
  if (typeof change.old === 'string' && typeof change.new === 'string') {
    if (!change.old) return { error: 'nothing to replace' };
    const found = count(body, change.old);
    if (found === 0) return { error: 'that text is no longer in the spec' };
    if (found > 1) return { error: `that text appears ${found} times in the spec` };
    if (change.new) return { body: body.replace(change.old, () => change.new) };
    const line = body.includes(change.old + '\n') ? change.old + '\n' : change.old;
    return { body: body.replace(line, '') };
  }

  if (typeof change.section === 'string' && typeof change.append === 'string') {
    if (!change.append.trim()) return { error: 'nothing to append' };
    const lines = body.split('\n');
    const start = lines.findIndex((line) => line.trim() === `## ${change.section}`);
    if (start === -1) return { error: `no "## ${change.section}" section` };
    let end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
    if (end === -1) end = lines.length;
    while (end > start + 1 && !lines[end - 1].trim()) end -= 1;

    // Continue the list in its own style: the next number, or a checkbox.
    const last = lines[end - 1];
    const number = /^(\d+)\. /.exec(last);
    const marker = number
      ? `${Number(number[1]) + 1}. `
      : /^- \[[ x]\] /.test(last)
        ? '- [ ] '
        : '- ';
    lines.splice(end, 0, marker + change.append);
    return { body: lines.join('\n') };
  }

  return { error: 'expected {"old","new"} or {"section","append"}' };
};

/** Where ids are reserved: one directory per id, in the main checkout every chat shares. */
export const IDS_DIR = join('.claude', 'crew', 'ids');

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

const numbers = (names) => names.map((n) => Number(/^(\d{3,})/.exec(n)?.[1] ?? 0));

/**
 * The next free task id, reserved. Making a directory either succeeds or
 * fails because it exists, never both, so two chats asking at once get
 * different ids: the reason this is not left to the model.
 */
export const reserveId = (root, tasksDir) => {
  const dir = join(root, IDS_DIR);
  mkdirSync(dir, { recursive: true });
  const taken = [
    ...numbers(readdirSync(dir)),
    ...readTasks(join(root, tasksDir)).map((t) => Number(t.id) || 0),
    // Filed by crew tidy: finished, but their ids stay taken.
    ...readTasks(join(root, tasksDir, DONE_DIR)).map((t) => Number(t.id) || 0),
  ];
  for (let n = Math.max(0, ...taken) + 1; ; n++) {
    const id = String(n).padStart(3, '0');
    try {
      mkdirSync(join(dir, id));
      return id;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
};

/** The template with its id, slug, branch, work and title filled in. */
export const fillTemplate = (text, { id, slug, branch, work, title }) =>
  text
    .replace(/^id: .*$/m, `id: ${id}`)
    .replace(/^slug: .*$/m, `slug: ${slug}`)
    .replace(/^branch: .*$/m, `branch: ${branch}`)
    .replace(/^part: <.*\n/m, '')
    .replace(/^work: .*\n/m, work ? `work: ${work}\n` : '')
    .replace(/^# <.*>$/m, title ? `# ${title}` : (line) => line);

const newTask = (cfg, args) => {
  const flag = (name) => {
    const at = args.indexOf(name);
    return at < 0 ? null : at;
  };
  const w = flag('--work');
  const t = flag('--title');
  const work = w === null ? null : args[w + 1];
  const title = t === null ? null : oneLine(args.slice(t + 1).filter((a) => a !== '--work'));
  const slug = args[0];
  if (!slug || !SLUG.test(slug) || (w !== null && !SLUG.test(work ?? '')))
    return refuse(`${USAGE}\n\nslugs are lower-case words joined by hyphens`);

  const root = mainRoot(cfg);
  const id = reserveId(root, cfg.tasksDir);
  const name = `${id}-${slug}`;
  const path = join(root, cfg.tasksDir, `${name}.md`);
  mkdirSync(join(root, cfg.tasksDir), { recursive: true });
  writeFileSync(
    path,
    fillTemplate(templateText(cfg), {
      id,
      slug,
      branch: `${cfg.branchPrefix}${name}`,
      work,
      title,
    }),
    { flag: 'wx' },
  );
  console.log(relative(cfg.root, path) || path);
  return 0;
};

// Why the task cannot go on yet: the question it raised has no answer. Null if it can.
const unanswered = (cfg, task) => {
  const work = task.meta.work && readWorks(mainRoot(cfg)).find((w) => w.slug === task.meta.work);
  const open = work ? openRaised(work).find((r) => r.task === task.id) : null;
  if (!open) return null;
  const n = work.raised.indexOf(open) + 1;
  return `its question is unanswered: crew work ${work.slug} answer r${n} "<answer>"`;
};

// Done carries when it became done; any other status has no such date.
const setStatus = (path, status) => {
  setField(path, 'status', status);
  if (status === 'done') setField(path, 'doneAt', new Date().toISOString());
  else clearField(path, 'doneAt');
};

// Why the task cannot be called done: crew says that, once its branch is merged. Null if it can.
const notMerged = (cfg, task) => {
  const { branch } = task.meta;
  if (!branchTip(branch, cfg.root) || branchMerged(cfg, task)) return null;
  return (
    `${branch} is not merged, or has no work on it. A finished task is \`ready\` ` +
    `(crew task ${task.id} set status ready), and crew marks it done once it is merged. ` +
    'If the work was done elsewhere, delete the branch first'
  );
};

const markApproved = (path) => {
  setField(path, 'status', 'approved');
  clearField(path, 'blocked');
  clearField(path, 'blocked-by');
};

export const run = (cfg, [id, verb, ...rest] = [], input) => {
  if (id === 'new')
    return newTask(
      cfg,
      [verb, ...rest].filter((a) => a !== undefined),
    );
  if (!id || !verb) return refuse(USAGE);
  const task = findTask(cfg, id);
  if (!task) return refuse(`no task ${id}`);
  if (verb === 'card') {
    const card = cardOf(task);
    if (!card) return refuse(`task ${task.id} has no \`## Card\``);
    console.log(`${task.title}\n\n${card}`);
    return 0;
  }
  if (task.filed) return refuse(`task ${task.id} is done and filed as ${task.file}`);

  if (verb === 'set') {
    const [key, value] = rest;
    const wrong = checkField(cfg, key, value);
    if (wrong) return refuse(wrong);
    if (key !== 'status') setField(task.path, key, value);
    else {
      const why = value === 'done' ? notMerged(cfg, task) : null;
      if (why) return refuse(why);
      // Setting a draft approved is approving it; a restart from `building` is not.
      const approving = value === 'approved' && task.meta.status === 'draft';
      const uncarded = approving ? cardRefusal(task) : [];
      if (uncarded.length) return refuse(uncarded.join('\ntask: '));
      setStatus(task.path, value);
      const copy = value === 'done' && inFlightCopy(cfg, task);
      if (copy && copy !== task.path) setStatus(copy, value);
    }
  } else if (verb === 'approve') {
    if (!['draft', 'approved', 'blocked'].includes(task.meta.status))
      return refuse(`task is ${task.meta.status}, not draft, approved or blocked`);
    const open = unanswered(cfg, task);
    if (open) return refuse(open);
    // Only a draft: a task approved before cards existed carries on without one.
    const wrong = task.meta.status === 'draft' ? cardRefusal(task) : [];
    if (wrong.length) return refuse(wrong.join('\ntask: '));
    markApproved(task.path);
    setField(task.path, 'approvedAt', new Date().toISOString());
    if (!saveApproved(cfg, task))
      console.log(`task: ${id} keeps its own copy in its worktree until it finishes`);
    logEvent(cfg, [task.path, 'spec']);
  } else if (verb === 'signoff') {
    const env = statuses(cfg)[task.meta.status]?.pendingEnv;
    if (!env) return refuse(`task is ${task.meta.status}, not waiting on an environment`);
    const status = branchMerged(cfg, task) ? 'done' : 'ready';
    // A copy left at pending would bring that status back.
    for (const path of new Set([task.path, inFlightCopy(cfg, task)]))
      if (path) setStatus(path, status);
    if (status === 'ready')
      console.log(`task: ${task.id} is signed off and ready; crew marks it done once it is merged`);
    logEvent(cfg, [task.path, `signoff ${env}`]);
  } else if (verb === 'sendback') {
    if (task.meta.status !== 'blocked') return refuse(`task is ${task.meta.status}, not blocked`);
    const open = unanswered(cfg, task);
    if (open) return refuse(open);
    markApproved(task.path);
    logEvent(cfg, [task.path, 'sendback']);
  } else if (verb === 'block') {
    const [who, ...words] = rest;
    if (!BLOCKERS.includes(who)) return refuse(`who stopped it? one of ${BLOCKERS.join(', ')}`);
    // One line in the frontmatter: the detail belongs in the body, under Review rounds.
    const reason = oneLine(words).slice(0, 240);
    if (!reason)
      return refuse('say why, in one line — "blocked" on its own tells the person nothing');
    if (statuses(cfg)[task.meta.status]?.terminal) return refuse(`task is ${task.meta.status}`);
    setField(task.path, 'status', 'blocked');
    setField(task.path, 'blocked', reason);
    setField(task.path, 'blocked-by', who);
    logEvent(cfg, [task.path, 'block']);
  } else if (verb === 'question') {
    // The reviewer doubts the approach, not this diff: the person answers it
    // once for the whole group, and the tasks it names wait for that answer.
    const { affects, evidence, words } = questionArgs(rest);
    const q = oneLine(words);
    if (!q) return refuse('ask the question, in one line');
    if (statuses(cfg)[task.meta.status]?.terminal) return refuse(`task is ${task.meta.status}`);
    const slug = task.meta.work;
    const root = mainRoot(cfg);
    const work = slug && readWorks(root).find((w) => w.slug === slug);
    if (work) {
      const raised = [...(work.raised ?? [])];
      raised.push({ task: task.id, from: 'reviewer', q, evidence, affects, answer: null });
      saveWork(root, { ...work, raised });
      console.log(
        `question: r${raised.length} on ${slug}, holding ${[task.id, ...affects].join(', ')}`,
      );
    }
    setField(task.path, 'status', 'blocked');
    setField(task.path, 'blocked', `question: ${q}`.slice(0, 240));
    setField(task.path, 'blocked-by', 'reviewer');
    logEvent(cfg, [task.path, 'question']);
  } else if (verb === 'write') {
    if (task.meta.status !== 'draft') return refuse(`task is ${task.meta.status}, not draft`);
    const text = input ?? readFileSync(0, 'utf8');
    const meta = frontmatter(text);
    for (const key of ['id', 'slug', 'branch'])
      if (meta[key] !== task.meta[key]) return refuse(`${key} must stay ${task.meta[key]}`);
    if (meta.status !== 'draft') return refuse('status must stay draft; approve it with `approve`');
    const errors = validate(loadSchema('task'), meta);
    if (errors.length) return refuse(`spec frontmatter: ${errors.join('; ')}`);
    writeFileSync(task.path, text);
    console.log(task.path);
  } else if (verb === 'edit') {
    let change;
    try {
      change = JSON.parse(input ?? readFileSync(0, 'utf8'));
    } catch {
      return refuse('stdin is not JSON');
    }
    const [front] = FENCE.exec(task.text) ?? [''];
    const edited = editBody(task.text.slice(front.length), change ?? {});
    if (edited.error) return refuse(edited.error);
    writeFileSync(task.path, front + edited.body);
  } else {
    return refuse(USAGE);
  }

  renderBoard(cfg);
  // Last line, after the board's and the log's own: the mod reads it to redraw.
  console.log(JSON.stringify(taskView(cfg.root, readTask(task.path, task.file))));
  return 0;
};
