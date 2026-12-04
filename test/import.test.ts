import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../server/db.ts';
import { htmlToText, importBuffer, importConversations } from '../server/import.ts';
import zlib from 'node:zlib';
import { artifact, artifactFile, artifacts, library, project, search, toFtsQuery } from '../server/search.ts';

// Synthetic data only: no real conversations in tests.
function fixture() {
  return [
    {
      uuid: 'c1', name: 'Sourdough starter schedule', summary: '', created_at: '2026-01-02T10:00:00Z', updated_at: '2026-01-02T11:00:00Z',
      account: { uuid: 'a1' },
      chat_messages: [
        { uuid: 'm1', sender: 'human', created_at: '2026-01-02T10:00:00Z', parent_message_uuid: 'root', text: 'How often should I feed it?',
          content: [{ type: 'text', text: 'How often should I feed it?' }],
          attachments: [{ file_name: 'notes.txt', file_type: 'txt', file_size: 10, extracted_content: 'hydration ratio seventy percent' }], files: [] },
        { uuid: 'm2', sender: 'assistant', created_at: '2026-01-02T10:01:00Z', parent_message_uuid: 'm1', text: '',
          content: [
            { type: 'thinking', thinking: 'The user wants a feeding cadence.' },
            { type: 'tool_use', name: 'web_search', id: 't1', input: { query: 'levain feeding interval' } },
            { type: 'tool_result', name: 'web_search', tool_use_id: 't1', is_error: false,
              content: [{ type: 'knowledge', title: 'Baking guide', url: 'https://example.org/guide', text: 'Feed every twelve hours at room temperature.' }] },
            { type: 'text', text: 'Feed it **twice a day**.' },
            { type: 'hologram_block', title: 'future thing', payload: { a: 1 } },
          ], attachments: [], files: [] },
      ],
    },
    {
      uuid: 'c2', name: 'Old style message', summary: '', created_at: '2025-06-01T08:00:00Z', updated_at: '2025-06-01T08:00:00Z',
      chat_messages: [{ uuid: 'm3', sender: 'human', created_at: '2025-06-01T08:00:00Z', text: 'Plain legacy zeppelin text', content: [] }],
    },
  ];
}

test('imports conversations, messages and block kinds', () => {
  const db = openDb(':memory:');
  const r = importConversations(db, fixture(), 'fixture');
  assert.deepEqual([r.added, r.updated, r.unchanged, r.skipped], [2, 0, 0, 0]);
  assert.equal((db.prepare('SELECT count(*) n FROM messages').get() as any).n, 3);
  const kinds = db.prepare('SELECT kind FROM blocks ORDER BY kind').all().map((x: any) => x.kind);
  assert.deepEqual(kinds, ['attachment', 'hologram_block', 'text', 'text', 'text', 'thinking', 'tool_result', 'tool_use']);
  // The raw message survives untouched, including the block type we do not understand.
  const raw = JSON.parse((db.prepare("SELECT raw FROM messages WHERE uuid = 'm2'").get() as any).raw);
  assert.deepEqual(raw.content[4].payload, { a: 1 });
});

test('re-import is idempotent, detects changes, keeps conversations missing from a newer export', () => {
  const db = openDb(':memory:');
  importConversations(db, fixture(), 'first');
  const again = importConversations(db, fixture(), 'second');
  assert.deepEqual([again.added, again.updated, again.unchanged], [0, 0, 2]);

  const newer = fixture().slice(0, 1);
  newer[0].chat_messages.push({ uuid: 'm9', sender: 'human', created_at: '2026-01-03T10:00:00Z', parent_message_uuid: 'm2', text: 'thanks', content: [{ type: 'text', text: 'thanks, quokka' }], attachments: [], files: [] } as any);
  const third = importConversations(db, newer, 'third');
  assert.deepEqual([third.added, third.updated, third.unchanged], [0, 1, 0]);
  assert.equal((db.prepare('SELECT count(*) n FROM conversations').get() as any).n, 2);
  assert.equal((db.prepare('SELECT count(*) n FROM messages').get() as any).n, 4);
  assert.equal(search(db, { q: 'quokka' }).total, 1);
  // No stale rows left in the search index after the replace.
  assert.equal(search(db, { q: 'twice' }).total, 1);
});

