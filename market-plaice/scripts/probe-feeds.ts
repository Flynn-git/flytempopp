// Pull live feeds and print what the classifier keeps. Usage:
//   NODE_USE_ENV_PROXY=1 node --experimental-strip-types scripts/probe-feeds.ts [days] [--all]
import { fetchCf, fetchFts, fetchTed, type Notice } from '../shared/feeds.ts';
import { classify, KEEP_THRESHOLD } from '../shared/classify.ts';

const days = Number(process.argv[2] ?? 7);
const since = new Date(Date.now() - days * 864e5);
const show = (label: string, ns: Notice[]) => {
  const scored = ns.map((n) => ({ n, c: classify({ title: n.title, description: n.description, cpv: n.cpv, buyer: n.buyer }) }));
  const kept = scored.filter((x) => x.c.score >= KEEP_THRESHOLD).sort((a, b) => b.c.score - a.c.score);
  console.log(`\n== ${label}: ${ns.length} fetched, ${kept.length} kept`);
  for (const { n, c } of process.argv.includes('--all') ? kept : kept.slice(0, 25))
    console.log(`${String(c.score).padStart(3)} ${c.track.padEnd(7)} ${c.sector.slice(0, 18).padEnd(18)} ${n.country.slice(0, 3)} ${n.deadline ?? '          '} ${n.title.slice(0, 90)}`);
};
for (const [label, run] of [
  ['Find a Tender', () => fetchFts(fetch, since, 15)],
  ['Contracts Finder', () => fetchCf(fetch, since, 15)],
  ['TED', () => fetchTed(fetch, since, 3)],
] as const) {
  try { show(label, await run()); } catch (e) { console.log(`== ${label} FAILED: ${(e as Error).message}`); }
}
