// Tangents, parked. Something raised mid-conversation that is not this work
// is written down here instead of becoming a numbered draft task, so the
// board holds only tasks and the tangent is not lost either.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mainRoot } from './work.js';

export const PARKED_FILE = join('.claude', 'crew', 'parked.json');

const USAGE = `usage: crew park <text…> [--from <work slug>]   park a tangent
       crew park list                         what is parked, newest first
       crew park drop <id>                    forget one
       crew park promote <id>                 take one up: prints it to spec from, and unparks it`;

/** Everything parked in this repository, oldest first. */
export const readParked = (root) => {
  try {
    const items = JSON.parse(readFileSync(join(root, PARKED_FILE), 'utf8'));
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
};

const save = (root, items) => {
  const path = join(root, PARKED_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(items, null, 2)}\n`);
};

const nextId = (items) =>
  `p${Math.max(0, ...items.map((it) => Number(String(it.id).slice(1)) || 0)) + 1}`;

const line = (it) =>
  `${it.id.padEnd(4)} ${it.at}  ${it.text}${it.from ? `   (from ${it.from})` : ''}`;

export const run = (cfg, args = []) => {
  // A worktree's .claude is a copy; a tangent parked from one must reach the person.
  const root = mainRoot(cfg);
  const items = readParked(root);
  const [verb, id] = args;

  if (verb === 'list' && args.length === 1) {
    if (!items.length) console.log('park: nothing parked');
    for (const it of items.toReversed()) console.log(line(it));
    return 0;
  }

  if ((verb === 'drop' || verb === 'promote') && args.length === 2) {
    const it = items.find((x) => x.id === id);
    if (!it) {
      console.error(`park: no ${id}`);
      return 1;
    }
    save(
      root,
      items.filter((x) => x !== it),
    );
    if (verb === 'drop') console.log(`park: dropped ${id}`);
    else console.log(`park: ${id} unparked. Spec it from:\n\n${it.text}`);
    return 0;
  }

  const at = args.indexOf('--from');
  const from = at < 0 ? null : (args[at + 1] ?? null);
  const words = at < 0 ? args : [...args.slice(0, at), ...args.slice(at + 2)];
  const text = words.join(' ').trim();
  if (!text) {
    console.error(USAGE);
    return 2;
  }
  const it = {
    id: nextId(items),
    at: new Date().toISOString().slice(0, 10),
    text,
    ...(from && { from }),
  };
  save(root, [...items, it]);
  console.log(`park: ${it.id} ${text}`);
  return 0;
};
