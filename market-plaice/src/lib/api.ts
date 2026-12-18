// Data access for market:plaice.
// Remote mode talks to the Worker API (/api, D1). If the API is unreachable (static preview,
// offline) the app runs in local mode on browser storage with the same shapes, so every view works.

export type Kind = 'maker' | 'account' | 'notice';
export type TrackId = 'cells' | 'clients';

export interface Contact {
  id: string; name: string; role: string; org: string; org_id: string | null;
  email: string; phone: string; linkedin: string; notes: string; owner: string;
  created_at?: string; updated_at?: string;
}

export const STAGES = ['Identified', 'Researching', 'Contacted', 'In conversation', 'Proposal / pilot', 'Won', 'Parked'] as const;
export type Stage = (typeof STAGES)[number];

export interface PipelineItem {
  id: string; kind: Kind; ref_id: string; title: string; track: TrackId; stage: Stage;
  owner: string; next_step: string; next_date: string | null; value: number | null; notes: string;
  created_at?: string; updated_at?: string;
}

export interface Activity {
  id: string; pipeline_id: string | null; contact_id: string | null;
  type: 'email' | 'call' | 'meeting' | 'note' | 'linkedin'; subject: string; body: string; at: string; author: string;
}

export interface BusinessCase {
  id: string; pipeline_id: string; status: 'Draft' | 'Ready' | 'Shared' | 'Agreed';
  problem: string; why_now: string; solution: string; benefits: string;
  deal_value: number | null; currency: string; cost_to_serve: number | null; customer_savings: number | null; probability: number | null;
  decision_makers: string; risks: string; competitors: string; success_criteria: string; timeline: string;
  updated_at?: string;
}

export interface LiveNotice {
  id: string; feed: string; title: string; description: string; buyer: string; country: string; region: string; url: string;
  published_at: string; deadline: string | null; value: number | null; currency: string | null; cpv: string[];
  notice_type: string; score: number; track: TrackId; sector: string; tags: string[]; reasons: string[];
  status: 'new' | 'shortlisted' | 'dismissed'; first_seen: string;
}

export interface FeedStatus {
  runs: { feed: string; started_at: string; finished_at: string | null; fetched: number; kept: number; error: string | null }[];
  counts: { feed: string; n: number }[];
  samConfigured: boolean;
}

type Table = 'contacts' | 'pipeline' | 'activities' | 'business_cases';
type Row = { id: string } & Record<string, unknown>;

export interface NoticeQuery {
  track?: string; region?: string; sector?: string; q?: string; min?: number; open?: boolean; status?: string; sort?: string; limit?: number;
}

