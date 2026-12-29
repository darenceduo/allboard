// The local web page and its small API. Only this computer can reach it.
import { spawn, execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { arrange, brief, digest, fillSections, findProject, foundProjects, glance, parseUpdate, recentExchanges, redact, urgency } from './logic.mjs';
import { connections, RULE } from './connect.mjs';
import { dayKey, recapsOf, scan } from './scan.mjs';
import { changeReport, leaveNote, loadSections, removeSection, revOf, saveSection } from './store.mjs';
import claude from './sources/claude.mjs';
import codex from './sources/codex.mjs';
import imported from './sources/imported.mjs';
import reports from './sources/reports.mjs';

const DAYS = 14;
const WALK = fileURLToPath(new URL('walk.mjs', import.meta.url));
const local = process.env.ALLBOARD_ONLY_REPORTS ? [] : [claude, codex]; // the demo shows no real chats
const SOURCES = [...local, reports, imported];
const sourceOf = (id) => SOURCES.find((s) => typeof id === 'string' && id.startsWith(s.prefix));

const walks = new Map(); // folder -> the read in progress
async function folderChanges(folder) {
  const root = resolve(folder.replace(/^~(?=$|[\\/])/, homedir()));
  if (!root.startsWith(homedir() + sep)) throw new Error('it must be inside your home folder');
  if (!walks.has(root)) {
    const walk = new Promise((ok, fail) => execFile(process.execPath, [WALK, root], { maxBuffer: 32e6, timeout: 120_000 }, (e, out, err) => e ? fail(new Error(err.trim() || e.message)) : ok(JSON.parse(out))));
    walks.set(root, walk);
    walk.catch(() => {}).finally(() => walks.delete(root));
  }
  const slow = new Promise((_, fail) => setTimeout(fail, 3000, new Error('it is slow to answer, or your system is asking for permission')).unref());
  return Promise.race([walks.get(root), slow]);
}

// Adds each project's step list, recent file changes and active hours per day.
async function withProgress(section, days, now, problems) {
  const hours = {}, add = (key, list) => { const day = hours[key] ??= new Set(); for (const h of list) day.add(h); };
  const rows = await Promise.all(section.rows.map(async (c) => {
    for (const [key, list] of Object.entries(c.hours ?? {})) add(key, list);
    if (now - c.at > DAYS * 86_400_000) return c;
    const logs = await Promise.all(sourceOf(c.id).logs(c.id).map((f) => scan(f)));
    for (const log of logs) for (const [key, list] of Object.entries(log.hours)) add(key, list);
    return logs.length ? { ...c, steps: logs.find((l) => l.steps.length)?.steps ?? [], recaps: logs.flatMap(recapsOf) } : c;
  }));
  const changed = section.folder ? await folderChanges(section.folder).catch((e) => { problems.push(`The folder for ${section.name} could not be read: ${e.message}.`); return []; }) : [];
  for (const f of changed) add(dayKey(f.at), [new Date(f.at).getHours()]);
  const s = { ...section, rows, changed: changed.slice(0, 6) };
  return { ...s, ...glance(s), digest: digest(s), apps: [...new Set(rows.map((c) => c.app))], days: days.map((day) => ({ day, hours: hours[dayKey(day)]?.size ?? 0 })) };
}

async function gather(now, problems) {
  const lists = await Promise.all(SOURCES.map((s) => s.chats(now).catch((e) => { problems.push(`${s.name} could not be loaded: ${e.message}`); return []; })));
  for (const s of SOURCES) problems.push(...(s.problems?.() ?? []));
  const view = arrange(lists.flat(), now);
  let saved = [];
  try { saved = loadSections(); } catch (e) { problems.push(`Your saved projects could not be read, so only reported ones show. Fix or remove this file: ${e.message}`); }
  return { ...view, sections: fillSections(saved, view.rows) };
}

export async function overview() {
  const now = Date.now(), problems = [];
  const { rows, sections, ...view } = await gather(now, problems);
  const days = Array.from({ length: DAYS }, (_, i) => { const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (DAYS - 1 - i)); return d.getTime(); });
  const filled = await Promise.all(sections.map((s) => withProgress(s, days, now, problems)));
  // A project whose chats are elsewhere can still need the user, going by the update they pasted.
  const pasted = filled.flatMap((s) => parseUpdate(s.update.text).needs.map((line) => ({ section: s.id, key: `section:${s.id}`, id: s.id, status: 'needs', title: s.name, app: '', line, at: s.update.at })));
  filled.sort((a, b) => (urgency[a.state] ?? 5) - (urgency[b.state] ?? 5));
  const used = new Set(filled.flatMap((s) => s.rows.map((c) => c.key)));
  // A tool can ask several things at once, and each is its own card.
  const asked = view.attention.flatMap((c) => c.report ? c.report.needs.map((line) => ({ ...c, line })) : [c]);
  const attention = [...pasted, ...asked].map((c) => ({ ...c, brief: brief(c.line) }));
  // Imports can hold thousands of chats, so only those in a project are sent.
  return { now, problems, ...view, attention, found: foundProjects(rows, sections, now), rows: rows.filter((c) => !c.imported || used.has(c.key)), sections: filled.map((s) => ({ ...s, rev: revOf(s) })), demo: !!process.env.ALLBOARD_DEMO };
}

