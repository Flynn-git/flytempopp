import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import worker, { type Env } from '../worker/index';
import { runFeed } from '../worker/ingest';
import { ingestSignals } from '../worker/signals';
import { makeD1 } from './d1-shim';
import { buildDigest, runDigest } from '../worker/digest';
import { digestHtml, digestText } from '../shared/digest';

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

describe('privacy gate', () => {
  const get = (e: Env, path: string, headers: Record<string, string> = {}) =>
    worker.fetch!(new Request(`https://x.test${path}`, { headers }) as never, e, ctx);

  it('shows only the sign-in page, never the app, without a session', async () => {
    const e = env();
    const assets = vi.spyOn(e.ASSETS, 'fetch');
    for (const path of ['/', '/index.html', '/assets/index.js', '/#cells']) {
      const res = await get(e, path);
      expect(await res.text()).toContain('Team password');
      expect(res.headers.get('X-Robots-Tag')).toContain('noindex');
    }
    expect(assets).not.toHaveBeenCalled();
    expect(await (await get(e, '/robots.txt')).text()).toContain('Disallow: /');
    // Not configured: everything is closed, not open.
    expect((await get(env({ APP_TOKEN: undefined }), '/')).status).toBe(503);
  });

  it('signs in with the team password via a cookie, and signs out', async () => {
    const e = env();
    const post = (token: string) =>
      worker.fetch!(new Request('https://x.test/login', { method: 'POST', body: new URLSearchParams({ token }) }) as never, e, ctx);
    const bad = await post('nope');
    expect(bad.status).toBe(401);
    expect(bad.headers.get('Set-Cookie')).toBeNull();

    const ok = await post('secret');
    expect(ok.status).toBe(303);
    const setCookie = ok.headers.get('Set-Cookie')!;
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/Secure/);
    const cookie = setCookie.split(';')[0];
    expect(cookie).not.toContain('secret');

    expect(await (await get(e, '/', { Cookie: cookie })).text()).toBe('app');
    expect((await get(e, '/api/contacts', { Cookie: cookie })).status).toBe(200);
    expect((await get(e, '/api/contacts', { Cookie: 'mp_session=forged' })).status).toBe(401);
    // Rotating APP_TOKEN invalidates existing sessions.
    expect((await get(env({ APP_TOKEN: 'rotated' }), '/api/contacts', { Cookie: cookie })).status).toBe(401);

    const out = await get(e, '/logout');
    expect(out.headers.get('Set-Cookie')).toMatch(/Max-Age=0/);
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

// ---------------------------------------------------------------- organisations, signals, integrations

const FIXTURE_FOR: [RegExp, string][] = [
  [/electrive\.com/, 'electrive.xml'],
  [/energy-storage\.news/, 'esn.xml'],
  [/battery-news\.de/, 'esn.xml'],
  [/gtr\.ukri\.org/, 'ukri.json'],
  [/greenhouse\.io\/v1\/boards\/factorialenergy/, 'greenhouse.json'],
  [/lever\.co\/v0\/postings\/verkor/, 'lever.json'],
  [/ashbyhq\.com\/posting-api\/job-board\/skydio/, 'ashby.json'],
];
const fakeFetch = (async (input: RequestInfo | URL) => {
  const u = String(input instanceof Request ? input.url : input);
  const hit = FIXTURE_FOR.find(([re]) => re.test(u));
  if (!hit) return new Response('{"jobs":[]}', { headers: { 'Content-Type': 'application/json' } });
  return new Response(readFileSync(new URL(`./fixtures/${hit[1]}`, import.meta.url), 'utf8'));
}) as typeof fetch;

describe('organisations', () => {
  it('seeds the curated organisations once and keeps team edits', async () => {
    const e = env();
    const orgs = await (await call(e, 'GET', 'orgs')).json() as { id: string; kind: string; source: string; aliases: string[]; data: { plants?: unknown[] } }[];
    expect(orgs.length).toBeGreaterThan(60);
    const agratas = orgs.find((o) => o.id === 'agratas')!;
    expect(agratas).toMatchObject({ kind: 'maker', source: 'seed' });
    expect(agratas.data.plants?.length).toBeGreaterThan(0);
    const edited = await (await call(e, 'PATCH', 'orgs/agratas', { priority: 'A', owner: 'Sam', data: { jobs: { ats: 'lever', board: 'bad board!' } } })).json() as { priority: string; data: { plants?: unknown[]; jobs: unknown } };
    expect(edited.priority).toBe('A');
    // Partial data edits keep the rest, and invalid job boards are dropped.
    expect(edited.data.plants?.length).toBeGreaterThan(0);
    expect(edited.data.jobs).toBeNull();
    // Archiving instead of deleting curated organisations.
    expect(await (await call(e, 'DELETE', 'orgs/agratas')).json()).toMatchObject({ archived: true });
    const again = await (await call(e, 'GET', 'orgs/agratas')).json() as { status: string; priority: string };
    expect(again).toMatchObject({ status: 'Archived', priority: 'A' });
  });

  it('creates team organisations with unique ids and validates input', async () => {
    const e = env();
    expect((await call(e, 'POST', 'orgs', { kind: 'account', name: '' })).status).toBe(400);
    expect((await call(e, 'POST', 'orgs', { kind: 'nope', name: 'X' })).status).toBe(400);
    const a = await (await call(e, 'POST', 'orgs', { kind: 'account', name: 'Inition Energy', sector: 'Energy storage', region: 'UK' })).json() as { id: string; source: string };
    const b = await (await call(e, 'POST', 'orgs', { kind: 'account', name: 'Inition Energy' })).json() as { id: string };
    expect(a).toMatchObject({ id: 'inition-energy', source: 'team' });
    expect(b.id).toBe('inition-energy-2');
    expect(await (await call(e, 'DELETE', `orgs/${b.id}`)).json()).toMatchObject({ archived: false });
  });
});

describe('signals', () => {
  it('ingests news, funding and hiring, links them to organisations and scores momentum', async () => {
    const e = env();
    await call(e, 'GET', 'orgs'); // seed
    const runs = await ingestSignals(e, undefined, fakeFetch);
    expect(runs.map((r) => r.feed)).toEqual(['news', 'funding', 'hiring']);
    for (const r of runs) expect(r.error ?? '').toBe('');
    expect(runs.every((r) => r.kept > 0)).toBe(true);

    const catl = await (await call(e, 'GET', 'signals?org=catl')).json() as { total: number; signals: { title: string; org_ids: string[] }[] };
    expect(catl.signals.some((s) => s.title.includes('CATL cells'))).toBe(true);
    const hiring = await (await call(e, 'GET', 'signals?kind=hiring&org=factorial')).json() as { signals: { title: string }[] };
    expect(hiring.signals.map((s) => s.title)).toContain('Factorial Energy is hiring: Cell Test Engineer');

    // Funding recipients that are not organisations yet are suggested as leads.
    const sugg = await (await call(e, 'GET', 'signals/suggestions')).json() as { name: string; awards: number }[];
    expect(sugg.some((s) => s.name === 'Inition Energy Ltd')).toBe(true);
    expect(sugg.some((s) => /universit/i.test(s.name))).toBe(false);
    // Adding one links its existing awards straight away.
    await call(e, 'POST', 'orgs', { kind: 'maker', name: 'Inition Energy', aliases: ['Inition Energy Ltd'] });
    const linked = await (await call(e, 'GET', 'signals?org=inition-energy')).json() as { total: number };
    expect(linked.total).toBeGreaterThan(0);

    const orgs = await (await call(e, 'GET', 'orgs')).json() as { id: string; momentum: number; signals_90d: number }[];
    expect(orgs.find((o) => o.id === 'factorial')!.signals_90d).toBeGreaterThan(0);

    // Re-running does not duplicate signals or events.
    const events1 = await (await call(e, 'GET', 'events?type=signal.matched&limit=500')).json() as { events: unknown[] };
    await ingestSignals(e, undefined, fakeFetch);
    const events2 = await (await call(e, 'GET', 'events?type=signal.matched&limit=500')).json() as { events: unknown[] };
    expect(events2.events.length).toBe(events1.events.length);
    expect(events1.events.length).toBeGreaterThan(0);
  });

  it('lets the team add, relink, dismiss and delete signals', async () => {
    const e = env();
    await call(e, 'GET', 'orgs');
    const s = await (await call(e, 'POST', 'signals', { title: 'Met their head of cell validation at The Battery Show', kind: 'note', org_ids: ['lges'] })).json() as { id: string; org_ids: string[]; status: string };
    expect(s).toMatchObject({ org_ids: ['lges'], status: 'useful' });
    const moved = await (await call(e, 'PATCH', `signals/${encodeURIComponent(s.id)}`, { org_ids: ['sdi', 'lges'] })).json() as { org_ids: string[] };
    expect(moved.org_ids.sort()).toEqual(['lges', 'sdi']);
    await call(e, 'PATCH', `signals/${encodeURIComponent(s.id)}`, { status: 'dismissed' });
    expect((await (await call(e, 'GET', 'signals?org=sdi')).json() as { total: number }).total).toBe(0);
    expect((await call(e, 'PATCH', `signals/${encodeURIComponent(s.id)}`, { status: 'bogus' })).status).toBe(400);
    expect((await call(e, 'DELETE', `signals/${encodeURIComponent('ukri:x')}`)).status).toBe(400);
    expect((await call(e, 'DELETE', `signals/${encodeURIComponent(s.id)}`)).status).toBe(200);
  });
});

describe('integrations', () => {
  it('logs changes as events that integrations can page through', async () => {
    const e = env();
    const c = await (await call(e, 'POST', 'contacts', { name: 'Ada', org: 'CATL' })).json() as { id: string };
    const p = await (await call(e, 'POST', 'pipeline', { kind: 'maker', ref_id: 'catl', title: 'CATL', track: 'cells' })).json() as { id: string };
    await call(e, 'PATCH', `pipeline/${p.id}`, { stage: 'Contacted' });
    await call(e, 'PATCH', `pipeline/${p.id}`, { stage: 'Contacted' }); // no change, no event
    await call(e, 'DELETE', `contacts/${c.id}`);
    const all = await (await call(e, 'GET', 'events?limit=500')).json() as { events: { id: number; type: string; payload: { changed?: { stage?: { from: string; to: string } } } }[]; next: number };
    const types = all.events.map((x) => x.type);
    expect(types).toEqual(expect.arrayContaining(['contact.created', 'pipeline.created', 'pipeline.stage_changed', 'contact.deleted']));
    expect(types.filter((t) => t === 'pipeline.stage_changed')).toHaveLength(1);
    expect(all.events.find((x) => x.type === 'pipeline.stage_changed')!.payload.changed!.stage).toEqual({ from: 'Identified', to: 'Contacted' });
    const after = await (await call(e, 'GET', `events?after=${all.next}`)).json() as { events: unknown[] };
    expect(after.events).toEqual([]);
  });

  it('pushes events to a signed webhook and retries failures', async () => {
    const e = env({ WEBHOOK_URL: 'https://hooks.example/mp', WEBHOOK_SECRET: 'shh' });
    await call(e, 'POST', 'contacts', { name: 'Ada' });
    const sent: { body: string; sig: string | null }[] = [];
    let up = false;
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      if (!up) return new Response('down', { status: 503 });
      sent.push({ body: String(init.body), sig: new Headers(init.headers).get('X-Market-Place-Signature') });
      return new Response('ok');
    });
    const first = await (await call(e, 'POST', 'integrations/deliver')).json() as { delivered: number; error?: string };
    expect(first).toMatchObject({ delivered: 0, error: 'HTTP 503' });
    up = true;
    const second = await (await call(e, 'POST', 'integrations/deliver')).json() as { delivered: number };
    expect(second.delivered).toBeGreaterThan(0);
    const { createHmac } = await import('node:crypto');
    expect(sent[0].sig).toBe(`sha256=${createHmac('sha256', 'shh').update(sent[0].body).digest('hex')}`);
    const status = await (await call(e, 'GET', 'integrations')).json() as { webhook: { configured: boolean; pending: number } };
    expect(status.webhook).toMatchObject({ configured: true, pending: 0 });
  });

  it('syncs organisations in from a CRM by external id, then by name', async () => {
    const e = env();
    await call(e, 'GET', 'orgs');
    const r1 = await (await call(e, 'POST', 'sync/orgs', { system: 'hubspot', records: [
      { external_id: '101', name: 'CATL', owner: 'Priya', url: 'https://app.hubspot.com/x/101' },
      { external_id: '102', name: 'Brand New Drones Ltd', sector: 'Drones & UAS', region: 'UK' },
      { name: 'No id' },
    ] })).json() as { created: number; updated: number; linked: number; errors: string[] };
    expect(r1).toMatchObject({ created: 1, updated: 1, linked: 1 });
    expect(r1.errors).toHaveLength(1);
    expect((await (await call(e, 'GET', 'orgs/catl')).json() as { owner: string }).owner).toBe('Priya');
    // Second sync finds the same records by external id, even after a rename in the CRM.
    const r2 = await (await call(e, 'POST', 'sync/orgs', { system: 'hubspot', records: [{ external_id: '102', name: 'Brand New Drones' }] })).json() as { created: number; updated: number };
    expect(r2).toMatchObject({ created: 0, updated: 1 });
    const refs = await (await call(e, 'GET', 'external_refs?system=hubspot')).json() as { entity_id: string; external_id: string }[];
    expect(refs.map((r) => r.external_id).sort()).toEqual(['101', '102']);
    expect((await call(e, 'POST', 'sync/orgs', { system: 'Hub Spot!', records: [] })).status).toBe(400);
  });
});

describe('worker entry module', () => {
  it('exports only the default handler (Workers treat every named value export as an entrypoint)', async () => {
    const mod = await import('../worker/index');
    expect(Object.keys(mod)).toEqual(['default']);
  });

  it('runs tenders and signals on their own schedules', async () => {
    const e = env();
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      seen.push(String(input instanceof Request ? input.url : input));
      return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
    });
    const run = async (cron: string) => {
      const waits: Promise<unknown>[] = [];
      await worker.scheduled!({ cron } as ScheduledController, e, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as unknown as ExecutionContext);
      await Promise.all(waits);
    };
    await run('47 */6 * * *');
    expect(seen.some((u) => /ukri|electrive/.test(u))).toBe(true);
    expect(seen.some((u) => /ted\.europa/.test(u))).toBe(false);
    seen.length = 0;
    await run('17 */6 * * *');
    expect(seen.some((u) => /ted\.europa/.test(u))).toBe(true);
    expect(seen.some((u) => /ukri/.test(u))).toBe(false);
  });
});

