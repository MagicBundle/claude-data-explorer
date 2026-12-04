# Claude Data Explorer

A local archive, viewer and search for your Anthropic Claude data export. Everything runs on this
computer: the app listens on `127.0.0.1` only and makes no network requests.

## Run it (macOS)

Needs Node.js 20 or newer.

```bash
npm install
```

```bash
npm start
```

Then open http://localhost:4477. The archive is kept between runs; you only import once per export.

## Import an export

Either click **Import export** in the app and choose `conversations.json`, or from the terminal:

```bash
npm run import -- /path/to/conversations.json
```

Importing is safe to repeat. Each export is a full snapshot, so a newer one is merged in:
unchanged conversations are skipped, changed ones are replaced, and conversations that are missing
from the newer export (for example, deleted on claude.ai) stay in the archive.

## Where the data lives

One SQLite file: `data/archive.db`. Copy it to back it up; delete it to start over.
Set `CLAUDE_EXPLORER_DB` to keep it somewhere else, and `PORT` to change the port.

## How it works

- `server/db.ts`: schema and migrations. `messages.raw` holds every message exactly as exported.
- `server/extract.ts`: derives searchable rows (text, thinking, tool calls, tool results, attachments) from a message.
- `server/import.ts`: the idempotent import. A malformed conversation is skipped and reported; the rest continue.
- `server/search.ts`: full-text search (SQLite FTS5) and statistics.
- `server/index.ts`: the local HTTP server and API.
- `src/`: the React interface. It renders from the raw message, so block types this app does not know
  yet are still shown (as collapsible JSON) rather than dropped.

Conversation content is treated as untrusted: Markdown is rendered without raw HTML, images are never
fetched, and only `http(s)` links are clickable.

## Keeping your data out of git

If you fork this repository, note that `.gitignore` excludes the archive (`data/`), every `.zip`, and every
top-level `.json` except the project's own config files. Keeping your export outside the project folder is safer still.

## Tests

```bash
npm test
```

Tests use synthetic data only.

## Known limits

- Only `conversations.json` is imported. Projects, memories, artifacts and design chats from the export are not yet.
- The file is parsed in memory, which is fine up to roughly 450 MB.
- Images and uploaded files are not part of Anthropic's export, so only their names appear.
- Edited or retried messages (branches) are shown in export order, not as a tree.
- Token counts are estimates; the export has no real usage figures.

## Licence

MIT. This project is not affiliated with or endorsed by Anthropic.
