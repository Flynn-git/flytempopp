// Buying signals: ingest from news, funding and job boards, link to organisations, and serve them.
import { normaliseCompany, orgMatcher, type OrgRecord } from '../shared/orgs';
import { fetchFunding, fetchJobs, fetchNews, finalScore, type Signal, type SignalFeed, type SignalKind } from '../shared/signals';
import type { JobBoard } from '../shared/data/types';
import { eventStmt } from './events';
import { HttpError, isoDay, optNum, parseJson, str, strList, uid } from './http';
import { activeOrgs } from './orgs';

export interface SignalEnv {
  DB: D1Database;
}

type Fetcher = (f: typeof fetch, orgs: OrgRecord[]) => Promise<{ signals: Signal[]; errors: string[] }>;

const FETCHERS: Record<SignalFeed, Fetcher> = {
  news: (f) => fetchNews(f),
  funding: async (f) => ({ signals: await fetchFunding(f), errors: [] }),
  hiring: (f, orgs) =>
    fetchJobs(
      f,
      orgs.filter((o) => (o.data.jobs as JobBoard | null)?.board).map((o) => ({ id: o.id, name: o.name, jobs: o.data.jobs as JobBoard })),
    ),
};

export const SIGNAL_FEEDS = Object.keys(FETCHERS) as SignalFeed[];

/** Which organisations a signal is about. */
export function linkSignal(s: Signal, orgs: OrgRecord[], match: (t: string) => string[]): string[] {
  if (s.orgIds?.length) return s.orgIds;
  if (s.kind === 'funding') {
    const hint = normaliseCompany(s.orgHint);
    const exact = orgs.filter((o) => [o.name, ...o.aliases].some((n) => normaliseCompany(n) === hint)).map((o) => o.id);
    return exact.length ? exact : match(s.orgHint);
  }
  return match(`${s.title} ${s.summary}`);
}

const UPSERT = `INSERT INTO signals (id, source, kind, title, summary, url, published_at, org_hint, value, currency, score, tags)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT (id) DO UPDATE SET title = excluded.title, summary = excluded.summary, url = excluded.url,
    published_at = COALESCE(signals.published_at, excluded.published_at), org_hint = excluded.org_hint, value = excluded.value,
    currency = excluded.currency, score = excluded.score, tags = excluded.tags, updated_at = datetime('now')`;

export interface SignalRunResult {
  feed: SignalFeed;
  fetched: number;
  kept: number;
  matched: number;
  error?: string;
}

