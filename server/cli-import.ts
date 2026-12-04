import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.ts';
import { importBuffer } from './import.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2] ?? path.join(ROOT, 'conversations.json');
const dbFile = process.env.CLAUDE_EXPLORER_DB ?? path.join(ROOT, 'data', 'archive.db');

if (!fs.existsSync(file)) {
  console.error(`File not found: ${file}\nUsage: npm run import -- /path/to/conversations.json`);
  process.exit(1);
}

const started = Date.now();
const db = openDb(dbFile);
const r = importBuffer(db, fs.readFileSync(file), path.basename(file));
console.log(
  `Imported ${path.basename(file)} in ${((Date.now() - started) / 1000).toFixed(1)}s: ` +
    `${r.added} new, ${r.updated} updated, ${r.unchanged} unchanged, ${r.skipped} skipped (of ${r.total}).`,
);
for (const e of r.errors.slice(0, 20)) console.log(`  skipped record #${e.index}: ${e.reason}`);
console.log(`Archive: ${dbFile}`);
