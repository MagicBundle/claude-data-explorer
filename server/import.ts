import crypto from 'node:crypto';
import type { DB } from './db.ts';
import { countWords, extractBlocks } from './extract.ts';

export interface ImportResult {
  importId: number;
  total: number;
  added: number;
  updated: number;
  unchanged: number;
  skipped: number;
  /** Position and reason only: never conversation content. */
  errors: { index: number; reason: string }[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const sha = (s: string | Buffer) => crypto.createHash('sha256').update(s).digest('hex');

/**
 * Merges an Anthropic conversations.json into the archive.
 * Safe to run repeatedly: unchanged conversations are skipped, changed ones are replaced,
 * and conversations missing from a newer export are kept.
 */
export function importConversations(db: DB, data: unknown, sourceName: string, fileSha?: string): ImportResult {
  if (!Array.isArray(data)) {
    throw new Error('Not a conversations export: expected the file to contain a JSON array of conversations.');
  }

  const res: ImportResult = { importId: 0, total: data.length, added: 0, updated: 0, unchanged: 0, skipped: 0, errors: [] };

  const getConv = db.prepare('SELECT content_hash FROM conversations WHERE uuid = ?');
  const delBlocks = db.prepare('DELETE FROM blocks WHERE conversation_uuid = ?');
  const delMsgs = db.prepare('DELETE FROM messages WHERE conversation_uuid = ?');
  const upsertConv = db.prepare(`
    INSERT INTO conversations (uuid, name, summary, created_at, updated_at, message_count, content_hash, meta, first_import_id, last_import_id)
    VALUES (@uuid, @name, @summary, @created_at, @updated_at, @message_count, @content_hash, @meta, @import_id, @import_id)
    ON CONFLICT(uuid) DO UPDATE SET
      name = excluded.name, summary = excluded.summary, created_at = excluded.created_at, updated_at = excluded.updated_at,
      message_count = excluded.message_count, content_hash = excluded.content_hash, meta = excluded.meta,
      last_import_id = excluded.last_import_id`);
  const touchConv = db.prepare('UPDATE conversations SET last_import_id = ? WHERE uuid = ?');
  const insMsg = db.prepare(
    'INSERT INTO messages (uuid, conversation_uuid, idx, sender, created_at, parent_uuid, raw) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const insBlock = db.prepare(
    'INSERT INTO blocks (message_uuid, conversation_uuid, idx, kind, tool_name, text, words) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );

  const importOne = db.transaction((conv: Record<string, unknown>, importId: number): 'added' | 'updated' | 'unchanged' => {
    const uuid = conv.uuid as string;
    const messages = conv.chat_messages as unknown[];
    const hash = sha(JSON.stringify(conv));
    const existing = getConv.get(uuid) as { content_hash: string } | undefined;
    if (existing?.content_hash === hash) {
      touchConv.run(importId, uuid);
      return 'unchanged';
    }

    delBlocks.run(uuid);
    delMsgs.run(uuid);
    const { chat_messages: _omit, ...meta } = conv;
    upsertConv.run({
      uuid,
      name: strOrNull(conv.name) ?? '',
      summary: strOrNull(conv.summary) ?? '',
      created_at: strOrNull(conv.created_at),
      updated_at: strOrNull(conv.updated_at),
      message_count: messages.length,
      content_hash: hash,
      meta: JSON.stringify(meta),
      import_id: importId,
    });

    messages.forEach((m, idx) => {
      if (!isObj(m)) throw new Error(`message ${idx} is not an object`);
      // A message without an id still gets stored, under a stable derived one.
      const mUuid = strOrNull(m.uuid) ?? `${uuid}:${idx}`;
      insMsg.run(mUuid, uuid, idx, strOrNull(m.sender), strOrNull(m.created_at), strOrNull(m.parent_message_uuid), JSON.stringify(m));
      extractBlocks(m).forEach((b, bIdx) => {
        insBlock.run(mUuid, uuid, bIdx, b.kind, b.tool_name, b.text, countWords(b.text));
      });
    });
    return existing ? 'updated' : 'added';
  });

  db.transaction(() => {
    const info = db
      .prepare('INSERT INTO imports (imported_at, source_name, sha256) VALUES (?, ?, ?)')
      .run(new Date().toISOString(), sourceName, fileSha ?? null);
    res.importId = Number(info.lastInsertRowid);

    data.forEach((conv, index) => {
      if (!isObj(conv) || typeof conv.uuid !== 'string' || !conv.uuid) {
        res.skipped++;
        res.errors.push({ index, reason: 'missing conversation uuid' });
        return;
      }
      if (!Array.isArray(conv.chat_messages)) {
        res.skipped++;
        res.errors.push({ index, reason: 'chat_messages is not a list' });
        return;
      }
      try {
        res[importOne(conv, res.importId)]++;
      } catch (e) {
        // importOne is a nested transaction (savepoint): this conversation is rolled back, the rest continue.
        res.skipped++;
        res.errors.push({ index, reason: e instanceof Error ? e.message.slice(0, 200) : 'unknown error' });
      }
    });

    db.prepare('UPDATE imports SET added = ?, updated = ?, unchanged = ?, skipped = ?, errors = ? WHERE id = ?').run(
      res.added, res.updated, res.unchanged, res.skipped, JSON.stringify(res.errors.slice(0, 200)), res.importId,
    );
  })();

  return res;
}

export function importBuffer(db: DB, buf: Buffer, sourceName: string): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(buf.toString('utf8'));
  } catch (e) {
    throw new Error(`The file is not valid JSON (${e instanceof Error ? e.message.slice(0, 120) : 'parse error'}).`);
  }
  return importConversations(db, data, sourceName, sha(buf));
}
