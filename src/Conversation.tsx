import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtDate, type ConversationRow, type Message } from './api';
import { Markdown, MessageBody } from './Blocks';

const PAGE = 30;

export function Conversation({ uuid, target, q }: { uuid: string; target: number | null; q: string }) {
  const [meta, setMeta] = useState<ConversationRow | null>(null);
  const [start, setStart] = useState(0);
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [error, setError] = useState('');
  const [showSummary, setShowSummary] = useState(false);
  const busy = useRef(false);
  const scrolled = useRef(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const terms = q.toLowerCase().replace(/"/g, '').split(/\s+/).filter((t) => t.length > 1);

  useEffect(() => {
    let dead = false;
    const first = target != null ? Math.max(0, target - 2) : 0;
    setMeta(null); setMsgs([]); setError(''); setStart(first); setShowSummary(false);
    scrolled.current = false;
    busy.current = true;
    Promise.all([api.conversation(uuid), api.messages(uuid, first, PAGE)])
      .then(([c, m]) => { if (!dead) { setMeta(c); setMsgs(m); } })
      .catch((e) => !dead && setError(e.message))
      .finally(() => { busy.current = false; });
    return () => { dead = true; };
  }, [uuid, target]);

  // Bring the search hit into view once, after its page has rendered.
  useEffect(() => {
    if (scrolled.current || msgs.length === 0) return;
    scrolled.current = true;
    const el = target != null ? document.getElementById(`msg-${target}`) : null;
    if (el) el.scrollIntoView({ block: 'start' });
    else document.querySelector('.main')?.scrollTo(0, 0);
  }, [msgs, target]);

  const total = meta?.message_count ?? 0;
  const end = start + msgs.length;

  const loadMore = useCallback(() => {
    if (busy.current || !meta || end >= total) return;
    busy.current = true;
    api.messages(uuid, end, PAGE)
      .then((m) => setMsgs((cur) => [...cur, ...m]))
      .catch((e) => setError(e.message))
      .finally(() => { busy.current = false; });
  }, [uuid, end, total, meta]);

  const loadEarlier = () => {
    if (busy.current || start === 0) return;
    busy.current = true;
    const s = Math.max(0, start - PAGE);
    api.messages(uuid, s, start - s)
      .then((m) => { setMsgs((cur) => [...m, ...cur]); setStart(s); })
      .catch((e) => setError(e.message))
      .finally(() => { busy.current = false; });
  };

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && loadMore(), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore]);

  if (error) return <div className="empty">Could not load this conversation: {error}</div>;
  if (!meta) return <div className="empty">Loading…</div>;

  return (
    <article className="conversation">
      <header className="conv-head">
        <h1>{meta.name || 'Untitled conversation'}</h1>
        <div className="conv-meta">
          {meta.kind === 'design_chat' && <span className="tag">Design chat</span>}
          <span>{meta.message_count} messages</span>
          <span>Started {fmtDate(meta.created_at, true)}</span>
          <span>Last activity {fmtDate(meta.updated_at, true)}</span>
          <a href={`#/search?c=${encodeURIComponent(uuid)}`}>Search in this conversation</a>
          {meta.summary && (
            <button className="link-btn" onClick={() => setShowSummary(!showSummary)}>
              {showSummary ? 'Hide summary' : 'Show summary'}
            </button>
          )}
        </div>
        {showSummary && meta.summary && <div className="summary"><Markdown text={meta.summary} /></div>}
      </header>

      {start > 0 && (
        <button className="load-btn" onClick={loadEarlier}>Load earlier messages ({start} before this point)</button>
      )}

      {msgs.map((m) => (
        <section key={m.idx} id={`msg-${m.idx}`} className={`msg ${m.sender === 'human' ? 'human' : 'assistant'} ${m.idx === target ? 'target' : ''}`}>
          <div className="msg-head">
            <span className="who">{m.sender === 'human' ? 'You' : m.sender === 'assistant' ? 'Claude' : m.sender || 'Unknown'}</span>
            <span className="when">{fmtDate(m.created_at, true)}</span>
            <span className="num">#{m.idx + 1}</span>
          </div>
          <div className="msg-body"><MessageBody m={m} terms={m.idx === target ? terms : []} /></div>
        </section>
      ))}

      <div ref={sentinel} />
      {end < total && <button className="load-btn" onClick={loadMore}>Load more ({total - end} remaining)</button>}
      {end >= total && total > 0 && <div className="end-mark">End of conversation</div>}
      {total === 0 && <div className="empty">This conversation has no messages in the export.</div>}
    </article>
  );
}
