import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.ts';
import { loadDemo } from './demo-data.ts';

// Starts the app on a throwaway archive filled with fictional data, leaving any real archive untouched.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = path.join(ROOT, 'data', 'demo.db');
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbFile + suffix, { force: true });

const db = openDb(dbFile);
const r = loadDemo(db);
db.close();
console.log(`Demo archive: ${r.conversations} conversations, ${r.projects} projects, ${r.memoryFiles} memory files, ${r.artifacts} artifacts (all fictional).`);

process.env.CLAUDE_EXPLORER_DB = dbFile;
process.env.PORT ??= '4478';
await import('./index.ts');
