# Claude Data Explorer

**An interactive, privacy-focused tool to explore your complete Claude history.**

[![Tests](https://github.com/MagicBundle/claude-data-explorer/actions/workflows/test.yml/badge.svg)](https://github.com/MagicBundle/claude-data-explorer/actions/workflows/test.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
![Node 20+](https://img.shields.io/badge/node-20%2B-brightgreen.svg)

Anthropic lets you download all your Claude data, but what arrives is a set of zip files full of JSON.
Claude Data Explorer imports them into a single local database and gives you a fast interface to
browse conversations, search across everything, and open your projects, memory and artifacts.

It runs on `localhost`, stores one file on your disk, and makes no network requests.

![A conversation with thinking, web search and a table](docs/assets/screenshots/conversation.png)

<sub>All screenshots show fictional data: the bundled demo export, and for the statistics view a larger invented history. Not affiliated with or endorsed by Anthropic.</sub>

## Try it in a minute

You need [Node.js](https://nodejs.org) 20.19 or newer (22.12 or newer also works).

```bash
git clone https://github.com/MagicBundle/claude-data-explorer.git
cd claude-data-explorer
npm install
npm run demo
```

Open http://localhost:4478. The demo loads a small invented export, so you can look around before
requesting your own data.

## Use it with your own export

1. In Claude's settings, under **Privacy**, choose **Export data**. Anthropic emails you a download link.
2. Start the app:

   ```bash
   npm start
   ```

3. Open http://localhost:4477, click **Import export**, and choose `conversations.json` or any of the
   zip files. Or import the whole folder from the terminal:

   ```bash
   npm run import -- /path/to/export-folder
   ```

Your archive is kept between runs. When you download a newer export, import it again: unchanged
conversations are skipped, changed ones are updated, and conversations you have since deleted on
claude.ai stay in your archive.

## What you get

### Search that reaches inside tool calls

Full-text search covers message text, Claude's thinking, tool inputs, tool output and attachments,
with filters for author, content type and date. A result takes you to the exact message and opens
the section that matched.

![A search hit inside a failed tool result, opened and highlighted](docs/assets/screenshots/search-hit-in-tool-output.png)

### One search across conversations, projects, memory and artifacts

![Search results grouped by titles, documents and messages](docs/assets/screenshots/search.png)

### Artifacts, with every saved version

Documents are shown as formatted text. HTML artifacts can be run in an isolated, offline preview,
or read as source, one version at a time.

![An HTML artifact running in the sandboxed preview](docs/assets/screenshots/artifact-preview.png)

### Projects and memory

Project instructions, knowledge files, and the memory Claude had saved about you when the export was made.

![Projects and memory files](docs/assets/screenshots/projects-and-memory.png)

### A plain picture of your usage

Counts are measured from the export; the one estimate (tokens) is labelled as such.

![Statistics: totals and messages per month across twenty months](docs/assets/screenshots/statistics.png)

Also: design chats alongside normal conversations, long conversations loaded a page at a time,
`/` to jump to search, and a dark theme:

![A code-heavy conversation in the dark theme](docs/assets/screenshots/conversation-dark.png)

## Privacy model

- The server listens on `127.0.0.1` only and refuses requests addressed to any other host name.
- The page is served with a content security policy that allows nothing but the app itself:
  no remote scripts, images, fonts or requests.
- Conversation content is treated as untrusted. Markdown is rendered without raw HTML, images in
  messages are never fetched, and only `http(s)` links are clickable.
- Artifact previews run the artifact's own code only when you ask, in a frame the server marks as
  sandboxed: no access to the app or its API, and no network.
- There is no telemetry and no account. Your data is one SQLite file, `data/archive.db`.
  Copy it to back it up; delete it to start over.

## How it works

```mermaid
flowchart LR
    E["Claude data export<br/>(zip and JSON files)"] --> I["Importer<br/>recognises files by shape,<br/>merges by ID"]
    I --> D[("SQLite<br/>raw messages + FTS5 index")]
    D --> A["Local API<br/>127.0.0.1 only"]
    A --> U["React interface<br/>in your browser"]
```

- **Nothing is thrown away.** Every message is stored exactly as exported. Search rows are derived
  from it, and the viewer renders from the original, so a block type the app does not know yet is
  still shown (as collapsible JSON) rather than dropped.
- **Imports are idempotent.** Each conversation, project and artifact is hashed; a re-import only
  touches what changed. A malformed record is skipped and reported, and the rest continue.
- **Search is SQLite FTS5.** No index server, no embeddings, nothing to configure.
- **Few moving parts.** One Node process, five runtime dependencies, about 2,400 lines of TypeScript.

| Path | What it does |
|---|---|
| `server/import.ts` | Importer for conversations, projects, memory, design chats and artifacts |
| `server/extract.ts` | Derives searchable text from each message |
| `server/search.ts` | Search and statistics queries |
| `server/zip.ts` | A small zip reader, so export archives import directly |
| `server/index.ts` | The local HTTP server |
| `src/` | The interface |
| `demo/data.ts` | The fictional export behind `npm run demo` |

## What is in a Claude export?

The export format is undocumented and has some surprises: what it leaves out, and how much of it is
not your data at all. The write-up is here: [What is actually inside a Claude data export](docs/whats-in-a-claude-export.md)
(also [on the web](https://iterativeintelligence.io/blog/whats-in-a-claude-export/)).

## Status and limits

This is an early release, built and tested against one real export from December 2026 and the
bundled demo data. Export formats change; if yours does not import, please open an issue.

- Images and uploaded files are not part of Anthropic's export, so only their names appear.
- The export does not say which conversations belong to which project, so they are not linked.
- Edited or retried messages (branches) are shown in export order, not as a tree.
- Artifacts built on Anthropic's bundled viewer runtime (slide decks, design canvases) keep their
  source files but do not preview. Artifacts that load libraries from the internet may look
  incomplete, because previews are offline.
- Files are parsed in memory, which is fine up to roughly 450 MB per file.
- Not imported: feedback, login history and Claude Code cloud routines.

Set `PORT` to change the port and `CLAUDE_EXPLORER_DB` to keep the archive somewhere else.

## Contributing

Bug reports about export formats are the most useful contribution: see [CONTRIBUTING.md](CONTRIBUTING.md),
which explains how to describe a file's structure without sharing its contents. Run the tests with `npm test`.

## Acknowledgements

This project started from an idea in [Claude AI Export Renderer](https://github.com/Glorktelligence/Claude-AI-Export-Renderer),
a single-file viewer that needs no installation. If you want to look at an export once, that is the
quicker route. Claude Data Explorer is for keeping an archive: it persists between runs, merges new
exports, and adds full-text search, projects, memory and artifacts.

## Licence

MIT. Built by [Iterative Intelligence](https://iterativeintelligence.io); project page: [iterativeintelligence.io/claude-data-explorer](https://iterativeintelligence.io/claude-data-explorer/).
"Claude" is a trademark of Anthropic; this project is independent and not affiliated with or endorsed by Anthropic.
