// Market:Place Worker: serves the built app (static assets) and the /api backend on D1.
import { ingest, type FeedEnv } from './ingest';
import { gateConfigured, isAuthorised, login, logout, signInPage, withPrivateHeaders } from './gate';
import { body, fail, HttpError, isoDay, json, optNum, optStr, str, uid } from './http';
import { deliverEvents, eventStmt, integrationStatus, listEvents, type EntityName, type EventEnv } from './events';
import { createOrg, deleteOrg, ensureSeeded, getOrg, listOrgs, syncOrgs, updateOrg } from './orgs';
import { createSignal, deleteSignal, getSignal, ingestSignals, listSignals, patchSignal, SIGNAL_FEEDS, suggestions } from './signals';
import { digestChannels, getDigest, listDigests, runDigest, buildDigest, type DigestEnv } from './digest';
import { digestHtml } from '../shared/digest';
import type { SignalFeed } from '../shared/signals';

export interface Env extends FeedEnv, EventEnv, DigestEnv {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Shared team token. Required unless ALLOW_OPEN is "true" (local dev only). */
  APP_TOKEN?: string;
  ALLOW_OPEN?: string;
}

const VERSION = '0.4.0';

// ------------------------------------------------------------------ resources

// Simple CRUD tables share one implementation: column whitelist + coercion.
type Coerce = (v: unknown) => unknown;
interface Table {
  name: string;
  entity: EntityName;
  cols: Record<string, Coerce>;
  required: string[];
  order: string;
  filters: string[];
}

