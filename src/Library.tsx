import { useEffect, useState } from 'react';
import { api, fmtDate, type DocumentFull, type LibraryData, type ProjectFull } from './api';
import { Markdown } from './Blocks';

function useLoad<T>(load: () => Promise<T>, key: unknown): { data: T | null; error: string } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let dead = false;
    setData(null); setError('');
    load().then((d) => !dead && setData(d)).catch((e) => !dead && setError(e.message));
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { data, error };
}

const size = (chars: number) => `${chars.toLocaleString()} characters`;

/** Memory files are exported as paths; group them by folder so related notes sit together. */
function groupByFolder(files: LibraryData['memory']) {
  const groups = new Map<string, LibraryData['memory']>();
  for (const f of files) {
    const cut = f.title.lastIndexOf('/');
    const folder = cut > 0 ? f.title.slice(0, cut) : '';
    groups.set(folder, [...(groups.get(folder) ?? []), f]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function Library({ version }: { version: number }) {
  const { data, error } = useLoad(api.library, version);
  if (error) return <div className="empty">Could not load projects and memory: {error}</div>;
  if (!data) return <div className="empty">Loading…</div>;

  const summary = data.memory.filter((m) => m.kind === 'memory_summary');
  const files = data.memory.filter((m) => m.kind === 'memory_file');
  const nothing = data.projects.length === 0 && data.memory.length === 0;

  return (
    <div className="library">
      <h1>Projects and memory</h1>
      {nothing && (
        <p className="muted">
          Nothing here yet. Use <b>Import export</b> and choose the <code>projects</code> and <code>memories</code> zip files from your Claude data export.
        </p>
      )}

      {data.projects.length > 0 && <h2>Projects</h2>}
      {data.projects.map((p) => (
        <a className="hit" key={p.uuid} href={`#/p/${p.uuid}`}>
          <div className="hit-head">
            <span className="hit-title">{p.name || 'Untitled project'}</span>
            <span className="muted">{fmtDate(p.updated_at)}</span>
          </div>
          {p.description && <div className="hit-snippet">{p.description}</div>}
          <div className="hit-tags"><span className="muted">{p.doc_count} knowledge {p.doc_count === 1 ? 'file' : 'files'}</span></div>
        </a>
      ))}

      {data.memory.length > 0 && <h2>Memory</h2>}
      {data.memory.length > 0 && (
        <p className="hint">What Claude had saved about you and your work when this export was made. A newer export replaces this snapshot.</p>
      )}
      {summary.map((m) => (
        <a className="doc-row" key={m.id} href={`#/d/${m.id}`}><span>{m.title}</span><span className="muted">{size(m.chars)}</span></a>
      ))}
      {groupByFolder(files).map(([folder, items]) => (
        <div key={folder}>
          {folder && <h3>{folder}</h3>}
          {items.map((m) => (
            <a className="doc-row" key={m.id} href={`#/d/${m.id}`}>
              <span>{m.title.slice(m.title.lastIndexOf('/') + 1)}</span>
              <span className="muted">{fmtDate(m.updated_at)}</span>
            </a>
          ))}
        </div>
      ))}
    </div>
  );
}

export function Project({ uuid }: { uuid: string }) {
  const { data, error } = useLoad<ProjectFull>(() => api.project(uuid), uuid);
  if (error) return <div className="empty">Could not load this project: {error}</div>;
  if (!data) return <div className="empty">Loading…</div>;
  return (
    <div className="library">
      <p className="crumb"><a href="#/library">Projects and memory</a></p>
      <h1>{data.name || 'Untitled project'}</h1>
      <div className="conv-meta">
        <span>Created {fmtDate(data.created_at)}</span>
        <span>Updated {fmtDate(data.updated_at)}</span>
      </div>
      {data.description && <p>{data.description}</p>}
      <h2>Instructions and knowledge files</h2>
      {data.docs.length === 0 && <p className="muted">This project has no instructions or knowledge files in the export.</p>}
      {data.docs.map((d) => (
        <a className="doc-row" key={d.id} href={`#/d/${d.id}`}><span>{d.title}</span><span className="muted">{size(d.chars)}</span></a>
      ))}
      <p className="hint">The export does not record which conversations belonged to a project, so they are not listed here.</p>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = {
  project_doc: 'Project knowledge file', project_instructions: 'Project instructions',
  memory_file: 'Memory file', memory_summary: 'Memory summary',
};

export function DocumentView({ id }: { id: number }) {
  const { data, error } = useLoad<DocumentFull>(() => api.document(id), id);
  if (error) return <div className="empty">Could not load this document: {error}</div>;
  if (!data) return <div className="empty">Loading…</div>;
  const inProject = data.kind.startsWith('project');
  // Memory and instructions are written as Markdown; uploaded knowledge files can be anything, so only .md is formatted.
  const asMarkdown = !inProject || data.kind === 'project_instructions' || /\.(md|markdown)$/i.test(data.title);
  return (
    <div className="library">
      <p className="crumb">
        <a href="#/library">Projects and memory</a>
        {inProject && <> / <a href={`#/p/${data.owner}`}>{data.project_name || 'Untitled project'}</a></>}
      </p>
      <h1 className="doc-title">{data.title}</h1>
      <div className="conv-meta">
        <span>{KIND_LABEL[data.kind] ?? data.kind}</span>
        {(data.updated_at || data.created_at) && <span>{fmtDate(data.updated_at || data.created_at, true)}</span>}
        <span>{size(data.content.length)}</span>
      </div>
      <div className="doc-body">
        {!data.content.trim() ? <p className="muted">This file is empty in the export.</p>
          : asMarkdown ? <Markdown text={data.content} /> : <pre className="pre tall">{data.content}</pre>}
      </div>
    </div>
  );
}
