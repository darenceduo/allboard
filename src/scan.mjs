// Reads what a chat log says about progress: its own step list, its reports, and the hours it was active.
import { open } from 'node:fs/promises';

export const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const fresh = () => ({ offset: 0, steps: [], hours: {}, recaps: [] });
const step = (content, status) => ({ content: String(content ?? ''), status: ['completed', 'in_progress'].includes(status) ? status : 'pending' });

// Tools keep step lists in different ways: replace the list, tick items off, or close it.
export function applyPlan(steps, name, input) {
  if (name === 'TodoWrite') return (input.todos ?? []).map((t) => step(t.content, t.status));
  if (name === 'TaskCreate') return [...steps, step(input.subject, 'pending')];
  if (name === 'TaskUpdate') return steps.map((s, i) => i === input.taskId - 1 && input.status ? step(s.content, input.status) : s);
  if (name.endsWith('wrap_up')) return steps.map((s) => ({ ...s, status: 'completed' }));
  if (Array.isArray(input.plan)) return input.plan.map((s) => step(s.step, s.status));
  if (Array.isArray(input.items)) return input.items.map((s) => step(s.content, s.status));
  const next = steps.map((s) => ({ ...s }));
  if (input.advance) {
    for (const s of next) if (s.status === 'in_progress') s.status = 'completed';
    const waiting = next.find((s) => s.status === 'pending');
    if (waiting) waiting.status = 'in_progress';
  }
  for (const n of input.done ?? []) if (next[n - 1]) next[n - 1].status = 'completed';
  if (next[input.start - 1]) next[input.start - 1].status = 'in_progress';
  return next;
}

const PLAN = /(^|__)(update_plan|wrap_up)$|^(TodoWrite|TaskCreate|TaskUpdate)$/;
const recap = (state, item) => { if (item.text) state.recaps = [...state.recaps, item].slice(-20); };

export function readLine(state, line) {
  if (!line.includes('"timestamp"')) return;
  const isCodex = line.startsWith('{"timestamp":');
  // Cheap checks first: logs hold many large lines that say nothing about progress.
  if (!isCodex && !line.includes('"type":"assistant"')) return;
  if (isCodex && !/"update_plan"|"task_complete"/.test(line)) {
    const t = Date.parse(line.match(/^{"timestamp":"([^"]+)"/)?.[1]);
    if (t) (state.hours[dayKey(t)] ??= new Set()).add(new Date(t).getHours());
    return;
  }
  let e; try { e = JSON.parse(line); } catch { return; }
  const at = Date.parse(e.timestamp);
  if (isCodex) {
    const p = e.payload ?? {};
    if (p.type === 'function_call' && p.name === 'update_plan') try { state.steps = applyPlan(state.steps, 'update_plan', JSON.parse(p.arguments)); } catch { /* cut short */ }
    if (p.type === 'task_complete') recap(state, { at, text: String(p.last_agent_message ?? ''), ask: '', answers: [] });
  } else {
    if (e.type !== 'assistant' || e.isSidechain) return;
    for (const b of e.message?.content ?? []) {
      if (b.type === 'text' && e.message.stop_reason === 'end_turn') recap(state, { at, text: b.text, ask: '', answers: [] });
      if (b.type !== 'tool_use' || !PLAN.test(b.name)) continue;
      state.steps = applyPlan(state.steps, b.name, b.input ?? {});
      if (b.name.endsWith('wrap_up') && typeof b.input?.recap === 'string') recap(state, {
        at, text: b.input.recap, ask: typeof b.input.ask === 'string' ? b.input.ask : '', wrap: true,
        answers: (Array.isArray(b.input.actions) ? b.input.actions : []).filter((a) => !a?.action && typeof a?.label === 'string').map((a) => a.label),
      });
    }
  }
  if (at) (state.hours[dayKey(at)] ??= new Set()).add(new Date(at).getHours());
}
// A chat that writes its own recaps says it better than its replies do.
export const recapsOf = (state) => { const own = state.recaps.filter((r) => r.wrap); return (own.length ? own : state.recaps).slice(-5); };

const files = new Map(); // path -> what has been read so far, so only new lines are read next time
export async function scan(path) {
  const known = files.get(path) ?? { state: fresh(), busy: null };
  files.set(path, known);
  known.busy ??= (async () => {
    const file = await open(path);
    try {
      const { size } = await file.stat();
      if (size < known.state.offset) known.state = fresh();
      const state = known.state, chunk = Buffer.allocUnsafe(8e6);
      let carry = [];
      for (let pos = state.offset; pos < size;) {
        const { bytesRead } = await file.read(chunk, 0, Math.min(chunk.length, size - pos), pos);
        if (!bytesRead) break;
        let from = 0;
        for (let end; (end = chunk.subarray(0, bytesRead).indexOf(10, from)) >= 0; from = end + 1) {
          const line = Buffer.concat([...carry, chunk.subarray(from, end)]);
          carry = [];
          if (line.length < 2e6) readLine(state, line.toString('utf8'));
          state.offset = pos + end + 1;
        }
        carry.push(Buffer.from(chunk.subarray(from, bytesRead)));
        pos += bytesRead;
      }
    } finally { await file.close(); known.busy = null; }
  })();
  await known.busy;
  return known.state;
}

// The first and last part of a log, parsed. Logs reach hundreds of MB, so never the whole file.
export async function ends(path, head, tail) {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const part = async (length, pos) => (await file.read(Buffer.alloc(length), 0, length, pos)).buffer.toString('utf8').split('\n');
    const parse = (lines) => lines.flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); // a line cut at the edge is skipped
    if (size <= head + tail) { const all = parse(await part(size, 0)); return { first: all, last: all, whole: true }; }
    return { first: parse(await part(head, 0)), last: parse(await part(tail, size - tail)), whole: false };
  } finally { await file.close(); }
}