test('malformed records are skipped without aborting the import', () => {
  const db = openDb(':memory:');
  const data: unknown[] = [...fixture(), null, { name: 'no uuid' }, { uuid: 'c3', chat_messages: 'nope' }, { uuid: 'c4', chat_messages: [42] },
    { uuid: 'c5', chat_messages: [{ uuid: 'm1', text: 'duplicate message id' }] }];
  const r = importConversations(db, data, 'bad');
  assert.equal(r.added, 2);
  assert.equal(r.skipped, 5);
  assert.equal((db.prepare('SELECT count(*) n FROM conversations').get() as any).n, 2);
  assert.throws(() => importBuffer(db, Buffer.from('{"not": "a list"}'), 'x'), /Not a recognised Claude export file/);
  assert.throws(() => importBuffer(db, Buffer.from('[{"uuid": '), 'x'), /not valid JSON/);
});

test('search covers text, thinking, tool input, tool output, attachments and titles, with filters', () => {
  const db = openDb(':memory:');
  importConversations(db, fixture(), 'fixture');
  assert.equal(search(db, { q: 'twice' }).hits.length, 1);
  assert.equal((search(db, { q: 'cadence' }).hits[0] as any).kind, 'thinking');
  assert.equal((search(db, { q: 'levain' }).hits[0] as any).kind, 'tool_use');
  assert.equal((search(db, { q: 'twelve hours' }).hits[0] as any).kind, 'tool_result');
  assert.equal((search(db, { q: 'hydration' }).hits[0] as any).kind, 'attachment');
  assert.equal(search(db, { q: 'zeppelin' }).total, 1);
  assert.equal(search(db, { q: 'sourdough' }).titles.length, 1);
  assert.equal(search(db, { q: 'feed', sender: 'human' }).total, 1);
  assert.equal(search(db, { q: 'feed', kind: 'tool_result' }).total, 1);
  assert.equal(search(db, { q: 'zeppelin', from: '2026-01-01' }).total, 0);
  assert.equal(search(db, { q: 'feed', conversation: 'c2' }).total, 0);
  assert.equal(search(db, { q: 'fee' }).total > 0, true); // prefix match
  assert.match((search(db, { q: 'twice' }).hits[0] as any).snippet, /\u0001twice\u0002/);
});

test('user input cannot break or steer the FTS query', () => {
  assert.equal(toFtsQuery('hello world'), '"hello"* "world"*');
  assert.equal(toFtsQuery('"exact phrase" x'), '"exact phrase" "x"*');
  assert.equal(toFtsQuery('AND OR NOT ( ) * : ^ -'), '"AND"* "OR"* "NOT"*');
  assert.equal(toFtsQuery('   '), '');
  const db = openDb(':memory:');
  importConversations(db, fixture(), 'fixture');
  for (const q of ['"', 'a"b', 'text:feed', 'feed*', '(feed', 'NEAR(feed it)', "'; DROP TABLE blocks; --", 'C++ c#']) {
    assert.doesNotThrow(() => search(db, { q }));
  }
});

