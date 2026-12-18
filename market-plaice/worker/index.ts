// market:plaice Worker: serves the built app (static assets) and the /api backend on D1.
import { ingest, type FeedEnv } from './ingest';
import { gateConfigured, isAuthorised, login, logout, signInPage, withPrivateHeaders } from './gate';

export interface Env extends FeedEnv {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Shared team token. Required unless ALLOW_OPEN is "true" (local dev only). */
  APP_TOKEN?: string;
  ALLOW_OPEN?: string;
}

const VERSION = '0.2.0';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const fail = (status: number, error: string) => json({ error }, status);

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}


async function body<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, 'Body must be JSON');
  }
}

const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const optStr = (v: unknown, max = 2000) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const optNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const isoDay = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const uid = () => crypto.randomUUID();

// ------------------------------------------------------------------ resources

// Simple CRUD tables share one implementation: column whitelist + coercion.
type Coerce = (v: unknown) => unknown;
interface Table {
  name: string;
  cols: Record<string, Coerce>;
  required: string[];
  order: string;
  filters: string[];
}

const TABLES: Record<string, Table> = {
  contacts: {
    name: 'contacts',
    cols: {
      name: (v) => str(v, 200), role: (v) => str(v, 200), org: (v) => str(v, 200), org_id: (v) => optStr(v, 100),
      email: (v) => str(v, 200), phone: (v) => str(v, 60), linkedin: (v) => str(v, 400), notes: (v) => str(v, 4000), owner: (v) => str(v, 100),
    },
    required: ['name'],
    order: 'updated_at DESC',
    filters: ['org_id'],
  },
  pipeline: {
    name: 'pipeline',
    cols: {
      kind: (v) => (['maker', 'account', 'notice'].includes(v as string) ? v : 'account'),
      ref_id: (v) => str(v, 200), title: (v) => str(v, 300),
      track: (v) => (v === 'cells' ? 'cells' : 'clients'),
      stage: (v) => str(v, 40) || 'Identified', owner: (v) => str(v, 100), next_step: (v) => str(v, 500),
      next_date: isoDay, value: optNum, notes: (v) => str(v, 8000),
    },
    required: ['ref_id', 'title'],
    order: 'updated_at DESC',
    filters: ['track', 'stage', 'kind', 'ref_id'],
  },
  business_cases: {
    name: 'business_cases',
    cols: {
      pipeline_id: (v) => str(v, 100),
      status: (v) => (['Draft', 'Ready', 'Shared', 'Agreed'].includes(v as string) ? v : 'Draft'),
      problem: (v) => str(v, 8000), why_now: (v) => str(v, 8000), solution: (v) => str(v, 8000), benefits: (v) => str(v, 8000),
      deal_value: optNum, currency: (v) => str(v, 8) || 'GBP', cost_to_serve: optNum, customer_savings: optNum,
      probability: (v) => { const n = optNum(v); return n == null ? null : Math.max(0, Math.min(100, Math.round(n))); },
      decision_makers: (v) => str(v, 4000), risks: (v) => str(v, 8000), competitors: (v) => str(v, 1000),
      success_criteria: (v) => str(v, 4000), timeline: (v) => str(v, 4000),
    },
    required: ['pipeline_id'],
    order: 'updated_at DESC',
    filters: ['pipeline_id', 'status'],
  },
  activities: {
    name: 'activities',
    cols: {
      pipeline_id: (v) => optStr(v, 100), contact_id: (v) => optStr(v, 100),
      type: (v) => (['email', 'call', 'meeting', 'note', 'linkedin'].includes(v as string) ? v : 'note'),
      subject: (v) => str(v, 300), body: (v) => str(v, 20000), at: (v) => optStr(v, 40) ?? new Date().toISOString(), author: (v) => str(v, 100),
    },
    required: ['type'],
    order: 'at DESC',
    filters: ['pipeline_id', 'contact_id'],
  },
};

async function listRows(env: Env, t: Table, url: URL) {
  const where: string[] = [];
  const args: unknown[] = [];
  for (const f of t.filters) {
    const v = url.searchParams.get(f);
    if (v) {
      where.push(`${f} = ?`);
      args.push(v);
    }
  }
  const limit = Math.min(Number(url.searchParams.get('limit')) || 500, 2000);
  const sql = `SELECT * FROM ${t.name} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${t.order} LIMIT ${limit}`;
  const { results } = await env.DB.prepare(sql).bind(...args).all();
  return results;
}

