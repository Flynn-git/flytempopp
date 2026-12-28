// Weekly digest: gathers what changed in a period, stores it, and sends it where the team reads.
import { digestHtml, digestText, headline, isoWeek, type Digest, type DigestOrg, type DigestSignal } from '../shared/digest';
import { momentum, type SignalKind } from '../shared/signals';
import { recordEvent } from './events';
import { HttpError } from './http';

export interface DigestEnv {
  DB: D1Database;
  /** Base URL for links in the digest. */
  APP_URL?: string;
  /** Incoming webhook for a chat channel: Slack, Google Chat or a Teams workflow (receives {"text": ...}). */
  DIGEST_CHAT_WEBHOOK?: string;
  /** Email through Resend (resend.com): API key, comma-separated recipients and a verified sender. */
  RESEND_API_KEY?: string;
  DIGEST_EMAIL_TO?: string;
  DIGEST_EMAIL_FROM?: string;
}

const sqlTime = (d: Date) => d.toISOString().replace('T', ' ').slice(0, 19);
const day = (d: Date) => d.toISOString().slice(0, 10);
const json = <T>(s: unknown, fallback: T): T => {
  try {
    return JSON.parse(String(s ?? '')) as T;
  } catch {
    return fallback;
  }
};

/** Builds the digest for the `days` before `end`, without storing it. */
export async function buildDigest(db: D1Database, end = new Date(), days = 7): Promise<Digest> {
  const start = new Date(end.getTime() - days * 864e5);
  const since = sqlTime(start);
  const sinceDay = day(start);
  const today = day(end);
  const in14 = day(new Date(end.getTime() + 14 * 864e5));
  const in7 = day(new Date(end.getTime() + 7 * 864e5));
  // Ignore items first seen this week that were published long ago (first backfills, late feed entries).
  const recentDay = day(new Date(start.getTime() - 7 * 864e5));

  const orgRows = (await db.prepare('SELECT id, name, kind, owner, priority FROM orgs WHERE status != ?').bind('Archived').all()).results as {
    id: string; name: string; kind: 'maker' | 'account'; owner: string; priority: string | null;
  }[];
  const orgById = new Map(orgRows.map((o) => [o.id, o]));

  // Why now: momentum today against a week ago, from signals in the last 97 days.
  const sig = (await db
    .prepare(
      `SELECT so.org_id, s.kind, s.score, COALESCE(s.published_at, s.first_seen) AS published_at FROM signal_orgs so JOIN signals s ON s.id = so.signal_id
       WHERE s.status != 'dismissed' AND COALESCE(s.published_at, s.first_seen) >= ?`,
    )
    .bind(day(new Date(end.getTime() - 97 * 864e5)))
    .all()).results as { org_id: string; kind: SignalKind; score: number; published_at: string }[];
  const byOrg = new Map<string, typeof sig>();
  for (const r of sig) (byOrg.get(r.org_id) ?? byOrg.set(r.org_id, []).get(r.org_id)!).push(r);
  const nowT = end.getTime();
  const prevT = start.getTime();
  const within90 = (t: number, ref: number) => t <= ref && t >= ref - 90 * 864e5;
  const rising: DigestOrg[] = [];
  for (const [id, list] of byOrg) {
    const o = orgById.get(id);
    if (!o) continue;
    const t = (s: (typeof list)[number]) => Date.parse(s.published_at.length === 10 ? `${s.published_at}T00:00:00Z` : s.published_at.replace(' ', 'T'));
    const now = momentum(list.filter((s) => within90(t(s), nowT)), nowT);
    const prev = momentum(list.filter((s) => within90(t(s), prevT)), prevT);
    const fresh = list.filter((s) => t(s) > prevT && t(s) <= nowT).length;
    if (now > 0 && (fresh > 0 || now > prev)) rising.push({ id, name: o.name, kind: o.kind, momentum: now, prev, signals: fresh, owner: o.owner, priority: o.priority });
  }
  rising.sort((a, b) => b.momentum - b.prev - (a.momentum - a.prev) || b.momentum - a.momentum);

  // Top new signals on tracked organisations.
  const sigRows = (await db
    .prepare(
      `SELECT s.id, s.kind, s.title, s.url, s.score, s.published_at, s.summary,
         (SELECT json_group_array(org_id) FROM signal_orgs WHERE signal_id = s.id) AS org_ids
       FROM signals s
       WHERE s.status != 'dismissed' AND s.first_seen >= ? AND COALESCE(s.published_at, s.first_seen) >= ?
         AND EXISTS (SELECT 1 FROM signal_orgs WHERE signal_id = s.id)
       ORDER BY (s.status = 'useful') DESC, s.score DESC, s.published_at DESC LIMIT 15`,
    )
    .bind(since, recentDay)
    .all()).results as Record<string, unknown>[];
  const signals: DigestSignal[] = sigRows.map((r) => ({
    id: String(r.id), kind: r.kind as SignalKind, title: String(r.title), url: String(r.url ?? ''), score: Number(r.score),
    published_at: (r.published_at as string) ?? null, summary: String(r.summary ?? '').slice(0, 300),
    orgs: json<string[]>(r.org_ids, []).filter((id) => orgById.has(id)).map((id) => ({ id, name: orgById.get(id)!.name })),
  }));

  // New leads: funding first seen this period, for companies nobody tracks.
  const leads = ((await db
    .prepare(
      `SELECT org_hint AS name, COUNT(*) AS awards, SUM(COALESCE(value, 0)) AS total, MAX(score) AS best,
         (SELECT title FROM signals t WHERE t.org_hint = s.org_hint AND t.kind = 'funding' ORDER BY t.score DESC LIMIT 1) AS title
       FROM signals s
       WHERE kind = 'funding' AND status != 'dismissed' AND org_hint != '' AND org_hint NOT LIKE '%Universit%'
         AND first_seen >= ? AND NOT EXISTS (SELECT 1 FROM signal_orgs WHERE signal_id = s.id)
       GROUP BY org_hint ORDER BY best DESC, total DESC LIMIT 8`,
    )
    .bind(since)
    .all()).results as Record<string, unknown>[]).map((r) => ({ name: String(r.name), title: String(r.title ?? ''), awards: Number(r.awards), total: Number(r.total) || 0 }));

  const tender = (r: Record<string, unknown>) => ({
    id: String(r.id), title: String(r.title), url: String(r.url ?? ''), buyer: String(r.buyer ?? ''), score: Number(r.score),
    deadline: (r.deadline as string) || null, sector: String(r.sector ?? ''), status: String(r.status ?? 'new'),
  });
  const tenders = ((await db
    .prepare(
      `SELECT * FROM notices WHERE status != 'dismissed' AND score >= 50 AND first_seen >= ?
         AND COALESCE(NULLIF(substr(published_at, 1, 10), ''), substr(first_seen, 1, 10)) >= ?
         AND (deadline IS NULL OR deadline = '' OR substr(deadline, 1, 10) >= ?)
       ORDER BY score DESC LIMIT 10`,
    )
    .bind(since, day(new Date(start.getTime() - 14 * 864e5)), today)
    .all()).results as Record<string, unknown>[]).map(tender);
  const deadlines = ((await db
    .prepare(
      `SELECT * FROM notices WHERE status != 'dismissed' AND (score >= 45 OR status = 'shortlisted')
         AND substr(deadline, 1, 10) BETWEEN ? AND ?
       ORDER BY (status = 'shortlisted') DESC, deadline ASC LIMIT 10`,
    )
    .bind(today, in14)
    .all()).results as Record<string, unknown>[]).map(tender);

  const steps = ((await db
    .prepare(
      `SELECT id, kind, ref_id, title, owner, stage, next_step, next_date FROM pipeline
       WHERE next_date IS NOT NULL AND next_date != '' AND substr(next_date, 1, 10) <= ? AND stage NOT IN ('Won', 'Parked')
       ORDER BY next_date ASC LIMIT 15`,
    )
    .bind(in7)
    .all()).results as Record<string, unknown>[]).map((r) => ({
    id: String(r.id), kind: String(r.kind), ref: String(r.ref_id), title: String(r.title), owner: String(r.owner ?? ''), stage: String(r.stage),
    next_step: String(r.next_step ?? ''), next_date: String(r.next_date).slice(0, 10), overdue: String(r.next_date).slice(0, 10) < today,
  }));

  const moves = ((await db
    .prepare(`SELECT entity_id, payload, at FROM events WHERE type = 'pipeline.stage_changed' AND at >= ? ORDER BY id DESC LIMIT 20`)
    .bind(since)
    .all()).results as Record<string, unknown>[]).map((r) => {
    const p = json<{ changed?: { stage?: { from?: string; to?: string } }; record?: { title?: string } }>(r.payload, {});
    return { id: String(r.entity_id), title: p.record?.title ?? '', from: p.changed?.stage?.from ?? '', to: p.changed?.stage?.to ?? '', at: String(r.at) };
  });

  const count = async (sql: string) => Number(((await db.prepare(sql).bind(since).first()) as { n: number } | null)?.n ?? 0);
  const team = {
    orgs: await count(`SELECT COUNT(*) AS n FROM events WHERE type = 'org.created' AND at >= ?`),
    contacts: await count(`SELECT COUNT(*) AS n FROM events WHERE type = 'contact.created' AND at >= ?`),
    activities: await count(`SELECT COUNT(*) AS n FROM activities WHERE at >= ?`),
    notes: await count(`SELECT COUNT(*) AS n FROM signals WHERE source = 'team' AND first_seen >= ?`),
  };

  // Feeds whose latest run failed.
  const feedIssues = ((await db
    .prepare(
      `SELECT feed, error, started_at AS at FROM feed_runs r WHERE error IS NOT NULL AND error != '' AND started_at >= ?
         AND id = (SELECT MAX(id) FROM feed_runs WHERE feed = r.feed)`,
    )
    .bind(since)
    .all()).results as { feed: string; error: string; at: string }[]).map((f) => ({ ...f, error: String(f.error).slice(0, 160) }));

  const d = { id: isoWeek(end), period_start: sinceDay, period_end: today, rising: rising.slice(0, 8), signals, leads, tenders, deadlines, steps, moves, team, feedIssues };
  return { ...d, headline: headline(d) };
}