describe('weekly digest', () => {
  const END = new Date('2026-12-29T07:05:00Z');

  it('summarises the week: rising organisations, signals, leads, tenders, deadlines, next steps and moves', async () => {
    const e = env();
    await call(e, 'GET', 'orgs'); // seed
    await ingestSignals(e, undefined, fakeFetch);
    await call(e, 'POST', 'notices', { title: 'Battery cell test and characterisation services', buyer: 'Dstl', deadline: '2027-01-05', score: 80, sector: 'Defence' });
    const p = await (await call(e, 'POST', 'pipeline', { kind: 'maker', ref_id: 'catl', title: 'CATL', track: 'cells', owner: 'Sam', next_step: 'Send pilot plan', next_date: '2026-12-20' })).json() as { id: string };
    await call(e, 'PATCH', `pipeline/${p.id}`, { stage: 'Contacted' });
    await call(e, 'POST', 'signals', { title: 'Met their validation lead', org_ids: ['catl'] });

    const d = await buildDigest(e.DB, END);
    expect(d.id).toBe('2026-W53');
    expect(d.period_start).toBe('2026-12-22');
    expect(d.rising.length).toBeGreaterThan(0);
    expect(d.rising.every((o) => o.momentum > 0)).toBe(true);
    expect(d.signals.length).toBeGreaterThan(0);
    expect(d.signals.every((s) => s.orgs.length > 0)).toBe(true);
    expect(d.signals.some((s) => s.title === 'Met their validation lead')).toBe(true);
    expect(d.leads.every((l) => !/universit/i.test(l.name))).toBe(true);
    expect(d.deadlines.map((t) => t.title)).toContain('Battery cell test and characterisation services');
    expect(d.steps[0]).toMatchObject({ title: 'CATL', owner: 'Sam', overdue: true });
    expect(d.moves[0]).toMatchObject({ title: 'CATL', from: 'Identified', to: 'Contacted' });
    expect(d.team.notes).toBe(1);
    expect(d.headline).toMatch(/new signal/);

    // Renderings escape what feeds and the team write.
    const evil = { ...d, signals: [{ ...d.signals[0], title: '<script>x</script>', url: 'javascript:alert(1)' }] };
    const html = digestHtml(evil, 'https://app.test');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('https://app.test/#digest-2026-W53');
    const text = digestText(evil, 'https://app.test');
    expect(text).toContain('&lt;script&gt;');
    expect(text).toContain('<https://app.test/#org-');
  });

  it('builds once per week on the cron, sends to chat and email, and records an event', async () => {
    const sent: { url: string; body: Record<string, unknown>; auth: string | null }[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')), auth: new Headers(init?.headers).get('Authorization') });
      return new Response('ok');
    });
    const e = env({ DIGEST_CHAT_WEBHOOK: 'https://hooks.example/abc', RESEND_API_KEY: 're_test', DIGEST_EMAIL_TO: 'a@x.test, b@x.test', DIGEST_EMAIL_FROM: 'Market:Place <digest@x.test>' });
    await call(e, 'GET', 'orgs');
    const first = await runDigest(e, { end: END });
    expect(first.delivery).toEqual({ chat: 'sent', email: 'sent' });
    expect(sent.map((s) => s.url)).toEqual(['https://hooks.example/abc', 'https://api.resend.com/emails']);
    expect(String(sent[0].body.text)).toContain('Market:Place weekly digest');
    expect(sent[1].body).toMatchObject({ to: ['a@x.test', 'b@x.test'], from: 'Market:Place <digest@x.test>' });
    expect(sent[1].auth).toBe('Bearer re_test');
    // Same week again: nothing new is sent.
    expect(await runDigest(e, { end: END })).toMatchObject({ skipped: expect.any(String) });
    expect(sent.length).toBe(2);
    const ev = await (await call(e, 'GET', 'events?type=digest.*')).json() as { events: { entity_id: string }[] };
    expect(ev.events.map((x) => x.entity_id)).toEqual(['2026-W53']);
  });

  it('serves history, previews, email HTML and on-demand runs over the API', async () => {
    const e = env();
    await call(e, 'GET', 'orgs');
    expect((await call(e, 'GET', 'digests/preview')).status).toBe(200);
    const made = await (await call(e, 'POST', 'digests', { send: false })).json() as { id: string; delivery: Record<string, string> };
    expect(made.id).toMatch(/^\d{4}-W\d\d-/);
    expect(made.delivery.chat).toMatch(/^skipped/);
    const list = await (await call(e, 'GET', 'digests')).json() as { id: string; headline: string }[];
    expect(list[0].id).toBe(made.id);
    const one = await (await call(e, 'GET', `digests/${made.id}`)).json() as { headline: string; rising: unknown[] };
    expect(one.headline).toBe(list[0].headline);
    const email = await call(e, 'GET', `digests/${made.id}/email`);
    expect(email.headers.get('Content-Type')).toMatch(/text\/html/);
    expect(await email.text()).toContain('Weekly digest');
    expect((await call(e, 'GET', 'digests/nope')).status).toBe(404);
    const integ = await (await call(e, 'GET', 'integrations')).json() as { digest: { chat: boolean; email: boolean } };
    expect(integ.digest).toEqual({ chat: false, email: false, recipients: 0 });
  });
});

