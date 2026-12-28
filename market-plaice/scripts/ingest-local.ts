// Loads real feeds into the local development database (wrangler dev cannot reach the internet here).
// Usage: npx tsx scripts/ingest-local.ts   (after `npx wrangler d1 migrations apply market-plaice --local`)
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { openD1 } from '../test/d1-shim';
import { ensureSeeded } from '../worker/orgs';
import { ingestSignals } from '../worker/signals';
import { runFeed } from '../worker/ingest';

const dir = join(import.meta.dirname, '..', '.wrangler', 'state', 'v3', 'd1', 'miniflare-D1DatabaseObject');
const file = readdirSync(dir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
if (!file) throw new Error('No local D1 database: run `npx wrangler d1 migrations apply market-plaice --local` first');
const DB = openD1(join(dir, file));
await ensureSeeded(DB);
console.log(await ingestSignals({ DB }));
console.log(await runFeed({ DB }, 'grants'));
console.log(await runFeed({ DB }, 'ted', 30));
