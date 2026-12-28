// Organisations: editable records seeded once from the curated lists, with signal activity
// ("why now") computed from linked signals, and an inbound sync endpoint for CRMs.
import { ATS_LIST, ORG_STATUSES, REGIONS, type JobBoard } from '../shared/data/types';
import { normaliseCompany, orgMatcher, seedRecords, SEED_VERSION, type OrgRecord } from '../shared/orgs';
import { momentum, type SignalKind } from '../shared/signals';
import { eventStmt, recordEvent } from './events';
import { HttpError, parseJson, str, strList, uid } from './http';

// Databases already checked in this isolate, so the seed check costs one query per isolate, not per request.
const seeded = new WeakSet<D1Database>();

/** Adds curated organisations that are not in the database yet. Never overwrites edits. */
export async function ensureSeeded(db: D1Database) {
  if (seeded.has(db)) return;
  const row = await db.prepare(`SELECT value FROM meta WHERE key = 'seed_version'`).first<{ value: string }>();
  if (Number(row?.value ?? 0) < SEED_VERSION) {
    const stmt = db.prepare(
      `INSERT INTO orgs (id, kind, name, aliases, region, hq, website, sector, priority, owner, status, summary, angle, notes, data, source)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING`,
    );
    const rows = seedRecords().map((r) =>
      stmt.bind(r.id, r.kind, r.name, JSON.stringify(r.aliases), r.region, r.hq, r.website, r.sector, r.priority, r.owner, r.status, r.summary, r.angle, r.notes, JSON.stringify(r.data), 'seed'),
    );
    for (let i = 0; i < rows.length; i += 50) await db.batch(rows.slice(i, i + 50));
    await db.prepare(`INSERT INTO meta (key, value) VALUES ('seed_version', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(String(SEED_VERSION)).run();
  }
  seeded.add(db);
}

export function decodeOrg(r: Record<string, unknown>): OrgRecord {
  return { ...(r as unknown as OrgRecord), aliases: parseJson<string[]>(r.aliases, []), data: parseJson<Record<string, unknown>>(r.data, {}) };
}

export async function getOrg(db: D1Database, id: string): Promise<OrgRecord | null> {
  const r = await db.prepare('SELECT * FROM orgs WHERE id = ?').bind(id).first();
  return r ? decodeOrg(r as Record<string, unknown>) : null;
}

export async function activeOrgs(db: D1Database): Promise<OrgRecord[]> {
  const { results } = await db.prepare(`SELECT * FROM orgs WHERE status != 'Archived'`).all();
  return (results as Record<string, unknown>[]).map(decodeOrg);
}

/** All organisations with signal counts and momentum over the last 90 days. */
export async function listOrgs(db: D1Database, url: URL) {
  const kind = url.searchParams.get('kind');
  const { results } = await db.prepare(`SELECT * FROM orgs ${kind ? 'WHERE kind = ?' : ''} ORDER BY name`).bind(...(kind ? [kind] : [])).all();
  const sig = await db
    .prepare(
      `SELECT so.org_id, s.kind, s.score, s.published_at FROM signal_orgs so JOIN signals s ON s.id = so.signal_id
       WHERE s.status != 'dismissed' AND COALESCE(s.published_at, s.first_seen) >= date('now', '-90 day')`,
    )
    .all();
  const byOrg = new Map<string, { kind: SignalKind; score: number; published_at: string | null }[]>();
  for (const r of sig.results as { org_id: string; kind: SignalKind; score: number; published_at: string | null }[]) {
    if (!byOrg.has(r.org_id)) byOrg.set(r.org_id, []);
    byOrg.get(r.org_id)!.push(r);
  }
  return (results as Record<string, unknown>[]).map((r) => {
    const o = decodeOrg(r);
    const s = byOrg.get(o.id) ?? [];
    o.signals_90d = s.length;
    o.last_signal_at = s.reduce<string | null>((m, x) => (x.published_at && (!m || x.published_at > m) ? x.published_at : m), null);
    o.momentum = momentum(s);
    return o;
  });
}

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'org';

function jobBoard(v: unknown): JobBoard | null {
  const j = v as Partial<JobBoard> | null;
  if (!j || !ATS_LIST.includes(j.ats as JobBoard['ats'])) return null;
  const board = str(j.board, 80);
  return /^[A-Za-z0-9_.-]+$/.test(board) ? { ats: j.ats as JobBoard['ats'], board } : null;
}

/** Validates and normalises org fields from user input. Only keys present in `input` are returned. */
function coerce(input: Record<string, unknown>, partial: boolean): Partial<OrgRecord> {
  const out: Partial<OrgRecord> = {};
  const has = (k: string) => k in input;
  if (!partial || has('kind')) {
    if (input.kind !== 'maker' && input.kind !== 'account') throw new HttpError(400, 'kind must be maker or account');
    out.kind = input.kind;
  }
  if (!partial || has('name')) {
    out.name = str(input.name, 200);
    if (!out.name) throw new HttpError(400, 'name is required');
  }
  if (has('aliases')) out.aliases = strList(input.aliases, 20, 100);
  if (has('region') || !partial) out.region = (REGIONS as string[]).includes(input.region as string) ? (input.region as OrgRecord['region']) : 'Europe';
  for (const k of ['hq', 'website', 'owner'] as const) if (has(k)) out[k] = str(input[k], k === 'website' ? 400 : 200);
  if (has('sector')) out.sector = str(input.sector, 60) as OrgRecord['sector'];
  for (const k of ['summary', 'angle', 'notes'] as const) if (has(k)) out[k] = str(input[k], 8000);
  if (has('priority')) out.priority = ['A', 'B', 'C'].includes(input.priority as string) ? (input.priority as OrgRecord['priority']) : null;
  if (has('status')) out.status = (ORG_STATUSES as string[]).includes(input.status as string) ? (input.status as OrgRecord['status']) : 'Target';
  if (has('data')) {
    const d = input.data && typeof input.data === 'object' && !Array.isArray(input.data) ? { ...(input.data as Record<string, unknown>) } : {};
    if ('jobs' in d) d.jobs = jobBoard(d.jobs);
    if (JSON.stringify(d).length > 60000) throw new HttpError(400, 'Organisation detail is too large');
    out.data = d;
  }
  return out;
}

export async function createOrg(db: D1Database, input: Record<string, unknown>): Promise<OrgRecord> {
  const o = coerce(input, false);
  let id = str(input.id, 60) ? slug(str(input.id, 60)) : slug(o.name!);
  for (let i = 2; await db.prepare('SELECT 1 FROM orgs WHERE id = ?').bind(id).first(); i++) id = `${slug(o.name!)}-${i}`;
  const row: OrgRecord = {
    id, kind: o.kind!, name: o.name!, aliases: o.aliases ?? [], region: o.region ?? 'Europe', hq: o.hq ?? '', website: o.website ?? '',
    sector: o.sector ?? (o.kind === 'maker' ? 'Cell manufacturing' : 'Automotive'), priority: o.priority ?? null, owner: o.owner ?? '',
    status: o.status ?? 'Target', summary: o.summary ?? '', angle: o.angle ?? '', notes: o.notes ?? '', data: o.data ?? {}, source: 'team',
  };
  await db.batch([
    db.prepare(
      `INSERT INTO orgs (id, kind, name, aliases, region, hq, website, sector, priority, owner, status, summary, angle, notes, data, source)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'team')`,
    ).bind(row.id, row.kind, row.name, JSON.stringify(row.aliases), row.region, row.hq, row.website, row.sector, row.priority, row.owner, row.status, row.summary, row.angle, row.notes, JSON.stringify(row.data)),
    eventStmt(db, 'org.created', 'org', row.id, row),
  ]);
  await relinkOrg(db, row);
  return (await getOrg(db, id))!;
}

const COLS = ['kind', 'name', 'aliases', 'region', 'hq', 'website', 'sector', 'priority', 'owner', 'status', 'summary', 'angle', 'notes', 'data'] as const;

export async function updateOrg(db: D1Database, id: string, input: Record<string, unknown>): Promise<OrgRecord> {
  const before = await getOrg(db, id);
  if (!before) throw new HttpError(404, 'Not found');
  const o = coerce(input, true);
  // `data` is merged so a partial edit (say, the job board) keeps the rest.
  if (o.data) o.data = { ...before.data, ...o.data };
  const keys = COLS.filter((k) => k in o);
  if (!keys.length) throw new HttpError(400, 'Nothing to update');
  const vals = keys.map((k) => (k === 'aliases' || k === 'data' ? JSON.stringify(o[k]) : o[k]));
  const changed = Object.fromEntries(keys.map((k) => [k, o[k]]));
  await db.batch([
    db.prepare(`UPDATE orgs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`).bind(...vals, id),
    eventStmt(db, o.status === 'Archived' && before.status !== 'Archived' ? 'org.archived' : 'org.updated', 'org', id, { changed }),
  ]);
  const after = (await getOrg(db, id))!;
  if ('name' in o || 'aliases' in o) await relinkOrg(db, after);
  return after;
}

/** Team-created organisations can be deleted; curated ones are archived so the seed does not bring them back. */
export async function deleteOrg(db: D1Database, id: string) {
  const o = await getOrg(db, id);
  if (!o) throw new HttpError(404, 'Not found');
  if (o.source === 'seed') {
    await updateOrg(db, id, { status: 'Archived' });
    return { ok: true, archived: true };
  }
  await db.batch([
    db.prepare('DELETE FROM orgs WHERE id = ?').bind(id),
    db.prepare(`DELETE FROM signal_orgs WHERE org_id = ? AND how = 'auto'`).bind(id),
    eventStmt(db, 'org.deleted', 'org', id, { name: o.name }),
  ]);
  return { ok: true, archived: false };
}

/** Links existing signals to an organisation after it is created or renamed (funding recipients by name, news by mention). */
export async function relinkOrg(db: D1Database, org: OrgRecord) {
  const names = new Set([org.name, ...org.aliases].map(normaliseCompany).filter((n) => n.length >= 3));
  const match = orgMatcher([org]);
  const { results } = await db.prepare(
    `SELECT id, kind, title, summary, org_hint FROM signals WHERE COALESCE(published_at, first_seen) >= date('now', '-365 day') AND status != 'dismissed'`,
  ).all();
  const hits = (results as { id: string; kind: string; title: string; summary: string; org_hint: string }[]).filter((s) =>
    s.kind === 'funding' || s.kind === 'hiring' ? names.has(normaliseCompany(s.org_hint)) || match(s.org_hint).length > 0 : match(`${s.title} ${s.summary}`).length > 0,
  );
  const stmt = db.prepare(`INSERT INTO signal_orgs (signal_id, org_id, how) VALUES (?, ?, 'auto') ON CONFLICT DO NOTHING`);
  for (let i = 0; i < hits.length; i += 50) await db.batch(hits.slice(i, i + 50).map((h) => stmt.bind(h.id, org.id)));
  return hits.length;
}

// ---------------------------------------------------------------- inbound sync (CRM → market:plaice)

interface SyncRecord extends Record<string, unknown> {
  external_id?: string;
  url?: string;
}

/**
 * Upserts organisations from another system. Each record is matched by its external id first, then by
 * normalised name; unmatched records are created. The external id is stored in external_refs so the
 * next sync updates the same organisation.
 */
export async function syncOrgs(db: D1Database, system: string, records: SyncRecord[]) {
  const sys = str(system, 40).toLowerCase();
  if (!/^[a-z0-9_-]+$/.test(sys)) throw new HttpError(400, 'system must be a short name such as hubspot or salesforce');
  if (!Array.isArray(records) || records.length > 200) throw new HttpError(400, 'records must be an array of up to 200 organisations');
  const all = (await db.prepare('SELECT * FROM orgs').all()).results.map((r) => decodeOrg(r as Record<string, unknown>));
  const byName = new Map(all.flatMap((o) => [o.name, ...o.aliases].map((n) => [normaliseCompany(n), o] as const)));
  const out = { created: 0, updated: 0, linked: 0, errors: [] as string[] };
  for (const r of records) {
    const ext = str(r.external_id, 200);
    if (!ext) {
      out.errors.push(`Missing external_id for ${str(r.name, 80) || 'a record'}`);
      continue;
    }
    try {
      const ref = await db.prepare(`SELECT entity_id FROM external_refs WHERE entity = 'org' AND system = ? AND external_id = ?`).bind(sys, ext).first<{ entity_id: string }>();
      const { external_id: _e, url, ...fields } = r;
      let id = ref?.entity_id;
      if (!id) {
        const existing = byName.get(normaliseCompany(str(r.name, 200)));
        if (existing) {
          id = existing.id;
          out.linked++;
        }
      }
      if (id && (await getOrg(db, id))) {
        if (Object.keys(fields).some((k) => (COLS as readonly string[]).includes(k) && k !== 'kind')) {
          const { kind: _k, ...rest } = fields;
          await updateOrg(db, id, rest);
        }
        out.updated++;
      } else {
        id = (await createOrg(db, { kind: 'account', ...fields })).id;
        out.created++;
      }
      await db.batch([
        db.prepare(
          `INSERT INTO external_refs (id, entity, entity_id, system, external_id, url, synced_at) VALUES (?, 'org', ?, ?, ?, ?, datetime('now'))
           ON CONFLICT (entity, entity_id, system) DO UPDATE SET external_id = excluded.external_id, url = excluded.url, synced_at = excluded.synced_at, updated_at = datetime('now')`,
        ).bind(uid(), id, sys, ext, str(url, 400)),
      ]);
    } catch (e) {
      out.errors.push(`${ext}: ${(e as Error).message}`);
    }
  }
  await recordEvent(db, 'sync.orgs', 'org', sys, { created: out.created, updated: out.updated, linked: out.linked, errors: out.errors.length });
  return out;
}
