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
  designChats: number;
  artifacts: number;
  /** Files inside an archive that are not something this app imports. */
  ignored: number;
  /** Position and reason only: never content. */
  errors: { index: number; reason: string }[];
}

type Obj = Record<string, unknown>;
type Kind = 'conversations' | 'projects' | 'project' | 'memory' | 'design_chat';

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
  if (isObj(data) && typeof data.uuid === 'string' && Array.isArray(data.messages)) return 'design_chat';
  return null;
}

function ingestConversations(db: DB, data: unknown[], res: ImportResult, kind: 'chat' | 'design_chat' = 'chat') {
  const getConv = db.prepare('SELECT content_hash FROM conversations WHERE uuid = ?');
  const delBlocks = db.prepare('DELETE FROM blocks WHERE conversation_uuid = ?');
  const delMsgs = db.prepare('DELETE FROM messages WHERE conversation_uuid = ?');
  const upsertConv = db.prepare(`
    INSERT INTO conversations (uuid, name, summary, created_at, updated_at, message_count, content_hash, meta, first_import_id, last_import_id, kind)
    VALUES (@uuid, @name, @summary, @created_at, @updated_at, @message_count, @content_hash, @meta, @import_id, @import_id, @kind)
    ON CONFLICT(uuid) DO UPDATE SET
      name = excluded.name, summary = excluded.summary, created_at = excluded.created_at, updated_at = excluded.updated_at,
      message_count = excluded.message_count, content_hash = excluded.content_hash, meta = excluded.meta, kind = excluded.kind,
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
      kind,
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

/**
 * Design chats use their own message format. They are converted to the conversation shape so the same
 * viewer and search apply; the original message is kept alongside under "original".
 */
function designChatToConversation(chat: Obj): Obj {
  const project = isObj(chat.project) ? chat.project : {};
  const name = [strOrNull(project.name), strOrNull(chat.title)].filter(Boolean).join(' · ') || 'Design chat';
  const messages = (chat.messages as unknown[]).map((m) => {
    if (!isObj(m)) return m;
    const c = isObj(m.content) ? m.content : {};
    const role = strOrNull(m.role) ?? strOrNull(c.role);
    const content: Obj[] = [];
    for (const b of Array.isArray(c.contentBlocks) ? c.contentBlocks : []) {
      if (!isObj(b)) continue;
      const tc = b.toolCall;
      if (b.type === 'text') content.push({ type: 'text', text: strOrNull(b.text) ?? '' });
      else if (b.type === 'thinking') content.push({ type: 'thinking', thinking: strOrNull(b.text) ?? '' });
      else if (isObj(tc)) {
        content.push({ type: 'tool_use', id: tc.id, name: tc.name, input: isObj(tc.input) ? tc.input : {} });
        if (typeof tc.output === 'string' && tc.output) {
          content.push({ type: 'tool_result', tool_use_id: tc.id, name: tc.name, is_error: false, content: [{ type: 'text', text: tc.output }] });
        }
      } else content.push(b);
    }
    const text = strOrNull(c.content) ?? '';
    if (content.length === 0 && text) content.push({ type: 'text', text });
    const attachments: Obj[] = [];
    const files: Obj[] = [];
    for (const a of Array.isArray(c.attachments) ? c.attachments : []) {
      if (!isObj(a)) continue;
      const fileName = strOrNull(a.name) ?? strOrNull(a.path) ?? 'unnamed';
      if (typeof a.content === 'string') attachments.push({ file_name: fileName, file_type: a.type, extracted_content: a.content });
      else files.push({ file_name: fileName });
    }
    return {
      uuid: m.uuid, sender: role === 'user' ? 'human' : role, created_at: m.created_at ?? c.timestamp,
      parent_message_uuid: null, text, content, attachments, files, original: m,
    };
  });
  return {
    uuid: chat.uuid, name, summary: '', created_at: chat.created_at, updated_at: chat.updated_at,
    source: 'design_chat', project, chat_messages: messages,
  };
}

const ARTIFACT_PATH = /^artifacts\/([^/]+)\/(.+)$/;
const MAX_ARTIFACT_FILE = 8 * 1024 * 1024;
const DATA_FILE = 'data/documents.json';

/**
 * Which files of an artifact are kept: its description, page text, comments, stored data, and each
 * version's own HTML and project files. The bundled viewer runtime ("artifact-type") is skipped:
 * it is the same large program repeated in every version, not the user's content.
 */
function wantArtifactFile(rest: string): boolean {
  if (rest.includes('/artifact-type/')) return false;
  if (['artifact.json', 'page.md', 'comments.json', 'artifact_comments.json', DATA_FILE].includes(rest)) return true;
  if (/^versions\/[^/]+\.html$/.test(rest) || /^versions\/[^/]+\/index\.html$/.test(rest)) return true;
  return /^versions\/[^/]+\/project\/.+\.(html|css|js|json|md|txt|svg)$/i.test(rest);
}

/** Readable text of an HTML document, for the search index only. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Stores one artifact and its files; a re-import of a changed artifact replaces them. */
function ingestArtifact(db: DB, id: string, files: Map<string, string>, res: ImportResult) {
  const insFile = db.prepare('INSERT INTO artifact_files (artifact_id, version_id, path, content) VALUES (?, ?, ?, ?)');
  const data = files.get(DATA_FILE);
  if (data !== undefined) {
    // Stored data ships in its own archive, so it is kept independently of the artifact itself.
    db.prepare('DELETE FROM artifact_files WHERE artifact_id = ? AND path = ?').run(id, DATA_FILE);
    insFile.run(id, '', DATA_FILE, data);
  }
  const metaText = files.get('artifact.json');
  if (metaText === undefined) return;

  let meta: unknown;
  try { meta = JSON.parse(metaText); } catch { meta = null; }
  if (!isObj(meta)) {
    res.errors.push({ index: res.artifacts, reason: 'artifact description is unreadable' });
    return;
  }
  res.artifacts++;

  const own = [...files.entries()].filter(([p]) => p !== DATA_FILE).sort(([a], [b]) => a.localeCompare(b));
  const hash = sha(own.map(([p, c]) => `${p}\n${sha(c)}`).join('\n'));
  const existing = db.prepare('SELECT content_hash FROM artifacts WHERE id = ?').get(id) as { content_hash: string } | undefined;
  if (existing?.content_hash === hash) return;

  const versions = (Array.isArray(meta.versions) ? meta.versions : []).filter(isObj);
  const active = strOrNull(meta.active_version);
  const shown = versions.find((v) => v.id === active) ?? versions[versions.length - 1];
  const title = strOrNull(shown?.title) ?? '';
  const description = strOrNull(shown?.description) ?? '';

  db.prepare(`INSERT INTO artifacts (id, kind, title, description, visibility, updated_at, active_version, content_hash, meta)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, title = excluded.title, description = excluded.description,
      visibility = excluded.visibility, updated_at = excluded.updated_at, active_version = excluded.active_version,
      content_hash = excluded.content_hash, meta = excluded.meta`)
    .run(id, strOrNull(meta.kind) ?? '', title, description, strOrNull(meta.visibility), strOrNull(meta.updated_at), active, hash, metaText);

  db.prepare('DELETE FROM artifact_files WHERE artifact_id = ? AND path != ?').run(id, DATA_FILE);
  const htmlByVersion = new Map<string, string>();
  for (const [p, content] of own) {
    if (p === 'artifact.json') continue;
    const single = p.match(/^versions\/([^/]+)\.html$/);
    const nested = p.match(/^versions\/([^/]+)\/(.+)$/);
    if (single) { insFile.run(id, single[1], 'index.html', content); htmlByVersion.set(single[1], content); }
    else if (nested) {
      insFile.run(id, nested[1], nested[2], content);
      if (nested[2] === 'index.html') htmlByVersion.set(nested[1], content);
    } else insFile.run(id, '', p, content);
  }

  // One search entry per artifact: its page text, or the readable text of the version that is shown.
  const html = (active && htmlByVersion.get(active)) ?? [...htmlByVersion.values()].pop() ?? '';
  const body = files.get('page.md') ?? htmlToText(html);
  db.prepare("DELETE FROM documents WHERE owner = ? AND kind = 'artifact'").run(id);
  insertDoc(db, 'artifact', id, title || 'Untitled artifact', [description, body].filter(Boolean).join('\n\n'), null, strOrNull(meta.updated_at));
}

/** Runs one import (possibly several files from one archive) as a single transaction and history entry. */
function runImport(
  db: DB, sourceName: string, fileSha: string | null, items: { kind: Kind; data: unknown }[], ignored = 0,
  bundles: Map<string, Map<string, string>> = new Map(),
): ImportResult {
  const res: ImportResult = {
    importId: 0, total: 0, added: 0, updated: 0, unchanged: 0, skipped: 0,
    projects: 0, documents: 0, memoryFiles: 0, designChats: 0, artifacts: 0, ignored, errors: [],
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
      else if (kind === 'design_chat') {
        res.designChats++;
        ingestConversations(db, [designChatToConversation(data as Obj)], res, 'design_chat');
      } else ingestMemory(db, data as Obj, res);
    }
    for (const [id, files] of bundles) ingestArtifact(db, id, files, res);

    db.prepare('UPDATE imports SET added = ?, updated = ?, unchanged = ?, skipped = ?, errors = ?, extra = ? WHERE id = ?').run(
      res.added, res.updated, res.unchanged, res.skipped, JSON.stringify(res.errors.slice(0, 200)),
      JSON.stringify({
        projects: res.projects, documents: res.documents, memoryFiles: res.memoryFiles,
        designChats: res.designChats, artifacts: res.artifacts, ignored: res.ignored,
      }),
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
 * Imports one file from a Claude data export: conversations.json, a project, memory or design chat JSON file,
 * or any of the export's .zip archives. JSON files are recognised by their shape; artifact files by their path.
 */
export function importBuffer(db: DB, buf: Buffer, sourceName: string): ImportResult {
  const items: { kind: Kind; data: unknown }[] = [];
  const bundles = new Map<string, Map<string, string>>();
  let ignored = 0;

  if (isZip(buf)) {
    const want = (name: string) => {
      const art = name.match(ARTIFACT_PATH);
      return art ? wantArtifactFile(art[2]) : name.toLowerCase().endsWith('.json');
    };
    for (const entry of zipEntries(buf, want)) {
      const art = entry.name.match(ARTIFACT_PATH);
      if (art) {
        if (entry.data.length > MAX_ARTIFACT_FILE) { ignored++; continue; }
        if (!bundles.has(art[1])) bundles.set(art[1], new Map());
        bundles.get(art[1])!.set(art[2], entry.data.toString('utf8'));
        continue;
      }
      let data: unknown;
      try { data = JSON.parse(entry.data.toString('utf8')); } catch { ignored++; continue; }
      const kind = classify(data);
      if (kind) items.push({ kind, data }); else ignored++;
    }
    if (items.length === 0 && bundles.size === 0) {
      throw new Error('No conversations, projects, memories, design chats or artifacts were found in this archive.');
    }
  } else {
    let data: unknown;
    try {
      data = JSON.parse(buf.toString('utf8'));
    } catch (e) {
      throw new Error(`The file is not valid JSON (${e instanceof Error ? e.message.slice(0, 120) : 'parse error'}).`);
    }
    const kind = classify(data);
    if (!kind) throw new Error('Not a recognised Claude export file: expected conversations, a project, memories or a design chat.');
    items.push({ kind, data });
  }
  return runImport(db, sourceName, sha(buf), items, ignored, bundles);
}
