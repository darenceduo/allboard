# allboard

**One page for every project you work on with AI, whichever AI you use.** Pull up your projects and see what is being done right now and what needs you.

![The board with example projects](docs/board.jpg)

- **Being done now:** which AI is working, on what, and when it last reported. One that goes quiet is marked "Went silent", not "Running".
- **Needs you:** every question waiting for your answer, from every tool, in one list.
- **Each project:** what happened, what you need to do, and the next steps.

It runs on your own computer. No account, no tracking, no dependencies.

## Try it

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install -g github:darenceduo/allboard
allboard --demo
```

The demo uses made-up projects. For your own board, run `allboard`.

## Which AIs work

| You use | How it gets on the board | Updates by itself |
|---|---|---|
| Claude Code, Codex | Found automatically from the chat logs on your computer | Yes |
| Cursor, Gemini CLI, Copilot, Goose, OpenCode, or anything with [MCP](https://modelcontextprotocol.io) | The AI reports its own progress | Yes, once connected |
| Aider, local models, your own scripts | One command: `allboard report` | Yes, when the script runs it |
| ChatGPT, Gemini, Claude or any other AI on the web | Paste an update, or import your account export | No |

Web chats are stored on the company's servers, so a program on your computer can't follow them live. allboard does not scrape websites or use your logins.

## Connect an AI tool

Click **Connect an AI** on the page and pick your tool. It shows the exact steps, then tells you when the first report arrives. `allboard connect` prints the same text in the terminal. allboard never edits another tool's settings.

There are two parts:

1. **Add allboard to the tool,** by pasting the setup text it shows for Cursor, Gemini CLI, Copilot and others.
2. **Tell the AI to use it.** Add this to its rules file (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursor/rules`):

   ```text
   Keep my allboard dashboard current with the report_progress tool. Use this repository's name as the project.
   Report when you start a task (working, steps), when you finish something (done), and before you stop (needs, next).
   In "needs", put only what I must decide or do. Write short, plain sentences. Never include secrets.
   ```

The project appears on your board after the first report. You can answer a question on the page, and the AI gets your message the next time it reports.

Running several of the same tool on one project? Git worktrees are kept apart by themselves. Otherwise give each one a name with `agent` (or `--agent`).

### From a script

```bash
allboard report "Trail map" --tool Aider --working "Writing the map view"
allboard report "Trail map" --tool Aider --done "Map view works" --needs "Pick an icon" --next "App store page"
allboard messages "Trail map" --tool Aider
```

What you leave out stays as it was, except `--working`: leaving it out means the tool has stopped. `--needs ""` clears that list.

### In the terminal

```bash
allboard status           # what is running, what needs you, what is next
allboard status --json    # everything, for scripts
allboard status --check   # exits with code 2 if something needs you
```

## ChatGPT and other web chats

- **Paste an update.** Click **Paste an update**, copy the question, ask your AI, and paste its answer back. It fills in the project's summary.

  ![A project's summary](docs/project.jpg)

- **Import old chats.** Export your account data ([ChatGPT](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-data)), then run `allboard import export.zip`. ChatGPT and Claude exports work. An import is a snapshot, so import again for newer chats.

## Privacy

- The page is served only to your own computer (`127.0.0.1`), and requests from other websites are refused.
- Chat logs are only read, never changed. Things that look like passwords or keys are hidden on the page and removed from reports before they are saved, but no filter catches everything.
- What allboard saves is in `~/.allboard`, readable only by you. Delete that folder to start over.

## What it does not do

- It does not run or control your AI tools, and it never approves anything for them.
- It cannot see a tool that does not report. If an AI crashes, it shows as running for up to 30 minutes, with the time of its last update, and then as "Went silent".
- It does not guess progress. Steps come from the AI's own list or from milestones you set.
- "Copy prompt" copies your text for chats it cannot message directly.

## Add support for another tool

Most tools need nothing new: MCP or `allboard report` is enough. To read a tool's own logs, add a file to `src/sources` with `chats`, `read` and `logs`, and list it in `src/server.mjs`. [codex.mjs](src/sources/codex.mjs) is a good example.

```bash
git clone https://github.com/darenceduo/allboard
cd allboard
npm test
node bin/allboard.mjs --demo
```

The code has no dependencies and no build step. Please keep it that way, and use made-up data in tests and screenshots.

## License

[MIT](LICENSE)