export async function runSignalFeed(env: SignalEnv, feed: SignalFeed, f: typeof fetch = fetch): Promise<SignalRunResult> {
  const db = env.DB;
  const run = await db.prepare(`INSERT INTO feed_runs (feed, started_at) VALUES (?, ?) RETURNING id`).bind(feed, new Date().toISOString()).first<{ id: number }>();
  try {
    const orgs = await activeOrgs(db);
    const match = orgMatcher(orgs);
    const { signals, errors } = await FETCHERS[feed](f, orgs);
    const keep: { s: Signal; score: number; orgIds: string[] }[] = [];
    for (const s of signals) {
      const orgIds = linkSignal(s, orgs, match);
      const score = finalScore(s, orgIds.length);
      if (score != null) keep.push({ s, score, orgIds });
    }
    // Which are new, so each tracked organisation gets one event per new signal (not per re-ingest).
    const known = new Set<string>();
    for (let i = 0; i < keep.length; i += 80) {
      const ids = keep.slice(i, i + 80).map((k) => k.s.id);
      const { results } = await db.prepare(`SELECT id FROM signals WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
      for (const r of results as { id: string }[]) known.add(r.id);
    }
    const upsert = db.prepare(UPSERT);
    const link = db.prepare(`INSERT INTO signal_orgs (signal_id, org_id, how) VALUES (?, ?, 'auto') ON CONFLICT DO NOTHING`);
    const stmts: D1PreparedStatement[] = [];
    for (const { s, score, orgIds } of keep) {
      stmts.push(upsert.bind(s.id, s.source, s.kind, s.title, s.summary, s.url, s.publishedAt, s.orgHint, s.value, s.currency, score, JSON.stringify(s.tags)));
      for (const o of orgIds) stmts.push(link.bind(s.id, o));
      if (!known.has(s.id) && orgIds.length) stmts.push(eventStmt(db, 'signal.matched', 'signal', s.id, { kind: s.kind, title: s.title, url: s.url, score, org_ids: orgIds }));
    }
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    // Keep the table small: unlinked market news nobody acted on goes after 120 days.
    await db.prepare(
      `DELETE FROM signals WHERE kind = 'news' AND status = 'new' AND COALESCE(published_at, first_seen) < date('now', '-120 day')
       AND id NOT IN (SELECT signal_id FROM signal_orgs)`,
    ).run();
    const error = errors.length ? errors.join('; ').slice(0, 500) : null;
    await db.prepare(`UPDATE feed_runs SET finished_at = ?, fetched = ?, kept = ?, error = ? WHERE id = ?`)
      .bind(new Date().toISOString(), signals.length, keep.length, error, run!.id)
      .run();
    return { feed, fetched: signals.length, kept: keep.length, matched: keep.filter((k) => k.orgIds.length).length, ...(error ? { error } : {}) };
  } catch (e) {
    const error = (e as Error).message.slice(0, 500);
    await db.prepare(`UPDATE feed_runs SET finished_at = ?, error = ? WHERE id = ?`).bind(new Date().toISOString(), error, run!.id).run();
    return { feed, fetched: 0, kept: 0, matched: 0, error };
  }
}

export async function ingestSignals(env: SignalEnv, only?: SignalFeed, f: typeof fetch = fetch): Promise<SignalRunResult[]> {
  const out: SignalRunResult[] = [];
  for (const feed of only ? [only] : SIGNAL_FEEDS) out.push(await runSignalFeed(env, feed, f));
  return out;
}

// ---------------------------------------------------------------- API

export interface SignalRow {
  id: string; source: string; kind: SignalKind; title: string; summary: string; url: string; published_at: string | null;
  org_hint: string; value: number | null; currency: string | null; score: number; tags: string[]; status: string;
  first_seen: string; org_ids: string[];
}

const decode = (r: Record<string, unknown>): SignalRow => ({
  ...(r as unknown as SignalRow),
  tags: parseJson<string[]>(r.tags, []),
  org_ids: typeof r.org_ids === 'string' && r.org_ids ? r.org_ids.split(',') : [],
});

const SELECT = `SELECT s.*, (SELECT GROUP_CONCAT(org_id) FROM signal_orgs WHERE signal_id = s.id) AS org_ids FROM signals s`;

export async function listSignals(db: D1Database, url: URL) {
  const p = url.searchParams;
  const where: string[] = [];
  const args: unknown[] = [];
  const org = p.get('org');
  if (org) {
    where.push('s.id IN (SELECT signal_id FROM signal_orgs WHERE org_id = ?)');
    args.push(org);
  }
  const kind = p.get('kind');
  if (kind) {
    where.push('s.kind = ?');
    args.push(kind);
  }
  const status = p.get('status');
  if (status) {
    where.push('s.status = ?');
    args.push(status);
  } else where.push(`s.status != 'dismissed'`);
  const matched = p.get('matched');
  if (matched === '1') where.push('EXISTS (SELECT 1 FROM signal_orgs WHERE signal_id = s.id)');
  if (matched === '0') where.push('NOT EXISTS (SELECT 1 FROM signal_orgs WHERE signal_id = s.id)');
  const days = Number(p.get('days'));
  if (days > 0) {
    where.push(`COALESCE(s.published_at, s.first_seen) >= date('now', ?)`);
    args.push(`-${Math.min(days, 3650)} day`);
  }
  const min = Number(p.get('min'));
  if (min > 0) {
    where.push('s.score >= ?');
    args.push(min);
  }
  const q = p.get('q');
  if (q) {
    const like = `%${q.replace(/[%_]/g, '')}%`;
    where.push('(s.title LIKE ? OR s.summary LIKE ? OR s.org_hint LIKE ?)');
    args.push(like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sort = p.get('sort') === 'score' ? 's.score DESC, s.published_at DESC' : 'COALESCE(s.published_at, s.first_seen) DESC, s.score DESC';
  const limit = Math.min(Number(p.get('limit')) || 100, 500);
  const offset = Math.max(Number(p.get('offset')) || 0, 0);
  const [rows, count] = await db.batch([
    db.prepare(`${SELECT} ${w} ORDER BY ${sort} LIMIT ${limit} OFFSET ${offset}`).bind(...args),
    db.prepare(`SELECT COUNT(*) AS n FROM signals s ${w}`).bind(...args),
  ]);
  return { total: (count.results[0] as { n: number }).n, signals: (rows.results as Record<string, unknown>[]).map(decode) };
}

export async function getSignal(db: D1Database, id: string): Promise<SignalRow | null> {
  const r = await db.prepare(`${SELECT} WHERE s.id = ?`).bind(id).first();
  return r ? decode(r as Record<string, unknown>) : null;
}

const KINDS: SignalKind[] = ['news', 'funding', 'hiring', 'tender', 'note'];

/** A signal the team heard about themselves: a conversation at a conference, a LinkedIn post, a tip-off. */
export async function createSignal(db: D1Database, input: Record<string, unknown>, author: string) {
  const title = str(input.title, 300);
  if (!title) throw new HttpError(400, 'title is required');
  const id = `team:${uid()}`;
  const kind = KINDS.includes(input.kind as SignalKind) ? (input.kind as SignalKind) : 'note';
  const orgIds = strList(input.org_ids, 20, 100);
  const stmts = [
    db.prepare(
      `INSERT INTO signals (id, source, kind, title, summary, url, published_at, org_hint, value, currency, score, tags, status)
       VALUES (?, 'team', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'useful')`,
    ).bind(id, kind, title, str(input.summary, 2000), str(input.url, 500), isoDay(input.published_at) ?? new Date().toISOString().slice(0, 10),
      str(input.org_hint, 200), optNum(input.value), str(input.currency, 8) || null, 70, JSON.stringify(['added by team', ...(author ? [author] : [])])),
    ...orgIds.map((o) => db.prepare(`INSERT INTO signal_orgs (signal_id, org_id, how) VALUES (?, ?, 'team') ON CONFLICT DO NOTHING`).bind(id, o)),
    eventStmt(db, 'signal.created', 'signal', id, { kind, title, org_ids: orgIds }),
  ];
  await db.batch(stmts);
  return (await getSignal(db, id))!;
}

/** Changes status, or replaces the linked organisations (links set here are marked as the team's). */
export async function patchSignal(db: D1Database, id: string, input: Record<string, unknown>) {
  const before = await getSignal(db, id);
  if (!before) throw new HttpError(404, 'Not found');
  const stmts: D1PreparedStatement[] = [];
  if ('status' in input) {
    if (!['new', 'useful', 'dismissed'].includes(input.status as string)) throw new HttpError(400, 'status must be new, useful or dismissed');
    stmts.push(db.prepare(`UPDATE signals SET status = ?, updated_at = datetime('now') WHERE id = ?`).bind(input.status, id));
  }
  if ('org_ids' in input) {
    const next = strList(input.org_ids, 20, 100);
    stmts.push(db.prepare(`DELETE FROM signal_orgs WHERE signal_id = ?`).bind(id));
    for (const o of next) stmts.push(db.prepare(`INSERT INTO signal_orgs (signal_id, org_id, how) VALUES (?, ?, 'team')`).bind(id, o));
  }
  if (!stmts.length) throw new HttpError(400, 'Nothing to update');
  stmts.push(eventStmt(db, 'signal.updated', 'signal', id, { status: input.status, org_ids: input.org_ids }));
  await db.batch(stmts);
  return (await getSignal(db, id))!;
}

export async function deleteSignal(db: D1Database, id: string) {
  if (!id.startsWith('team:')) throw new HttpError(400, 'Only signals added by the team can be deleted; dismiss feed signals instead');
  await db.batch([db.prepare('DELETE FROM signal_orgs WHERE signal_id = ?').bind(id), db.prepare('DELETE FROM signals WHERE id = ?').bind(id)]);
  return { ok: true };
}

/** Companies that keep appearing in battery funding but are not organisations here yet: new leads. */
export async function suggestions(db: D1Database) {
  const { results } = await db.prepare(
    `SELECT org_hint AS name, COUNT(*) AS awards, SUM(COALESCE(value, 0)) AS total, MAX(published_at) AS latest, MAX(score) AS best,
       (SELECT title FROM signals t WHERE t.org_hint = s.org_hint AND t.kind = 'funding' ORDER BY t.score DESC LIMIT 1) AS top_title,
       (SELECT id FROM signals t WHERE t.org_hint = s.org_hint AND t.kind = 'funding' ORDER BY t.score DESC LIMIT 1) AS top_id
     FROM signals s
     WHERE kind = 'funding' AND status != 'dismissed' AND org_hint != ''
       AND org_hint NOT LIKE '%Universit%'
       AND NOT EXISTS (SELECT 1 FROM signal_orgs WHERE signal_id = s.id)
     GROUP BY org_hint ORDER BY best DESC, total DESC LIMIT 40`,
  ).all();
  return results;
}