describe('schedules', () => {
  it('wrangler.jsonc declares the crons the Worker dispatches on', () => {
    const cfg = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    const src = readFileSync(new URL('../worker/index.ts', import.meta.url), 'utf8');
    const crons = JSON.parse(cfg.match(/"crons":\s*(\[[^\]]*\])/)![1]) as string[];
    for (const name of ['SIGNALS_CRON', 'DIGEST_CRON']) {
      const v = src.match(new RegExp(`const ${name} = '([^']+)'`))![1];
      expect(crons).toContain(v);
    }
    expect(crons).toHaveLength(3);
  });

  it('the Monday cron builds and stores the digest', async () => {
    const e = env();
    await worker.scheduled!({ cron: '5 7 * * 1' } as ScheduledController, e, { waitUntil: async (p: Promise<unknown>) => p } as unknown as ExecutionContext);
    await new Promise((r) => setTimeout(r, 50));
    const list = await (await call(e, 'GET', 'digests')).json() as unknown[];
    expect(list).toHaveLength(1);
  });
});

describe('public icons', () => {
  it('serves the icons and manifest without sign-in, and nothing else', async () => {
    const e = env({ ASSETS: { fetch: async (r: Request) => new Response(`asset ${new URL(r.url).pathname}`) } as unknown as Fetcher });
    const get = (p: string) => worker.fetch!(new Request(`https://x.test${p}`) as never, e, ctx);
    for (const p of ['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/site.webmanifest']) {
      const r = await get(`${p}?v=2`);
      expect(await r.text()).toBe(`asset ${p}`);
      expect(r.headers.get('X-Robots-Tag')).toMatch(/noindex/);
    }
    for (const p of ['/', '/index.html', '/assets/index.js', '/favicon.svg/../index.html']) expect(await (await get(p)).text()).toContain('Sign in');
    const page = await (await get('/')).text();
    expect(page).toContain('href="/favicon.svg?v=2"');
  });
});
