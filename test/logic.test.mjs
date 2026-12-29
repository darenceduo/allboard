import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, brief, cameFrom, cleanReport, cleanSection, digest, fillSections, findProject, foundProjects, glance, mergeReport, parseUpdate, projectOf, recentExchanges, redact, reportChat, slug, unhide } from '../src/logic.mjs';
import { applyPlan, fresh, readLine, recapsOf } from '../src/scan.mjs';
import { claudeChat } from '../src/sources/claude.mjs';
import { codexChat } from '../src/sources/codex.mjs';
import { parseExport } from '../src/import.mjs';

const HOUR = 3_600_000, now = new Date(2026, 11, 28, 16).getTime(), iso = (t) => new Date(t).toISOString();

test('Claude Code status comes from the end of its log', () => {
  const id = '0'.repeat(36), base = { cwd: '/home/me/app', timestamp: iso(now - HOUR) };
  const user = (content) => ({ ...base, type: 'user', message: { content } });
  const reply = (content, stop_reason = 'end_turn') => ({ ...base, type: 'assistant', message: { stop_reason, content } });
  const seen = (entries, session, at = now - HOUR) => claudeChat(id, { first: entries, last: entries }, at, session, now);
  const says = (text) => [user('Fix the login'), reply([{ type: 'text', text }])];
  assert.deepEqual([seen(says('Fixed it.')).status, seen(says('Fixed it.')).title, seen(says('Fixed it.')).project.name], ['recent', 'Fix the login', 'app']);
  assert.equal(seen(says('Fixed. Want tests?')).line, 'Want tests?');
  assert.equal(seen(says('Fixed. Want tests?')).status, 'needs');
  assert.equal(seen(says('x'), { status: 'busy' }).status, 'running');
  assert.equal(seen(says('x'), { status: 'waiting' }).status, 'needs');
  const half = [user('Go'), reply([{ type: 'tool_use', name: 'Bash', input: {} }], 'tool_use')];
  assert.equal(seen(half, undefined, now - 1000).status, 'running');
  assert.equal(seen(half).label, 'Stopped partway', 'a dead chat is not called running');
  assert.equal(seen([user('Go'), reply([{ type: 'tool_use', name: 'AskUserQuestion', input: { questions: [{ question: 'Which one?' }] } }], 'tool_use')]).line, 'Which one?');
  assert.equal(seen([{ ...user('Go'), entrypoint: 'sdk-cli' }]), null, 'scripts are not chats');
});

test('Codex status comes from the end of its log', () => {
  const meta = { type: 'session_meta', payload: { id: 'x', cwd: '/home/me/app' } };
  const event = (type, extra) => ({ type: 'event_msg', payload: { type, ...extra } });
  const seen = (events, age = HOUR) => codexChat({ first: [meta], last: events }, now - age, 'Maps', now);
  assert.equal(seen([event('task_started'), event('task_complete', { last_agent_message: 'Done.' })]).status, 'recent');
  assert.equal(seen([event('task_complete', { last_agent_message: 'Built it. Ship it?' })]).line, 'Ship it?');
  assert.equal(seen([event('task_started')], 1000).status, 'running');
  assert.equal(seen([event('task_started')]).status, 'needs');
  assert.equal(codexChat({ first: [{ ...meta, payload: { ...meta.payload, source: { subagent: 'review' } } }], last: [] }, now, 'x', now), null);
});

test('any tool can report', () => {
  const first = mergeReport(null, cleanReport({ project: 'Trail Map', tool: 'Aider', working: 'Drawing maps', next: ['Test it', 'Ship it'], steps: [{ text: 'Draw', status: 'now' }] }), now - HOUR);
  const row = (r, at = now) => reportChat({ ...r, id: 'a' }, at);
  assert.equal(row(first, now - HOUR).status, 'running');
  assert.deepEqual([row(first).status, row(first).label], ['silent', 'Went silent'], 'a silent tool is not called running');
  const second = mergeReport(first, cleanReport({ project: 'trail-map', tool: 'Aider', done: ['Test it'], needs: ['Pick a color?'] }), now);
  assert.deepEqual([second.next, second.steps.length, second.board], [['Ship it'], 1, first.board], 'fields left out stay, finished items leave the list');
  assert.equal(row(second).status, 'needs');
  assert.deepEqual(mergeReport(second, cleanReport({ project: 'Trail Map', tool: 'Aider', needs: [] }), now).needs, []);
  assert.throws(() => cleanReport({}));
  assert.equal(slug('../../etc/passwd').includes('.') || slug('../a/b').includes('/'), false, 'names never become paths');

  const { rows } = arrange([row(second)], now);
  const [made] = fillSections([], rows);
  assert.deepEqual([made.name, made.rows.length], ['Trail Map', 1], 'a report makes its own project');
  const [renamed] = fillSections([cleanSection({ ...made, name: 'Maps' })], rows);
  assert.equal(renamed.rows.length, 1, 'it survives a new name');
  const seen = digest(renamed);
  assert.deepEqual([seen.done[0].text, seen.needs[0].text, seen.next.map((x) => x.text)], ['Test it', 'Pick a color?', ['Draw', 'Ship it']]);
});