const TABLES: Record<string, Table> = {
  contacts: {
    name: 'contacts',
    entity: 'contact',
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
    entity: 'pipeline',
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
    entity: 'business_case',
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
    entity: 'activity',
    cols: {
      pipeline_id: (v) => optStr(v, 100), contact_id: (v) => optStr(v, 100),
      type: (v) => (['email', 'call', 'meeting', 'note', 'linkedin'].includes(v as string) ? v : 'note'),
      subject: (v) => str(v, 300), body: (v) => str(v, 20000), at: (v) => optStr(v, 40) ?? new Date().toISOString(), author: (v) => str(v, 100),
    },
    required: ['type'],
    order: 'at DESC',
    filters: ['pipeline_id', 'contact_id'],
  },
  // Ids of records in other systems (CRM etc.). One per record per system: posting again updates it.
  external_refs: {
    name: 'external_refs',
    entity: 'external_ref',
    cols: {
      entity: (v) => (['org', 'contact', 'pipeline'].includes(v as string) ? v : 'org'),
      entity_id: (v) => str(v, 200), system: (v) => str(v, 40).toLowerCase(), external_id: (v) => str(v, 200),
      url: (v) => str(v, 500), synced_at: (v) => optStr(v, 40),
    },
    required: ['entity_id', 'system'],
    order: 'updated_at DESC',
    filters: ['entity', 'entity_id', 'system'],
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
  const conflict =
    t.name === 'pipeline' ? ' ON CONFLICT (kind, ref_id) DO NOTHING'
    : t.name === 'business_cases' ? ' ON CONFLICT (pipeline_id) DO NOTHING'
    : t.name === 'external_refs' ? ` ON CONFLICT (entity, entity_id, system) DO UPDATE SET external_id = excluded.external_id, url = excluded.url, synced_at = excluded.synced_at, updated_at = datetime('now')`
    : '';
  const res = await env.DB.prepare(`INSERT INTO ${t.name} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})${conflict}`)
    .bind(...keys.map((k) => row[k]))
    .run();
  const saved =
    t.name === 'pipeline' ? await env.DB.prepare('SELECT * FROM pipeline WHERE kind = ? AND ref_id = ?').bind(row.kind, row.ref_id).first()
    : t.name === 'business_cases' ? await env.DB.prepare('SELECT * FROM business_cases WHERE pipeline_id = ?').bind(row.pipeline_id).first()
    : t.name === 'external_refs' ? await env.DB.prepare('SELECT * FROM external_refs WHERE entity = ? AND entity_id = ? AND system = ?').bind(row.entity, row.entity_id, row.system).first()
    : await env.DB.prepare(`SELECT * FROM ${t.name} WHERE id = ?`).bind(row.id).first();
  if (res.meta.changes && saved) await eventStmt(env.DB, `${t.entity}.created`, t.entity, String(saved.id), saved).run();
  return saved;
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
  const before = await env.DB.prepare(`SELECT * FROM ${t.name} WHERE id = ?`).bind(id).first();
  if (!before) throw new HttpError(404, 'Not found');
  await env.DB.prepare(`UPDATE ${t.name} SET ${sets.join(', ')} WHERE id = ?`).bind(...args, id).run();
  const after = (await env.DB.prepare(`SELECT * FROM ${t.name} WHERE id = ?`).bind(id).first())!;
  const changed = Object.fromEntries(Object.keys(t.cols).filter((k) => k in input && before[k] !== after[k]).map((k) => [k, { from: before[k], to: after[k] }]));
  if (Object.keys(changed).length) {
    const type = t.name === 'pipeline' && 'stage' in changed ? 'pipeline.stage_changed' : `${t.entity}.updated`;
    await eventStmt(env.DB, type, t.entity, id, { changed, record: after }).run();
  }
  return after;
}

async function deleteRow(env: Env, t: Table, id: string) {
  const res = await env.DB.prepare(`DELETE FROM ${t.name} WHERE id = ?`).bind(id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Not found');
  await eventStmt(env.DB, `${t.entity}.deleted`, t.entity, id, {}).run();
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
  const counts = await env.DB.prepare(
    `SELECT feed, COUNT(*) AS n FROM notices GROUP BY feed
     UNION ALL SELECT CASE source WHEN 'ukri' THEN 'funding' WHEN 'jobs' THEN 'hiring' WHEN 'team' THEN 'team' ELSE 'news' END AS feed, COUNT(*) AS n
     FROM signals GROUP BY 1`,
  ).all();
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
  await ensureSeeded(env.DB);

  if (res === 'orgs') {
    if (!id && m === 'GET') return json(await listOrgs(env.DB, url));
    if (!id && m === 'POST') return json(await createOrg(env.DB, await body(req)), 201);
    if (id && m === 'GET') {
      const o = await getOrg(env.DB, id);
      return o ? json(o) : fail(404, 'Not found');
    }
    if (id && m === 'PATCH') return json(await updateOrg(env.DB, id, await body(req)));
    if (id && m === 'DELETE') return json(await deleteOrg(env.DB, id));
  }

  if (res === 'signals') {
    if (id === 'suggestions' && m === 'GET') return json(await suggestions(env.DB));
    if (!id && m === 'GET') return json(await listSignals(env.DB, url));
    if (!id && m === 'POST') return json(await createSignal(env.DB, await body(req), str(req.headers.get('X-Author'), 100)), 201);
    const sid = id ? decodeURIComponent(id) : '';
    if (sid && m === 'GET') {
      const sig = await getSignal(env.DB, sid);
      return sig ? json(sig) : fail(404, 'Not found');
    }
    if (sid && m === 'PATCH') return json(await patchSignal(env.DB, sid, await body(req)));
    if (sid && m === 'DELETE') return json(await deleteSignal(env.DB, sid));
  }

  // Integrations: pull the change log, see webhook status, push records in from another system.
  if (res === 'events' && m === 'GET') {
    return json(await listEvents(env.DB, Number(url.searchParams.get('after')) || 0, Number(url.searchParams.get('limit')) || 100, url.searchParams.get('type')));
  }
  if (res === 'integrations' && m === 'GET') return json({ ...(await integrationStatus(env)), digest: digestChannels(env) });

  // Weekly digest: history, a live preview, an email rendering, and "build and send now".
  if (res === 'digests') {
    const sub = parts[2];
    if (!id && m === 'GET') return json(await listDigests(env.DB));
    if (id === 'preview' && m === 'GET') return json(await buildDigest(env.DB, new Date(), Math.min(31, Number(url.searchParams.get('days')) || 7)));
    if (!id && m === 'POST') {
      const b = await body<{ send?: boolean; days?: number }>(req);
      return json(await runDigest(env, { force: true, send: b.send !== false, days: Math.min(31, Number(b.days) || 7) }), 201);
    }
    if (id && sub === 'email' && m === 'GET') {
      const d = await getDigest(env.DB, decodeURIComponent(id));
      return new Response(digestHtml(d, (env.APP_URL || url.origin).replace(/\/$/, '')), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    if (id && m === 'GET') return json(await getDigest(env.DB, decodeURIComponent(id)));
  }
  if (res === 'integrations' && id === 'deliver' && m === 'POST') return json(await deliverEvents(env));
  if (res === 'sync' && id === 'orgs' && m === 'POST') {
    const b = await body<{ system?: string; records?: Record<string, unknown>[] }>(req);
    return json(await syncOrgs(env.DB, b.system ?? '', b.records ?? []));
  }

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
      const isSignal = (SIGNAL_FEEDS as string[]).includes(feed ?? '');
      const result: Promise<unknown[]> = isSignal
        ? ingestSignals(env, feed as SignalFeed)
        : feed
          ? ingest(env, { only: feed as never, days })
          : Promise.all([ingest(env, { days }), ingestSignals(env)]).then(([a, b]) => [...a, ...b]);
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

// Must match the crons in wrangler.jsonc. Not exported: every named export of the entry module is treated as a Worker handler.
const SIGNALS_CRON = '47 */6 * * *';
const DIGEST_CRON = '5 7 * * 1';
const PUBLIC_FILES = new Set(['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/site.webmanifest']);

export default {
  async fetch(req, env, ctx): Promise<Response> {
    return withPrivateHeaders(await route(req, env, ctx));
  },
  // Separate schedules keep each run inside per-invocation limits: tenders, signals half an hour later, and the Monday digest.
  async scheduled(event, env, ctx) {
    const run = async () => {
      await ensureSeeded(env.DB);
      if (event.cron === SIGNALS_CRON) await ingestSignals(env);
      else if (event.cron === DIGEST_CRON) await runDigest(env);
      else await ingest(env, {});
      await deliverEvents(env);
    };
    ctx.waitUntil(run());
  },
} satisfies ExportedHandler<Env>;

/** Everything except sign-in and health is private: pages and assets included, on every hostname. */
async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === '/robots.txt') {
    return new Response('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain' } });
  }
  // Icons and the web manifest are public (they hold nothing private), so the browser tab and home-screen
  // icon show before sign-in and replace any icon cached from the domain's previous site.
  if (PUBLIC_FILES.has(url.pathname) && (req.method === 'GET' || req.method === 'HEAD')) {
    const res = await env.ASSETS.fetch(new Request(new URL(url.pathname, url.origin), req));
    const out = new Response(res.body, res);
    out.headers.set('Cache-Control', 'public, max-age=86400');
    return out;
  }
  if (url.pathname === '/login' && req.method === 'POST') return login(req, env);
  if (url.pathname === '/logout') return logout(req);
  if (url.pathname.startsWith('/api')) {
    try {
      const res = await api(req, env, url, ctx);
      // Push changes to the webhook straight away; the cron retries anything that fails.
      if (env.WEBHOOK_URL && req.method !== 'GET' && res.ok) ctx.waitUntil(deliverEvents(env).catch(() => undefined));
      return res;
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
