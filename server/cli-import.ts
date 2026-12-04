import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.ts';
import { importBuffer } from './import.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = process.env.CLAUDE_EXPLORER_DB ?? path.join(ROOT, 'data', 'archive.db');
const USAGE = `Usage: npm run import -- <file or export folder> [...]
  A file can be conversations.json or one of the export's .zip archives.
  A folder imports the conversations, projects, memories, design chats and artifacts found in it.`;

// In a folder, only pick what this app understands.
const WANTED = /^(conversations.*\.json|(projects|memories|design_chats|frames|artifact_data).*\.zip)$/i;

const files: string[] = [];
for (const arg of process.argv.slice(2)) {
  if (!fs.existsSync(arg)) { console.error(`Not found: ${arg}\n${USAGE}`); process.exit(1); }
  if (fs.statSync(arg).isDirectory()) {
    files.push(...fs.readdirSync(arg).filter((f) => WANTED.test(f)).sort().map((f) => path.join(arg, f)));
  } else files.push(arg);
}
if (files.length === 0) { console.error(`Nothing to import.\n${USAGE}`); process.exit(1); }

const db = openDb(dbFile);
let failed = false;
for (const file of files) {
  const started = Date.now();
  try {
    const r = importBuffer(db, fs.readFileSync(file), path.basename(file));
    const parts: string[] = [];
    if (r.total) parts.push(`conversations: ${r.added} new, ${r.updated} updated, ${r.unchanged} unchanged, ${r.skipped} skipped`);
    if (r.projects) parts.push(`${r.projects} projects`);
    if (r.memoryFiles) parts.push(`${r.memoryFiles} memory files`);
    if (r.designChats) parts.push(`${r.designChats} design chats`);
    if (r.artifacts) parts.push(`${r.artifacts} artifacts`);
    console.log(`${path.basename(file)} (${((Date.now() - started) / 1000).toFixed(1)}s): ${parts.join('; ') || 'done'}`);
    for (const e of r.errors.slice(0, 20)) console.log(`  skipped record #${e.index}: ${e.reason}`);
  } catch (e) {
    failed = true;
    console.error(`${path.basename(file)}: ${e instanceof Error ? e.message : 'import failed'}`);
  }
}
console.log(`Archive: ${dbFile}`);
process.exit(failed ? 1 : 0);