test('step lists from different tools', () => {
  const states = (s) => s.map((x) => x.status[0]).join('');
  assert.equal(states(applyPlan([], 'TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'pending' }] })), 'cp');
  let tasks = applyPlan(applyPlan([], 'TaskCreate', { subject: 'a' }), 'TaskCreate', { subject: 'b' });
  tasks = applyPlan(tasks, 'TaskUpdate', { taskId: '2', status: 'in_progress' });
  assert.equal(states(tasks), 'pi');
  const codex = fresh();
  readLine(codex, JSON.stringify({ timestamp: iso(now), type: 'response_item', payload: { type: 'function_call', name: 'update_plan', arguments: JSON.stringify({ plan: [{ step: 'a', status: 'completed' }] }) } }));
  readLine(codex, JSON.stringify({ timestamp: iso(now), type: 'event_msg', payload: { type: 'task_complete', last_agent_message: 'Shipped.' } }));
  assert.deepEqual([states(codex.steps), recapsOf(codex)[0].text], ['c', 'Shipped.']);
});

test('nothing is made up when there is no step list', () => {
  const row = { id: 'a', status: 'recent', title: 'x', at: now, line: 'Built it.' };
  const seen = glance({ status: '', milestones: [], rows: [row] });
  assert.deepEqual([seen.source, seen.stops, seen.now], [null, [], 'Built it']);
});

test('updates pasted from any AI', () => {
  assert.deepEqual(parseUpdate('**Done:**\n- Found 40 leads\n\n## Needs me\n1. Approve the email\nNext: Call two centers\n'), { done: ['Found 40 leads'], needs: ['Approve the email'], next: ['Call two centers'] });
  assert.deepEqual(parseUpdate('Needs me:\n- Nothing right now').needs, []);
  assert.throws(() => cleanSection({ id: 'a', name: 'A', update: { text: 'hello', at: 1 } }));
  assert.throws(() => cleanSection({ id: 'a', name: 'A', link: 'javascript:alert(1)' }));
  assert.deepEqual([cameFrom('https://chatgpt.com/c/1'), cameFrom('https://evilchatgpt.com')], ['ChatGPT', 'Pasted update']);
});

test('account exports', () => {
  const message = (role, text) => ({ author: { role }, content: { parts: [text] } });
  const [gpt] = parseExport([{ conversation_id: 'abc-12345', title: 'Leads', update_time: now / 1000, current_node: 'c', mapping: { a: { message: null }, b: { parent: 'a', message: message('user', 'Find leads') }, old: { parent: 'b', message: message('assistant', 'Wrong') }, c: { parent: 'b', message: message('assistant', 'Found 40.') } } }]);
  assert.deepEqual([gpt.app, gpt.line, gpt.url, gpt.messages.length], ['ChatGPT', 'Found 40.', 'https://chatgpt.com/c/abc-12345', 2]);
  const [claude] = parseExport([{ uuid: 'abc-12345', name: 'Plan', updated_at: iso(now), chat_messages: [{ sender: 'human', text: 'Hi' }, { sender: 'assistant', text: 'Hello.' }] }]);
  assert.deepEqual([claude.app, claude.line], ['Claude', 'Hello.']);
  assert.deepEqual(parseExport([{ mapping: {}, id: '../x' }]), []);
});

test('bringing up a project by name', () => {
  const row = (key, title, folder) => ({ key, title, app: 'Codex', at: now, project: folder ? { key: `/home/me/${folder}`, name: folder } : { key: 'one-off', name: 'One-off chats' } });
  const rows = [row('a', 'Main app', 'five-a-side'), row('b', 'Book the pitch', 'five-a-side'), row('c', 'Clips', 'photobooth'), row('d', 'Tax review'), row('e', 'Tax review two'), row('f', 'Dog walk plan')];
  for (const said of ['bring up the five a side project', 'Can you add 5 a side to the dashboard?', '/home/me/five-a-side'])
    assert.deepEqual(findProject(said, rows, []).add, { name: 'Five a Side', chats: ['a', 'b'] }, said);
  assert.deepEqual(findProject('pull up photo booth', rows, []).add?.chats, ['c'], 'spacing does not matter');
  assert.deepEqual(findProject('the tax project', rows, []).choices.map((c) => c.key), ['d', 'e'], 'asks instead of guessing');
  assert.deepEqual(findProject('gardening', rows, []).choices, []);
  assert.equal(findProject('five a side', rows, [{ id: 's', name: 'My app', chats: ['a'] }]).known.id, 's', 'not added twice');
  assert.deepEqual(foundProjects(rows, [{ chats: ['c'] }], now).map((f) => [f.name, f.chats]), [['Five a Side', 2]]);
});

test('what the first testers ran into', () => {
  assert.equal(new Set(['C++', 'C#', 'C', '🚀', '🔥'].map(slug)).size, 5, 'different names stay apart');
  assert.equal(slug('Trail Map'), slug('trail-map'));
  assert.deepEqual(parseUpdate('What is done:\n- A\nWhat I need from you:\n- B\nNext steps:\n- C'), { done: ['A'], needs: ['B'], next: ['C'] });
  const saved = mergeReport(null, cleanReport({ project: 'X', tool: 'T', working: 'Moving tables', needs: ['Approve?'], done: ['Plan'], steps: [{ text: 'Plan', status: 'todo' }], next: ['use postgres://me:hunter2@db'] }), now);
  assert.deepEqual([saved.steps[0].status, saved.next[0]], ['completed', 'use postgres://me:[hidden]@db'], 'finished steps close, keys are not saved');
  const row = reportChat({ ...saved, id: 'a' }, now), view = arrange([row], now);
  assert.deepEqual([view.attention.length, view.running.length], [1, 1], 'it can work and wait at once');
  const imported = { key: 'i', id: 'i', status: 'recent', title: 'Old', at: now - HOUR, line: 'x', imported: true, project: { key: 'one-off' } };
  const s = { ...cleanSection({ id: 'a', name: 'A', update: { text: 'Needs me:\n- Send it', at: now } }), rows: [imported] };
  assert.deepEqual([glance(s).state, glance(s).next], ['needs', 'Send it'], 'a pasted question counts even with other chats');
  assert.deepEqual(unhide({ note: 'password: [hidden] ok' }, { note: 'password: hunter2hunter2 ok' }), { note: 'password: hunter2hunter2 ok' });
});

test('a task that repeats keeps joining its project', () => {
  const row = (key, title) => ({ key, title, at: now, status: 'recent' });
  const rows = [row('new', 'Nightly build'), row('b', 'Nightly build'), row('a', 'Nightly build'), row('c', 'Plan'), row('d', 'Plan')];
  const [s] = fillSections([cleanSection({ id: 'x', name: 'X', chats: ['a', 'b', 'c'] })], rows);
  assert.deepEqual(s.rows.map((c) => c.key).sort(), ['a', 'b', 'c', 'new'], 'one shared title is not enough');
  const old = { ...row('old', 'Old'), status: 'silent', at: now - 200 * HOUR };
  assert.equal(fillSections([cleanSection({ id: 'x', name: 'X', chats: ['old', 'c'] })], [old, row('c', 'Plan')])[0].rows[0].key, 'c', 'a stopped chat does not lead newer work');
});

test('small helpers', () => {
  assert.equal(projectOf('C:\\code\\shop\\').name, 'shop');
  assert.equal(projectOf('/tmp/x').key, 'one-off');
  assert.equal(brief('Pick a posting day: Monday, or Tuesday.'), 'Pick a posting day: Monday, or Tuesday');
  assert.ok(!redact('key sk-abcdefghijklmnopqrstuv and password=hunter2hunter2').match(/abcdef|hunter2/));
  const m = (who, text) => ({ who, text });
  assert.deepEqual(recentExchanges([m('AI', 'cut'), m('You', '1'), m('AI', 'working'), m('AI', 'a'), m('You', '2')]).map((x) => x.text), ['1', 'a', '2']);
});
