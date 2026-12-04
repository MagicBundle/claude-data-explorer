import type { DB } from './db.ts';
import { importBuffer, importConversations } from './import.ts';
import { makeZip } from './zip.ts';
import { artifactFiles, conversations, designChat, memory, projects } from '../demo/data.ts';

/** Loads the fictional demo export through the same importer a real export goes through. */
export function loadDemo(db: DB) {
  const json = (v: unknown) => Buffer.from(JSON.stringify(v));
  const results = [
    importConversations(db, conversations, 'demo conversations.json'),
    importBuffer(db, makeZip(Object.fromEntries(projects.map((p) => [`projects/${p.uuid}.json`, JSON.stringify(p)]))), 'demo projects.zip'),
    importBuffer(db, json(memory), 'demo memories.json'),
    importBuffer(db, json(designChat), 'demo design chat.json'),
    importBuffer(db, makeZip(artifactFiles), 'demo frames.zip'),
  ];
  const sum = (k: 'added' | 'projects' | 'artifacts' | 'designChats' | 'memoryFiles' | 'skipped') => results.reduce((n, r) => n + r[k], 0);
  return {
    conversations: sum('added'), projects: sum('projects'), artifacts: sum('artifacts'), designChats: sum('designChats'),
    memoryFiles: sum('memoryFiles'), skipped: sum('skipped'), errors: results.flatMap((r) => r.errors),
  };
}
