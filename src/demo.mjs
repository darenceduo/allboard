// Made-up projects in a throwaway folder, so anyone can look around before connecting anything.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function demo() {
  process.env.ALLBOARD_HOME = mkdtempSync(join(tmpdir(), 'allboard-demo-'));
  process.env.ALLBOARD_ONLY_REPORTS = process.env.ALLBOARD_DEMO = '1';
  process.on('exit', () => rmSync(process.env.ALLBOARD_HOME, { recursive: true, force: true }));
  const { saveReport, saveSection } = await import('./store.mjs');
  const now = Date.now(), at = (hoursAgo) => now - hoursAgo * 3_600_000;
  const steps = (done, current, ...todo) => [...done.map((text) => ({ text, status: 'done' })), ...(current ? [{ text: current, status: 'now' }] : []), ...todo.map((text) => ({ text, status: 'todo' }))];
  const say = (hoursAgo, report) => saveReport(report, at(hoursAgo));

  for (const h of [220, 196, 194, 171, 170, 169, 99, 98, 75, 74, 73]) say(h, { project: 'Bike shop website', tool: 'Cursor', working: 'Building pages' });
  say(50, { project: 'Bike shop website', tool: 'Cursor', done: ['Built the booking form.'] });
  say(26, { project: 'Bike shop website', tool: 'Cursor', done: ['Repair prices now load from the spreadsheet.'] });
  say(0.05, { project: 'Bike shop website', tool: 'Cursor', working: 'Testing the checkout on phones', steps: steps(['Booking form', 'Price list', 'Checkout'], 'Test on phones', 'Go live'), next: ['Point the domain at the new site'] });

  for (const h of [150, 149, 125, 124, 123, 122, 52, 51]) say(h, { project: 'Trail map app', tool: 'Codex', working: 'Writing the map view' });
  say(28, { project: 'Trail map app', tool: 'Codex', done: ['Offline maps work without a signal.'] });
  say(3, { project: 'Trail map app', tool: 'Codex', done: ['Cut the app size in half.'], steps: steps(['Map view', 'Offline maps', 'Smaller download'], null, 'App store listing'), needs: ['Pick the app icon: compass or mountain?'], next: ['Write the app store listing'] });
  say(5, { project: 'Trail map app', tool: 'Gemini CLI', done: ['Translated every screen into Spanish.'], next: ['Have a Spanish speaker read it'] });

  for (const h of [80, 79, 56, 55, 54]) say(h, { project: 'Budget spreadsheet', tool: 'Copilot', working: 'Sorting transactions' });
  say(30, { project: 'Budget spreadsheet', tool: 'Copilot', done: ['Sorted last year\'s spending into 12 groups.'], next: ['Add a chart for each month'] });

  saveSection({ id: 'newsletter', name: 'Garden newsletter', goal: 'Send one useful email a month.', link: 'https://chatgpt.com/', milestones: [{ text: 'Pick a topic', done: true }, { text: 'Write the draft', done: true }, { text: 'Add photos', done: false }, { text: 'Send it', done: false }],
    update: { at: at(20), text: 'Done:\n- Drafted the January issue about winter pruning\nNeeds me:\n- Choose 3 photos for the pruning section\nNext:\n- Proofread and schedule the email' } });
}