const TOKEN_KEY = 'mp.token';
const LOCAL_KEY = (t: string) => `mp.local.${t}`;

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeSet(key: string, value: string | null) {
  try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

export type Mode = 'remote' | 'local' | 'locked';

export class Api {
  mode: Mode = 'local';
  token: string | null = safeGet(TOKEN_KEY);
  error: string | null = null;

  /** Works out whether the backend is reachable and the token accepted. */
  async connect(): Promise<Mode> {
    try {
      const h = await fetch('api/health', { headers: { Accept: 'application/json' } });
      if (!h.ok || !(h.headers.get('Content-Type') ?? '').includes('json')) throw new Error('no api');
      const me = await this.req('GET', 'me');
      this.mode = me ? 'remote' : 'locked';
    } catch (e) {
      this.mode = (e as Error).message === 'locked' ? 'locked' : 'local';
    }
    return this.mode;
  }

  setToken(t: string | null) {
    this.token = t;
    safeSet(TOKEN_KEY, t);
  }

  private async req<T = unknown>(method: string, path: string, data?: unknown): Promise<T> {
    const res = await fetch(`api/${path}`, {
      method,
      headers: { Accept: 'application/json', ...(data ? { 'Content-Type': 'application/json' } : {}), ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (res.status === 401 || res.status === 503) throw new Error('locked');
    const out = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(out.error ?? `Request failed (${res.status})`);
    return out;
  }

  // ---- local storage tables

  private load(t: string): Row[] {
    try { return JSON.parse(safeGet(LOCAL_KEY(t)) ?? '[]') as Row[]; } catch { return []; }
  }
  private save(t: string, rows: Row[]) {
    safeSet(LOCAL_KEY(t), JSON.stringify(rows));
  }

  async list<T>(t: Table): Promise<T[]> {
    if (this.mode === 'remote') return this.req<T[]>('GET', `${t}?limit=2000`);
    return this.load(t) as unknown as T[];
  }

  async create<T>(t: Table, data: Partial<T>): Promise<T> {
    if (this.mode === 'remote') return this.req<T>('POST', t, data);
    const rows = this.load(t);
    const d = data as Record<string, unknown>;
    if (t === 'pipeline') {
      const hit = rows.find((r) => r.kind === d.kind && r.ref_id === d.ref_id);
      if (hit) return hit as unknown as T;
    }
    if (t === 'business_cases') {
      const hit = rows.find((r) => r.pipeline_id === d.pipeline_id);
      if (hit) return hit as unknown as T;
    }
    const row = { stage: 'Identified', status: 'Draft', currency: 'GBP', ...d, id: uid(), created_at: now(), updated_at: now(), ...(t === 'activities' ? { at: d.at ?? new Date().toISOString() } : {}) } as Row;
    this.save(t, [row, ...rows]);
    return row as unknown as T;
  }

  async update<T>(t: Table, id: string, data: Partial<T>): Promise<T> {
    if (this.mode === 'remote') return this.req<T>('PATCH', `${t}/${id}`, data);
    const rows = this.load(t);
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) throw new Error('Not found');
    rows[i] = { ...rows[i], ...(data as Record<string, unknown>), updated_at: now() };
    this.save(t, rows);
    return rows[i] as unknown as T;
  }

  async remove(t: Table, id: string): Promise<void> {
    if (this.mode === 'remote') {
      await this.req('DELETE', `${t}/${id}`);
      return;
    }
    let rows = this.load(t).filter((r) => r.id !== id);
    this.save(t, rows);
    if (t === 'pipeline') {
      for (const child of ['activities', 'business_cases']) {
        rows = this.load(child).filter((r) => r.pipeline_id !== id);
        this.save(child, rows);
      }
    }
  }

  // ---- notices

  async notices(q: NoticeQuery): Promise<{ total: number; notices: LiveNotice[] }> {
    if (this.mode !== 'remote') {
      const manual = this.load('notices') as unknown as LiveNotice[];
      const f = manual.filter((n) => (!q.track || n.track === q.track) && (!q.region || n.region === q.region) && (!q.q || `${n.title} ${n.buyer}`.toLowerCase().includes(q.q.toLowerCase())));
      return { total: f.length, notices: f };
    }
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '' && v !== false) p.set(k, v === true ? '1' : String(v));
    return this.req('GET', `notices?${p}`);
  }

  async notice(id: string): Promise<LiveNotice | null> {
    if (this.mode !== 'remote') return (this.load('notices') as unknown as LiveNotice[]).find((n) => n.id === id) ?? null;
    try { return await this.req<LiveNotice>('GET', `notices/${encodeURIComponent(id)}`); } catch { return null; }
  }

  async addNotice(n: Partial<LiveNotice>): Promise<LiveNotice> {
    if (this.mode === 'remote') return this.req('POST', 'notices', n);
    const row = { feed: 'manual', score: 100, status: 'new', tags: ['added by team'], reasons: ['Added by the team'], cpv: [], published_at: now().slice(0, 10), first_seen: now(), description: '', buyer: '', country: '', url: '', deadline: null, value: null, currency: null, notice_type: '', sector: 'Other', region: 'Global', track: 'clients', ...n, id: `manual:${uid()}` } as unknown as Row;
    this.save('notices', [row, ...this.load('notices')]);
    return row as unknown as LiveNotice;
  }

  async setNoticeStatus(id: string, status: LiveNotice['status']) {
    if (this.mode === 'remote') return this.req('PATCH', `notices/${encodeURIComponent(id)}`, { status });
    const rows = this.load('notices').map((r) => (r.id === id ? { ...r, status } : r));
    this.save('notices', rows);
  }

  async feeds(): Promise<FeedStatus | null> {
    if (this.mode !== 'remote') return null;
    return this.req('GET', 'feeds');
  }

  async runFeeds(days?: number) {
    return this.req<unknown>('POST', `feeds/run${days ? `?days=${days}` : ''}`);
  }

  async contactsCsv(): Promise<string> {
    if (this.mode === 'remote') {
      const res = await fetch('api/export/contacts.csv', { headers: this.token ? { Authorization: `Bearer ${this.token}` } : {} });
      return res.text();
    }
    const rows = this.load('contacts') as unknown as Contact[];
    const cell = (v: unknown) => {
      let s = v == null ? '' : String(v);
      if (/^[=+\-@]/.test(s)) s = `'${s}`;
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const cols = ['name', 'role', 'org', 'email', 'phone', 'linkedin', 'notes', 'owner', 'updated_at'] as const;
    return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
  }
}

export const api = new Api();