// Builds a small zip in memory (deflated entries), so the archive path is tested without fixture files.
function makeZip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name);
    const raw = Buffer.from(text);
    const data = zlib.deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(8, 10);
    head.writeUInt32LE(data.length, 20); head.writeUInt32LE(raw.length, 24); head.writeUInt16LE(nameBuf.length, 28);
    head.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    central.push(head, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const projectFixture = (extraDoc = false) => ({
  uuid: 'p1', name: 'Bakery plan', description: 'Opening a bakery', prompt_template: 'Always answer about **bread**.',
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-02-01T00:00:00Z', is_private: true, is_starter_project: false,
  creator: { uuid: 'a1', full_name: 'Test Person' },
  docs: [
    { uuid: 'd1', filename: 'ovens.md', content: 'Deck ovens hold heat with a stone marzipan hearth.', created_at: '2026-01-05T00:00:00Z' },
    ...(extraDoc ? [{ uuid: 'd2', filename: 'rent.txt', content: 'Lease terms', created_at: '2026-01-06T00:00:00Z' }] : []),
  ],
});
const memoryFixture = {
  account_uuid: 'a1', conversations_memory: 'The user is planning a bakery.',
  memory_files: [
    { path: 'work/bakery.md', content: 'Prefers rye flour xylophone.', updated_at: '2026-03-01T00:00:00Z' },
    { path: 'profile.md', content: 'Lives near the harbour.', updated_at: '2026-03-02T00:00:00Z' },
  ],
};

test('imports projects and memories from export archives, idempotently', () => {
  const db = openDb(':memory:');
  const zip = makeZip({
    'projects/p1.json': JSON.stringify(projectFixture()),
    'projects/': '',
    'users.json': JSON.stringify([{ uuid: 'a1', full_name: 'Test Person' }]),
    'broken.json': '{nope',
    'notes.txt': 'not json',
  });
  const r = importBuffer(db, zip, 'projects-000.zip');
  assert.deepEqual([r.projects, r.documents, r.ignored, r.total], [1, 2, 2, 0]);

  const m = importBuffer(db, makeZip({ 'memories/a1.json': JSON.stringify(memoryFixture) }), 'memories-000.zip');
  assert.equal(m.memoryFiles, 3);

  const lib = library(db) as any;
  assert.equal(lib.projects[0].doc_count, 1);
  assert.equal(lib.memory.length, 3);
  assert.deepEqual((project(db, 'p1') as any).docs.map((d: any) => d.kind), ['project_instructions', 'project_doc']);

  // Same files again: nothing is duplicated.
  importBuffer(db, zip, 'again');
  importBuffer(db, Buffer.from(JSON.stringify(memoryFixture)), 'memory.json');
  assert.equal((db.prepare('SELECT count(*) n FROM documents').get() as any).n, 5);

  // A changed project replaces its documents; a newer memory snapshot replaces the old one.
  importBuffer(db, Buffer.from(JSON.stringify(projectFixture(true))), 'p1.json');
  importBuffer(db, Buffer.from(JSON.stringify({ ...memoryFixture, memory_files: memoryFixture.memory_files.slice(0, 1) })), 'memory.json');
  assert.equal((db.prepare("SELECT count(*) n FROM documents WHERE kind = 'project_doc'").get() as any).n, 2);
  assert.equal((db.prepare("SELECT count(*) n FROM documents WHERE kind = 'memory_file'").get() as any).n, 1);
  assert.equal(search(db, { q: 'harbour' }).documents.length, 0);
});

test('search finds project files and memory, and an archive can carry conversations too', () => {
  const db = openDb(':memory:');
  const r = importBuffer(db, makeZip({
    'conversations.json': JSON.stringify(fixture()),
    'projects/p1.json': JSON.stringify(projectFixture()),
    'memories/a1.json': JSON.stringify(memoryFixture),
  }), 'everything.zip');
  assert.deepEqual([r.added, r.projects, r.memoryFiles], [2, 1, 3]);
  const hit = search(db, { q: 'marzipan' }).documents[0] as any;
  assert.equal(hit.project_name, 'Bakery plan');
  assert.match(hit.snippet, /\u0001marzipan\u0002/);
  assert.equal((search(db, { q: 'xylophone' }).documents[0] as any).kind, 'memory_file');
  assert.equal(search(db, { q: 'bread' }).documents.length, 1); // project instructions
  assert.equal(search(db, { q: 'marzipan', sender: 'human' }).documents.length, 0); // narrowed to messages
  assert.equal(search(db, { q: 'twice' }).total, 1);
});

test('rejects archives with nothing to import and files that are not zips', () => {
  const db = openDb(':memory:');
  assert.throws(() => importBuffer(db, makeZip({ 'users.json': '[{"uuid":"a1"}]' }), 'light.zip'), /No conversations, projects, memories, design chats or artifacts/);
  assert.throws(() => importBuffer(db, Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(40)]), 'bad.zip'), /not a readable zip/);
  assert.throws(() => importBuffer(db, Buffer.from('[{"uuid":"a1","full_name":"x"}]'), 'users.json'), /Not a recognised/);
});

