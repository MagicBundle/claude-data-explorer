import { useEffect, useMemo, useState } from 'react';
import { api, fmtDate, type ArtifactFull, type ArtifactRow } from './api';
import { Markdown } from './Blocks';

const KIND: Record<string, string> = { page: 'Document', artifact: 'Artifact' };

export function ArtifactList({ version }: { version: number }) {
  const [rows, setRows] = useState<ArtifactRow[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  useEffect(() => { api.artifacts().then(setRows).catch((e) => setError(e.message)); }, [version]);

  if (error) return <div className="empty">Could not load artifacts: {error}</div>;
  if (!rows) return <div className="empty">Loading…</div>;

  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rows.filter((r) => words.every((w) => `${r.title} ${r.description}`.toLowerCase().includes(w)));

  return (
    <div className="library">
      <h1>Artifacts</h1>
      {rows.length === 0 ? (
        <p className="muted">
          Nothing here yet. Use <b>Import export</b> and choose the <code>frames</code> zip file from your Claude data export.
        </p>
      ) : (
        <>
          <input className="input" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by title or description" aria-label="Filter artifacts" />
          <p className="hint">{shown.length} of {rows.length} artifacts</p>
          {shown.map((a) => (
            <a className="hit" key={a.id} href={`#/a/${a.id}`}>
              <div className="hit-head">
                <span className="hit-title">{a.title || 'Untitled artifact'}</span>
                <span className="muted">{fmtDate(a.updated_at)}</span>
              </div>
              <div className="hit-tags">
                <span className="tag">{KIND[a.kind] ?? a.kind}</span>
                {a.visibility === 'public' && <span className="tag">Public</span>}
                <span className="muted">{a.version_count} {a.version_count === 1 ? 'version' : 'versions'}</span>
              </div>
              {a.description && <div className="hit-snippet">{a.description}</div>}
            </a>
          ))}
        </>
      )}
    </div>
  );
}

function FileText({ id, markdown }: { id: number; markdown?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let dead = false;
    setText(null); setError('');
    api.artifactFile(id).then((f) => !dead && setText(f.content)).catch((e) => !dead && setError(e.message));
    return () => { dead = true; };
  }, [id]);
  if (error) return <p className="muted">Could not load this file: {error}</p>;
  if (text === null) return <p className="muted">Loading…</p>;
  return markdown ? <Markdown text={text} /> : <pre className="pre">{text}</pre>;
}

function Section({ title, children }: { title: string; children: () => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`fold ${open ? 'open' : ''}`}>
      <button className="fold-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="chev">{open ? '▾' : '▸'}</span><span className="fold-label">{title}</span>
      </button>
      {open && <div className="fold-body">{children()}</div>}
    </div>
  );
}

/** Comments come in two export formats; both reduce to threads of plain text. */
function Comments({ id }: { id: number }) {
  const [threads, setThreads] = useState<{ quote: string; resolved: boolean; lines: { text: string; at: string }[] }[] | null>(null);
  useEffect(() => {
    api.artifactFile(id).then((f) => {
      let raw: unknown;
      try { raw = JSON.parse(f.content); } catch { raw = []; }
      const list = Array.isArray(raw) ? raw : Array.isArray((raw as { threads?: unknown[] })?.threads) ? (raw as { threads: unknown[] }).threads : [];
      setThreads(list.map((t) => {
        const o = (t ?? {}) as Record<string, unknown>;
        const comments = Array.isArray(o.comments) ? (o.comments as Record<string, unknown>[]) : [];
        return {
          quote: typeof o.quoted_text === 'string' ? o.quoted_text : '',
          resolved: o.resolved === true,
          lines: comments.map((c) => ({ text: String(c.body ?? c.text ?? ''), at: String(c.created_at ?? '') })),
        };
      }));
    }).catch(() => setThreads([]));
  }, [id]);
  if (!threads) return <p className="muted">Loading…</p>;
  if (threads.length === 0) return <p className="muted">No comments.</p>;
  return (
    <>
      {threads.map((t, i) => (
        <div className="thread" key={i}>
          {t.quote && <blockquote>{t.quote}</blockquote>}
          {t.lines.map((l, j) => <p key={j}>{l.text} <span className="muted">{fmtDate(l.at, true)}</span></p>)}
          {t.resolved && <span className="tag">Resolved</span>}
        </div>
      ))}
    </>
  );
}