async function body(req) {
  let text = '';
  req.setEncoding('utf8');
  for await (const chunk of req) if ((text += chunk).length > 200_000) throw new Error('That is too long.');
  return JSON.parse(text);
}

const openUrl = (url) => {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
};

export function start({ port = 4747, open = false } = {}) {
  let hosts = [];
  const server = createServer(async (req, res) => {
    const reply = (code, data) => {
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data, (_, v) => typeof v === 'string' ? redact(v) : v));
    };
    // The Host check stops DNS rebinding; the Origin check stops other websites from changing anything.
    if (!hosts.includes(req.headers.host)) return reply(403, { error: 'Not allowed.' });
    if (req.method !== 'GET' && !hosts.some((h) => req.headers.origin === `http://${h}`)) return reply(403, { error: 'Not allowed.' });
    const url = new URL(req.url, `http://${hosts[0]}`);
    try {
      switch (`${req.method} ${url.pathname}`) {
        case 'GET /':
          res.writeHead(200, {
            'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          });
          return res.end(await readFile(new URL('index.html', import.meta.url)));
        case 'GET /api/board': return reply(200, await overview());
        case 'GET /api/connect': return reply(200, { connections: connections(), rule: RULE });
        case 'GET /api/read': {
          const id = url.searchParams.get('id'), source = sourceOf(id);
          if (!source) return reply(400, { error: 'Unknown chat.' });
          const { messages } = await source.read(id);
          return reply(200, { messages: source === reports ? messages : recentExchanges(messages) });
        }
        case 'GET /api/find': {
          const said = (url.searchParams.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
          const { rows } = await gather(Date.now(), []);
          return reply(200, { rows: said.length ? rows.filter((c) => said.every((w) => c.title.toLowerCase().includes(w))).slice(0, 20) : [] });
        }
        case 'POST /api/add': {
          const { said } = await body(req);
          if (typeof said !== 'string' || !said.trim() || said.length > 1000) return reply(400, { error: 'Say which project, in a few words.' });
          const { rows, sections } = await gather(Date.now(), []);
          const { known, add, choices } = findProject(said, rows, sections);
          if (choices) return reply(200, { choices });
          const section = known ?? saveSection({ id: randomUUID(), ...add });
          return reply(200, { id: section.id, name: section.name, added: !!add, chats: rows.filter((c) => section.chats.includes(c.key)).map((c) => c.title) });
        }
        case 'POST /api/project': { const s = saveSection((await body(req)).project); return reply(200, { ...s, found: parseUpdate(s.update.text) }); }
        case 'POST /api/remove': {
          const { id } = await body(req);
          if (typeof id !== 'string') return reply(400, { error: 'Unknown project.' });
          removeSection(id, id.startsWith('board:') ? [id.slice(6)] : []);
          return reply(200, { ok: true });
        }
        case 'POST /api/note': {
          const { id, text, about } = await body(req);
          if (sourceOf(id) !== reports || typeof text !== 'string' || !text.trim()) return reply(400, { error: 'Write a message first.' });
          leaveNote(id.slice(reports.prefix.length), text, typeof about === 'string' ? about : '');
          return reply(200, { ok: true });
        }
        case 'POST /api/handled': {
          const { id, text } = await body(req);
          const section = loadSections().find((s) => s.id === id);
          if (section) {
            const left = parseUpdate(section.update.text), list = (head, items) => `${head}:\n${items.map((t) => `- ${t}`).join('\n') || '- None'}`;
            saveSection({ ...section, update: { ...section.update, text: [list('Done', left.done), list('Needs me', left.needs.filter((n) => n !== text)), list('Next', left.next)].join('\n') } });
            return reply(200, { ok: true });
          }
          if (sourceOf(id) !== reports) return reply(400, { error: 'Unknown report.' });
          changeReport(id.slice(reports.prefix.length), (r) => ({ ...r, needs: r.needs.filter((n) => redact(n) !== text) }));
          return reply(200, { ok: true });
        }
        default: return reply(404, { error: 'Not found.' });
      }
    } catch (e) { reply(e.code === 'CHANGED' ? 409 : 500, { error: e.message }); }
  });
  return new Promise((ok, fail) => {
    server.on('error', (e) => fail(e.code === 'EADDRINUSE' ? new Error(`Port ${port} is busy. allboard may already be open at http://127.0.0.1:${port}. To use another port: allboard --port 5000`) : e));
    server.listen(port, '127.0.0.1', () => {
      const at = `http://127.0.0.1:${server.address().port}`;
      hosts = [`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`];
      if (open) openUrl(at);
      overview().catch(() => {}); // reads the long logs once now, so the first page load is quick
      ok({ server, url: at });
    });
  });
}
