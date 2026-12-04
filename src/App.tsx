import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fmtDate, type ConversationRow, type ImportResult } from './api';
import { ArtifactList, ArtifactView } from './Artifacts';
import { Conversation } from './Conversation';
import { DocumentView, Library, Project } from './Library';
import { Search } from './Search';
import { Stats } from './Stats';

interface Route { view: string; id: string; params: URLSearchParams }

function parseHash(): Route {
  const [path, query = ''] = window.location.hash.replace(/^#\/?/, '').split('?');
  const [view = '', id = ''] = path.split('/');
  return { view: view || 'home', id: decodeURIComponent(id), params: new URLSearchParams(query) };
}

function useRoute(): Route {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

const LIST_STEP = 200;

export function App() {
  const route = useRoute();
  const [list, setList] = useState<ConversationRow[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState('updated');
  const [shown, setShown] = useState(LIST_STEP);
  const [version, setVersion] = useState(0);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') ?? '');
  const fileInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [quick, setQuick] = useState('');

  useEffect(() => {
    api.conversations().then(setList).catch((e) => setLoadError(e.message));
  }, [version]);

  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
    localStorage.setItem('theme', theme);
  }, [theme]);

  // "/" jumps to search from anywhere, unless the reader is already typing.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) { e.preventDefault(); searchInput.current?.focus(); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  // The conversation view manages its own scroll position; every other screen starts at the top.
  useEffect(() => {
    if (route.view !== 'c') document.querySelector('.main')?.scrollTo(0, 0);
  }, [route.view, route.id]);

  const month = route.view === 'list' ? route.params.get('month') ?? '' : '';

  const visible = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = (list ?? []).filter((c) => {
      const name = (c.name || 'untitled conversation').toLowerCase();
      if (!words.every((w) => name.includes(w))) return false;
      if (month) return (c.created_at ?? '').slice(0, 7) <= month && (c.updated_at ?? '').slice(0, 7) >= month;
      return true;
    });
    const by = (a: string | null, b: string | null) => (b ?? '').localeCompare(a ?? '');
    if (sort === 'created') rows.sort((a, b) => by(a.created_at, b.created_at));
    else if (sort === 'oldest') rows.sort((a, b) => by(b.created_at, a.created_at));
    else if (sort === 'longest') rows.sort((a, b) => b.message_count - a.message_count);
    else rows.sort((a, b) => by(a.updated_at, b.updated_at));
    return rows;
  }, [list, filter, sort, month]);

  useEffect(() => setShown(LIST_STEP), [filter, sort, month]);

  const runImport = useCallback(async (file: File) => {
    setImporting(true);
    setNotice(null);
    try {
      const r: ImportResult = await api.importFile(file);
      const parts: string[] = [];
      if (r.total > r.designChats) parts.push(`conversations: ${r.added} new, ${r.updated} updated, ${r.unchanged} unchanged`);
      if (r.projects) parts.push(`${r.projects} ${r.projects === 1 ? 'project' : 'projects'} with ${r.documents} documents`);
      if (r.memoryFiles) parts.push(`${r.memoryFiles} memory files`);
      if (r.designChats) parts.push(`${r.designChats} design ${r.designChats === 1 ? 'chat' : 'chats'}`);
      if (r.artifacts) parts.push(`${r.artifacts} artifacts`);
      const skipped = r.skipped ? ` ${r.skipped} conversations could not be read and were skipped.` : '';
      setNotice({ ok: r.skipped === 0, text: `Imported ${file.name}: ${parts.join('; ') || 'nothing new'}.${skipped}` });
      setVersion((v) => v + 1);
    } catch (e) {
      setNotice({ ok: false, text: `Import failed. ${e instanceof Error ? e.message : ''}` });
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }, []);

  const setSearchParams = (p: URLSearchParams) => { p.delete('offset'); window.location.hash = `#/search?${p}`; };
  const target = route.params.get('m');
  const empty = list !== null && list.length === 0;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <a href="#/">Claude Data Explorer</a>
          <button className="icon-btn" title="Switch between light and dark" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>◐</button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); if (quick.trim()) window.location.hash = `#/search?q=${encodeURIComponent(quick.trim())}`; }}>
          <input ref={searchInput} className="input" value={quick} onChange={(e) => setQuick(e.target.value)}
            placeholder="Search all messages  ( / )" aria-label="Search all messages" />
        </form>
        <div className="side-row">
          <input className="input" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by title" aria-label="Filter conversations by title" />
          <select className="input narrow" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort conversations">
            <option value="updated">Recent</option><option value="created">Newest</option><option value="oldest">Oldest</option><option value="longest">Longest</option>
          </select>
        </div>
        {month && <div className="side-note">Active in {month} · <a href="#/">clear</a></div>}
        <div className="side-count">{visible.length} of {list?.length ?? 0} conversations</div>
        <nav className="conv-list">
          {loadError && <div className="side-note">Could not load the archive: {loadError}</div>}
          {visible.slice(0, shown).map((c) => (
            <a key={c.uuid} href={`#/c/${c.uuid}`} className={`conv-item ${route.view === 'c' && route.id === c.uuid ? 'active' : ''}`}>
              <span className="conv-name">{c.name || 'Untitled conversation'}</span>
              <span className="conv-sub">{c.kind === 'design_chat' && <span className="tag">Design</span>} {fmtDate(c.updated_at)} · {c.message_count} messages</span>
            </a>
          ))}
          {visible.length > shown && <button className="load-btn" onClick={() => setShown(shown + LIST_STEP)}>Show more</button>}
        </nav>
        <div className="side-foot">
          <span className="side-links"><a href="#/library">Projects &amp; memory</a><a href="#/artifacts">Artifacts</a><a href="#/stats">Statistics</a></span>
          <button onClick={() => fileInput.current?.click()} disabled={importing}>{importing ? 'Importing…' : 'Import export'}</button>
          <input ref={fileInput} type="file" accept=".json,.zip,application/json,application/zip" hidden onChange={(e) => e.target.files?.[0] && runImport(e.target.files[0])} />
        </div>
      </aside>

      <main className="main">
        {notice && (
          <div className={`notice ${notice.ok ? '' : 'warn'}`} role="status">
            {notice.text} <button className="link-btn" onClick={() => setNotice(null)}>Dismiss</button>
          </div>
        )}
        {route.view === 'c' && route.id ? (
          <Conversation uuid={route.id} target={target !== null && target !== '' ? Number(target) : null} q={route.params.get('q') ?? ''} />
        ) : route.view === 'search' ? (
          <Search params={route.params} setParams={setSearchParams} />
        ) : route.view === 'stats' ? (
          <Stats version={version} />
        ) : route.view === 'artifacts' ? (
          <ArtifactList version={version} />
        ) : route.view === 'a' && route.id ? (
          <ArtifactView id={route.id} />
        ) : route.view === 'library' ? (
          <Library version={version} />
        ) : route.view === 'p' && route.id ? (
          <Project uuid={route.id} />
        ) : route.view === 'd' && route.id ? (
          <DocumentView id={Number(route.id)} />
        ) : empty ? (
          <div className="empty">
            <h1>Nothing imported yet</h1>
            <p>Choose <code>conversations.json</code>, or any of the zip files, from your Claude data export. It stays on this computer.</p>
            <button onClick={() => fileInput.current?.click()} disabled={importing}>{importing ? 'Importing…' : 'Import export'}</button>
          </div>
        ) : (
          <div className="empty">
            <h1>Your Claude archive</h1>
            <p>Pick a conversation on the left, or press <kbd>/</kbd> to search everything.</p>
            <p><a href="#/library">Projects and memory</a> · <a href="#/artifacts">Artifacts</a> · <a href="#/stats">Statistics</a></p>
          </div>
        )}
      </main>
    </div>
  );
}
