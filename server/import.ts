import crypto from 'node:crypto';
import type { DB } from './db.ts';
import { countWords, extractBlocks } from './extract.ts';
import { isZip, zipEntries } from './zip.ts';

export interface ImportResult {
  importId: number;
  /** Conversations seen, and what happened to each. */
  total: number;
  added: number;
  updated: number;
  unchanged: number;
  skipped: number;
  /** Projects, their knowledge files and instructions, and memory files stored by this import. */
  projects: number;
  documents: number;
  memoryFiles: number;
  /** Files inside an archive that are not something this app imports. */
  ignored: number;
  /** Position and reason only: never content. */
  errors: { index: number; reason: string }[];
}

type Obj = Record<string, unknown>;
type Kind = 'conversations' | 'projects' | 'project' | 'memory';

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const sha = (s: string | Buffer) => crypto.createHash('sha256').update(s).digest('hex');

const looksLikeProject = (v: unknown): v is Obj =>
  isObj(v) && typeof v.uuid === 'string' && ('docs' in v || 'prompt_template' in v || 'is_starter_project' in v);

/** Works out what an exported JSON file holds from its shape, not its file name. */
export function classify(data: unknown): Kind | null {
  if (Array.isArray(data)) {
    if (data.length === 0 || data.some((x) => isObj(x) && 'chat_messages' in x)) return 'conversations';
    if (data.some(looksLikeProject)) return 'projects';
    return null;
  }
  if (isObj(data) && (Array.isArray(data.memory_files) || typeof data.conversations_memory === 'string')) return 'memory';
  if (looksLikeProject(data)) return 'project';
  return null;
}

function ingestConversations(db: DB, data: unknown[], res: ImportResult) {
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

  const importOne = db.transaction((conv: Obj): 'added' | 'updated' | 'unchanged' => {
    const uuid = conv.uuid as string;
    const messages = conv.chat_messages as unknown[];
    const hash = sha(JSON.stringify(conv));
    const existing = getConv.get(uuid) as { content_hash: string } | undefined;
    if (existing?.content_hash === hash) {
      touchConv.run(res.importId, uuid);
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
      import_id: res.importId,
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

  res.total += data.length;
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
      res[importOne(conv)]++;
    } catch (e) {
      // importOne is a nested transaction (savepoint): this conversation is rolled back, the rest continue.
      res.skipped++;
      res.errors.push({ index, reason: e instanceof Error ? e.message.slice(0, 200) : 'unknown error' });
    }
  });
}