async function createRow(env: Env, t: Table, input: Record<string, unknown>) {
  const row: Record<string, unknown> = { id: uid() };
  for (const [k, c] of Object.entries(t.cols)) row[k] = c(input[k]);
  for (const r of t.required) if (!row[r]) throw new HttpError(400, `${r} is required`);
  const keys = Object.keys(row);
  const conflict = t.name === 'pipeline' ? ' ON CONFLICT (kind, ref_id) DO NOTHING' : t.name === 'business_cases' ? ' ON CONFLICT (pipeline_id) DO NOTHING' : '';
  await env.DB.prepare(`INSERT INTO ${t.name} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})${conflict}`)
    .bind(...keys.map((k) => row[k]))
    .run();
  if (t.name === 'pipeline') return env.DB.prepare('SELECT * FROM pipeline WHERE kind = ? AND ref_id = ?').bind(row.kind, row.ref_id).first();
  if (t.name === 'business_cases') return env.DB.prepare('SELECT * FROM business_cases WHERE pipeline_id = ?').bind(row.pipeline_id).first();
  return env.DB.prepare(`SELECT * FROM ${t.name} WHERE id = ?`).bind(row.id).first();
}

async function updateRow(env: Env, t: Table, id: string, input: Record<string, unknown>) {
  const sets: string[] = [];
  const args: unknown[] = [];
  for (const [k, c] of Object.entries(t.cols)) {
    if (!(k in input)) continue;
    sets.push(`${k} = ?`);
    args.push(c(input[k]));
  }
  if (!sets.length) throw new HttpError(400, 'Nothing to update');
  if (t.name !== 'activities') sets.push(`updated_at = datetime('now')`);
  const res = await env.DB.prepare(`UPDATE ${t.name} SET ${sets.join(', ')} WHERE id = ?`).bind(...args, id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Not found');
  return env.DB.prepare(`SELECT * FROM ${t.name} WHERE id = ?`).bind(id).first();
}

async function deleteRow(env: Env, t: Table, id: string) {
  const res = await env.DB.prepare(`DELETE FROM ${t.name} WHERE id = ?`).bind(id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Not found');
  return { ok: true };
}

// ------------------------------------------------------------------ notices

const NOTICE_JSON = ['cpv', 'tags', 'reasons'] as const;
function decodeNotice(r: Record<string, unknown>) {
  for (const k of NOTICE_JSON) {
    try {
      r[k] = JSON.parse(String(r[k] ?? '[]'));
    } catch {
      r[k] = [];
    }
  }
  return r;
}

async function listNotices(env: Env, url: URL) {
  const p = url.searchParams;
  const where: string[] = ['score >= ?'];
  const args: unknown[] = [Number(p.get('min') ?? 35)];
  for (const f of ['track', 'region', 'sector', 'feed'] as const) {
    const v = p.get(f);
    if (v) {
      where.push(`${f} = ?`);
      args.push(v);
    }
  }
  const status = p.get('status');
  if (status) {
    where.push('status = ?');
    args.push(status);
  } else where.push(`status != 'dismissed'`);
  if (p.get('open') === '1') where.push(`(deadline IS NULL OR deadline >= date('now'))`);
  const q = p.get('q');
  if (q) {
    where.push('(title LIKE ? OR description LIKE ? OR buyer LIKE ?)');
    const like = `%${q.replace(/[%_]/g, '')}%`;
    args.push(like, like, like);
  }
  const sort = p.get('sort') === 'deadline' ? 'deadline IS NULL, deadline ASC' : p.get('sort') === 'new' ? 'first_seen DESC' : 'score DESC, published_at DESC';
  const limit = Math.min(Number(p.get('limit')) || 200, 1000);
  const offset = Math.max(Number(p.get('offset')) || 0, 0);
  const w = where.join(' AND ');
  const [rows, count] = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM notices WHERE ${w} ORDER BY ${sort} LIMIT ${limit} OFFSET ${offset}`).bind(...args),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM notices WHERE ${w}`).bind(...args),
  ]);
  return { total: (count.results[0] as { n: number }).n, notices: (rows.results as Record<string, unknown>[]).map(decodeNotice) };
}

async function createManualNotice(env: Env, input: Record<string, unknown>) {
  const title = str(input.title, 300);
  if (!title) throw new HttpError(400, 'title is required');
  const id = `manual:${uid()}`;
  await env.DB.prepare(
    `INSERT INTO notices (id, feed, title, description, buyer, country, region, url, published_at, deadline, value, currency, score, track, sector, tags, reasons)
     VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, date('now'), ?, ?, ?, 100, ?, ?, '["added by team"]', '["Added by the team"]')`,
  )
    .bind(
      id, title, str(input.description, 4000), str(input.buyer, 200), str(input.country, 100), str(input.region, 60) || 'Global',
      str(input.url, 500), isoDay(input.deadline), optNum(input.value), optStr(input.currency, 8),
      input.track === 'cells' ? 'cells' : 'clients', str(input.sector, 60) || 'Other',
    )
    .run();
  return decodeNotice((await env.DB.prepare('SELECT * FROM notices WHERE id = ?').bind(id).first()) as Record<string, unknown>);
}

