// Codex, from the logs it keeps on this computer (terminal, desktop app and editors all write the same ones).
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { asks, firstSentence, plain, projectOf } from '../logic.mjs';
import { ends } from '../scan.mjs';

const ROOT = () => process.env.CODEX_HOME || join(homedir(), '.codex');
const DAY = 86_400_000;
const paths = new Map();
const known = new Map();

const words = (p) => plain((p.content ?? []).map((c) => c.text ?? '').join('\n'));
function message(e) {
  const p = e.payload ?? {};
  if (e.type !== 'response_item' || p.type !== 'message' || !['user', 'assistant'].includes(p.role)) return null;
  const text = words(p);
  // Codex files its own instructions as user messages; those are not prompts.
  return !text || (p.role === 'user' && /^(<|# AGENTS\.md)/.test(text)) ? null : { who: p.role === 'user' ? 'You' : 'Codex', text };
}

export function codexChat({ first, last }, at, name, now) {
  const meta = first.find((e) => e.type === 'session_meta')?.payload;
  if (!meta?.id || (meta.source && typeof meta.source === 'object')) return null; // helpers started by another chat
  const prompt = first.map(message).find((m) => m?.who === 'You');
  const title = name || (prompt && firstSentence(prompt.text).slice(0, 70));
  if (!title) return null;
  const events = last.filter((e) => e.type === 'event_msg' && /^(task_started|task_complete|turn_aborted|error)$/.test(e.payload?.type)), end = events.at(-1)?.payload;
  const said = plain(events.findLast((e) => e.payload.type === 'task_complete')?.payload.last_agent_message ?? last.map(message).findLast((m) => m?.who === 'Codex')?.text ?? '');
  const chat = { id: `codex:${meta.id}`, app: 'Codex', title, at, project: projectOf(meta.cwd), status: 'recent', label: 'Done', line: firstSentence(said) || 'No reply yet.', can: { command: `codex resume ${meta.id}` } };
  const set = (status, label, line) => Object.assign(chat, { status, label, line });
  if (now - at > 14 * DAY) return chat;
  if (end?.type === 'task_started') return now - at < 15 * 60_000 ? set('running', 'Running', 'Working on the latest message.') : set('needs', 'May need approval', 'Started but has not moved for a while. It may be waiting for your approval.');
  if (end?.type === 'error') return set('failed', 'Stopped by an error', String(end.message ?? 'Stopped by an error.'));
  if (end?.type === 'turn_aborted') chat.label = 'Interrupted';
  return end?.type === 'task_complete' && asks(said) ? set('needs', 'Asked you something', asks(said)) : chat;
}

async function chats(now) {
  const root = join(ROOT(), 'sessions');
  const logs = (await readdir(root, { recursive: true }).catch(() => [])).filter((f) => f.endsWith('.jsonl')).map((f) => join(root, f));
  const recent = (await Promise.all(logs.map(async (path) => ({ path, info: await stat(path).catch(() => null) })))).filter((l) => l.info && now - l.info.mtimeMs < 45 * DAY)
    .sort((a, b) => b.info.mtimeMs - a.info.mtimeMs).slice(0, 150);
  const index = await readFile(join(ROOT(), 'session_index.jsonl'), 'utf8').catch(() => '');
  const names = new Map(index.split('\n').flatMap((l) => { try { const e = JSON.parse(l); return [[e.id, e.thread_name]]; } catch { return []; } }));
  const all = await Promise.all(recent.map(async ({ path, info }) => {
    const age = now - info.mtimeMs, id = path.match(/([0-9a-f-]{36})\.jsonl$/)?.[1], name = names.get(id);
    const key = [info.size, info.mtimeMs, name, age < 15 * 60_000].join();
    if (known.get(path)?.key !== key) known.set(path, { key, chat: await ends(path, 400_000, 400_000).then((e) => codexChat(e, info.mtimeMs, name, now), () => null) });
    const { chat } = known.get(path);
    if (chat) paths.set(chat.id, path);
    return chat;
  }));
  return [...new Map(all.filter(Boolean).reverse().map((c) => [c.id, c])).values()];
}

async function read(id) {
  const path = paths.get(id);
  if (!path) throw new Error('That chat is no longer listed.');
  for (let size = 2e6; ; size *= 4) {
    const { last, whole } = await ends(path, 0, size), messages = last.map(message).filter(Boolean);
    if (whole || size > 1e8 || messages.some((m) => m.who === 'You')) return { messages };
  }
}

export default { name: 'Codex', prefix: 'codex:', chats, read, logs: (id) => paths.has(id) ? [paths.get(id)] : [] };
