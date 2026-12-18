// Fetch live feeds from this machine and write SQL that upserts the battery-relevant notices.
// Useful for a first fill after deploy, or for local development when the Worker runtime has no network.
//   NODE_USE_ENV_PROXY=1 node --experimental-strip-types scripts/backfill.ts [days] > backfill.sql
//   npx wrangler d1 execute market-plaice --local --file backfill.sql     (or --remote)
import { fetchCf, fetchFts, fetchSam, fetchTed, type Notice } from '../shared/feeds.ts';
import { classify, KEEP_THRESHOLD } from '../shared/classify.ts';

const days = Number(process.argv[2] ?? 14);
const since = new Date(Date.now() - days * 864e5);
const q = (v: unknown) => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

const jobs: [string, () => Promise<Notice[]>][] = [
  ['fts', () => fetchFts(fetch, since, 40)],
  ['cf', () => fetchCf(fetch, since, 20)],
  ['ted', () => fetchTed(fetch, since, 6)],
];
if (process.env.SAM_API_KEY) jobs.push(['sam', () => fetchSam(fetch, since, process.env.SAM_API_KEY!)]);

const out: string[] = [];
for (const [feed, run] of jobs) {
  const started = new Date().toISOString();
  try {
    const ns = await run();
    const keep = ns.map((n) => ({ n, c: classify({ title: n.title, description: n.description, cpv: n.cpv, buyer: n.buyer }) })).filter((x) => x.c.score >= KEEP_THRESHOLD);
    for (const { n, c } of keep) {
      out.push(
        `INSERT INTO notices (id, feed, title, description, buyer, country, region, url, published_at, deadline, value, currency, cpv, notice_type, score, track, sector, tags, reasons) VALUES (${[
          n.id, n.feed, n.title, n.description, n.buyer, n.country, n.region, n.url, n.publishedAt, n.deadline, n.value, n.currency,
          JSON.stringify(n.cpv), n.noticeType, c.score, c.track, c.sector, JSON.stringify(c.tags), JSON.stringify(c.reasons),
        ].map(q).join(', ')}) ON CONFLICT (id) DO UPDATE SET score = excluded.score, track = excluded.track, sector = excluded.sector, tags = excluded.tags, reasons = excluded.reasons, deadline = excluded.deadline, updated_at = datetime('now');`,
      );
    }
    out.push(`INSERT INTO feed_runs (feed, started_at, finished_at, fetched, kept) VALUES (${q(feed)}, ${q(started)}, ${q(new Date().toISOString())}, ${ns.length}, ${keep.length});`);
    console.error(`${feed}: fetched ${ns.length}, kept ${keep.length}`);
  } catch (e) {
    console.error(`${feed}: FAILED ${(e as Error).message}`);
  }
}
console.log(out.join('\n'));
