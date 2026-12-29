// Turns chats and reports into what the page shows. No I/O, so the tests can check it.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';

// Chat text can hold keys someone pasted, so everything the page gets goes through this.
export const redact = (s) => s
  .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(-----END [^-]*-----|$)/g, '[hidden key]')
  .replace(/\b(sk|pk|rk)[-_][\w-]{16,}|\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|\bxox[a-z]-[\w-]{10,}|\b(?:hf|gsk|npm)_\w{20,}|\bglpat-[\w-]{16,}|\bAKIA\w{16}\b|\bAIza[\w-]{30,}|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*|\b\d{8,10}:[\w-]{35}\b/g, '[hidden key]')
  .replace(/\b((?:[\w-]*(?:api[_-]?key|token|secret|password|passwd))["']?\s*[=:]\s*["']?)[^\s"',]{8,}/gi, '$1[hidden]')
  .replace(/(\b[a-z][\w+.-]*:\/\/[^\s:@/]*:)[^\s@/]+(?=@)/gi, '$1[hidden]')
  .replace(/\b(Bearer\s+)[\w.~+/-]{16,}/gi, '$1[hidden]');

export const plain = (s) => s
  .replace(/<(system-reminder|artifact-view-context|heartbeat)\b[^>]*>[\s\S]*?<\/\1>/g, (all, tag) => tag === 'heartbeat' ? all.match(/<message>([\s\S]*?)<\/message>/)?.[1] ?? '' : '')
  .replace(/<\/?(scheduled-task|pasted_content|bash-input)\b[^>]*>/g, '')
  .replace(/^:::.*$/gm, '')
  .replace(/!?\[([^\]]*)\]\((?:<[^>]*>|[^)]*)\)/g, '$1')
  .replace(/^#+ |\*\*/gm, '')
  .trim();

export function firstSentence(s) {
  const para = plain(s).split('\n').find((l) => l.trim()) ?? '';
  const cut = para.match(/^.{20,}?[.!?](?=\s|$)/)?.[0] ?? para;
  return cut.length > 180 ? cut.slice(0, 177).trimEnd() + '…' : cut;
}

// The last few prompts, each with only its final reply; the working notes in between are left out.
export function recentExchanges(messages, keep = 4) {
  const out = [];
  for (const m of messages) {
    if (m.who === 'You') out.push([m]);
    else if (!out.length) out.push([undefined, m]);
    else out.at(-1)[1] = m;
  }
  return (out.length > 1 && !out[0][0] ? out.slice(1) : out).slice(-keep).flat().filter(Boolean);
}

// The question a reply ends on, if it ends on one.
// shortcut: a last line ending in "?" counts as a question, use a real flag if the tools ever expose one.
export const asks = (s) => { const last = plain(s).split('\n').at(-1).trim(); return last.endsWith('?') ? last.match(/[^.!?]*\?$/)[0].trim() : ''; };

// Chats started outside a project folder are grouped together.
export function projectOf(cwd = '') {
  if (!cwd || cwd === homedir() || cwd === '/' || /\/scratch-workspaces\/|\/Documents\/Codex\/\d{4}-\d\d-\d\d\/|^(\/private)?\/tmp(\/|$)|^(\/private)?\/var\/folders\//.test(cwd)) return { key: 'one-off', name: 'One-off chats' };
  const key = cwd.replace(/[\\/]+$/, '');
  return { key, name: key.split(/[\\/]/).at(-1) };
}

const newest = (a, b) => b.at - a.at;
const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const safe = (v, max) => text(redact(typeof v === 'string' ? v : ''), max); // hidden before it is saved, so it never reaches the disk
const texts = (v, max = 10) => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).map((t) => text(t, 300)).filter(Boolean).slice(0, max);

// ---- Reports: how any AI tool puts itself on the board ----

// The same name with other capitals or spacing is one project. Any other sign (C++, C#, an emoji) stays different through a short hash.
export function slug(s) {
  const name = s.normalize('NFKC').toLowerCase().trim(), safe = name.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const lossy = /[^a-z0-9\s_./\\-]/.test(name) || safe.length === 60 || !safe;
  return lossy ? `${safe || 'x'}-${createHash('sha256').update(name).digest('hex').slice(0, 8)}` : safe;
}
const gist = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') || s;
export function cleanReport(r) {
  const out = { project: safe(r?.project, 80), tool: safe(r?.tool, 40) || 'AI', agent: safe(r?.agent, 60), working: safe(r?.working, 200), done: texts(r?.done).map(redact) };
  if (!out.project) throw new Error('Say which project this is about.');
  if (r.needs !== undefined) out.needs = texts(r.needs).map(redact);
  if (r.next !== undefined) out.next = texts(r.next).map(redact);
  if (r.steps !== undefined) out.steps = (Array.isArray(r.steps) ? r.steps : []).map((s) => ({ content: safe(s?.text, 200), status: { done: 'completed', now: 'in_progress' }[s?.status] ?? 'pending' })).filter((s) => s.content).slice(0, 30);
  return out;
}
// Fields left out of a report stay as they were. "working" is the exception: leaving it out means the tool has stopped.
export function mergeReport(old, r, now) {
  const finished = new Set(r.done.map(gist)), open = (list) => list.filter((t) => !finished.has(gist(t)));
  const day = new Date(now), key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const said = [r.working && `Working on: ${r.working}`, ...r.done.map((t) => `Done: ${t}`), ...(r.needs ?? []).map((t) => `Needs you: ${t}`)].filter(Boolean).join('\n');
  return {
    project: old?.project ?? r.project, answered: [], board: slug(r.project), tool: r.tool, agent: r.agent, at: now, working: r.working,
    done: [...(old?.done ?? []), ...r.done.map((t) => ({ text: t, at: now }))].slice(-20),
    needs: open(r.needs ?? old?.needs ?? []), next: open(r.next ?? old?.next ?? []), steps: (r.steps ?? old?.steps ?? []).map((s) => finished.has(gist(s.content)) ? { ...s, status: 'completed' } : s),
    log: [...(old?.log ?? []), ...(said ? [{ who: r.tool, text: said, at: now }] : [])].slice(-40),
    hours: { ...old?.hours, [key]: [...new Set([...(old?.hours?.[key] ?? []), day.getHours()])] },
  };
}
const QUIET = 30 * 60_000; // a tool that said it was working and then went silent may have crashed
// A saved report with every field in place, or an error if the file is damaged.
export function wholeReport(r) {
  if (typeof r?.id !== 'string' || typeof r.project !== 'string' || typeof r.tool !== 'string' || typeof r.board !== 'string' || !(r.at > 0)) throw new Error('it is damaged');
  const list = (v, ok) => Array.isArray(v) ? v.filter(ok) : [], words = (v) => typeof v === 'string';
  return { ...r, agent: text(r.agent, 60), working: text(r.working, 200), done: list(r.done, (d) => words(d?.text)), needs: list(r.needs, words), answered: list(r.answered, words), next: list(r.next, words), steps: list(r.steps, (s) => words(s?.content)), log: list(r.log, (m) => words(m?.text)),
    hours: Object.fromEntries(Object.entries(r.hours ?? {}).filter(([, h]) => Array.isArray(h))) };
}
export function reportChat(r, now) {
  const working = !!r.working && now - r.at < QUIET, app = r.agent ? `${r.tool} · ${r.agent}` : r.tool, last = r.done.at(-1)?.text;
  const [status, label] = r.needs.length ? ['needs', 'Waiting for you'] : working ? ['running', 'Running'] : r.working ? ['silent', 'Went silent'] : ['recent', 'Done'];
  return { id: `report:${r.id}`, app, title: `${r.project} (${app})`, active: working, at: r.at, project: { key: `board:${r.board}`, name: r.project }, board: r.board, status, label,
    line: r.needs[0] || r.working || last || r.next[0] || 'Reported in.', steps: r.steps, report: { done: r.done, needs: r.needs, answered: r.answered, next: r.next, working: r.working }, hours: r.hours, can: { note: true } };
}

// ---- Grouping ----

const RANK = { needs: 0, failed: 1 };
export function arrange(chats, now) {
  const rows = [...chats].sort(newest).map((c) => ({ ...c, key: c.id }));
  const listed = rows.filter((c) => !c.imported);
  const weekStart = new Date(now); weekStart.setHours(0, 0, 0, 0); const midnight = weekStart.getTime(); weekStart.setDate(weekStart.getDate() - 6);
  const days = new Map();
  for (const c of listed.filter((c) => c.at >= weekStart.getTime())) {
    const day = new Date(c.at).setHours(0, 0, 0, 0);
    if (!days.has(day)) days.set(day, { day, today: day === midnight, chats: [] });
    days.get(day).chats.push(c);
  }
  return { rows, attention: listed.filter((c) => c.status in RANK).sort((a, b) => RANK[a.status] - RANK[b.status] || newest(a, b)), running: listed.filter((c) => c.status === 'running' || c.active), days: [...days.values()] };
}

// Folders with chats that are not on the page yet, so a new user has something to click.
export function foundProjects(rows, sections, now) {
  const placed = new Set(sections.flatMap((s) => s.chats)), found = new Map();
  for (const c of rows) if (c.project.key !== 'one-off' && !c.board && now - c.at < 30 * 86_400_000) found.set(c.project.key, [...(found.get(c.project.key) ?? []), c]);
  return [...found.values()].filter((chats) => !chats.some((c) => placed.has(c.key))).map((chats) => ({ key: chats[0].project.key, name: titled(chats[0].project.name), chats: chats.length, apps: [...new Set(chats.map((c) => c.app))], at: chats[0].at })).slice(0, 8);
}

// Which AI a pasted update came from, going by the project's link.
export function cameFrom(link = '') {
  const host = link.match(/^https?:\/\/([^/:]+)/)?.[1] ?? '';
  return [['chatgpt.com', 'ChatGPT'], ['claude.ai', 'Claude'], ['gemini.google.com', 'Gemini'], ['copilot.microsoft.com', 'Copilot'], ['grok.com', 'Grok'], ['perplexity.ai', 'Perplexity'], ['chat.deepseek.com', 'DeepSeek'], ['chat.mistral.ai', 'Mistral']].find(([h]) => host === h || host.endsWith(`.${h}`))?.[1] ?? 'Pasted update';
}

// An AI's answer to the page's question, pasted in by the user.
export function parseUpdate(answer) {
  const out = { done: [], needs: [], next: [] };
  let into;
  for (const raw of plain(answer).split('\n')) {
    const line = raw.replace(/^[\s>*•\-–#]+|^\s*\d+[.)]\s+/g, '').trim();
    const head = line.match(/^(?:(done|completed|finished|what (?:is |was |has been |got |i )?(?:done|did|finished|happened))|(needs? (?:me|you|your input)|what (?:i need|is needed) from you|what you need to do|what needs you|waiting (?:on|for) you|questions?(?: for you)?)|(next(?: steps?| up)?|what(?:'s|’s| is| comes)? next|to[ -]?do))\s*(?::\s*(.*))?$/i);
    if (head) into = head[1] ? 'done' : head[2] ? 'needs' : 'next';
    const item = head ? head[4] : line;
    if (into && item && !/^(none|nothing|n\/a)\b.{0,20}$/i.test(item)) out[into].push(item.slice(0, 240));
  }
  return out;
}

const shorten = (s) => s.length > 220 ? `${s.slice(0, 217).trimEnd()}…` : s;
const sentences = (s, n) => (plain(s).replace(/\s+/g, ' ').match(/.+?[.!?](?=\s|$)|.+$/g) ?? []).slice(0, n).join(' ').trim();

const once = (items) => [...new Map(items.toReversed().map((x) => [gist(x.text), x])).values()].reverse();
// The project at a readable length: what is done, what waits for the user, what comes next.
export function digest(s) {
  const pasted = parseUpdate(s.update?.text ?? ''), at = s.update?.at, source = cameFrom(s.link);
  const waiting = s.rows.filter((c) => c.status === 'needs' || c.status === 'failed');
  const done = s.rows.flatMap((c) => c.report ? c.report.done.slice(-3).map((d) => ({ ...d, from: c.app })) : c.recaps?.length ? c.recaps.slice(-3).map((r) => ({ text: shorten(sentences(r.text, 1)), at: r.at, from: c.title }))
    : c.status === 'recent' && !c.imported ? [{ text: firstSentence(c.line), at: c.at, from: c.title }] : []);
  const needs = waiting.flatMap((c) => {
    if (c.report) return c.report.needs.map((text) => ({ id: c.id, from: c.app, text, answers: [], handle: true }));
    const last = c.recaps?.at(-1), current = c.status === 'needs' && last?.ask && c.at - last.at < 600_000; // a later turn makes the question stale
    return { id: c.id, from: c.title, problem: c.status === 'failed', text: current ? last.ask : shorten(sentences(c.line, 2)), answers: current ? last.answers : [] };
  });
  const lead = s.rows.find((c) => c.steps?.length) ?? s.rows[0];
  const steps = lead?.status === 'running' || !lead?.steps?.every((p) => p.status === 'completed') ? (lead?.steps ?? []).filter((p) => p.status !== 'completed') : [];
  return {
    done: [...pasted.done.map((text) => ({ text, at, from: source })), ...done.sort(newest)].slice(0, 4),
    needs: [...pasted.needs.map((text) => ({ text, from: source, answers: [], handle: true })), ...needs],
    answered: s.rows.flatMap((c) => (c.report?.answered ?? []).map((text) => ({ text, from: c.app }))),
    next: once([...steps.map((p) => ({ text: p.content, from: p.status === 'in_progress' ? 'Happening now' : 'Planned by the chat' })), ...s.rows.flatMap((c) => (c.report?.next ?? []).map((text) => ({ text, from: c.app }))), ...pasted.next.map((text) => ({ text, from: source }))]).slice(0, 8),
  };
}

// The page only gets text with keys hidden. When that text comes back in a save, this puts the user's own words back.
export function unhide(sent, saved) {
  const own = new Map(), collect = (v) => { if (typeof v === 'string') { if (redact(v) !== v) own.set(redact(v), v); } else if (v && typeof v === 'object') Object.values(v).forEach(collect); };
  collect(saved);
  const put = (v) => typeof v === 'string' ? own.get(v) ?? v : Array.isArray(v) ? v.map(put) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, put(x)])) : v;
  return own.size ? put(sent) : sent;
}

// A section saved by the user, checked field by field because it comes from the page.
const ticks = (v) => (Array.isArray(v) ? v : []).map((m) => ({ text: text(m?.text, 160), done: m?.done === true })).filter((m) => m.text).slice(0, 30);
export function cleanSection(s) {
  const out = { id: text(s?.id, 100), name: text(s?.name, 80), goal: text(s?.goal, 300), note: text(s?.note, 500), link: text(s?.link, 500), status: text(s?.status, 80), statusAt: Number(s?.statusAt) || 0, folder: text(s?.folder, 500),
    milestones: ticks(s?.milestones), todo: ticks(s?.todo), update: { text: safe(s?.update?.text, 6000), at: Number(s?.update?.at) || 0 },
    chats: texts(s?.chats, 300), boards: texts(s?.boards, 50) };
  if (!out.id || !out.name) throw new Error('Give the project a name.');
  if (out.update.text && !Object.values(parseUpdate(out.update.text)).flat().length && !/^needs me:$/im.test(out.update.text)) throw new Error('Paste the whole answer, with its Done, Needs me and Next headings.');
  if (out.link && !/^https?:\/\//.test(out.link)) throw new Error('The link must start with https://');
  return out;
}

// "Bring up the five a side project" -> the words that name it. Dictation may write numbers as digits.
const NUMBERS = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10' };
const nameWords = (s) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => NUMBERS[w] ?? w).filter((w) => !['a', 'an', 'the', 'my', 'of'].includes(w));
function askedFor(said) {
  const name = said.trim().replace(/[.!?]+$/, '')
    .replace(/^(?:(?:hey|ok|okay|please|can you|could you|claude)[, ]+)*(?:bring up|pull up|bring in|bring|add|show me|show|open|put|track)\s+/i, '')
    .replace(/\s+(?:up )?(?:to|on|onto|in|into) (?:the|my) (?:dashboard|panel|control panel)$/i, '').replace(/\s+(?:projects?|chats?)$/i, '');
  return nameWords(name);
}
const titled = (name) => name.replace(/[-_]+/g, ' ').trim().split(/\s+/).map((w, i) => i && /^(a|an|the|of|and|for|to|in)$/.test(w) ? w : w[0].toUpperCase() + w.slice(1)).join(' ');

// What the user's words mean: a project already on the page, one to add, or chats to choose from.
export function findProject(said, rows, sections) {
  const picked = rows.find((c) => c.key === said);
  const folder = rows.filter((c) => c.project.key === said && said !== 'one-off');
  if (folder.length) return { add: { name: titled(folder[0].project.name).slice(0, 80), chats: folder.map((c) => c.key) } };
  const asked = picked ? [] : askedFor(said);
  if (!picked && !asked.length) return { choices: [] };
  const joined = asked.join('');
  const fits = (name) => { const words = nameWords(name); return asked.every((w) => words.includes(w)) || (joined.length > 3 && words.join('') === joined); };
  const known = !picked && sections.find((s) => fits(s.name));
  if (known) return { known };
  const from = (c) => sections.find((s) => s.chats.includes(c.key));
  const one = (c) => from(c) ? { known: from(c) } : { add: { name: c.title.slice(0, 80), chats: [c.key] } };
  if (picked) return one(picked);
  const folders = [...new Map(rows.filter((c) => c.project.key !== 'one-off' && !c.board && fits(c.project.name)).map((c) => [c.project.key, c.project])).values()];
  if (folders.length === 1) {
    const chats = rows.filter((c) => c.project.key === folders[0].key);
    const home = chats.map(from).find(Boolean);
    return home ? { known: home } : { add: { name: titled(folders[0].name).slice(0, 80), chats: chats.map((c) => c.key) } };
  }
  const hits = rows.filter((c) => fits(c.title));
  if (hits.length === 1 && !folders.length) return one(hits[0]);
  const score = (c) => asked.filter((w) => nameWords(`${c.title} ${c.project.name}`).includes(w)).length;
  const near = hits.length ? hits : rows.filter(score).sort((a, b) => score(b) - score(a) || newest(a, b));
  return { choices: near.slice(0, 5).map((c) => ({ key: c.key, title: c.title, app: c.app, at: c.at })) };
}

export const urgency = { needs: 0, failed: 1, running: 2, silent: 3, recent: 4 };
const rank = (c) => c.status === 'silent' ? urgency.recent : urgency[c.status]; // an old stopped chat must not lead a project that has moved on
// Tools spell one project differently. Taking "Trail Map" over "trail-map" every time stops the title from flipping.
const nicest = (names) => [...names].sort((a, b) => /[A-Z ]/.test(b) - /[A-Z ]/.test(a) || (a < b ? -1 : 1))[0];
// Puts each chat under its project. A report about a project nobody has added yet makes one.
export function fillSections(sections, rows) {
  // A task that runs again and again makes a new chat each time. Two of them in a project bring in the later ones.
  const repeats = new Map(sections.map((s) => { const titles = rows.filter((c) => s.chats.includes(c.key)).map((c) => c.title); return [s, new Set(titles.filter((t, i) => titles.indexOf(t) !== i))]; }));
  const taken = new Set(sections.flatMap((s) => s.chats));
  const has = (s, c) => s.chats.includes(c.key) || (!c.board && !taken.has(c.key) && repeats.get(s)?.has(c.title)) || (c.board && (s.boards.includes(c.board) || slug(s.name) === c.board));
  const orphans = Map.groupBy(rows.filter((c) => c.board && !sections.some((s) => has(s, c))), (c) => c.board);
  const reported = [...orphans].map(([board, list]) => ({ ...cleanSection({ id: `board:${board}`, name: nicest(list.map((c) => c.project.name)) }), boards: [board] }));
  return [...sections, ...reported].map((s) => ({ ...s, rows: rows.filter((c) => has(s, c)).sort((a, b) => rank(a) - rank(b) || newest(a, b)) }));
}

// Short enough for one card. It never cuts at a colon or comma, because the choice usually comes after it.
export function brief(s) {
  const one = firstSentence(s).replace(/[.!]$/, '');
  const words = one.split(/\s+/);
  const out = words.length > 18 ? words.slice(0, 17).join(' ') + '…' : words.join(' ');
  return out.charAt(0).toUpperCase() + out.slice(1);
}

// What one project shows at a glance. Steps come only from the user's milestones or a chat's own step list; nothing is estimated.
export function glance(s) {
  const lead = s.rows[0];
  const pasted = parseUpdate(s.update?.text ?? ''), mine = s.todo?.find((t) => !t.done)?.text;
  const active = s.rows.filter((c) => c.status === 'running' || c.active).sort(newest);
  const state = pasted.needs.length && lead?.status !== 'needs' ? 'needs' : lead?.status ?? ( s.todo?.length || pasted.next.length || pasted.done.length ? 'recent' : s.changed?.length ? 'files' : 'untracked');
  const steps = lead?.steps ?? [];
  // A running chat whose list is all ticked off has moved on to something it has not listed yet.
  const movedOn = state === 'running' && !lead.report && steps.length > 0 && steps.every((p) => p.status === 'completed');
  const withSteps = movedOn ? undefined : steps.length ? lead : [...s.rows].sort(newest).find((c) => c.steps?.length);
  const source = s.milestones.length ? 'milestones' : withSteps ? 'chat' : null;
  const firstOpen = s.milestones.findIndex((m) => !m.done);
  const stops = source === 'milestones' ? s.milestones.map((m, i) => ({ text: m.text, status: m.done ? 'done' : i === firstOpen ? 'current' : 'todo' }))
    : (withSteps?.steps ?? []).map((p) => ({ text: p.content, status: { completed: 'done', in_progress: 'current' }[p.status] ?? 'todo' }));
  const current = steps.find((p) => p.status === 'in_progress')?.content;
  const waiting = steps.find((p) => p.status === 'pending')?.content;
  const finished = steps.findLast((p) => p.status === 'completed')?.content;
  const asks = state === 'needs' || state === 'failed';
  const doing = active[0]?.report ? brief(active[0].report.working) : active[0]?.steps?.find((p) => p.status === 'in_progress')?.content ?? 'Working on it';
  const now = active.length ? doing + (active.length > 1 ? ` (+${active.length - 1} more)` : '') : s.status || (state === 'running' ? current ?? 'Working on it' : asks ? finished ?? (lead?.report?.done.length ? brief(lead.report.done.at(-1).text) : undefined) ?? (pasted.done.length ? brief(pasted.done[0]) : '') : lead ? brief(lead.line) : pasted.done.length ? brief(pasted.done[0]) : s.changed?.length ? `Changed ${s.changed[0].name}` : '');
  const next = asks ? brief(lead?.status === 'needs' || lead?.status === 'failed' ? lead.line : pasted.needs[0]) : (state === 'running' ? waiting : current ?? waiting) ?? lead?.report?.next[0] ?? mine ?? pasted.next[0] ?? s.milestones[firstOpen]?.text ?? '';
  return { state, stops, source, from: source === 'chat' && withSteps !== lead ? withSteps.title : '', live: active.length > 0, said: !active.length && !!s.status, now, next, asks };
}
