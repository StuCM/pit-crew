// The front door: where a day starts. What needs you, what is in flight with
// its decisions and open questions, what was parked, and what happened lately,
// with an action on each that is a structured answer, a decision, or "talk
// about this", which hands you the prompt for that work's chat.
//
// `--json` is the data, for the pit wall mod and anything else that draws it.
// `--html <file>` is the prototype page (task 041): self-contained, and since
// a page cannot run crew, each action copies the command or the chat prompt.
// Use it for a few days before the mod is rebuilt around it.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { statuses } from '../lib/config.js';
import { readWorks } from '../lib/wall.js';
import { readLiveTasks } from '../lib/worktrees.js';
import { waitReason } from './board.js';
import { digestData, openPoints } from './digest.js';
import { readParked } from './park.js';
import { currentDecisions, mainRoot, openRaised } from './work.js';

const RECENT_DAYS = 14;
const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);

const readLog = (cfg) => {
  const path = join(mainRoot(cfg), cfg.log);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
};

/** Everything the front door shows, as data. */
export const frontData = (cfg, now = new Date()) => {
  const digest = digestData(cfg, now);
  const known = statuses(cfg);
  const tasks = readLiveTasks(cfg);
  const parked = readParked(mainRoot(cfg));
  const since = new Date(now.getTime() - RECENT_DAYS * 86400000).toISOString();
  const works = readWorks(mainRoot(cfg));

  const detail = (slug) => {
    const work = works.find((w) => w.slug === slug);
    const current = currentDecisions(work);
    return {
      summary: work.summary ?? null,
      direction: work.brief?.direction ?? null,
      decided: [
        ...current.brief.map((d) => ({
          ref: d.ref,
          at: work.brief?.approved ?? null,
          text: d.text,
          why: d.why ?? null,
        })),
        ...current.decisions.map((d) => ({
          ref: d.ref,
          at: d.at,
          text: d.text,
          why: d.why ?? null,
        })),
      ],
      replaced: current.replaced,
      open: [
        ...openPoints(work).map(({ ref, text }) => ({ ref, text })),
        ...openRaised(work).map((r) => ({
          ref: `r${list(work.raised).indexOf(r) + 1}`,
          text: r.q,
        })),
      ],
      exploring: list(work.brief?.exploring),
      parked: parked.filter((p) => p.from === slug),
      tasks: tasks
        .filter((t) => t.meta.work === slug)
        .map((t) => ({
          id: t.id,
          title: t.title,
          status: t.meta.status ?? null,
          why:
            known[t.meta.status]?.waitsOnUser && t.meta.status !== 'draft'
              ? waitReason(t, known)
              : null,
        })),
    };
  };

  const recent = [
    ...readLog(cfg)
      // Filing is housekeeping, and a first sweep can file hundreds at once.
      .filter((e) => e.at >= since && !e.filed)
      .map((e) => ({ at: e.at, what: `${e.event}: task ${e.id}${e.slug ? ` ${e.slug}` : ''}` })),
    ...works.flatMap((w) =>
      list(w.decisions)
        .filter((d) => d.at && d.at >= since.slice(0, 10))
        .map((d) => ({ at: d.at, what: `decided in ${w.title ?? w.slug}: ${d.text}` })),
    ),
    ...parked
      .filter((p) => p.at >= since.slice(0, 10))
      .map((p) => ({ at: p.at, what: `parked ${p.id}: ${p.text}` })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 30);

  return {
    ...digest,
    generated: now.toISOString(),
    works: digest.works.map((w) => Object.assign(w, detail(w.slug))),
    parkedAll: parked.toReversed(),
    recent,
  };
};

const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/** A button that copies `text`, with what to do with it once copied. */
const copy = (label, text, then) =>
  `<button class="act" data-copy="${esc(text)}" data-then="${esc(then)}">${esc(label)}</button>`;

// A work with a lead is talked about in that chat; one without gets a prompt
// that makes a new chat its lead.
const talk = (w) =>
  w.lead
    ? copy(
        'Talk about this',
        `Where does ${w.title} stand, and what needs me? Run \`crew digest ${w.slug}\` first.`,
        `paste it into the chat titled "${w.lead}"`,
      )
    : copy(
        'Lead this',
        `Lead ${w.title} [${w.slug}] in this chat (crew-orchestrate, "Leading a piece of work"), then tell me in a few lines where it stands and what needs me.`,
        'paste it into a new chat',
      );

const answerBox = (slug, item) => `
  <div class="answer">
    <input type="text" placeholder="Your answer to ${esc(item.ref)}" data-slug="${esc(slug)}" data-ref="${esc(item.ref)}">
    <button class="act answer-go">Answer</button>
  </div>`;

const waitingItem = (w, titles) => {
  const name = esc(titles[w.work] ?? w.work ?? '');
  if (w.kind === 'task')
    return `<li><b>${esc(w.id)}</b> ${esc(w.title)} <span class="muted">— ${esc(w.why)}</span>
      ${copy('Open code', `crew open ${w.id}`, 'run it in a terminal')}
      ${copy('Test it', `crew preview ${w.id}`, 'run it in a terminal')}</li>`;
  if (w.kind === 'drafts')
    return `<li><b>${name}</b>: ${w.count} draft task(s) to approve
      ${copy('See the card', `crew work ${w.work}`, 'run it in a terminal, or ask in its chat')}</li>`;
  return `<li><b>${name} ${esc(w.ref)}</b> ${esc(w.text)}${answerBox(w.work, w)}</li>`;
};

const section = (title, items) =>
  items.length ? `<h4>${title}</h4><ul>${items.join('')}</ul>` : '';

const workCard = (w, active) => {
  const c = w.counts;
  const total = Math.max(1, c.draft + c.running + c.waiting + c.done);
  const bar = ['done', 'running', 'waiting', 'draft']
    .map((k) => `<span class="seg ${k}" style="flex:${c[k] / total}"></span>`)
    .join('');
  return `<article class="work${active ? ' active' : ''}" data-at="${esc(w.lastActive ?? '')}">
    <header><h3>${esc(w.title)}</h3><span class="pill">${esc(w.stage ?? 'no stage')}${w.lead ? ` · led in ${esc(w.lead)}` : ''}</span></header>
    <div class="bar">${bar}</div>
    <p class="muted">${c.running} running · ${c.waiting} waiting · ${c.draft} draft · ${c.done} done · last moved ${esc(w.lastActive ?? '?')}</p>
    ${w.summary ? `<p>${esc(w.summary)}</p>` : ''}
    <div class="row">${talk(w)} ${copy('Digest', `crew digest ${w.slug}`, 'run it in a terminal')}</div>
    <details${active ? ' open' : ''}><summary>Decisions, questions, tasks</summary>
      ${w.direction ? `<p><b>Direction:</b> ${esc(w.direction)}</p>` : ''}
      ${section(
        `Decided${w.replaced ? ` <span class="muted">(${w.replaced} replaced, hidden)</span>` : ''}`,
        w.decided.map(
          (d) =>
            `<li data-at="${esc(d.at ?? '')}"><span class="muted">${esc(d.ref)} ${esc(d.at ?? '')}</span> ${esc(d.text)}${d.why ? ` <span class="muted">— ${esc(d.why)}</span>` : ''}</li>`,
        ),
      )}
      ${section(
        'Open, waiting on you',
        w.open.map((o) => `<li><b>${esc(o.ref)}</b> ${esc(o.text)}${answerBox(w.slug, o)}</li>`),
      )}
      ${section(
        'Exploring, not decided',
        w.exploring.map((x) => `<li>${esc(x)}</li>`),
      )}
      ${section(
        'Parked from here',
        w.parked.map((p) => `<li><b>${esc(p.id)}</b> ${esc(p.text)}</li>`),
      )}
      ${section(
        'Tasks',
        w.tasks.map(
          (
            t,
          ) => `<li><b>${esc(t.id)}</b> <span class="pill small">${esc(t.status)}</span> ${esc(t.title)}${t.why ? ` <span class="muted">— ${esc(t.why)}</span>` : ''}
            ${copy('Open code', `crew open ${t.id}`, 'run it in a terminal')} ${copy('Test it', `crew preview ${t.id}`, 'run it in a terminal')}</li>`,
        ),
      )}
    </details>
  </article>`;
};

/** The prototype page, self-contained. */
export const frontHtml = (data) => {
  const titles = {
    ...data.quiet.titles,
    ...Object.fromEntries(data.works.map((w) => [w.slug, w.title])),
  };
  const waiting = data.waiting.length
    ? `<ul class="waiting">${data.waiting.map((w) => waitingItem(w, titles)).join('')}</ul>`
    : '<p class="muted">Nothing is waiting on you.</p>';
  const quiet = data.quiet.count
    ? `<p class="muted">${data.quiet.count} quieter piece(s) of work, untouched for over ${data.recentDays} days. ${copy('List them', 'crew work', 'run it in a terminal')}</p>`
    : '';
  const parked = data.parkedAll.length
    ? `<ul>${data.parkedAll
        .map(
          (
            p,
          ) => `<li data-at="${esc(p.at)}"><b>${esc(p.id)}</b> ${esc(p.text)} <span class="muted">${esc(p.at)}${p.from ? ` · from ${esc(p.from)}` : ''}</span>
          ${copy('Take it up', `crew park promote ${p.id}`, 'run it, then spec what it prints')} ${copy('Drop', `crew park drop ${p.id}`, 'run it in a terminal')}</li>`,
        )
        .join('')}</ul>`
    : '<p class="muted">Nothing parked.</p>';
  const recent = data.recent.length
    ? `<ul class="recent">${data.recent.map((r) => `<li data-at="${esc(r.at)}"><span class="muted">${esc(r.at.slice(0, 16).replace('T', ' '))}</span> ${esc(r.what)}</li>`).join('')}</ul>`
    : '<p class="muted">Nothing in the last two weeks.</p>';
  const u = data.untidy ?? {};
  const tidy =
    u.worktrees || u.branches || u.tasks
      ? `<p class="muted">To tidy: ${u.worktrees} worktree(s), ${u.branches} branch(es), ${u.tasks} done task(s). ${copy('Tidy', 'crew tidy', 'run it in a terminal')}</p>`
      : '';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(data.project)} — front door</title><style>${STYLE}</style></head><body>
<main>
<header class="top"><h1>${esc(data.project)}</h1><span class="muted">as of ${esc(data.generated.slice(0, 16).replace('T', ' '))} UTC · <span id="since"></span></span></header>
<section><h2>Needs you</h2>${waiting}</section>
<section><h2>In flight</h2>${data.works.map((w) => workCard(w, data.active?.slug === w.slug)).join('') || '<p class="muted">Nothing in flight.</p>'}${quiet}${tidy}</section>
<section><h2>Parked</h2>${parked}</section>
<section><h2>Lately</h2>${recent}</section>
<p class="muted foot">A prototype: each button copies a crew command or a chat prompt. Regenerate with <code>crew front --html &lt;file&gt;</code>.</p>
</main>
<div id="toast" hidden></div>
<script>${SCRIPT}</script>
</body></html>
`;
};

const STYLE = `
:root{--bg:#fbfaf7;--fg:#1d1c1a;--muted:#6f6b63;--card:#fff;--line:#e4e0d8;--accent:#c2562e;--done:#4f8a5b;--run:#3f6fb0;--wait:#c2562e;--draft:#b9b3a7}
@media (prefers-color-scheme:dark){:root{--bg:#17161a;--fg:#ecebe8;--muted:#9a968e;--card:#201f24;--line:#34323a;--accent:#e07a50;--draft:#5a5650}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,sans-serif}
main{max-width:760px;margin:0 auto;padding:16px}h1{margin:0;font-size:22px}h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:28px 0 8px}
h3{margin:0;font-size:17px}h4{margin:14px 0 4px;font-size:13px;color:var(--muted)}.top{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;justify-content:space-between}
.muted{color:var(--muted)}ul{padding-left:18px;margin:6px 0}li{margin:6px 0}
.work{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;margin:10px 0}.work.active{border-color:var(--accent)}
.work header{display:flex;justify-content:space-between;gap:8px;align-items:center}.pill{font-size:12px;border:1px solid var(--line);border-radius:99px;padding:1px 8px;color:var(--muted)}.pill.small{font-size:11px}
.bar{display:flex;height:6px;border-radius:3px;overflow:hidden;margin:10px 0 4px;background:var(--line)}.seg.done{background:var(--done)}.seg.running{background:var(--run)}.seg.waiting{background:var(--wait)}.seg.draft{background:var(--draft)}
.row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.act{font:inherit;font-size:13px;border:1px solid var(--line);background:transparent;color:var(--fg);border-radius:6px;padding:3px 9px;cursor:pointer;margin:2px 0}.act:hover{border-color:var(--accent)}
.answer{display:flex;gap:6px;margin-top:4px}.answer input{flex:1;font:inherit;font-size:14px;padding:4px 8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}
.new::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--accent);margin-right:6px;vertical-align:middle}
details summary{cursor:pointer;color:var(--muted);margin-top:10px}.foot{margin-top:32px;font-size:13px}
#toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:var(--fg);color:var(--bg);padding:8px 14px;border-radius:8px;font-size:14px;max-width:90vw}
`;

const SCRIPT = `
const sq=(s)=>"'"+s.split("'").join("'\\\\''")+"'";
const toast=(t)=>{const el=document.getElementById('toast');el.textContent=t;el.hidden=false;clearTimeout(window.__t);window.__t=setTimeout(()=>el.hidden=true,2600)};
const put=async(text,then)=>{try{await navigator.clipboard.writeText(text)}catch{const a=document.createElement('textarea');a.value=text;document.body.append(a);a.select();document.execCommand('copy');a.remove()}toast('Copied: '+then)};
document.addEventListener('click',(e)=>{const b=e.target.closest('button');if(!b)return;
 if(b.dataset.copy)return put(b.dataset.copy,b.dataset.then);
 if(b.classList.contains('answer-go')){const i=b.previousElementSibling;const v=i.value.trim();if(!v)return toast('Write the answer first');
  put('crew work '+i.dataset.slug+' answer '+i.dataset.ref+' '+sq(v),'run it in a terminal, or paste it into the work\\'s chat')}});
const key='crew-front-seen:'+document.title;const seen=localStorage.getItem(key)||'';let n=0;
for(const el of document.querySelectorAll('[data-at]')){if(seen&&el.dataset.at&&el.dataset.at>seen){el.classList.add('new');n++}}
document.getElementById('since').textContent=seen?(n+' new since your last look'):'first look';
localStorage.setItem(key,new Date().toISOString());
`;

export const run = (cfg, args = []) => {
  const data = frontData(cfg);
  const at = args.indexOf('--html');
  if (at >= 0) {
    const file = args[at + 1];
    if (!file || file.startsWith('--')) {
      console.error('usage: crew front [--json | --html <file>]');
      return 2;
    }
    writeFileSync(file, frontHtml(data));
    console.log(`wrote ${file}`);
    return 0;
  }
  if (args.includes('--json')) {
    console.log(JSON.stringify(data, null, 2));
    return 0;
  }
  console.log('crew front: --json for the data, --html <file> for the page; crew digest for text');
  return 0;
};
