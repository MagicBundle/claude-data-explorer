import { memo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Block, Message } from './api';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Only http(s) and mailto links are ever made clickable; everything else renders as plain text. */
function safeHref(url: string): string | undefined {
  return /^(https?:|mailto:)/i.test(url.trim()) ? url : undefined;
}

function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  const safe = safeHref(href);
  return safe ? <a href={safe} target="_blank" rel="noreferrer noopener">{children}</a> : <span>{children}</span>;
}

// react-markdown never renders raw HTML from the source, so conversation text cannot inject markup.
// Images are replaced by a link: the viewer must not fetch anything from the network on its own.
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => <ExtLink href={href ?? ''}>{children}</ExtLink>,
          img: ({ src, alt }) => <ExtLink href={typeof src === 'string' ? src : ''}>[image: {alt || 'link'}]</ExtLink>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});

const PREVIEW_CHARS = 6000;

function Pre({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const long = text.length > PREVIEW_CHARS;
  return (
    <>
      <pre className="pre">{all || !long ? text : text.slice(0, PREVIEW_CHARS) + '…'}</pre>
      {long && !all && (
        <button className="link-btn" onClick={() => setAll(true)}>
          Show all {text.length.toLocaleString()} characters
        </button>
      )}
    </>
  );
}

/** A collapsed section whose body is only rendered once opened: keeps long conversations light. */
function Fold({ label, detail, tone, open: initial, children }: {
  label: string; detail?: string; tone?: string; open?: boolean; children: () => ReactNode;
}) {
  const [open, setOpen] = useState(!!initial);
  return (
    <div className={`fold ${tone ?? ''} ${open ? 'open' : ''}`}>
      <button className="fold-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="chev">{open ? '▾' : '▸'}</span>
        <span className="fold-label">{label}</span>
        {detail && <span className="fold-detail">{detail}</span>}
      </button>
      {open && <div className="fold-body">{children()}</div>}
    </div>
  );
}

function Value({ value }: { value: unknown }) {
  if (typeof value === 'string') return <Pre text={value} />;
  return <Pre text={JSON.stringify(value, null, 2) ?? ''} />;
}

function toolHint(b: Block): string {
  const msg = str(b.message);
  if (msg) return msg;
  const input = isObj(b.input) ? b.input : {};
  for (const k of ['description', 'title', 'query', 'command', 'path', 'file_path', 'url', 'prompt']) {
    const v = str(input[k]);
    if (v) return v.split('\n')[0].slice(0, 140);
  }
  return '';
}

function ToolUse({ b, open }: { b: Block; open: boolean }) {
  const input = isObj(b.input) ? b.input : {};
  const integration = str(b.integration_name);
  return (
    <Fold label={`Tool: ${str(b.name) || 'unknown'}`} detail={toolHint(b) || integration} tone="tool" open={open}>
      {() => (
        <>
          {Object.keys(input).length === 0 && <div className="muted">No input.</div>}
          {Object.entries(input).map(([k, v]) => (
            <div className="kv" key={k}>
              <div className="kv-key">{k}</div>
              <Value value={v} />
            </div>
          ))}
        </>
      )}
    </Fold>
  );
}

function ResultItem({ item }: { item: unknown }) {
  if (typeof item === 'string') return <Pre text={item} />;
  if (!isObj(item)) return null;
  const type = str(item.type);
  const text = str(item.text);
  if (type === 'text') return <Pre text={text} />;
  if (type === 'knowledge' || str(item.url)) {
    return (
      <div className="source">
        <ExtLink href={str(item.url)}>{str(item.title) || str(item.url)}</ExtLink>
        <div className="source-url">{str(item.url)}</div>
        {text && <Fold label="Extracted page text" detail={`${text.length.toLocaleString()} characters`}>{() => <Pre text={text} />}</Fold>}
      </div>
    );
  }
  if (type === 'image') return <div className="muted">[image: not included in the export]</div>;
  return <Pre text={JSON.stringify(item, null, 2)} />;
}

function ToolResult({ b, open }: { b: Block; open: boolean }) {
  const items = Array.isArray(b.content) ? b.content : b.content ? [b.content] : [];
  const error = b.is_error === true;
  const detail = error ? 'error' : items.length > 1 ? `${items.length} items` : '';
  return (
    <Fold label={`Result: ${str(b.name) || 'tool'}`} detail={detail} tone={error ? 'tool error' : 'tool'} open={open}>
      {() => (
        <>
          {items.length === 0 && <div className="muted">Empty result.</div>}
          {items.map((it, i) => <ResultItem item={it} key={i} />)}
        </>
      )}
    </Fold>
  );
}

function Citations({ b }: { b: Block }) {
  const list = Array.isArray(b.citations) ? b.citations : [];
  const urls = [...new Set(list.map((c) => (isObj(c) && isObj(c.details) ? str(c.details.url) : '')).filter(Boolean))];
  if (urls.length === 0) return null;
  return (
    <Fold label="Sources cited" detail={`${urls.length}`}>
      {() => <ul className="plain">{urls.map((u) => <li key={u}><ExtLink href={u}>{u}</ExtLink></li>)}</ul>}
    </Fold>
  );
}

/** True when this block mentions one of the search terms, so the viewer can open it for the reader. */
function mentions(b: unknown, terms: string[]): boolean {
  if (terms.length === 0) return false;
  const hay = JSON.stringify(b).toLowerCase();
  return terms.some((t) => hay.includes(t));
}

function BlockView({ b, terms }: { b: Block; terms: string[] }) {
  const open = mentions(b, terms);
  switch (b.type) {
    case 'text':
      return str(b.text) ? (<><Markdown text={str(b.text)} /><Citations b={b} /></>) : null;
    case 'thinking': {
      const sums = Array.isArray(b.summaries) ? b.summaries : [];
      const last = sums.length && isObj(sums[sums.length - 1]) ? str((sums[sums.length - 1] as Record<string, unknown>).summary) : '';
      return (
        <Fold label="Thinking" detail={last} tone="thinking" open={open}>
          {() => <div className="thinking-text">{str(b.thinking) || 'No thinking text in the export.'}</div>}
        </Fold>
      );
    }
    case 'tool_use':
      return <ToolUse b={b} open={open} />;
    case 'tool_result':
      return <ToolResult b={b} open={open} />;
    case 'injected_prompt_block':
      return <Fold label="Injected prompt" detail={str(b.injection_source)} open={open}>{() => <Pre text={str(b.prompt)} />}</Fold>;
    case 'image':
      return <div className="chip">Image (not included in the export)</div>;
    case 'token_budget':
      return null;
    default:
      return (
        <Fold label={`Block: ${b.type ?? 'unknown'}`} detail={str(b.title)} open={open}>
          {() => <Pre text={JSON.stringify(b, null, 2)} />}
        </Fold>
      );
  }
}

export const MessageBody = memo(function MessageBody({ m, terms }: { m: Message; terms: string[] }) {
  const content = Array.isArray(m.content) ? m.content : [];
  const hasText = content.some((b) => b?.type === 'text' && str(b.text));
  return (
    <>
      {content.map((b, i) => (isObj(b) ? <BlockView b={b} terms={terms} key={i} /> : null))}
      {!hasText && str(m.text) && <Markdown text={str(m.text)} />}
      {(m.attachments ?? []).map((a, i) => (
        <Fold key={`a${i}`} label={`Attachment: ${a.file_name || 'unnamed'}`} open={mentions(a, terms)}
          detail={a.extracted_content ? `${a.extracted_content.length.toLocaleString()} characters` : ''}>
          {() => <Pre text={a.extracted_content ?? ''} />}
        </Fold>
      ))}
      {(m.files ?? []).length > 0 && (
        <div className="chips">
          {(m.files ?? []).map((f, i) => <span className="chip" key={i}>File: {f.file_name || 'unnamed'}</span>)}
        </div>
      )}
    </>
  );
});
