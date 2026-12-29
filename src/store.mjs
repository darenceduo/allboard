// Everything allboard saves, in one private folder. One file per report, so several AI tools can write at once.
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { cleanReport, cleanSection, mergeReport, redact, slug, unhide, wholeReport } from './logic.mjs';

export const home = () => process.env.ALLBOARD_HOME || join(homedir(), '.allboard');
const dir = (...parts) => { const d = join(home(), ...parts); mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
function write(path, value) {
  const draft = `${path}.${randomUUID()}.new`;
  writeFileSync(draft, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  renameSync(draft, path);
}
function read(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw new Error(`${path} could not be read: ${e.message}`); }
}
// One writer at a time, across processes: making a folder either works or fails, never half.
// shortcut: a lock left by a crash is taken over after 10 seconds, use a real file lock if writes ever take that long.
function locked(path, work) {
  const lock = `${path}.lock`, until = Date.now() + 15_000;
  for (;;) {
    try { mkdirSync(lock); break; } catch (e) {
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(e.code) || Date.now() > until) throw new Error(`${path} is busy. Try again.`);
      try { if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { recursive: true, force: true }); } catch { /* just released */ }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 + Math.random() * 20);
    }
  }
  try { return work(); } finally { rmSync(lock, { recursive: true, force: true }); }
}
const each = (folder) => readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => join(folder, f));

const projectsFile = () => join(dir(), 'projects.json');
export const loadSections = () => read(projectsFile(), []).map(cleanSection);
// Changes with every save, so a page holding an old copy cannot overwrite a newer one.
export const revOf = (s) => createHash('sha256').update(JSON.stringify(cleanSection(s))).digest('hex').slice(0, 12);
export function saveSection(section) {
  return locked(projectsFile(), () => {
    const all = loadSections(); // a file broken by hand throws here and is left alone
    const at = all.findIndex((s) => s.id === section?.id), saved = all[at];
    if (saved && section.rev && section.rev !== revOf(saved)) throw Object.assign(new Error('This project was changed in another window. It now shows the latest version, so try again.'), { code: 'CHANGED' });
    const clean = cleanSection(unhide(section, saved));
    if (clean.status !== (saved?.status ?? '')) clean.statusAt = Date.now();
    write(projectsFile(), at < 0 ? [...all, clean] : all.with(at, clean));
    return clean;
  });
}
export function removeSection(id, boards = []) {
  const section = locked(projectsFile(), () => {
    const all = loadSections();
    write(projectsFile(), all.filter((s) => s.id !== id));
    return all.find((s) => s.id === id);
  });
  const gone = new Set([...boards, ...(section?.boards ?? []), ...(section ? [slug(section.name)] : [])]);
  for (const r of loadReports()) if (gone.has(r.board)) {
    rmSync(reportFile(r.id), { force: true });
    rmSync(join(dir('notes'), r.id), { recursive: true, force: true });
  }
}

const reportFile = (id) => join(dir('reports'), `${id}.json`);
export const reportId = (project, tool, agent = '') => [project, tool, agent].filter(Boolean).map(slug).join('--');
// One damaged file must not hide the rest, so it is named on the page and skipped.
export function readReports() {
  const reports = [], problems = [];
  for (const f of each(dir('reports'))) {
    try { const r = read(f); if (r) reports.push(wholeReport(r)); } catch (e) { problems.push(`One report was skipped: ${f} (${e.message.startsWith('it is') ? e.message : 'it is damaged'}). It is set aside at the next report.`); }
  }
  return { reports, problems };
}
export const loadReports = () => readReports().reports;
export const findReport = (id) => loadReports().find((r) => r.id === id);
export function saveReport(input, now = Date.now()) {
  const report = cleanReport(input), id = reportId(report.project, report.tool, report.agent), file = reportFile(id);
  return locked(file, () => {
    let old = null;
    try { const r = read(file, null); old = r && wholeReport(r); } catch { renameSync(file, `${file}.${now}.broken`); }
    const saved = { ...mergeReport(old, report, now), id };
    write(file, saved);
    return saved;
  });
}
export const changeReport = (id, change) => locked(reportFile(id), () => {
  const report = findReport(id);
  if (!report) throw new Error('That report is gone.');
  write(reportFile(id), change(report));
});

// Messages the user leaves for a tool. It gets each one once, the next time it reports or checks in.
// "about" is the question it answers: that question stops waiting for the user.
export function leaveNote(id, text, about = '', now = Date.now()) {
  if (!findReport(id)) throw new Error('That report is gone.');
  write(join(dir('notes', id), `${now}-${randomUUID()}.json`), { text: String(text).trim().slice(0, 8000), about, at: now });
  if (about) changeReport(id, (r) => ({ ...r, needs: r.needs.filter((n) => n !== about), answered: r.needs.includes(about) ? [...r.answered, about] : r.answered }));
}
const noteIn = (f) => { const n = read(f); if (typeof n?.text !== 'string') throw new Error('it is damaged'); return n; };
export const waitingNotes = (id) => each(dir('notes', id)).sort().flatMap((f) => { try { return [noteIn(f)]; } catch { return []; } });
export function takeNotes(id) {
  const taken = each(dir('notes', id)).sort().flatMap((f) => {
    const mine = `${f}.taken`;
    try { renameSync(f, mine); } catch { return []; } // another process got it first
    try { const note = noteIn(mine); rmSync(mine); return [note]; } catch { return []; } // a damaged one stays on disk as .taken
  });
  if (taken.length && findReport(id)) changeReport(id, (r) => ({ ...r, answered: [], needs: r.needs.filter((n) => !taken.some((t) => t.about === n)), log: [...r.log, ...taken.map((n) => ({ who: 'You', text: redact(n.text), at: n.at }))].slice(-40) }));
  return taken;
}

export const loadImported = () => each(dir('imported')).flatMap((f) => { try { return read(f); } catch { return []; } });
export const saveImported = (name, chats) => write(join(dir('imported'), `${slug(name)}.json`), chats);
