// Turns an account export into chats for the board. Reads ChatGPT's and Claude's conversations.json, or the ZIP holding it.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { firstSentence, plain, recentExchanges, redact } from './logic.mjs';
import { saveImported } from './store.mjs';

const keep = (messages) => recentExchanges(messages.map((m) => ({ who: m.who, text: redact(plain(m.text)).slice(0, 4000) })).filter((m) => m.text), 2);
const ID = /^[0-9a-z-]{8,64}$/i;

function fromChatGPT(c) {
  const id = c.conversation_id ?? c.id;
  const path = []; // the branch the user last saw, newest first
  for (let node = c.mapping[c.current_node]; node && path.length < 5000; node = c.mapping[node.parent]) path.push(node.message);
  const messages = path.reverse().filter((m) => ['user', 'assistant'].includes(m?.author?.role) && !m.metadata?.is_visually_hidden_from_conversation)
    .map((m) => ({ who: m.author.role === 'user' ? 'You' : 'ChatGPT', text: (m.content?.parts ?? []).filter((p) => typeof p === 'string').join('\n') }));
  return { id, app: 'ChatGPT', title: c.title, at: (c.update_time ?? c.create_time) * 1000, url: `https://chatgpt.com/c/${id}`, messages };
}
function fromClaude(c) {
  const messages = c.chat_messages.map((m) => ({ who: m.sender === 'human' ? 'You' : 'Claude', text: m.text || (m.content ?? []).map((p) => p.text ?? '').join('\n') }));
  return { id: c.uuid, app: 'Claude', title: c.name, at: Date.parse(c.updated_at ?? c.created_at), url: `https://claude.ai/chat/${c.uuid}`, messages };
}

export function parseExport(list) {
  if (!Array.isArray(list)) throw new Error('That is not a list of conversations.');
  return list.flatMap((c) => {
    const chat = c?.mapping ? fromChatGPT(c) : Array.isArray(c?.chat_messages) ? fromClaude(c) : null;
    if (!chat || !ID.test(chat.id ?? '') || !(chat.at > 0)) return [];
    const messages = keep(chat.messages), last = messages.findLast((m) => m.who === chat.app)?.text ?? '';
    return [{ ...chat, id: `import:${chat.app.toLowerCase()}:${chat.id}`, title: redact(chat.title || 'Untitled').slice(0, 200), messages, line: firstSentence(last) || 'No reply saved.' }];
  });
}

const NAMES = /(^|\/)conversations(-\d+)?\.json$/;
function filesIn(path) {
  if (statSync(path).isDirectory()) return readdirSync(path).filter((f) => NAMES.test(f)).map((f) => readFileSync(join(path, f), 'utf8'));
  if (!path.toLowerCase().endsWith('.zip')) return [readFileSync(path, 'utf8')];
  const max = { maxBuffer: 2 ** 31 - 1, encoding: 'utf8' };
  try {
    // Windows ships tar, which reads ZIP files; other systems ship unzip.
    if (process.platform === 'win32') return execFileSync('tar', ['-tf', path], max).split(/\r?\n/).filter((f) => NAMES.test(f)).map((f) => execFileSync('tar', ['-xOf', path, f], max));
    return execFileSync('unzip', ['-Z1', path], max).split('\n').filter((f) => NAMES.test(f)).map((f) => execFileSync('unzip', ['-p', path, f], max));
  } catch { throw new Error(`${basename(path)} could not be unzipped. Unzip it yourself, then import the folder.`); }
}

export function importFile(path) {
  const chats = filesIn(path).flatMap((f) => parseExport(JSON.parse(f)));
  if (!chats.length) throw new Error('No chats found there. Give the export ZIP, its unzipped folder, or conversations.json.');
  for (const [app, list] of Map.groupBy(chats, (c) => c.app)) saveImported(app, list);
  return chats;
}
