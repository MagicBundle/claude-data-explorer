import type { DB } from './db.ts';

export interface SearchParams {
  q: string;
  sender?: string;
  kind?: string;
  from?: string; // YYYY-MM-DD
  to?: string; // YYYY-MM-DD
  conversation?: string;
  sort?: 'relevance' | 'newest' | 'oldest';
  limit?: number;
  offset?: number;
}

/**
 * Turns free text into a safe FTS5 query: every word must match (as a prefix),
 * "quoted phrases" match exactly. All FTS operators typed by the user are neutralised.
 */
export function toFtsQuery(input: string): string {
  const parts = input.match(/"[^"]*"|\S+/g) ?? [];
  const out: string[] = [];
  for (const p of parts) {
    const phrase = p.startsWith('"') && p.endsWith('"') && p.length > 1;
    const clean = p.replace(/"/g, '').trim();
    if (!/[\p{L}\p{N}]/u.test(clean)) continue; // nothing the tokenizer would keep
    out.push(phrase ? `"${clean}"` : `"${clean}"*`);
  }
  return out.join(' ');
}

// Markers wrapped around matched terms in snippets; the frontend turns them into <mark>.
export const MARK_OPEN = '\u0001';
export const MARK_CLOSE = '\u0002';

export function search(db: DB, p: SearchParams) {
  const fts = toFtsQuery(p.q ?? '');
  const limit = Math.min(Math.max(p.limit ?? 30, 1), 100);
  const offset = Math.max(p.offset ?? 0, 0);

  const titleWhere: string[] = [];
  const titleArgs: unknown[] = [];
  const q = (p.q ?? '').replace(/"/g, '').trim();
  let titles: unknown[] = [];
  if (q && !p.conversation && offset === 0) {
    for (const w of q.split(/\s+/)) {
      titleWhere.push("name LIKE ? ESCAPE '\\'");
      titleArgs.push(`%${w.replace(/[\\%_]/g, '\\$&')}%`);
    }
    titles = db
      .prepare(`SELECT uuid, name, updated_at, message_count FROM conversations WHERE ${titleWhere.join(' AND ')} ORDER BY updated_at DESC LIMIT 20`)
      .all(...titleArgs);
  }

  if (!fts) return { total: 0, hits: [], titles, documents: [] };

  // Projects and memory are searched alongside, unless the search is narrowed to messages.
  let documents: unknown[] = [];
  if (!p.conversation && !p.sender && !p.kind && offset === 0) {
    documents = db
      .prepare(
        `SELECT d.id, d.kind, d.owner, d.title, d.updated_at, pr.name AS project_name,
                snippet(documents_fts, 1, '${MARK_OPEN}', '${MARK_CLOSE}', '…', 28) AS snippet
         FROM documents_fts JOIN documents d ON d.id = documents_fts.rowid
         LEFT JOIN projects pr ON pr.uuid = d.owner
         WHERE documents_fts MATCH ? ORDER BY bm25(documents_fts) LIMIT 20`,
      )
      .all(fts);
  }

  const where = ['blocks_fts MATCH ?'];
  const args: unknown[] = [fts];
  if (p.sender) { where.push('m.sender = ?'); args.push(p.sender); }
  if (p.kind) { where.push('b.kind = ?'); args.push(p.kind); }
  if (p.conversation) { where.push('b.conversation_uuid = ?'); args.push(p.conversation); }
  if (p.from) { where.push('substr(m.created_at, 1, 10) >= ?'); args.push(p.from); }
  if (p.to) { where.push('substr(m.created_at, 1, 10) <= ?'); args.push(p.to); }

  const from = `FROM blocks_fts
    JOIN blocks b ON b.id = blocks_fts.rowid
    JOIN messages m ON m.uuid = b.message_uuid
    JOIN conversations c ON c.uuid = b.conversation_uuid
    WHERE ${where.join(' AND ')}`;
  const order =
    p.sort === 'newest' ? 'm.created_at DESC' : p.sort === 'oldest' ? 'm.created_at ASC' : 'bm25(blocks_fts)';

  const total = (db.prepare(`SELECT count(*) AS n ${from}`).get(...args) as { n: number }).n;
  const hits = db
    .prepare(
      `SELECT b.id, b.kind, b.tool_name, b.conversation_uuid, c.name AS conversation_name,
              m.idx AS message_idx, m.sender, m.created_at,
              snippet(blocks_fts, 0, '${MARK_OPEN}', '${MARK_CLOSE}', '…', 28) AS snippet
       ${from} ORDER BY ${order} LIMIT ? OFFSET ?`,
    )
    .all(...args, limit, offset);
  return { total, hits, titles, documents };
}

export function stats(db: DB) {
  const one = (sql: string) => db.prepare(sql).get() as Record<string, number | string | null>;
  const all = (sql: string) => db.prepare(sql).all();
  return {
    totals: one(`SELECT
        (SELECT count(*) FROM conversations) AS conversations,
        (SELECT count(*) FROM messages) AS messages,
        (SELECT min(created_at) FROM messages) AS first_message,
        (SELECT max(created_at) FROM messages) AS last_message,
        (SELECT count(*) FROM conversations WHERE kind = 'design_chat') AS design_chats,
        (SELECT count(*) FROM artifacts) AS artifacts,
        (SELECT count(*) FROM projects) AS projects,
        (SELECT count(*) FROM documents WHERE kind IN ('project_doc', 'project_instructions')) AS project_documents,
        (SELECT count(*) FROM documents WHERE kind IN ('memory_file', 'memory_summary')) AS memory_files`),
    // Measured: words and characters of visible message text, by who wrote it.
    text: all(`SELECT m.sender, sum(b.words) AS words, sum(length(b.text)) AS chars, count(DISTINCT m.uuid) AS messages
        FROM blocks b JOIN messages m ON m.uuid = b.message_uuid WHERE b.kind = 'text' GROUP BY m.sender`),
    kinds: all(`SELECT kind, count(*) AS n, sum(words) AS words FROM blocks GROUP BY kind ORDER BY n DESC`),
    tools: all(`SELECT tool_name AS name, count(*) AS n FROM blocks
        WHERE kind = 'tool_use' AND tool_name IS NOT NULL GROUP BY tool_name ORDER BY n DESC LIMIT 25`),
    months: all(`SELECT substr(created_at, 1, 7) AS month, count(*) AS messages, count(DISTINCT conversation_uuid) AS conversations
        FROM messages WHERE created_at IS NOT NULL GROUP BY month ORDER BY month`),
    longest: all(`SELECT uuid, name, message_count, updated_at FROM conversations ORDER BY message_count DESC LIMIT 10`),
    imports: all(`SELECT id, imported_at, source_name, added, updated, unchanged, skipped, extra FROM imports ORDER BY id DESC LIMIT 10`),
  };
}

export function library(db: DB) {
  return {
    projects: db.prepare(`SELECT p.uuid, p.name, p.description, p.created_at, p.updated_at,
        (SELECT count(*) FROM documents d WHERE d.owner = p.uuid AND d.kind = 'project_doc') AS doc_count
        FROM projects p ORDER BY p.updated_at DESC`).all(),
    memory: db.prepare(`SELECT id, kind, title, updated_at, length(content) AS chars FROM documents
        WHERE kind IN ('memory_file', 'memory_summary') ORDER BY kind DESC, title`).all(),
  };
}

export function project(db: DB, uuid: string) {
  const row = db.prepare('SELECT uuid, name, description, created_at, updated_at FROM projects WHERE uuid = ?').get(uuid);
  if (!row) return null;
  const docs = db.prepare(`SELECT id, kind, title, created_at, length(content) AS chars FROM documents
      WHERE owner = ? AND kind IN ('project_doc', 'project_instructions') ORDER BY kind DESC, title`).all(uuid);
  return { ...row, docs };
}

export function document(db: DB, id: number) {
  return db.prepare(`SELECT d.id, d.kind, d.owner, d.title, d.content, d.created_at, d.updated_at, pr.name AS project_name
      FROM documents d LEFT JOIN projects pr ON pr.uuid = d.owner WHERE d.id = ?`).get(id) ?? null;
}

export function artifacts(db: DB) {
  return db.prepare(`SELECT id, kind, title, description, visibility, updated_at,
      json_array_length(meta, '$.versions') AS version_count FROM artifacts ORDER BY updated_at DESC`).all();
}

export function artifact(db: DB, id: string) {
  const row = db.prepare('SELECT id, kind, title, description, visibility, updated_at, active_version, meta FROM artifacts WHERE id = ?')
    .get(id) as { meta: string } | undefined;
  if (!row) return null;
  const { meta, ...rest } = row;
  const files = db.prepare('SELECT id, version_id, path, length(content) AS chars FROM artifact_files WHERE artifact_id = ? ORDER BY version_id, path').all(id);
  let versions: unknown = [];
  try { versions = JSON.parse(meta).versions ?? []; } catch { /* keep empty */ }
  return { ...rest, versions, files };
}

export function artifactFile(db: DB, fileId: number) {
  return (db.prepare('SELECT id, artifact_id, version_id, path, content FROM artifact_files WHERE id = ?').get(fileId) ?? null) as
    { id: number; artifact_id: string; version_id: string; path: string; content: string } | null;
}