function insertDoc(db: DB, kind: string, owner: string, title: string, content: string, created: string | null, updated: string | null) {
  db.prepare('INSERT INTO documents (kind, owner, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(kind, owner, title, content, created, updated);
}

/** Stores one project; a re-import replaces its instructions and knowledge files. */
function ingestProject(db: DB, p: Obj, res: ImportResult) {
  const uuid = p.uuid as string;
  const hash = sha(JSON.stringify(p));
  const existing = db.prepare('SELECT content_hash FROM projects WHERE uuid = ?').get(uuid) as { content_hash: string } | undefined;
  res.projects++;
  if (existing?.content_hash === hash) return;

  const { docs, ...meta } = p;
  db.prepare(`INSERT INTO projects (uuid, name, description, created_at, updated_at, content_hash, meta)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(uuid) DO UPDATE SET name = excluded.name, description = excluded.description, created_at = excluded.created_at,
      updated_at = excluded.updated_at, content_hash = excluded.content_hash, meta = excluded.meta`)
    .run(uuid, strOrNull(p.name) ?? '', strOrNull(p.description) ?? '', strOrNull(p.created_at), strOrNull(p.updated_at), hash, JSON.stringify(meta));

  db.prepare("DELETE FROM documents WHERE owner = ? AND kind IN ('project_doc', 'project_instructions')").run(uuid);
  const instructions = strOrNull(p.prompt_template);
  if (instructions?.trim()) {
    insertDoc(db, 'project_instructions', uuid, 'Project instructions', instructions, strOrNull(p.created_at), strOrNull(p.updated_at));
    res.documents++;
  }
  for (const d of Array.isArray(docs) ? docs : []) {
    if (!isObj(d)) continue;
    insertDoc(db, 'project_doc', uuid, strOrNull(d.filename) ?? 'Untitled file', strOrNull(d.content) ?? '', strOrNull(d.created_at), null);
    res.documents++;
  }
}

/** Stores the memory snapshot of one account; a re-import replaces the previous snapshot. */
function ingestMemory(db: DB, m: Obj, res: ImportResult) {
  const owner = strOrNull(m.account_uuid) ?? 'memory';
  db.prepare("DELETE FROM documents WHERE owner = ? AND kind IN ('memory_file', 'memory_summary')").run(owner);
  const summary = strOrNull(m.conversations_memory);
  if (summary?.trim()) {
    insertDoc(db, 'memory_summary', owner, 'Memory summary', summary, null, null);
    res.memoryFiles++;
  }
  for (const f of Array.isArray(m.memory_files) ? m.memory_files : []) {
    if (!isObj(f)) continue;
    insertDoc(db, 'memory_file', owner, strOrNull(f.path) ?? 'Untitled memory', strOrNull(f.content) ?? '', null, strOrNull(f.updated_at));
    res.memoryFiles++;
  }
}

/** Runs one import (possibly several files from one archive) as a single transaction and history entry. */
function runImport(db: DB, sourceName: string, fileSha: string | null, items: { kind: Kind; data: unknown }[], ignored = 0): ImportResult {
  const res: ImportResult = {
    importId: 0, total: 0, added: 0, updated: 0, unchanged: 0, skipped: 0,
    projects: 0, documents: 0, memoryFiles: 0, ignored, errors: [],
  };
  db.transaction(() => {
    const info = db
      .prepare('INSERT INTO imports (imported_at, source_name, sha256) VALUES (?, ?, ?)')
      .run(new Date().toISOString(), sourceName, fileSha);
    res.importId = Number(info.lastInsertRowid);

    for (const { kind, data } of items) {
      if (kind === 'conversations') ingestConversations(db, data as unknown[], res);
      else if (kind === 'projects') (data as unknown[]).filter(looksLikeProject).forEach((p) => ingestProject(db, p, res));
      else if (kind === 'project') ingestProject(db, data as Obj, res);
      else ingestMemory(db, data as Obj, res);
    }

    db.prepare('UPDATE imports SET added = ?, updated = ?, unchanged = ?, skipped = ?, errors = ?, extra = ? WHERE id = ?').run(
      res.added, res.updated, res.unchanged, res.skipped, JSON.stringify(res.errors.slice(0, 200)),
      JSON.stringify({ projects: res.projects, documents: res.documents, memoryFiles: res.memoryFiles, ignored: res.ignored }),
      res.importId,
    );
  })();
  return res;
}

/**
 * Merges a conversations list into the archive.
 * Safe to run repeatedly: unchanged conversations are skipped, changed ones are replaced,
 * and conversations missing from a newer export are kept.
 */
export function importConversations(db: DB, data: unknown, sourceName: string, fileSha?: string): ImportResult {
  if (!Array.isArray(data)) throw new Error('Not a conversations export: expected a JSON array of conversations.');
  return runImport(db, sourceName, fileSha ?? null, [{ kind: 'conversations', data }]);
}

/**
 * Imports one file from a Claude data export: conversations.json, a project or memory JSON file,
 * or any of the export's .zip archives (the JSON files inside are recognised by their shape).
 */
export function importBuffer(db: DB, buf: Buffer, sourceName: string): ImportResult {
  const items: { kind: Kind; data: unknown }[] = [];
  let ignored = 0;

  if (isZip(buf)) {
    for (const entry of zipEntries(buf, (name) => name.toLowerCase().endsWith('.json'))) {
      let data: unknown;
      try { data = JSON.parse(entry.data.toString('utf8')); } catch { ignored++; continue; }
      const kind = classify(data);
      if (kind) items.push({ kind, data }); else ignored++;
    }
    if (items.length === 0) throw new Error('No conversations, projects or memories were found in this archive.');
  } else {
    let data: unknown;
    try {
      data = JSON.parse(buf.toString('utf8'));
    } catch (e) {
      throw new Error(`The file is not valid JSON (${e instanceof Error ? e.message.slice(0, 120) : 'parse error'}).`);
    }
    const kind = classify(data);
    if (!kind) throw new Error('Not a recognised Claude export file: expected conversations, a project, or memories.');
    items.push({ kind, data });
  }
  return runImport(db, sourceName, sha(buf), items, ignored);
}
