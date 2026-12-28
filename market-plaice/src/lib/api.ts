// Data access for market:plaice.
// Remote mode talks to the Worker API (/api, D1). If the API is unreachable (static preview,
// offline) the app runs in local mode on browser storage with the same shapes, so every view works.
import { seedRecords, type OrgRecord } from '../../shared/orgs';
import type { SignalKind } from '../../shared/signals';

export type { OrgRecord };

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

export interface SignalRow {
  id: string; source: string; kind: SignalKind; title: string; summary: string; url: string; published_at: string | null;
  org_hint: string; value: number | null; currency: string | null; score: number; tags: string[];
  status: 'new' | 'useful' | 'dismissed'; first_seen: string; org_ids: string[];
}

export interface SignalQuery {
  org?: string; kind?: string; status?: string; matched?: '1' | '0'; q?: string; days?: number; min?: number; sort?: 'score' | 'new'; limit?: number; offset?: number;
}

export interface Suggestion { name: string; awards: number; total: number; latest: string | null; best: number; top_title: string; top_id: string }

export interface ExternalRef {
  id: string; entity: 'org' | 'contact' | 'pipeline'; entity_id: string; system: string; external_id: string; url: string; synced_at: string | null;
}

export interface IntegrationStatus {
  webhook: { configured: boolean; signed: boolean; pending: number; failed: number; lastDelivered: string | null; lastError: string | null };
  events: { latestId: number };
  externalRefs: { system: string; entity: string; n: number }[];
  digest?: { chat: boolean; email: boolean; recipients: number };
}

export type { Digest } from '../../shared/digest';
export type DigestDelivery = Record<string, string>;
export interface DigestSummary { id: string; period_start: string; period_end: string; created_at: string; headline: string; delivery: DigestDelivery }

