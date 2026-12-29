// Runs the real program against a throwaway folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/allboard.mjs', import.meta.url));
const home = mkdtempSync(join(tmpdir(), 'allboard-test-'));
const env = { ...process.env, ALLBOARD_HOME: home, ALLBOARD_ONLY_REPORTS: '1' };
const run = (...args) => new Promise((ok) => execFile(process.execPath, [BIN, ...args], { env }, (e, stdout, stderr) => ok({ code: e?.code ?? 0, out: stdout + stderr })));

const board = spawn(process.execPath, [BIN, '--no-open', '--port', '0'], { env });
const [line] = await once(createInterface({ input: board.stdout }), 'line');
const base = line.match(/http:\/\/\S+/)[0];
test.after(async () => { board.kill(); await once(board, 'exit'); rmSync(home, { recursive: true, force: true }); });
const post = (path, body, origin = base) => fetch(base + path, { method: 'POST', headers: { origin }, body: JSON.stringify(body) });
const look = async () => (await fetch(`${base}/api/board`)).json();

test('an MCP tool reports, and gets the user\'s message once', async () => {
  const mcp = spawn(process.execPath, [BIN, 'mcp'], { env });
  const lines = createInterface({ input: mcp.stdout })[Symbol.asyncIterator]();
  const ask = async (id, method, params) => { mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); return JSON.parse((await lines.next()).value).result; };
  await ask(1, 'initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'cursor-vscode' } });
  mcp.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.equal((await ask(2, 'tools/list')).tools.length, 3);
  const report = (id, args) => ask(id, 'tools/call', { name: 'report_progress', arguments: args });
  await report(3, { project: 'Bike shop', working: 'Building', needs: ['Which color?'] });
  const [s] = (await look()).sections;
  assert.deepEqual([s.name, s.state, s.apps[0]], ['Bike shop', 'needs', 'Cursor']);
  assert.equal((await post('/api/note', { id: s.rows[0].id, text: 'Blue' })).status, 200);
  assert.match((await report(4, { project: 'Bike shop', needs: [] })).content[0].text, /Blue/);
  assert.doesNotMatch((await report(5, { project: 'Bike shop' })).content[0].text, /Blue/);
  assert.equal((await report(6, {})).isError, true);
  mcp.kill();
});

test('scripts can report, many at once', async () => {
  const all = await Promise.all(Array.from({ length: 8 }, (_, i) => run('report', `Job ${i}`, '--tool', 'Script', '--done', `Did ${i}`)));
  assert.ok(all.every((r) => r.code === 0));
  assert.equal((await look()).sections.filter((s) => s.name.startsWith('Job')).length, 8);
  assert.equal((await run('report')).code, 1);
});

test('several of one tool on one project keep apart, and nothing is lost', async () => {
  await Promise.all(Array.from({ length: 10 }, (_, i) => run('report', 'Busy', '--tool', 'T', '--done', `Item ${i}`)));
  await Promise.all(['a', 'b'].map((agent) => run('report', 'Trees', '--tool', 'T', '--agent', agent, '--working', `On ${agent}`, '--needs', `Ask ${agent}`)));
  const { sections, running, attention } = await look(), trees = sections.find((s) => s.name === 'Trees');
  assert.equal(sections.find((s) => s.name === 'Busy').rows[0].report.done.length, 10);
  assert.deepEqual([trees.rows.length, running.length, attention.filter((c) => c.project?.name === 'Trees').length], [2, 2, 2]);
  const id = trees.rows.find((r) => r.app.endsWith('a')).id;
  await post('/api/note', { id, text: 'Yes', about: 'Ask a' });
  assert.equal((await look()).attention.some((c) => c.line === 'Ask a'), false, 'an answered question stops waiting');
  assert.equal((await run('messages', 'Trees', '--tool', 'T', '--agent', 'b')).out.trim(), 'No messages.');
  assert.equal((await run('messages', 'Trees', '--tool', 'T', '--agent', 'a')).out.trim(), 'Yes');
  const status = await run('status', '--check');
  assert.deepEqual([status.code, /Trees: On b/.test(status.out)], [2, true]);
});

test('a damaged file is named and skipped, and an old window cannot undo a change', async () => {
  writeFileSync(join(home, 'reports', 'bad.json'), '{"proj');
  const seen = await look();
  assert.ok(seen.sections.length > 5 && seen.problems.some((p) => p.includes('bad.json')));
  rmSync(join(home, 'reports', 'bad.json'));
  await post('/api/project', { project: { id: 'w', name: 'Two windows', note: 'password: hunter2hunter2' } });
  const old = (await look()).sections.find((s) => s.id === 'w');
  assert.equal((await post('/api/project', { project: { ...old, todo: [{ text: 'One' }] } })).status, 200);
  assert.equal((await post('/api/project', { project: { ...old, goal: 'x' } })).status, 409);
  assert.match(readFileSync(join(home, 'projects.json'), 'utf8'), /hunter2hunter2/, 'a hidden word is not saved over the real one');
  await post('/api/remove', { id: 'w' });
});

test('projects can be saved and removed', async () => {
  assert.equal((await post('/api/project', { project: { id: 'x', name: 'By hand', status: 'Going well' } })).status, 200);
  assert.ok((await look()).sections.some((s) => s.name === 'By hand' && s.now === 'Going well'));
  await post('/api/remove', { id: 'x' });
  assert.ok(!(await look()).sections.some((s) => s.name === 'By hand'));
  if (process.platform !== 'win32') assert.equal(statSync(join(home, 'projects.json')).mode & 0o077, 0, 'only the user can read it');
});

test('other websites are refused', async () => {
  assert.equal((await post('/api/remove', { id: 'x' }, 'https://evil.example')).status, 403);
  const host = await new Promise((ok) => request(`${base}/api/board`, { headers: { host: 'evil.example' } }, (r) => { r.resume(); ok(r.statusCode); }).end());
  assert.equal(host, 403);
});