test('a new archive is created at the latest schema version', () => {
  const db = openDb(':memory:');
  assert.equal(db.pragma('user_version', { simple: true }), 3);
  assert.doesNotThrow(() => db.prepare('SELECT extra FROM imports').all());
});

const designChat = {
  uuid: 'dc1', title: 'Chat', created_at: '2026-05-01T09:00:00.000000+00:00', updated_at: '2026-05-01T09:30:00.000000+00:00',
  project: { uuid: 'dp1', name: 'Bakery poster' },
  messages: [
    { uuid: 'dm1', role: 'user', created_at: '2026-05-01T09:00:00.000000+00:00',
      content: { id: 'dm1', role: 'user', content: 'Make a poster with a croissant', timestamp: '2026-05-01T09:00:00Z',
        attachments: [{ id: 'f1', name: 'brief.md', type: 'file', content: 'Use a warm ochre palette' }, { id: 'f2', name: 'logo.png', type: 'image' }] } },
    { uuid: 'dm2', role: 'assistant', created_at: '2026-05-01T09:01:00.000000+00:00',
      content: { id: 'dm2', role: 'assistant', content: 'Done.', timestamp: '2026-05-01T09:01:00Z', turnInputTokens: 10,
        contentBlocks: [
          { type: 'thinking', text: 'A serif headline would suit this.' },
          { type: 'tool_call', toolCall: { id: 't1', name: 'write_file', type: 'edit', input: { path: 'Poster.html', code: '<h1>Boulangerie</h1>' }, output: 'wrote Poster.html' } },
          { type: 'text', text: 'The poster is ready.' },
          { type: 'mystery', value: 1 },
        ] } },
  ],
};

test('design chats become conversations with the same block kinds, keeping the original', () => {
  const db = openDb(':memory:');
  const r = importBuffer(db, makeZip({ 'design_chats/dc1.json': JSON.stringify(designChat) }), 'design_chats-000.zip');
  assert.deepEqual([r.designChats, r.added, r.skipped], [1, 1, 0]);
  const c = db.prepare("SELECT name, kind, message_count FROM conversations WHERE uuid = 'dc1'").get() as any;
  assert.deepEqual([c.name, c.kind, c.message_count], ['Bakery poster · Chat', 'design_chat', 2]);
  const kinds = db.prepare("SELECT kind FROM blocks WHERE conversation_uuid = 'dc1' ORDER BY kind").all().map((x: any) => x.kind);
  assert.deepEqual(kinds, ['attachment', 'file', 'mystery', 'text', 'text', 'thinking', 'tool_result', 'tool_use']);
  assert.equal((search(db, { q: 'boulangerie' }).hits[0] as any).kind, 'tool_use');
  assert.equal((search(db, { q: 'ochre' }).hits[0] as any).kind, 'attachment');
  assert.equal((search(db, { q: 'croissant' }).hits[0] as any).sender, 'human');
  const raw = JSON.parse((db.prepare("SELECT raw FROM messages WHERE uuid = 'dm2'").get() as any).raw);
  assert.equal(raw.original.content.turnInputTokens, 10);
  assert.equal(importBuffer(db, Buffer.from(JSON.stringify(designChat)), 'dc1.json').unchanged, 1);
});

