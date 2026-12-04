import { useEffect, useState, type ReactNode } from 'react';
import { api, fmtDate, type Hit, type SearchResult } from './api';

const DOC_LABEL: Record<string, string> = {
  project_doc: 'Project file', project_instructions: 'Project instructions', memory_file: 'Memory', memory_summary: 'Memory', artifact: 'Artifact',
};

const KINDS: [string, string][] = [
  ['', 'All content'], ['text', 'Message text'], ['thinking', 'Thinking'], ['tool_use', 'Tool calls'],
  ['tool_result', 'Tool results'], ['attachment', 'Attachments'], ['file', 'File names'],
];
const KIND_LABEL: Record<string, string> = {
  text: 'Message', thinking: 'Thinking', tool_use: 'Tool call', tool_result: 'Tool result', attachment: 'Attachment', file: 'File name',
};

/** The server marks matched terms with control characters; they become <mark> here, never raw HTML. */
function Snippet({ text }: { text: string }) {
  const out: ReactNode[] = [];
  text.split('\u0001').forEach((part, i) => {
    if (i === 0) return out.push(part);
    const [hit, rest = ''] = part.split('\u0002');
    out.push(<mark key={i}>{hit}</mark>, rest);
  });
  return <>{out}</>;
}

export function Search({ params, setParams }: { params: URLSearchParams; setParams: (p: URLSearchParams) => void }) {
  const [draft, setDraft] = useState(params.get('q') ?? '');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const key = params.toString();
  const q = params.get('q') ?? '';

  useEffect(() => setDraft(q), [q]);

  useEffect(() => {
    let dead = false;
    setError('');
    if (!q.trim()) { setResult(null); setHits([]); return; }
    setLoading(true);
    api.search(new URLSearchParams(key))
      .then((r) => { if (!dead) { setResult(r); setHits(r.hits); } })
      .catch((e) => !dead && setError(e.message))
      .finally(() => !dead && setLoading(false));
    return () => { dead = true; };
  }, [key, q]);

  const set = (name: string, value: string) => {
    const p = new URLSearchParams(params);
    if (value) p.set(name, value); else p.delete(name);
    setParams(p);
  };

  const more = () => {
    const p = new URLSearchParams(key);
    p.set('offset', String(hits.length));
    api.search(p).then((r) => setHits((cur) => [...cur, ...r.hits])).catch((e) => setError(e.message));
  };

  const scoped = params.get('c');

  return (
    <div className="search">
      <form className="search-bar" onSubmit={(e) => { e.preventDefault(); set('q', draft.trim()); }}>
        <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)}
          placeholder={scoped ? 'Search in this conversation…' : 'Search messages, tool calls, projects, memory and artifacts…'} aria-label="Search" />
        <button type="submit">Search</button>
      </form>
      <div className="filters">
        <select value={params.get('sender') ?? ''} onChange={(e) => set('sender', e.target.value)} aria-label="Author">
          <option value="">Anyone</option><option value="human">You</option><option value="assistant">Claude</option>
        </select>
        <select value={params.get('kind') ?? ''} onChange={(e) => set('kind', e.target.value)} aria-label="Content type">
          {KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <label>From <input type="date" value={params.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} /></label>
        <label>To <input type="date" value={params.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} /></label>
        <select value={params.get('sort') ?? ''} onChange={(e) => set('sort', e.target.value)} aria-label="Sort">
          <option value="">Best match</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option>
        </select>
        {scoped && <button className="link-btn" onClick={() => set('c', '')}>Search all conversations</button>}
      </div>
      <p className="hint">All words must match; the start of a word is enough. Put a phrase in "quotes" for an exact match.</p>

      {error && <div className="empty">Search failed: {error}</div>}
      {!q.trim() && <div className="empty">Type something to search the archive.</div>}
      {loading && !result && <div className="empty">Searching…</div>}

      {result && q.trim() && (
        <>
          {result.titles.length > 0 && (
            <div className="title-hits">
              <h3>Conversation titles</h3>
              {result.titles.map((t) => (
                <a key={t.uuid} href={`#/c/${t.uuid}`}>{t.name || 'Untitled conversation'} <span className="muted">{fmtDate(t.updated_at)}</span></a>
              ))}
            </div>
          )}
          {result.documents.length > 0 && (
            <>
              <h3>Projects, memory and artifacts</h3>
              {result.documents.map((d) => (
                <a className="hit" key={`d${d.id}`} href={d.kind === 'artifact' ? `#/a/${d.owner}` : `#/d/${d.id}`}>
                  <div className="hit-head">
                    <span className="hit-title">{d.title}</span>
                    <span className="muted">{fmtDate(d.updated_at)}</span>
                  </div>
                  <div className="hit-tags">
                    <span className="tag">{DOC_LABEL[d.kind] ?? d.kind}{d.project_name ? `: ${d.project_name}` : ''}</span>
                  </div>
                  <div className="hit-snippet"><Snippet text={d.snippet} /></div>
                </a>
              ))}
            </>
          )}
          <h3>{result.total.toLocaleString()} {result.total === 1 ? 'match' : 'matches'} in message content</h3>
          {hits.map((h) => (
            <a className="hit" key={h.id} href={`#/c/${h.conversation_uuid}?m=${h.message_idx}&q=${encodeURIComponent(q)}`}>
              <div className="hit-head">
                <span className="hit-title">{h.conversation_name || 'Untitled conversation'}</span>
                <span className="muted">{fmtDate(h.created_at)}</span>
              </div>
              <div className="hit-tags">
                <span className="tag">{h.sender === 'human' ? 'You' : 'Claude'}</span>
                <span className="tag">{KIND_LABEL[h.kind] ?? h.kind}{h.tool_name ? `: ${h.tool_name}` : ''}</span>
                <span className="muted">message #{h.message_idx + 1}</span>
              </div>
              <div className="hit-snippet"><Snippet text={h.snippet} /></div>
            </a>
          ))}
          {hits.length < result.total && <button className="load-btn" onClick={more}>Show more results</button>}
        </>
      )}
    </div>
  );
}
