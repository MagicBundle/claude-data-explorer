import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.ts';
import { importBuffer } from './import.ts';
import { artifact, artifactFile, artifacts, document, library, project, search, stats, type SearchParams } from './search.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 4477);
const DB_FILE = process.env.CLAUDE_EXPLORER_DB ?? path.join(ROOT, 'data', 'archive.db');
const DIST = path.join(ROOT, 'dist');
const MAX_UPLOAD = 480 * 1024 * 1024; // a single JS string cannot hold much more than this

const db = openDb(DB_FILE);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

function json(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_UPLOAD) {
        reject(new Error('File is too large for this importer (limit about 480 MB).'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function api(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const p = url.pathname;
  const qs = url.searchParams;

  if (req.method === 'GET' && p === '/api/conversations') {
    return json(res, 200, db.prepare(
      'SELECT uuid, name, created_at, updated_at, message_count, kind FROM conversations ORDER BY updated_at DESC',
    ).all());
  }

  const conv = p.match(/^\/api\/conversations\/([^/]+)(\/messages)?$/);
  if (req.method === 'GET' && conv) {
    const uuid = decodeURIComponent(conv[1]);
    if (!conv[2]) {
      const row = db.prepare(
        'SELECT uuid, name, summary, created_at, updated_at, message_count, kind FROM conversations WHERE uuid = ?',
      ).get(uuid);
      return row ? json(res, 200, row) : json(res, 404, { error: 'Conversation not found' });
    }
    const offset = Math.max(Number(qs.get('offset')) || 0, 0);
    const limit = Math.min(Math.max(Number(qs.get('limit')) || 30, 1), 100);
    const rows = db.prepare(
      'SELECT idx, raw FROM messages WHERE conversation_uuid = ? AND idx >= ? ORDER BY idx LIMIT ?',
    ).all(uuid, offset, limit) as { idx: number; raw: string }[];
    return json(res, 200, rows.map((r) => ({ idx: r.idx, ...JSON.parse(r.raw) })));
  }

  if (req.method === 'GET' && p === '/api/search') {
    const params: SearchParams = {
      q: qs.get('q') ?? '',
      sender: qs.get('sender') || undefined,
      kind: qs.get('kind') || undefined,
      from: qs.get('from') || undefined,
      to: qs.get('to') || undefined,
      conversation: qs.get('c') || undefined,
      sort: (qs.get('sort') as SearchParams['sort']) || 'relevance',
      limit: Number(qs.get('limit')) || 30,
      offset: Number(qs.get('offset')) || 0,
    };
    return json(res, 200, search(db, params));
  }

  if (req.method === 'GET' && p === '/api/library') return json(res, 200, library(db));

  const proj = p.match(/^\/api\/projects\/([^/]+)$/);
  if (req.method === 'GET' && proj) {
    const row = project(db, decodeURIComponent(proj[1]));
    return row ? json(res, 200, row) : json(res, 404, { error: 'Project not found' });
  }

  const doc = p.match(/^\/api\/documents\/(\d+)$/);
  if (req.method === 'GET' && doc) {
    const row = document(db, Number(doc[1]));
    return row ? json(res, 200, row) : json(res, 404, { error: 'Document not found' });
  }

  if (req.method === 'GET' && p === '/api/artifacts') return json(res, 200, artifacts(db));

  const art = p.match(/^\/api\/artifacts\/([^/]+)$/);
  if (req.method === 'GET' && art) {
    const row = artifact(db, decodeURIComponent(art[1]));
    return row ? json(res, 200, row) : json(res, 404, { error: 'Artifact not found' });
  }

  const file = p.match(/^\/api\/artifact-files\/(\d+)(\/preview)?$/);
  if (req.method === 'GET' && file) {
    const row = artifactFile(db, Number(file[1]));
    if (!row) return json(res, 404, { error: 'File not found' });
    if (!file[2]) return json(res, 200, row);
    // Preview: the artifact's own HTML, served so that it can run but cannot reach anything.
    // "sandbox" gives it an isolated origin (no access to this app or its API), and with every
    // source set to none except inline code and embedded data, it cannot load or send anything.
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy':
        "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
        "img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
    });
    return res.end(row.content);
  }

  if (req.method === 'GET' && p === '/api/stats') return json(res, 200, { ...stats(db), dbFile: DB_FILE });

  if (req.method === 'POST' && p === '/api/import') {
    // The custom header forces a CORS preflight, which this server never answers:
    // another website open in the browser cannot push data into the archive.
    if (req.headers['x-explorer-import'] !== '1') return json(res, 403, { error: 'Forbidden' });
    try {
      const buf = await readBody(req);
      const name = String(req.headers['x-file-name'] ?? 'upload').slice(0, 200);
      return json(res, 200, importBuffer(db, buf, decodeURIComponent(name)));
    } catch (e) {
      return json(res, 400, { error: e instanceof Error ? e.message : 'Import failed' });
    }
  }

  return json(res, 404, { error: 'Not found' });
}

function serveStatic(res: http.ServerResponse, url: URL) {
  let file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(503, { 'content-type': 'text/plain' });
    return res.end('The interface has not been built yet. Run: npm start');
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
    // The page may only talk to this server: no remote scripts, images, fonts or requests.
    'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'",
    'referrer-policy': 'no-referrer',
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  // Only answer requests addressed to this machine by name (blocks DNS-rebinding tricks).
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  if (host !== 'localhost' && host !== '127.0.0.1') {
    res.writeHead(403);
    return res.end();
  }
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    api(req, res, url).catch(() => json(res, 500, { error: 'Internal error' }));
  } else {
    serveStatic(res, url);
  }
});

server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use: the explorer is probably running already at http://localhost:${PORT}.`);
    console.error(`Use that one, stop it first, or pick another port: PORT=4478 npm start`);
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Claude Data Explorer: http://localhost:${PORT}`);
  console.log(`Archive database:     ${DB_FILE}`);
});
