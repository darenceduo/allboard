// How to connect an AI tool. Shown by "allboard connect" and on the page; allboard never edits another tool's settings.
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/allboard.mjs', import.meta.url));
export const RULE = `Keep my allboard dashboard current with the report_progress tool. Use this repository's name as the project.
Report when you start a task (working, steps), when you finish something (done), and before you stop (needs, next).
In "needs", put only what I must decide or do. Write short, plain sentences. Never include secrets.`;

const MERGE = 'If the file already lists other servers, add only the "allboard" part next to them. Then restart the tool.';
export function connections() {
  const args = [BIN, 'mcp'], json = (key, extra = {}) => JSON.stringify({ [key]: { allboard: { ...extra, command: process.execPath, args } } }, null, 2);
  const quoted = `"${process.execPath}" "${BIN}"`; // full paths, because apps started from the desktop may not find node
  return [
    { name: 'Cursor', rules: 'AGENTS.md in your project', where: `Add to ~/.cursor/mcp.json. ${MERGE}`, text: json('mcpServers') },
    { name: 'Gemini CLI', rules: 'GEMINI.md in your project', where: `Add to ~/.gemini/settings.json. ${MERGE}`, text: json('mcpServers') },
    { name: 'VS Code (Copilot)', rules: 'AGENTS.md in your project', where: `Add to .vscode/mcp.json. ${MERGE}`, text: json('servers', { type: 'stdio' }) },
    { name: 'Claude Code', rules: 'CLAUDE.md in your project', where: 'Already on the board. For fuller updates, run', text: `claude mcp add --scope user allboard -- ${quoted} mcp` },
    { name: 'Codex', rules: 'AGENTS.md in your project', where: 'Already on the board. For fuller updates, run', text: `codex mcp add allboard -- ${quoted} mcp` },
    { name: 'Another tool with MCP', rules: 'the tool\'s own rules file, often AGENTS.md', where: 'Add a local (stdio) MCP server with this command', text: `${quoted} mcp` },
    { name: 'A script or local model', where: 'Run this command', text: `${quoted} report "My project" --tool "My tool" --done "What got done" --needs "What I must decide" --next "What comes next"` },
  ];
}