const artifactZip = (title = 'Tide table') => makeZip({
  'artifacts/a1/artifact.json': JSON.stringify({ id: 'a1', kind: 'artifact', visibility: 'private', updated_at: '2026-06-02T00:00:00Z', active_version: 'v2',
    versions: [{ id: 'v1', title: 'Draft', description: 'first', created_at: '2026-06-01T00:00:00Z' }, { id: 'v2', title, description: 'Shows high water times', created_at: '2026-06-02T00:00:00Z' }] }),
  'artifacts/a1/versions/v1.html': '<html><body><h1>Old</h1></body></html>',
  'artifacts/a1/versions/v2/index.html': '<html><head><style>.x{color:red}</style><script>var secretword = 1;</script></head><body><h1>Spring tides &amp; neaps</h1></body></html>',
  'artifacts/a1/versions/v2/project/Main.dc.html': '<div>panel</div>',
  'artifacts/a1/versions/v2/artifact-type/app.js': 'x'.repeat(5000),
  'artifacts/a1/versions/v2.files.json': '{}',
  'artifacts/a1/artifact_comments.json': JSON.stringify({ threads: [{ resolved: true, comments: [{ text: 'Nice', created_at: '2026-06-03T00:00:00Z' }] }] }),
  'artifacts/p1/artifact.json': JSON.stringify({ id: 'p1', kind: 'page', visibility: 'private', updated_at: '2026-06-05T00:00:00Z', active_version: 'pv1',
    versions: [{ id: 'pv1', title: 'Harbour notes', description: '', created_at: '2026-06-05T00:00:00Z' }] }),
  'artifacts/p1/page.md': '# Harbour notes\n\nThe dredger arrives on Tuesday.',
  'artifacts/p1/comments.json': '[]',
});

test('imports artifacts: pages, versions and comments, skipping the bundled runtime', () => {
  const db = openDb(':memory:');
  const r = importBuffer(db, artifactZip(), 'frames-000.zip');
  assert.equal(r.artifacts, 2);
  const list = artifacts(db) as any[];
  assert.deepEqual(list.map((a) => [a.id, a.title, a.version_count]), [['p1', 'Harbour notes', 1], ['a1', 'Tide table', 2]]);

  const a1 = artifact(db, 'a1') as any;
  assert.deepEqual(a1.files.map((f: any) => `${f.version_id}:${f.path}`),
    [':artifact_comments.json', 'v1:index.html', 'v2:index.html', 'v2:project/Main.dc.html']);
  assert.match(artifactFile(db, a1.files[2].id)!.content, /Spring tides/);

  // Search reads the page text and the visible text of the current version, not its code.
  assert.equal((search(db, { q: 'dredger' }).documents[0] as any).owner, 'p1');
  assert.equal((search(db, { q: 'neaps' }).documents[0] as any).owner, 'a1');
  assert.equal(search(db, { q: 'secretword' }).documents.length, 0);
  assert.equal(search(db, { q: 'high water' }).documents.length, 1);

  // Stored data arrives in a separate archive and survives a re-import of the artifact.
  importBuffer(db, makeZip({ 'artifacts/a1/data/documents.json': '{"documents":[{"id":"r1"}]}' }), 'artifact_data-000.zip');
  importBuffer(db, artifactZip(), 'again');
  importBuffer(db, artifactZip('Tide table v3'), 'changed');
  const after = artifact(db, 'a1') as any;
  assert.equal(after.title, 'Tide table v3');
  assert.equal(after.files.length, 5);
  assert.equal((db.prepare("SELECT count(*) n FROM documents WHERE kind = 'artifact'").get() as any).n, 2);
});

test('htmlToText keeps visible words only', () => {
  assert.equal(htmlToText('<p>Hello <b>there</b></p><script>ignore()</script><style>p{}</style><!-- note -->&amp; more'), 'Hello there & more');
});
