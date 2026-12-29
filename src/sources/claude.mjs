// Claude Code, from the logs it keeps on this computer (terminal, desktop app and editors all write the same ones).
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { asks, firstSentence, plain, projectOf } from '../logic.mjs';
import { ends } from '../scan.mjs';

const ROOT = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
const DAY = 86_400_000;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const paths = new Map(); // chat id -> log
const known = new Map(); // log -> { key, chat }

async function live() {
  const dir = join(ROOT(), 'sessions');
  // Only the .json files: other files beside them can be credentials.
  const names = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json'));
  const all = await Promise.all(names.map((f) => readFile(join(dir, f), 'utf8').then(JSON.parse).catch(() => null)));
  return new Map(all.filter((s) => s?.sessionId && alive(s.pid)).map((s) => [s.sessionId, s]));
}

const words = (e) => { const c = e.message?.content; return plain(typeof c === 'string' ? c : (c ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')); };
const isPrompt = (e) => e.type === 'user' && !e.isMeta && !e.isSidechain && !e.isCompactSummary && (!e.turnOrigin || e.turnOrigin === 'human') && !/^[<[]|^This session is being continued/.test(words(e)) && !!words(e);

export function claudeChat(id, { first, last }, at, session, now) {
  const both = [...last, ...first], any = both.find((e) => e.cwd);
  if (!any || any.entrypoint?.startsWith('sdk')) return null; // scripts, not chats
  const prompt = first.find(isPrompt);
  const title = last.findLast((e) => e.type === 'custom-title')?.customTitle ?? both.findLast((e) => e.type === 'ai-title')?.aiTitle ?? both.findLast((e) => e.type === 'summary')?.summary ?? (prompt && firstSentence(words(prompt)).slice(0, 70));
  if (!title) return null;
  const turns = last.filter((e) => (e.type === 'assistant' || isPrompt(e)) && !e.isSidechain);
  const end = turns.at(-1), reply = turns.findLast((e) => e.type === 'assistant' && words(e));
  const said = reply ? words(reply) : '';
  const tools = turns.flatMap((e) => e.type === 'assistant' ? (e.message.content ?? []).filter((b) => b.type === 'tool_use').map((b) => ({ b, at: Date.parse(e.timestamp) })) : []);
  const wrap = tools.findLast(({ b }) => b.name.endsWith('__wrap_up')), from = Date.parse(turns.findLast(isPrompt)?.timestamp) || 0;
  const chat = { id: `claude:${id}`, app: 'Claude Code', title, at, project: projectOf(any.cwd), status: 'recent', label: 'Done', line: (wrap?.at > from && wrap.b.input?.recap) || firstSentence(said) || 'No reply yet.', can: { command: `claude --resume ${id}` } };
  const set = (status, label, line) => Object.assign(chat, { status, label, line: line || chat.line });
  if (session?.status === 'busy') return set('running', 'Running', 'Working on the latest message.');
  if (session?.status && session.status !== 'idle') return set('needs', 'Waiting for you', session.waitingFor ? `Waiting for: ${session.waitingFor}` : 'Paused until you respond.');
  if (now - at > 14 * DAY) return chat;
  const lastTool = end?.type === 'assistant' && tools.at(-1)?.b;
  if (lastTool && lastTool.name === 'AskUserQuestion') return set('needs', 'Asked you something', lastTool.input?.questions?.[0]?.question);
  if (wrap?.at > from && wrap.b.input?.ask) return set('needs', 'Asked you something', wrap.b.input.ask);
  if (end && (end.type === 'user' || end.message.stop_reason !== 'end_turn')) return now - at < 120_000 ? set('running', 'Running', 'Working on the latest message.') : Object.assign(chat, { status: 'silent', label: 'Stopped partway' });
  return asks(said) ? set('needs', 'Asked you something', asks(said)) : chat;
}

async function chats(now) {
  const root = join(ROOT(), 'projects');
  const dirs = await readdir(root, { withFileTypes: true }).catch(() => []);
  const logs = (await Promise.all(dirs.filter((d) => d.isDirectory()).map(async (d) => (await readdir(join(root, d.name))).filter((f) => /^[0-9a-f-]{36}\.jsonl$/.test(f)).map((f) => join(root, d.name, f))))).flat();
  const recent = (await Promise.all(logs.map(async (path) => ({ path, info: await stat(path).catch(() => null) })))).filter((l) => l.info && now - l.info.mtimeMs < 45 * DAY)
    .sort((a, b) => b.info.mtimeMs - a.info.mtimeMs).slice(0, 150);
  const sessions = await live();
  return (await Promise.all(recent.map(async ({ path, info }) => {
    const id = path.slice(-42, -6), session = sessions.get(id);
    const key = [info.size, info.mtimeMs, session?.status, now - info.mtimeMs < 120_000].join();
    if (known.get(path)?.key !== key) known.set(path, { key, chat: await ends(path, 64_000, 400_000).then((e) => claudeChat(id, e, info.mtimeMs, session, now), () => null) });
    paths.set(`claude:${id}`, path);
    return known.get(path).chat;
  }))).filter(Boolean);
}

async function read(id) {
  const path = paths.get(id);
  if (!path) throw new Error('That chat is no longer listed.');
  let messages = [];
  // Work back from the end until the latest prompt shows up.
  for (let size = 2e6; ; size *= 4) {
    const { last, whole } = await ends(path, 0, size);
    messages = last.flatMap((e) => isPrompt(e) ? [{ who: 'You', text: words(e) }] : e.type === 'assistant' && !e.isSidechain && words(e) ? [{ who: 'Claude Code', text: words(e) }] : []);
    if (whole || size > 1e8 || messages.some((m) => m.who === 'You')) return { messages };
  }
}

export default { name: 'Claude Code', prefix: 'claude:', chats, read, logs: (id) => paths.has(id) ? [paths.get(id)] : [] };