export function ArtifactView({ id }: { id: string }) {
  const [a, setA] = useState<ArtifactFull | null>(null);
  const [error, setError] = useState('');
  const [versionId, setVersionId] = useState('');
  const [mode, setMode] = useState<'info' | 'preview' | 'source'>('info');

  useEffect(() => {
    let dead = false;
    setA(null); setError(''); setMode('info');
    api.artifact(id).then((r) => {
      if (dead) return;
      setA(r);
      const withHtml = r.files.filter((f) => f.path === 'index.html').map((f) => f.version_id);
      setVersionId(withHtml.includes(r.active_version ?? '') ? r.active_version! : withHtml[withHtml.length - 1] ?? '');
    }).catch((e) => !dead && setError(e.message));
    return () => { dead = true; };
  }, [id]);

  const files = a?.files ?? [];
  const html = useMemo(() => files.find((f) => f.version_id === versionId && f.path === 'index.html'), [files, versionId]);
  const extras = files.filter((f) => f.version_id === versionId && f.version_id !== '' && f.path !== 'index.html');
  const page = files.find((f) => f.path === 'page.md');
  const comments = files.filter((f) => f.path === 'comments.json' || f.path === 'artifact_comments.json');
  const data = files.find((f) => f.path === 'data/documents.json');
  const htmlVersions = new Set(files.filter((f) => f.path === 'index.html').map((f) => f.version_id));

  if (error) return <div className="empty">Could not load this artifact: {error}</div>;
  if (!a) return <div className="empty">Loading…</div>;

  const current = a.versions.find((v) => v.id === versionId) ?? a.versions.find((v) => v.id === a.active_version);

  return (
    <div className="library wide">
      <p className="crumb"><a href="#/artifacts">Artifacts</a></p>
      <h1>{current?.title || a.title || 'Untitled artifact'}</h1>
      <div className="conv-meta">
        <span>{KIND[a.kind] ?? a.kind}</span>
        {a.visibility && <span>{a.visibility === 'public' ? 'Public' : 'Private'}</span>}
        <span>Updated {fmtDate(a.updated_at, true)}</span>
        <span>{a.versions.length} {a.versions.length === 1 ? 'version' : 'versions'}</span>
      </div>
      {(current?.description || a.description) && <p>{current?.description || a.description}</p>}

      {page && <div className="doc-body"><FileText id={page.id} markdown /></div>}

      {htmlVersions.size > 0 && (
        <>
          <div className="art-bar">
            {htmlVersions.size > 1 && (
              <select className="input" value={versionId} onChange={(e) => { setVersionId(e.target.value); setMode('info'); }} aria-label="Version">
                {a.versions.filter((v) => htmlVersions.has(v.id)).map((v, i) => (
                  <option key={v.id} value={v.id}>
                    Version {i + 1}: {fmtDate(v.created_at, true)}{v.id === a.active_version ? ' (current)' : ''}
                  </option>
                ))}
              </select>
            )}
            <button className={mode === 'preview' ? 'on' : ''} onClick={() => setMode('preview')}>Run preview</button>
            <button className={mode === 'source' ? 'on' : ''} onClick={() => setMode('source')}>View source</button>
          </div>
          {mode === 'info' && (
            <p className="hint">
              The preview runs this artifact's own code in an isolated frame with all network access blocked.
              Artifacts that load libraries, fonts or data from the internet may look incomplete.
            </p>
          )}
          {mode === 'preview' && html && (
            // Isolation comes from the response itself (its "sandbox" policy), so it also holds if the
            // preview address is opened directly. A sandbox attribute here would add nothing.
            <iframe key={html.id} className="art-frame" title="Artifact preview" referrerPolicy="no-referrer"
              src={`/api/artifact-files/${html.id}/preview`} />
          )}
          {mode === 'source' && html && <FileText id={html.id} />}
        </>
      )}

      {!page && htmlVersions.size === 0 && <p className="muted">The export contains no content for this artifact, only its description.</p>}

      <div className="art-extra">
        {extras.map((f) => <Section key={f.id} title={`File: ${f.path}`}>{() => <FileText id={f.id} />}</Section>)}
        {comments.map((f) => <Section key={f.id} title="Comments">{() => <Comments id={f.id} />}</Section>)}
        {data && <Section title="Data stored by this artifact">{() => <FileText id={data.id} />}</Section>}
      </div>
    </div>
  );
}
