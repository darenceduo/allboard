#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { agentHere } from '../src/agent.mjs';
import { redact } from '../src/logic.mjs';

const HELP = `allboard: one page for every project you work on with AI

  allboard                       open the board
  allboard --demo                look around with made-up projects
  allboard status                what is happening, in the terminal
      --json  everything, for scripts   --check  exit with code 2 if something needs you
  allboard connect               how to connect Cursor, Gemini CLI, Copilot and others
  allboard add "name"            put a project on the board, by the name of a chat or folder
  allboard report "project" ...  report progress from a script or any tool
      --agent NAME  sets apart several of the same tool (git worktrees are set apart by themselves)
      --tool NAME  --working TEXT  --done TEXT  --needs TEXT  --next TEXT  (done, needs and next can repeat)
  allboard messages "project" --tool NAME
                                 read messages you left on the board for that tool
  allboard import FILE           bring in a ChatGPT or Claude account export
  allboard mcp                   the MCP server that AI tools start themselves

  --port N      use another port (default 4747)
  --no-open     do not open the browser`;

const many = { type: 'string', multiple: true };
try {
  const { values, positionals: [command = 'start', ...rest] } = parseArgs({ allowPositionals: true, allowNegative: true, options: { help: { type: 'boolean', short: 'h' }, demo: { type: 'boolean' }, open: { type: 'boolean', default: true }, port: { type: 'string' }, tool: { type: 'string' }, agent: { type: 'string' }, json: { type: 'boolean' }, check: { type: 'boolean' }, working: { type: 'string' }, done: many, needs: many, next: many } });
  const port = Number(values.port ?? process.env.PORT ?? 4747), words = rest.join(' ');
  const need = (what) => { if (!words) throw new Error(`Say which ${what}. See: allboard --help`); };
  if (values.help) console.log(HELP);
  else if (command === 'start') {
    if (values.demo) await (await import('../src/demo.mjs')).demo();
    const { start } = await import('../src/server.mjs');
    const { url } = await start({ port, open: values.open });
    console.log(`allboard is at ${url}  (press Ctrl+C to stop)`);
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0));
  } else if (command === 'status') {
    const { overview } = await import('../src/server.mjs');
    const b = await overview(), age = (t) => { const m = Math.round((b.now - t) / 60_000); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : `${Math.round(m / 1440)} d ago`; };
    const home = (c) => b.sections.find((s) => s.id === c.section || s.rows.some((r) => r.key === c.key))?.name ?? c.title;
    const show = (title, lines) => lines.length ? `${title}\n${lines.map((l) => `  ${l}`).join('\n')}\n` : '';
    const text = [
      show('Being done now', b.running.map((c) => `${home(c)}: ${c.report?.working || 'working'}  (${c.app}, last update ${age(c.at)})`)),
      show('Needs you', b.attention.map((c) => `${home(c)}: ${c.line}`)),
      show('Went silent', b.rows.filter((c) => c.status === 'silent' && b.now - c.at < 7 * 86_400_000).map((c) => `${home(c)}: ${c.line}  (${c.app}, last update ${age(c.at)})`)),
      show('Next', b.sections.filter((s) => !s.asks && s.next).map((s) => `${s.name}: ${s.next}`)),
    ].filter(Boolean).join('\n').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, ''); // no control codes from chat text
    if (b.problems.length) console.error(b.problems.join('\n'));
    process.stdout.write(values.json ? JSON.stringify(b, (_, v) => typeof v === 'string' ? redact(v) : v, 2) + '\n' : redact(text || 'Nothing is running and nothing needs you.\n'));
    process.exitCode = values.check && b.attention.length ? 2 : 0;
  } else if (command === 'mcp') (await import('../src/mcp.mjs')).serve();
  else if (command === 'connect') {
    const { connections, RULE } = await import('../src/connect.mjs');
    for (const c of connections()) console.log(`${c.name}\n${c.where}:\n\n${c.text}\n`);
    console.log(`Then add this to the tool's rules (AGENTS.md, CLAUDE.md, GEMINI.md, .cursor/rules):\n\n${RULE}`);
  } else if (command === 'report') {
    need('project');
    const { saveReport, takeNotes } = await import('../src/store.mjs');
    const { tool, working, done, needs, next } = values;
    // An empty value clears the list: --needs ""
    const saved = saveReport({ project: words, tool, agent: values.agent || agentHere(), working, done, needs, next });
    console.log(`Saved to ${saved.project}.`);
    for (const n of takeNotes(saved.id)) console.log(`Message from the user: ${n.text}`);
  } else if (command === 'messages') {
    need('project');
    const { reportId, takeNotes } = await import('../src/store.mjs');
    const notes = takeNotes(reportId(words, values.tool || 'AI', values.agent || agentHere()));
    console.log(notes.map((n) => n.text).join('\n\n') || 'No messages.');
  } else if (command === 'import') {
    need('file');
    const chats = (await import('../src/import.mjs')).importFile(words);
    console.log(`Imported ${chats.length} chats. On the board, use "Bring up" to add one to a project.`);
  } else if (command === 'add') {
    need('project');
    const base = `http://127.0.0.1:${port}`;
    const res = await fetch(`${base}/api/add`, { method: 'POST', headers: { origin: base }, body: JSON.stringify({ said: words }) }).catch(() => { throw new Error('The board is not running. Start it with: allboard'); });
    console.log(JSON.stringify(await res.json(), null, 2));
  } else throw new Error(`Unknown command: ${command}. See: allboard --help`);
} catch (e) { console.error(e.message); process.exit(1); }
