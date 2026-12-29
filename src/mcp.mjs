// A small MCP server over stdin/stdout, so any AI tool that speaks MCP can report to the board.
import { createInterface } from 'node:readline';
import { agentHere } from './agent.mjs';
import { loadReports, loadSections, reportId, saveReport, takeNotes } from './store.mjs';

const list = (description) => ({ type: 'array', items: { type: 'string' }, description });
const agent = { type: 'string', description: 'Only when several of you work on this project at once: a short name that sets you apart, such as your branch. Use the same one every time.' };
const project = { type: 'string', description: 'The project\'s name, normally the repository or folder name. Use the same name every time.' };
export const TOOLS = [
  {
    name: 'report_progress',
    description: 'Update the user\'s allboard dashboard. Call it when you start a task, when you finish something, and before you stop or ask the user anything. Fields you leave out keep their last value, except "working": leaving it out means you have stopped. Returns any messages the user left for you.',
    inputSchema: {
      type: 'object', required: ['project'],
      properties: {
        project, agent,
        working: { type: 'string', description: 'What you are doing right now, in a few words. Leave out when you stop.' },
        done: list('What you just finished, one short plain sentence each. Matching items leave "needs" and "next".'),
        needs: list('Only what the user must decide or do. Send [] once nothing is waiting on them.'),
        next: list('What should happen next, one short line each.'),
        steps: { type: 'array', description: 'The whole step list for the current task, in order.', items: { type: 'object', required: ['text', 'status'], properties: { text: { type: 'string' }, status: { enum: ['done', 'now', 'todo'] } } } },
      },
    },
  },
  { name: 'check_messages', description: 'Get messages the user left for you on their allboard dashboard. Each is returned once.', inputSchema: { type: 'object', required: ['project'], properties: { project, agent } } },
  { name: 'list_projects', description: 'List the projects on the user\'s allboard dashboard, with what is happening, what needs the user and what is next.', inputSchema: { type: 'object', properties: {} } },
];

const NAMES = [[/claude/i, 'Claude Code'], [/codex/i, 'Codex'], [/cursor/i, 'Cursor'], [/gemini/i, 'Gemini CLI'], [/visual studio code|vscode|copilot/i, 'Copilot'], [/windsurf/i, 'Windsurf'], [/zed/i, 'Zed'], [/cline/i, 'Cline'], [/goose/i, 'Goose']];
const toolName = (raw = '') => NAMES.find(([like]) => like.test(raw))?.[1] ?? (raw || 'AI');

function call(name, input, tool) {
  const messages = (id) => { const notes = takeNotes(id); return notes.length ? `The user left ${notes.length === 1 ? 'a message' : 'messages'} for you on the board:\n${notes.map((n) => `- ${n.text}`).join('\n')}` : ''; };
  if (name === 'report_progress') { const saved = saveReport({ ...input, tool, agent: input.agent || agentHere() }); return ['Saved.', messages(saved.id)].filter(Boolean).join('\n\n'); }
  if (name === 'check_messages') { if (typeof input.project !== 'string') throw new Error('Say which project.'); return messages(reportId(input.project, tool, input.agent || agentHere())) || 'No messages.'; }
  if (name === 'list_projects') {
    const reports = loadReports(), names = [...new Set([...loadSections().map((s) => s.name), ...reports.map((r) => r.project)])];
    return JSON.stringify(names.map((n) => ({ project: n, reports: reports.filter((r) => r.project === n).map(({ tool, agent, working, needs, next, done }) => ({ tool, agent, working, needs, next, done: done.slice(-3).map((d) => d.text) })) })), null, 2);
  }
  throw new Error(`Unknown tool: ${name}`);
}

export function answer(message, session) {
  const { id, method, params = {} } = message;
  if (id === undefined) return null; // a notification
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    session.tool = process.env.ALLBOARD_TOOL || toolName(params.clientInfo?.title ?? params.clientInfo?.name);
    return ok({ protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'allboard', version: '0.1.0' }, instructions: 'Keep the user\'s dashboard current: call report_progress when you start, when you finish something, and before you stop.' });
  }
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: TOOLS });
  if (method === 'tools/call') {
    try { return ok({ content: [{ type: 'text', text: call(params.name, params.arguments ?? {}, session.tool ?? 'AI') }] }); }
    catch (e) { return ok({ content: [{ type: 'text', text: e.message }], isError: true }); }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method: ${method}` } };
}

export function serve() {
  const session = {};
  createInterface({ input: process.stdin }).on('line', (line) => {
    let out;
    try { out = answer(JSON.parse(line), session); } catch { out = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not valid JSON.' } }; }
    if (out) process.stdout.write(JSON.stringify(out) + '\n');
  });
}
