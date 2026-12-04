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

  if (!fts) return { total: 0, hits: [], titles };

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
  return { total, hits, titles };
}

export function stats(db: DB) {
  const one = (sql: string) => db.prepare(sql).get() as Record<string, number | string | null>;
  const all = (sql: string) => db.prepare(sql).all();
  return {
    totals: one(`SELECT
        (SELECT count(*) FROM conversations) AS conversations,
        (SELECT count(*) FROM messages) AS messages,
        (SELECT min(created_at) FROM messages) AS first_message,
        (SELECT max(created_at) FROM messages) AS last_message`),
    // Measured: words and characters of visible message text, by who wrote it.
    text: all(`SELECT m.sender, sum(b.words) AS words, sum(length(b.text)) AS chars, count(DISTINCT m.uuid) AS messages
        FROM blocks b JOIN messages m ON m.uuid = b.message_uuid WHERE b.kind = 'text' GROUP BY m.sender`),
    kinds: all(`SELECT kind, count(*) AS n, sum(words) AS words FROM blocks GROUP BY kind ORDER BY n DESC`),
    tools: all(`SELECT tool_name AS name, count(*) AS n FROM blocks
        WHERE kind = 'tool_use' AND tool_name IS NOT NULL GROUP BY tool_name ORDER BY n DESC LIMIT 25`),
    months: all(`SELECT substr(created_at, 1, 7) AS month, count(*) AS messages, count(DISTINCT conversation_uuid) AS conversations
        FROM messages WHERE created_at IS NOT NULL GROUP BY month ORDER BY month`),
    longest: all(`SELECT uuid, name, message_count, updated_at FROM conversations ORDER BY message_count DESC LIMIT 10`),
    imports: all(`SELECT id, imported_at, source_name, added, updated, unchanged, skipped, errors FROM imports ORDER BY id DESC LIMIT 10`),
  };
}
