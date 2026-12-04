import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../server/db.ts';
import { importBuffer, importConversations } from '../server/import.ts';
import { search, toFtsQuery } from '../server/search.ts';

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
  assert.throws(() => importBuffer(db, Buffer.from('{"not": "a list"}'), 'x'), /expected the file to contain a JSON array/);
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