type Table = 'contacts' | 'pipeline' | 'activities' | 'business_cases' | 'external_refs';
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

  /** Name sent with changes so the backend can attribute them (set from Settings). */
  author = '';

  private async req<T = unknown>(method: string, path: string, data?: unknown): Promise<T> {
    const res = await fetch(`api/${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(data ? { 'Content-Type': 'application/json' } : {}),
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        ...(this.author ? { 'X-Author': encodeURIComponent(this.author).slice(0, 100) } : {}),
      },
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

  // ---- organisations

  async orgs(): Promise<OrgRecord[]> {
    if (this.mode === 'remote') return this.req('GET', 'orgs');
    let rows = this.load('orgs') as unknown as OrgRecord[];
    if (!rows.length) {
      rows = seedRecords();
      this.save('orgs', rows as unknown as Row[]);
    }
    return rows;
  }

  async createOrg(o: Partial<OrgRecord>): Promise<OrgRecord> {
    if (this.mode === 'remote') return this.req('POST', 'orgs', o);
    const rows = await this.orgs();
    const base = (o.name ?? 'org').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'org';
    let id = base;
    for (let i = 2; rows.some((r) => r.id === id); i++) id = `${base}-${i}`;
    const row = { aliases: [], region: 'Europe', hq: '', website: '', sector: o.kind === 'maker' ? 'Cell manufacturing' : 'Automotive', priority: null, owner: '', status: 'Target', summary: '', angle: '', notes: '', data: {}, ...o, id, source: 'team', created_at: now(), updated_at: now() } as OrgRecord;
    this.save('orgs', [...rows, row] as unknown as Row[]);
    return row;
  }

  async updateOrg(id: string, o: Partial<OrgRecord>): Promise<OrgRecord> {
    if (this.mode === 'remote') return this.req('PATCH', `orgs/${encodeURIComponent(id)}`, o);
    const rows = await this.orgs();
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) throw new Error('Not found');
    rows[i] = { ...rows[i], ...o, data: { ...rows[i].data, ...(o.data ?? {}) }, updated_at: now() };
    this.save('orgs', rows as unknown as Row[]);
    return rows[i];
  }

  async deleteOrg(id: string): Promise<{ archived: boolean }> {
    if (this.mode === 'remote') return this.req('DELETE', `orgs/${encodeURIComponent(id)}`);
    const rows = await this.orgs();
    const o = rows.find((r) => r.id === id);
    if (o?.source === 'seed') {
      await this.updateOrg(id, { status: 'Archived' });
      return { archived: true };
    }
    this.save('orgs', rows.filter((r) => r.id !== id) as unknown as Row[]);
    return { archived: false };
  }

  // ---- signals (feeds need the backend; signals the team adds work locally too)

  async signals(q: SignalQuery): Promise<{ total: number; signals: SignalRow[] }> {
    if (this.mode === 'remote') {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v));
      return this.req('GET', `signals?${p}`);
    }
    const rows = (this.load('signals') as unknown as SignalRow[]).filter(
      (s) => (!q.org || s.org_ids.includes(q.org)) && (!q.kind || s.kind === q.kind) && (q.status ? s.status === q.status : s.status !== 'dismissed') && (!q.q || s.title.toLowerCase().includes(q.q.toLowerCase())),
    );
    return { total: rows.length, signals: rows };
  }

  async addSignal(s: Partial<SignalRow>): Promise<SignalRow> {
    if (this.mode === 'remote') return this.req('POST', 'signals', s);
    const row = { source: 'team', kind: 'note', summary: '', url: '', org_hint: '', value: null, currency: null, score: 70, tags: ['added by team'], status: 'useful', org_ids: [], published_at: now().slice(0, 10), first_seen: now(), ...s, id: `team:${uid()}` } as SignalRow;
    this.save('signals', [row, ...this.load('signals')] as Row[]);
    return row;
  }

  async patchSignal(id: string, patch: { status?: SignalRow['status']; org_ids?: string[] }): Promise<SignalRow> {
    if (this.mode === 'remote') return this.req('PATCH', `signals/${encodeURIComponent(id)}`, patch);
    const rows = this.load('signals') as unknown as SignalRow[];
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) throw new Error('Not found');
    rows[i] = { ...rows[i], ...patch };
    this.save('signals', rows as unknown as Row[]);
    return rows[i];
  }

  async deleteSignal(id: string) {
    if (this.mode === 'remote') return this.req('DELETE', `signals/${encodeURIComponent(id)}`);
    this.save('signals', this.load('signals').filter((r) => r.id !== id));
  }

  async suggestions(): Promise<Suggestion[]> {
    return this.mode === 'remote' ? this.req('GET', 'signals/suggestions') : [];
  }

  async integrations(): Promise<IntegrationStatus | null> {
    return this.mode === 'remote' ? this.req('GET', 'integrations') : null;
  }

  async digests(): Promise<DigestSummary[]> {
    return this.mode === 'remote' ? this.req('GET', 'digests') : [];
  }

  async digest(id: string): Promise<import('../../shared/digest').Digest & { created_at?: string; delivery?: DigestDelivery }> {
    return this.req('GET', id === 'preview' ? 'digests/preview' : `digests/${encodeURIComponent(id)}`);
  }

  async runDigest(send: boolean): Promise<{ id: string; delivery: DigestDelivery; headline: string }> {
    return this.req('POST', 'digests', { send });
  }

  /** The email rendering, e.g. to copy into a mail client. */
  async digestEmail(id: string): Promise<string> {
    const res = await fetch(`api/digests/${encodeURIComponent(id)}/email`, { headers: this.token ? { Authorization: `Bearer ${this.token}` } : {} });
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    return res.text();
  }

  async externalRefs(entity: ExternalRef['entity'], entityId: string): Promise<ExternalRef[]> {
    if (this.mode === 'remote') return this.req('GET', `external_refs?entity=${entity}&entity_id=${encodeURIComponent(entityId)}`);
    return (this.load('external_refs') as unknown as ExternalRef[]).filter((r) => r.entity === entity && r.entity_id === entityId);
  }

  async runFeed(feed: string) {
    return this.req<unknown>('POST', `feeds/run?feed=${encodeURIComponent(feed)}`);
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
