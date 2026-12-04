# What is actually inside a Claude data export

*Notes from building [Claude Data Explorer](https://github.com/MagicBundle/claude-data-explorer), a local viewer and search for Claude exports.*

Anthropic will send you everything it holds about your Claude account. You ask for it in the
privacy settings, a link arrives by email, and you download your history.

What you get is not something you can read. It is a handful of zip archives containing JSON, some
of it very large, none of it documented. This is a description of what is in there, based on taking
one real export apart in December 2026, and of the small tool that came out of it.

![The explorer showing a conversation from the demo data](assets/screenshots/conversation.png)
*Claude Data Explorer, showing its bundled fictional demo data.*

## Nine archives and a manifest

The export arrives as separate archives by category, with a manifest listing them:

| Archive | Contents |
|---|---|
| `conversations` | One file, `conversations.json`: every conversation and message |
| `projects` | One JSON file per project: description, instructions, knowledge files |
| `memories` | What Claude has saved about you, as Markdown files with paths, plus a summary |
| `design_chats` | Conversations from design projects, in a different format from the rest |
| `frames` | Artifacts: documents, and each saved version of every HTML artifact |
| `artifact_data` | Records that artifacts stored for themselves |
| `light_metadata` | Your account details and login history |
| `feedback`, `claude_code_cloud` | Feedback you gave, and scheduled cloud routines |

Almost all the weight is in two places: `conversations.json`, and the artifacts archive.

## A message is a list of blocks, and most of them are not prose

The obvious way to read `conversations.json` is to take each message's `text` field. That gives
you a fraction of what happened.

Each message carries a `content` list of typed blocks. `text` is what you saw in the chat.
`thinking` is Claude's reasoning, with the short summaries the interface showed while it worked.
`tool_use` and `tool_result` are every web search, file edit and command, with full inputs and
outputs. There are rarer types too: injected prompts, documents, images.

In an account that uses tools heavily, tool blocks can easily outnumber prose blocks. A long
working session is mostly tool traffic with short stretches of text in between. If you
are looking for the command that fixed something, or the page a claim came from, it is in a tool
block, and a viewer that only shows `text` will never find it.

That shaped the main design decision. The importer stores every message exactly as exported, and
derives a searchable row for each block: prose, thinking, the inputs of each tool call, the text of
each result, the extracted text of each attachment. Search then covers all of it, and a hit opens
the block it was found in.

![A search result inside a failed command's output](assets/screenshots/search-hit-in-tool-output.png)
*Searching for "timed out" finds the error inside a tool result, not just messages that mention it.*

## What is missing

Several things you might expect are not in the export at all.

**Images and uploaded files.** A message records the names of the files you attached, and an image
block carries a file reference, but the bytes are not included. Text attachments are the exception:
their extracted text is there in full.

**Which project a conversation belonged to.** Projects are exported with their instructions and
knowledge files. Conversations are exported with no project field. The link between the two is
simply absent, so a viewer cannot rebuild a project's conversation list.

**The model, and token usage.** Messages have a sender, timestamps and content. They do not say
which model answered, and there are no token counts. Any "tokens used" figure a tool shows you is
an estimate; ours says so on the screen.

**A linear history.** Each message names its parent. When you edit a prompt or retry an answer, the
conversation branches, and the export contains every branch in one flat list. Reading it top to
bottom occasionally shows two versions of the same turn.

## Most of the artifacts archive is not yours

The artifacts archive was the largest file in the export, and the most surprising.

A simple HTML artifact is stored as one file per saved version, which is what you would hope for.
But artifacts built on Anthropic's richer formats, such as slide decks and design canvases, ship
with the entire viewer program that renders them, and they ship it again for every version. That
program runs to several megabytes a copy, so a few such artifacts with a few versions each can
outweigh everything else in the archive, while the things you actually made stay small.

The explorer keeps the second and skips the first. The cost is that such artifacts keep
their source files but cannot be previewed.

![An HTML artifact running in the explorer's preview](assets/screenshots/artifact-preview.png)
*An HTML artifact from the demo data, running in the offline preview.*

## Running someone else's code, carefully

Previewing an artifact means executing HTML and JavaScript that came out of a data file, inside a
tool whose whole promise is that your data stays put. Two decisions follow from that.

First, a preview only runs when you ask for it. Second, the server sends the artifact with a
content security policy that sandboxes it: the frame gets an isolated origin with no access to the
app or its API, and every network source is switched off. An artifact that tries to load a font or
a chart library from the internet will look incomplete. That is the trade: the tool makes no
network requests, including on behalf of your old artifacts.

Conversation text gets the same suspicion. Markdown is rendered without raw HTML, and images in
messages are replaced by links rather than fetched, so opening an old conversation cannot quietly
call out to a server.

## An export is a snapshot, so the archive has to merge

Each export is a complete copy of your account at one moment. Download another next month and most
of it is the same. The importer hashes every conversation, project and artifact, skips what has not
changed, replaces what has, and keeps conversations that are missing from the newer export. That
last rule matters: if you delete a conversation on claude.ai, it stays in your local archive.

Under the hood it is deliberately plain: one Node process, SQLite with its built-in full-text
index, a React interface, five runtime dependencies. A conversations file of tens of megabytes imports in a couple of seconds on a laptop, and searches return in tens of milliseconds.

## Limits

This was built against one person's export, and the format is undocumented, so there will be block
types and layouts it has not seen. Unknown blocks are shown as raw JSON rather than dropped, and
malformed records are skipped and reported rather than stopping an import. Branches are shown in
export order, not as a tree. Projects and conversations are not linked, because the data to link
them is not there.

## Try it

There is a fictional demo export built in, so you can look before requesting your own data:

```bash
git clone https://github.com/MagicBundle/claude-data-explorer.git
cd claude-data-explorer
npm install
npm run demo
```

The code is MIT-licensed. If your export contains something the importer does not understand, an
issue describing the structure (field names and types, not your content) is the most useful thing
you can send.

*Claude Data Explorer is an independent project and is not affiliated with or endorsed by Anthropic.*