async function patchNotice(env: Env, id: string, input: Record<string, unknown>) {
  const status = ['new', 'shortlisted', 'dismissed'].includes(input.status as string) ? input.status : null;
  if (!status) throw new HttpError(400, 'status must be new, shortlisted or dismissed');
  const res = await env.DB.prepare(`UPDATE notices SET status = ?, updated_at = datetime('now') WHERE id = ?`).bind(status, id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Not found');
  return { ok: true };
}

async function feedStatus(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT r.* FROM feed_runs r JOIN (SELECT feed, MAX(id) AS id FROM feed_runs GROUP BY feed) l ON r.id = l.id`,
  ).all();
  const counts = await env.DB.prepare(`SELECT feed, COUNT(*) AS n FROM notices GROUP BY feed`).all();
  return { runs: results, counts: counts.results, samConfigured: Boolean(env.SAM_API_KEY) };
}

// ------------------------------------------------------------------ CSV

const csvCell = (v: unknown) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`; // spreadsheet formula injection
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows: Record<string, unknown>[], cols: string[]) =>
  [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');

// ------------------------------------------------------------------ router

async function api(req: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const [res, id] = parts;
  const m = req.method;

  if (res === 'health') return json({ ok: true, version: VERSION, authRequired: Boolean(env.APP_TOKEN) || env.ALLOW_OPEN !== 'true' });
  if (res === 'login' && m === 'POST') return login(req, env);
  if (!gateConfigured(env)) return fail(503, 'APP_TOKEN secret is not configured on the Worker');
  if (!(await isAuthorised(req, env))) return fail(401, 'Missing or wrong access token');

  if (res === 'me') return json({ ok: true });

  if (res === 'notices') {
    if (!id && m === 'GET') return json(await listNotices(env, url));
    if (!id && m === 'POST') return json(await createManualNotice(env, await body(req)), 201);
    if (id && m === 'GET') {
      const row = await env.DB.prepare('SELECT * FROM notices WHERE id = ?').bind(decodeURIComponent(id)).first();
      return row ? json(decodeNotice(row as Record<string, unknown>)) : fail(404, 'Not found');
    }
    if (id && m === 'PATCH') return json(await patchNotice(env, decodeURIComponent(id), await body(req)));
    if (id && m === 'DELETE') {
      const nid = decodeURIComponent(id);
      if (!nid.startsWith('manual:')) throw new HttpError(400, 'Only manually added notices can be deleted; dismiss feed notices instead');
      await env.DB.prepare('DELETE FROM notices WHERE id = ?').bind(nid).run();
      return json({ ok: true });
    }
  }

  if (res === 'feeds') {
    if (!id && m === 'GET') return json(await feedStatus(env));
    if (id === 'run' && m === 'POST') {
      const feed = url.searchParams.get('feed') ?? undefined;
      const days = Number(url.searchParams.get('days')) || undefined;
      const result = ingest(env, { only: feed as never, days });
      // Long runs continue after the response.
      ctx.waitUntil(result.catch(() => undefined));
      return json(await Promise.race([result, new Promise((r) => setTimeout(() => r({ started: true }), 25000))]));
    }
  }

  if (res === 'export' && id === 'contacts.csv' && m === 'GET') {
    const rows = (await listRows(env, TABLES.contacts, url)) as Record<string, unknown>[];
    return new Response(toCsv(rows, ['name', 'role', 'org', 'email', 'phone', 'linkedin', 'notes', 'owner', 'updated_at']), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="contacts.csv"' },
    });
  }

  const t = res ? TABLES[res] : undefined;
  if (t) {
    if (!id && m === 'GET') return json(await listRows(env, t, url));
    if (!id && m === 'POST') return json(await createRow(env, t, await body(req)), 201);
    if (id && m === 'PATCH') return json(await updateRow(env, t, id, await body(req)));
    if (id && m === 'DELETE') return json(await deleteRow(env, t, id));
  }
  return fail(404, 'No such endpoint');
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    return withPrivateHeaders(await route(req, env, ctx));
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(ingest(env, {}));
  },
} satisfies ExportedHandler<Env>;

/** Everything except sign-in and health is private: pages and assets included, on every hostname. */
async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === '/robots.txt') {
    return new Response('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain' } });
  }
  if (url.pathname === '/login' && req.method === 'POST') return login(req, env);
  if (url.pathname === '/logout') return logout(req);
  if (url.pathname.startsWith('/api')) {
    try {
      return await api(req, env, url, ctx);
    } catch (e) {
      if (e instanceof HttpError) return fail(e.status, e.message);
      console.error(e);
      return fail(500, 'Server error');
    }
  }
  if (!gateConfigured(env)) return signInPage(503, 'Sign-in is not configured yet (APP_TOKEN secret missing).');
  if (!(await isAuthorised(req, env))) return signInPage(req.method === 'GET' || req.method === 'HEAD' ? 200 : 401);
  return env.ASSETS.fetch(req);
}
