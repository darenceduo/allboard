// Two agents in two git worktrees of one repository are two workers, so a worktree's folder name sets them apart.
import { statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export function agentHere(from = process.cwd()) {
  for (let dir = from; ; dir = dirname(dir)) {
    const git = statSync(join(dir, '.git'), { throwIfNoEntry: false });
    if (git) return git.isFile() ? basename(dir) : ''; // a worktree has a .git file; the main copy has a folder
    if (dir === dirname(dir)) return '';
  }
}
