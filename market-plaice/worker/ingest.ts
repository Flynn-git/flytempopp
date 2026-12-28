// Pulls each procurement feed, classifies notices for battery relevance and upserts the keepers into D1.
import { classify, KEEP_THRESHOLD } from '../shared/classify';
import { fetchCf, fetchFts, fetchGrants, fetchSam, fetchTed, type FeedId, type Notice } from '../shared/feeds';

export interface FeedEnv {
  DB: D1Database;
  /** api.sam.gov key (free, from a SAM.gov account). Without it the US feed is skipped. */
  SAM_API_KEY?: string;
}

const DEFAULT_DAYS = 14;
const MAX_DAYS = 60;

// Page caps keep each run inside Workers subrequest and CPU limits; runs every 6 h, so the
// next run picks up anything a capped run missed (it starts from the last successful run).
const RUNNERS: Record<FeedId, (env: FeedEnv, since: Date) => Promise<Notice[]> | null> = {
  fts: (_e, since) => fetchFts(fetch, since, 10),
  cf: (_e, since) => fetchCf(fetch, since, 10),
  ted: (_e, since) => fetchTed(fetch, since, 3),
  sam: (e, since) => (e.SAM_API_KEY ? fetchSam(fetch, since, e.SAM_API_KEY) : null),
  grants: () => fetchGrants(fetch),
};

async function sinceFor(env: FeedEnv, feed: FeedId, days?: number): Promise<Date> {
  if (days) return new Date(Date.now() - Math.min(days, MAX_DAYS) * 864e5);
  const last = await env.DB.prepare(
    `SELECT started_at FROM feed_runs WHERE feed = ? AND error IS NULL AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`,
  )
    .bind(feed)
    .first<{ started_at: string }>();
  // One day of overlap: feeds publish late and upserts are idempotent.
  return last ? new Date(Date.parse(last.started_at) - 864e5) : new Date(Date.now() - DEFAULT_DAYS * 864e5);
}

const UPSERT = `INSERT INTO notices
  (id, feed, title, description, buyer, country, region, url, published_at, deadline, value, currency, cpv, notice_type, score, track, sector, tags, reasons)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT (id) DO UPDATE SET
    title = excluded.title, description = excluded.description, buyer = excluded.buyer, url = excluded.url,
    deadline = excluded.deadline, value = excluded.value, currency = excluded.currency, cpv = excluded.cpv,
    notice_type = excluded.notice_type, score = excluded.score, track = excluded.track, sector = excluded.sector,
    tags = excluded.tags, reasons = excluded.reasons, updated_at = datetime('now')`;

export interface FeedResult {
  feed: FeedId;
  fetched: number;
  kept: number;
  skipped?: string;
  error?: string;
}

export async function runFeed(env: FeedEnv, feed: FeedId, days?: number): Promise<FeedResult> {
  const since = await sinceFor(env, feed, days);
  const pending = RUNNERS[feed](env, since);
  if (!pending) return { feed, fetched: 0, kept: 0, skipped: 'SAM_API_KEY not set' };

  const started = new Date().toISOString();
  const run = await env.DB.prepare(`INSERT INTO feed_runs (feed, started_at) VALUES (?, ?) RETURNING id`).bind(feed, started).first<{ id: number }>();
  try {
    const notices = await pending;
    const stmt = env.DB.prepare(UPSERT);
    const keep = notices
      .map((n) => ({ n, c: classify({ title: n.title, description: n.description, cpv: n.cpv, buyer: n.buyer }) }))
      .filter((x) => x.c.score >= KEEP_THRESHOLD);
    const statements = keep.map(({ n, c }) =>
      stmt.bind(
        n.id, n.feed, n.title, n.description, n.buyer, n.country, n.region, n.url, n.publishedAt, n.deadline, n.value, n.currency,
        JSON.stringify(n.cpv), n.noticeType, c.score, c.track, c.sector, JSON.stringify(c.tags), JSON.stringify(c.reasons),
      ),
    );
    for (let i = 0; i < statements.length; i += 50) await env.DB.batch(statements.slice(i, i + 50));
    await env.DB.prepare(`UPDATE feed_runs SET finished_at = ?, fetched = ?, kept = ? WHERE id = ?`)
      .bind(new Date().toISOString(), notices.length, keep.length, run!.id)
      .run();
    return { feed, fetched: notices.length, kept: keep.length };
  } catch (e) {
    const error = (e as Error).message.slice(0, 500);
    await env.DB.prepare(`UPDATE feed_runs SET finished_at = ?, error = ? WHERE id = ?`).bind(new Date().toISOString(), error, run!.id).run();
    return { feed, fetched: 0, kept: 0, error };
  }
}

export async function ingest(env: FeedEnv, opts: { only?: FeedId; days?: number }): Promise<FeedResult[]> {
  const feeds = (opts.only ? [opts.only] : (['fts', 'cf', 'ted', 'sam', 'grants'] as FeedId[])).filter((f) => f in RUNNERS);
  // Sequential: Contracts Finder rate-limits bursts, and it keeps concurrent subrequests low.
  const out: FeedResult[] = [];
  for (const f of feeds) out.push(await runFeed(env, f, opts.days));
  return out;
}
