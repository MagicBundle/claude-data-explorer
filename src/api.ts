export interface ConversationRow {
  uuid: string;
  name: string;
  summary?: string;
  created_at: string | null;
  updated_at: string | null;
  message_count: number;
  kind?: string;
}

export interface Block {
  type?: string;
  [key: string]: unknown;
}

export interface Message {
  idx: number;
  uuid?: string;
  sender?: string;
  created_at?: string;
  text?: string;
  content?: Block[];
  attachments?: { file_name?: string; file_size?: number; file_type?: string; extracted_content?: string }[];
  files?: { file_name?: string }[];
}

export interface Hit {
  id: number;
  kind: string;
  tool_name: string | null;
  conversation_uuid: string;
  conversation_name: string;
  message_idx: number;
  sender: string | null;
  created_at: string | null;
  snippet: string;
}

export interface DocHit {
  id: number;
  kind: string;
  owner: string;
  title: string;
  updated_at: string | null;
  project_name: string | null;
  snippet: string;
}

export interface SearchResult {
  total: number;
  hits: Hit[];
  titles: ConversationRow[];
  documents: DocHit[];
}

export interface LibraryData {
  projects: { uuid: string; name: string; description: string; created_at: string | null; updated_at: string | null; doc_count: number }[];
  memory: { id: number; kind: string; title: string; updated_at: string | null; chars: number }[];
}

export interface ProjectFull {
  uuid: string;
  name: string;
  description: string;
  created_at: string | null;
  updated_at: string | null;
  docs: { id: number; kind: string; title: string; created_at: string | null; chars: number }[];
}

export interface DocumentFull {
  id: number;
  kind: string;
  owner: string;
  title: string;
  content: string;
  created_at: string | null;
  updated_at: string | null;
  project_name: string | null;
}

export interface ArtifactRow {
  id: string;
  kind: string;
  title: string;
  description: string;
  visibility: string | null;
  updated_at: string | null;
  version_count: number;
}

export interface ArtifactFull extends Omit<ArtifactRow, 'version_count'> {
  active_version: string | null;
  versions: { id: string; title?: string; description?: string; created_at?: string }[];
  files: { id: number; version_id: string; path: string; chars: number }[];
}

export interface ImportResult {
  total: number;
  added: number;
  updated: number;
  unchanged: number;
  skipped: number;
  projects: number;
  documents: number;
  memoryFiles: number;
  designChats: number;
  artifacts: number;
  ignored: number;
  errors: { index: number; reason: string }[];
}

export interface Stats {
  totals: { conversations: number; messages: number; first_message: string | null; last_message: string | null; projects: number; project_documents: number; memory_files: number; design_chats: number; artifacts: number };
  text: { sender: string | null; words: number; chars: number; messages: number }[];
  kinds: { kind: string; n: number; words: number }[];
  tools: { name: string; n: number }[];
  months: { month: string; messages: number; conversations: number }[];
  longest: ConversationRow[];
  imports: { id: number; imported_at: string; source_name: string; added: number; updated: number; unchanged: number; skipped: number; extra: string }[];
  dbFile: string;
}

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const body = await r.json();
  if (!r.ok) throw new Error(body?.error ?? `Request failed (${r.status})`);
  return body as T;
}

export const api = {
  conversations: () => get<ConversationRow[]>('/api/conversations'),
  conversation: (uuid: string) => get<ConversationRow>(`/api/conversations/${encodeURIComponent(uuid)}`),
  messages: (uuid: string, offset: number, limit: number) =>
    get<Message[]>(`/api/conversations/${encodeURIComponent(uuid)}/messages?offset=${offset}&limit=${limit}`),
  search: (params: URLSearchParams) => get<SearchResult>(`/api/search?${params}`),
  stats: () => get<Stats>('/api/stats'),
  library: () => get<LibraryData>('/api/library'),
  project: (uuid: string) => get<ProjectFull>(`/api/projects/${encodeURIComponent(uuid)}`),
  document: (id: number) => get<DocumentFull>(`/api/documents/${id}`),
  artifacts: () => get<ArtifactRow[]>('/api/artifacts'),
  artifact: (id: string) => get<ArtifactFull>(`/api/artifacts/${encodeURIComponent(id)}`),
  artifactFile: (id: number) => get<{ id: number; path: string; content: string }>(`/api/artifact-files/${id}`),
  async importFile(file: File): Promise<ImportResult> {
    const r = await fetch('/api/import', {
      method: 'POST',
      headers: { 'x-explorer-import': '1', 'x-file-name': encodeURIComponent(file.name), 'content-type': 'application/octet-stream' },
      body: file,
    });
    const body = await r.json();
    if (!r.ok) throw new Error(body?.error ?? 'Import failed');
    return body as ImportResult;
  },
};

export function fmtDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, withTime
    ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { year: 'numeric', month: 'short', day: 'numeric' });
}

export const fmtNum = (n: number | null | undefined) => (n ?? 0).toLocaleString();
