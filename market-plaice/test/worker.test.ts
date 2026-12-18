import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import worker, { type Env } from '../worker/index';
import { runFeed } from '../worker/ingest';
import { makeD1 } from './d1-shim';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), 'utf8');
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;

function env(extra: Partial<Env> = {}): Env {
  return { DB: makeD1(), ASSETS: { fetch: async () => new Response('app') } as unknown as Fetcher, APP_TOKEN: 'secret', ...extra };
}
const call = (e: Env, method: string, path: string, body?: unknown, token = 'secret') =>
  worker.fetch!(new Request(`https://x.test/api/${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }) as never, e, ctx);

afterEach(() => vi.unstubAllGlobals());

describe('API', () => {
  it('requires the token, and refuses to run open without one', async () => {
    const e = env();
    expect((await call(e, 'GET', 'contacts', undefined, 'wrong')).status).toBe(401);
    expect((await call(e, 'GET', 'health', undefined, '')).status).toBe(200);
    expect((await call(env({ APP_TOKEN: undefined }), 'GET', 'contacts')).status).toBe(503);
  });

  it('tracks an org, builds its business case, and logs activity', async () => {
    const e = env();
    const p = await (await call(e, 'POST', 'pipeline', { kind: 'maker', ref_id: 'agratas', title: 'Agratas', track: 'cells' })).json() as { id: string; stage: string };
    expect(p.stage).toBe('Identified');
    // Tracking the same org twice returns the same item.
    const again = await (await call(e, 'POST', 'pipeline', { kind: 'maker', ref_id: 'agratas', title: 'Agratas', track: 'cells' })).json() as { id: string };
    expect(again.id).toBe(p.id);
    const bc = await (await call(e, 'POST', 'business_cases', { pipeline_id: p.id, problem: 'x', deal_value: '120000', probability: 140 })).json() as { deal_value: number; probability: number };
    expect(bc).toMatchObject({ deal_value: 120000, probability: 100 });
    await call(e, 'POST', 'activities', { pipeline_id: p.id, type: 'email', subject: 'Intro' });
    const moved = await (await call(e, 'PATCH', `pipeline/${p.id}`, { stage: 'Contacted' })).json() as { stage: string };
    expect(moved.stage).toBe('Contacted');
    // Deleting the pipeline item cascades to its case and activities.
    (e.DB as unknown as { raw: { exec: (s: string) => void } }).raw.exec('PRAGMA foreign_keys = ON');
    await call(e, 'DELETE', `pipeline/${p.id}`);
    expect(await (await call(e, 'GET', 'business_cases')).json()).toEqual([]);
  });

  it('escapes spreadsheet formulas in the contacts CSV', async () => {
    const e = env();
    await call(e, 'POST', 'contacts', { name: '=HYPERLINK("x")', org: 'A, B' });
    const csv = await (await call(e, 'GET', 'export/contacts.csv')).text();
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"A, B"');
  });

  it('validates input', async () => {
    const e = env();
    expect((await call(e, 'POST', 'contacts', { role: 'no name' })).status).toBe(400);
    expect((await call(e, 'PATCH', 'notices/ted:1', { status: 'bogus' })).status).toBe(400);
  });
});

describe('ingest', () => {
  it('stores battery-relevant TED notices, records the run and is idempotent', async () => {
    const e = env();
    vi.stubGlobal('fetch', async () => new Response(fx('ted'), { headers: { 'Content-Type': 'application/json' } }));
    const r1 = await runFeed(e, 'ted', 7);
    expect(r1.fetched).toBe(12);
    expect(r1.kept).toBeGreaterThan(0);
    const r2 = await runFeed(e, 'ted', 7);
    expect(r2.kept).toBe(r1.kept);
    const list = await (await call(e, 'GET', 'notices?min=0&limit=100')).json() as { total: number; notices: { tags: string[] }[] };
    expect(list.total).toBe(r1.kept);
    expect(Array.isArray(list.notices[0].tags)).toBe(true);
    const status = await (await call(e, 'GET', 'feeds')).json() as { runs: { feed: string; error: string | null }[] };
    expect(status.runs[0]).toMatchObject({ feed: 'ted', error: null });
  });

  it('records feed errors instead of throwing', async () => {
    const e = env();
    vi.stubGlobal('fetch', async () => new Response('nope', { status: 500, statusText: 'Server Error' }));
    const r = await runFeed(e, 'ted', 7);
    expect(r.error).toMatch(/500/);
  });

  it('skips SAM.gov without an API key', async () => {
    expect((await runFeed(env(), 'sam')).skipped).toMatch(/SAM_API_KEY/);
  });
});
