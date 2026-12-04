import { useEffect, useState } from 'react';
import { api, fmtDate, fmtNum, type Stats as StatsData } from './api';

function Bars({ rows, unit }: { rows: { label: string; value: number; href?: string }[]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar-row" key={r.label} title={`${r.label}: ${fmtNum(r.value)} ${unit}`}>
          <span className="bar-label">{r.href ? <a href={r.href}>{r.label}</a> : r.label}</span>
          <span className="bar-track"><span className="bar-fill" style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="bar-value">{fmtNum(r.value)}</span>
        </div>
      ))}
    </div>
  );
}

export function Stats({ version }: { version: number }) {
  const [s, setS] = useState<StatsData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.stats().then(setS).catch((e) => setError(e.message)); }, [version]);

  if (error) return <div className="empty">Could not load statistics: {error}</div>;
  if (!s) return <div className="empty">Loading…</div>;

  const words = (who: string) => s.text.find((t) => t.sender === who)?.words ?? 0;
  const chars = s.text.reduce((n, t) => n + (t.chars ?? 0), 0);
  const avg = s.totals.conversations ? (s.totals.messages / s.totals.conversations).toFixed(1) : '0';

  return (
    <div className="stats">
      <h1>Overview</h1>
      <p className="muted">{fmtDate(s.totals.first_message)} to {fmtDate(s.totals.last_message)}</p>
      <div className="cards">
        <div className="card"><b>{fmtNum(s.totals.conversations)}</b><span>conversations</span></div>
        <div className="card"><b>{fmtNum(s.totals.messages)}</b><span>messages</span></div>
        <div className="card"><b>{avg}</b><span>messages per conversation</span></div>
        <div className="card"><b>{fmtNum(words('human'))}</b><span>words you wrote</span></div>
        <div className="card"><b>{fmtNum(words('assistant'))}</b><span>words Claude wrote</span></div>
        {s.totals.design_chats > 0 && <div className="card"><b>{fmtNum(s.totals.design_chats)}</b><span>design chats (counted above)</span></div>}
        {s.totals.artifacts > 0 && <div className="card"><b>{fmtNum(s.totals.artifacts)}</b><span>artifacts</span></div>}
        {s.totals.projects > 0 && <div className="card"><b>{fmtNum(s.totals.projects)}</b><span>projects, {fmtNum(s.totals.project_documents)} documents</span></div>}
        {s.totals.memory_files > 0 && <div className="card"><b>{fmtNum(s.totals.memory_files)}</b><span>memory files</span></div>}
        <div className="card estimate"><b>≈ {fmtNum(Math.round(chars / 4))}</b><span>tokens of message text (estimate)</span></div>
      </div>
      <p className="hint">
        Counts are measured from the export. Words cover visible message text only, not thinking or tool output.
        The token figure is an estimate (characters ÷ 4); the export does not record real token usage.
      </p>

      <h2>Messages per month</h2>
      <Bars unit="messages" rows={s.months.map((m) => ({ label: m.month, value: m.messages, href: `#/list?month=${m.month}` }))} />

      <h2>What the messages contain</h2>
      <Bars unit="blocks" rows={s.kinds.map((k) => ({ label: k.kind.replace(/_/g, ' '), value: k.n }))} />

      <h2>Most used tools</h2>
      {s.tools.length ? <Bars unit="calls" rows={s.tools.map((t) => ({ label: t.name, value: t.n }))} /> : <p className="muted">No tool calls in the archive.</p>}

      <h2>Longest conversations</h2>
      <Bars unit="messages" rows={s.longest.map((c) => ({ label: c.name || 'Untitled conversation', value: c.message_count, href: `#/c/${c.uuid}` }))} />

      <h2>Import history</h2>
      <table className="table">
        <thead><tr><th>When</th><th>File</th><th>New</th><th>Updated</th><th>Unchanged</th><th>Skipped</th><th>Projects</th><th>Memory files</th><th>Artifacts</th></tr></thead>
        <tbody>
          {s.imports.map((i) => ({ ...i, x: JSON.parse(i.extra || '{}') as { projects?: number; memoryFiles?: number; artifacts?: number } })).map((i) => (
            <tr key={i.id}><td>{fmtDate(i.imported_at, true)}</td><td>{i.source_name}</td><td>{i.added}</td><td>{i.updated}</td><td>{i.unchanged}</td><td>{i.skipped}</td><td>{i.x.projects ?? 0}</td><td>{i.x.memoryFiles ?? 0}</td><td>{i.x.artifacts ?? 0}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="hint">Your archive is one file on this computer: <code>{s.dbFile}</code>. Copy it to back it up; delete it to start over.</p>
    </div>
  );
}