export type Delivery = Record<string, string>;

async function post(url: string, init: RequestInit): Promise<string> {
  try {
    const res = await fetch(url, init);
    return res.ok ? 'sent' : `error: HTTP ${res.status} ${(await res.text()).slice(0, 120)}`;
  } catch (e) {
    return `error: ${(e as Error).message}`;
  }
}

/** Sends a digest to every configured channel. Returns what happened per channel. */
export async function sendDigest(env: DigestEnv, d: Digest): Promise<Delivery> {
  const base = (env.APP_URL || 'https://flyworld.me').replace(/\/$/, '');
  const out: Delivery = {};
  out.chat = env.DIGEST_CHAT_WEBHOOK
    ? await post(env.DIGEST_CHAT_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: digestText(d, base) }) })
    : 'skipped: DIGEST_CHAT_WEBHOOK not set';
  const to = (env.DIGEST_EMAIL_TO ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  out.email = env.RESEND_API_KEY && to.length && env.DIGEST_EMAIL_FROM
    ? await post('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.RESEND_API_KEY}` },
        body: JSON.stringify({ from: env.DIGEST_EMAIL_FROM, to, subject: `market:plaice weekly: ${d.headline}`.slice(0, 180), html: digestHtml(d, base), text: digestText(d, base).replace(/<([^|>]+)\|([^>]+)>/g, '$2 ($1)').replace(/\*/g, '') }),
      })
    : 'skipped: RESEND_API_KEY, DIGEST_EMAIL_TO and DIGEST_EMAIL_FROM not all set';
  return out;
}

