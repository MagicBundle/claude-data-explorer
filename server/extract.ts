// Turns one exported message into searchable rows. Nothing here is authoritative:
// the viewer renders from the raw message, these rows only feed search and statistics.

export interface BlockRow {
  kind: string;
  tool_name: string | null;
  text: string;
}

type Json = unknown;
const isObj = (v: Json): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: Json): string => (typeof v === 'string' ? v : '');

/** Collects every string leaf, so tool inputs and results are searchable without JSON escaping noise. */
function strings(v: Json, out: string[], depth = 0): string[] {
  if (depth > 12) return out;
  if (typeof v === 'string') {
    if (v) out.push(v);
  } else if (Array.isArray(v)) {
    for (const x of v) strings(x, out, depth + 1);
  } else if (isObj(v)) {
    for (const x of Object.values(v)) strings(x, out, depth + 1);
  }
  return out;
}

function resultText(content: Json): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const out: string[] = [];
  for (const item of content) {
    if (!isObj(item)) continue;
    for (const key of ['title', 'url', 'text', 'name', 'file_path']) {
      const s = str(item[key]);
      if (s) out.push(s);
    }
  }
  return out.join('\n');
}

export function extractBlocks(msg: Record<string, Json>): BlockRow[] {
  const rows: BlockRow[] = [];
  const content = Array.isArray(msg.content) ? msg.content : [];

  for (const b of content) {
    if (!isObj(b)) continue;
    const type = str(b.type) || 'unknown';
    const name = str(b.name) || null;
    switch (type) {
      case 'text':
        rows.push({ kind: 'text', tool_name: null, text: str(b.text) });
        break;
      case 'thinking':
        rows.push({ kind: 'thinking', tool_name: null, text: str(b.thinking) });
        break;
      case 'tool_use':
        rows.push({
          kind: 'tool_use',
          tool_name: name,
          text: [name ?? '', str(b.message), ...strings(b.input, [])].filter(Boolean).join('\n'),
        });
        break;
      case 'tool_result':
        rows.push({ kind: 'tool_result', tool_name: name, text: resultText(b.content) });
        break;
      case 'injected_prompt_block':
        rows.push({ kind: type, tool_name: null, text: str(b.prompt) });
        break;
      default:
        // Unknown or non-textual block: keep a row so it is counted, index whatever title it has.
        rows.push({ kind: type, tool_name: name, text: str(b.title) });
    }
  }

  // Older messages carry only the flat "text" field.
  if (!rows.some((r) => r.kind === 'text' && r.text) && str(msg.text)) {
    rows.push({ kind: 'text', tool_name: null, text: str(msg.text) });
  }

  if (Array.isArray(msg.attachments)) {
    for (const a of msg.attachments) {
      if (!isObj(a)) continue;
      rows.push({
        kind: 'attachment',
        tool_name: null,
        text: [str(a.file_name), str(a.extracted_content)].filter(Boolean).join('\n'),
      });
    }
  }
  if (Array.isArray(msg.files)) {
    for (const f of msg.files) {
      if (isObj(f) && str(f.file_name)) rows.push({ kind: 'file', tool_name: null, text: str(f.file_name) });
    }
  }
  return rows;
}

export function countWords(text: string): number {
  const m = text.match(/\S+/g);
  return m ? m.length : 0;
}
