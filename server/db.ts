import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type DB = Database.Database;

// Each entry is one schema version; applied in order, tracked via PRAGMA user_version.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE imports (
    id INTEGER PRIMARY KEY,
    imported_at TEXT NOT NULL,
    source_name TEXT,
    sha256 TEXT,
    added INTEGER NOT NULL DEFAULT 0,
    updated INTEGER NOT NULL DEFAULT 0,
    unchanged INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    errors TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE conversations (
    uuid TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    created_at TEXT,
    updated_at TEXT,
    message_count INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL,
    meta TEXT NOT NULL DEFAULT '{}',      -- conversation-level fields other than chat_messages, as exported
    first_import_id INTEGER,
    last_import_id INTEGER
  );

  CREATE TABLE messages (
    uuid TEXT PRIMARY KEY,
    conversation_uuid TEXT NOT NULL REFERENCES conversations(uuid),
    idx INTEGER NOT NULL,                 -- position in the export's chat_messages array
    sender TEXT,
    created_at TEXT,
    parent_uuid TEXT,
    raw TEXT NOT NULL                     -- the message exactly as exported (JSON)
  );
  CREATE INDEX messages_conv ON messages(conversation_uuid, idx);
  CREATE INDEX messages_created ON messages(created_at);

  -- One row per searchable piece of a message. "text" is derived; "raw" on messages stays authoritative.
  CREATE TABLE blocks (
    id INTEGER PRIMARY KEY,
    message_uuid TEXT NOT NULL REFERENCES messages(uuid),
    conversation_uuid TEXT NOT NULL,
    idx INTEGER NOT NULL,
    kind TEXT NOT NULL,
    tool_name TEXT,
    text TEXT NOT NULL DEFAULT '',
    words INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX blocks_msg ON blocks(message_uuid);
  CREATE INDEX blocks_conv ON blocks(conversation_uuid);
  CREATE INDEX blocks_kind ON blocks(kind);

  CREATE VIRTUAL TABLE blocks_fts USING fts5(
    text, content='blocks', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
  );
  CREATE TRIGGER blocks_ai AFTER INSERT ON blocks BEGIN
    INSERT INTO blocks_fts(rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER blocks_ad AFTER DELETE ON blocks BEGIN
    INSERT INTO blocks_fts(blocks_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;
  `,
];

export function openDb(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  return db;
}
