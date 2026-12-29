// Prints the newest files in a folder: names and change times only, never contents.
// Runs as its own process, because macOS can hold a read until the user answers a permission pop-up.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.argv[2], found = [], queue = [root];
const SKIP = /^(\.|node_modules$|target$|dist$|build$|__pycache__$|venv$)|\.app$/;
while (queue.length && found.length < 20_000) {
  let entries = [];
  const dir = queue.shift();
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch (e) { if (dir === root) { console.error(e.message); process.exit(1); } }
  for (const e of entries) {
    if (SKIP.test(e.name)) continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) queue.push(path);
    else if (e.isFile()) try { found.push({ name: relative(root, path).replaceAll('\\', '/'), at: Math.round(statSync(path).mtimeMs) }); } catch { /* just deleted */ }
  }
}
console.log(JSON.stringify(found.sort((a, b) => b.at - a.at).slice(0, 2000)));