/**
 * Builds, stores and sends the digest. The cron run is idempotent per ISO week; a manual run
 * (`force`) gets its own id so the scheduled one still goes out.
 */
export async function runDigest(env: DigestEnv, opts: { end?: Date; days?: number; force?: boolean; send?: boolean } = {}) {
  const end = opts.end ?? new Date();
  const d = await buildDigest(env.DB, end, opts.days ?? 7);
  if (opts.force) d.id = `${d.id}-${end.toISOString().slice(11, 16).replace(':', '')}${Math.random().toString(36).slice(2, 5)}`;
  else if (await env.DB.prepare('SELECT 1 FROM digests WHERE id = ?').bind(d.id).first()) return { id: d.id, skipped: 'already built for this week' };
  const delivery = opts.send === false ? { chat: 'skipped: not sent', email: 'skipped: not sent' } : await sendDigest(env, d);
  await env.DB.prepare('INSERT INTO digests (id, period_start, period_end, data, delivery) VALUES (?, ?, ?, ?, ?)')
    .bind(d.id, d.period_start, d.period_end, JSON.stringify(d), JSON.stringify(delivery))
    .run();
  // Integrations receive it too (webhook / event log), with the headline and counts rather than the whole body.
  await recordEvent(env.DB, 'digest.created', 'digest', d.id, {
    headline: d.headline, period_start: d.period_start, period_end: d.period_end,
    counts: { rising: d.rising.length, signals: d.signals.length, leads: d.leads.length, tenders: d.tenders.length, deadlines: d.deadlines.length, steps: d.steps.length },
  });
  return { id: d.id, delivery, headline: d.headline };
}

export async function listDigests(db: D1Database) {
  const { results } = await db.prepare('SELECT id, period_start, period_end, created_at, delivery, json_extract(data, \'$.headline\') AS headline FROM digests ORDER BY created_at DESC LIMIT 52').all();
  return (results as Record<string, unknown>[]).map((r) => ({ ...r, delivery: json<Delivery>(r.delivery, {}) }));
}

export async function getDigest(db: D1Database, id: string) {
  const r = (await db.prepare('SELECT * FROM digests WHERE id = ?').bind(id).first()) as Record<string, unknown> | null;
  if (!r) throw new HttpError(404, 'Not found');
  return { ...json<Digest>(r.data, {} as Digest), created_at: r.created_at, delivery: json<Delivery>(r.delivery, {}) };
}

export function digestChannels(env: DigestEnv) {
  return {
    chat: Boolean(env.DIGEST_CHAT_WEBHOOK),
    email: Boolean(env.RESEND_API_KEY && env.DIGEST_EMAIL_TO && env.DIGEST_EMAIL_FROM),
    recipients: (env.DIGEST_EMAIL_TO ?? '').split(',').filter((s) => s.trim()).length,
  };
}
