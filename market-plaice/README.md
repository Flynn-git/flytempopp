# market:plaice

Global battery market intelligence for About:Energy. It replaces the earlier UK public-sector contracts prototype on flyworld.me ("GovContracts UK"), using the same idea (opportunity search, buyer contacts, suggested outreach) refocused on two tracks:

1. **Cell manufacturers**: who is building new cells and plants, and where the window is open to integrate early (before SOP, while samples and customer validation are still being set).
2. **Prospective data-platform clients**: organisations with battery-intensive programmes (automotive, drones, aerospace and eVTOL, defence, storage, robotics), plus live tenders and funding programmes.

Every organisation is an editable record in the shared database (priority, owner, status, aliases, notes, job board), seeded from the curated list and open to additions. **Buying signals** (industry news, UK funding awards, battery hiring, team intel) are matched to organisations and roll up into a **why now** score, and funding recipients nobody tracks yet show up as **new leads**. An **integration layer** (event log, signed webhook, inbound sync, record links) keeps the app ready for a CRM without depending on one.

Around both: an **opportunity tracker** per organisation, tender or programme (stage, owner, next step, activity log), a **business case builder** (problem, why now, value, cost to serve, customer return, payback, risks, decision-makers; copyable summary), contacts (import and export CSV), outreach drafting with logging, a pipeline board and a competitive landscape.

## How it works

| Part | What it is |
|---|---|
| `src/` | React + TypeScript front end (Vite). Hash routes (`#cells`, `#org-agratas`, `#opportunities`, …). |
| `worker/` | Cloudflare Worker: serves the built app and the `/api` backend. |
| `migrations/` | D1 (SQLite) schema: notices, contacts, pipeline, activities, business cases, feed runs, organisations, signals, events, external references. |
| `shared/` | Feed and signal adapters, the battery-relevance classifier and organisation matching, used by the Worker, scripts and tests. |
| `shared/data/`, `src/data/` | Curated reference data: cell makers and sites, prospective clients, programmes, competitors, target roles. Seeded from public reporting to late 2026: **verify dates before quoting them.** The organisation list seeds the `orgs` table once; after that the database is the source of truth. |

**Live feeds.** A cron trigger (every 6 hours) pulls:

| Feed | Coverage | Needs |
|---|---|---|
| UK Find a Tender (OCDS API) | UK above-threshold notices | nothing |
| UK Contracts Finder (OCDS API) | UK lower-value notices | nothing |
| EU TED (API v3) | All EU/EEA notices, queried by battery, accumulator, UAV and testing CPV codes plus keywords | nothing |
| US SAM.gov (Opportunities API v2) | US federal opportunities | `SAM_API_KEY` secret (free key from a SAM.gov account) |
| US Grants.gov (search2 API) | Forecast and posted federal funding calls on batteries and storage | nothing |

**Signals.** A second cron (every 6 hours, 30 minutes after the tenders) pulls:

| Source | What it gives | How it is matched |
|---|---|---|
| electrive, Energy-Storage.news, Battery-News (RSS) | Industry news | Whole-word mention of an organisation's name or alias (case-sensitive; ambiguous names such as "ION" need a company word after them) |
| UKRI Gateway to Research (API v3) | UK battery funding awards this year and last, scored for data, modelling and testing fit | Lead company name or alias |
| Greenhouse, Lever and Ashby job boards | Open battery roles at organisations with a job board set; modelling, test and validation roles score highest | Always that organisation |
| Team | Intel logged by hand ("Log intel") | Linked by hand |

Signals can be marked useful, dismissed or re-linked. An organisation's **why now** score (0–100) adds up its recent signals, weighted by type and score, halving every 30 days. Unlinked funding recipients (companies, not universities) are listed under Signals → New leads, one click from becoming an organisation. Sources were chosen for terms that allow this use; Google News is not used for that reason.
Each notice is scored 0–100 by `shared/classify.ts` (battery terms in eight EU languages, CPV codes, testing and modelling fit, battery-intensive sectors, penalties for commodity purchases) and assigned to the cell or client track. Notices under 35 are not stored. Every score shows its reasons in the UI.

**Access.** The whole site is private. The Worker runs before every request (pages, scripts and data included), and anyone without a session sees only a sign-in page asking for the team password (`APP_TOKEN`). Signing in sets an HttpOnly session cookie for 30 days; rotating `APP_TOKEN` signs everyone out. Scripts can use `Authorization: Bearer <APP_TOKEN>` on `/api`. Only `/api/health` and the sign-in page are public. Every response carries `X-Robots-Tag: noindex`, `robots.txt` disallows everything, preview URLs are off, and if `APP_TOKEN` is not set the site is closed (503), not open. For named user sign-in, put the site behind Cloudflare Access as well (Zero Trust → Access → Applications); no code change needed.

**Without the backend** (a static preview, or offline) the app runs in local mode: reference data, tracker, business cases and contacts work and are kept in that browser only; live tenders need the backend.

## Develop

```sh
npm install
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply market-plaice --local
npm run build && npx wrangler dev        # http://localhost:8787, token: dev-token
npm test                                  # classifier, feed parsers (real saved responses), API + ingest on SQLite
```

`npm run dev` runs the front end alone on Vite (local mode, no API).

Fill the local database with real notices (the local Workers runtime may not have outbound network):

```sh
node --experimental-strip-types scripts/backfill.ts 30 > backfill.sql
npx wrangler d1 execute market-plaice --local --file backfill.sql
```

Or load signals, Grants.gov and recent TED notices straight into the local database: `npx tsx scripts/ingest-local.ts` (add `NODE_USE_ENV_PROXY=1` behind a proxy).

`scripts/probe-feeds.ts` prints what the classifier keeps from each live feed, for tuning.

## Deploy (Cloudflare)

**From GitHub (recommended).** In the repository's **Settings → Secrets and variables → Actions**, add:

| Name | Kind | Value |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Secret | A Custom API token (not the Global API Key) with Account: Workers Scripts Edit, D1 Edit, Account Settings Read; Zone: Zone Read, DNS Edit, Workers Routes Edit |
| `CLOUDFLARE_ACCOUNT_ID` | Secret | From the Cloudflare dashboard (account home, right-hand column, or the URL) |
| `MARKET_PLAICE_APP_TOKEN` | Secret | The team password for the app: a long random string |
| `SAM_API_KEY` | Secret, optional | Enables the US SAM.gov feed |
| `MARKET_PLAICE_DOMAIN` | Variable, optional | `flyworld.me` |

Then merge to `main` (or, once the workflow is on `main`, run **Actions → market:plaice → Run workflow**). `scripts/deploy-ci.sh` creates the D1 database if it does not exist, applies migrations, attaches the domain if its zone is on the same Cloudflare account, deploys, sets the secrets and starts the first feed run. It is safe to re-run.

If the domain is not on Cloudflare yet (the old site was served through Lovable), add it under **Domains → Add a domain**, switch the nameservers at your registrar to the two Cloudflare gives you, remove the domain from the Lovable project, then re-run the workflow.

**By hand.**

```sh
npx wrangler d1 create market-plaice        # paste the database_id into wrangler.jsonc
npx wrangler d1 migrations apply market-plaice --remote
npx wrangler secret put APP_TOKEN
npx wrangler secret put SAM_API_KEY          # optional
npm run build && npx wrangler deploy
```

Workers' free plan limits CPU time per invocation; if feed runs hit it, use the paid plan or lower the page caps in `worker/ingest.ts`.

## API

| Method and path | Purpose |
|---|---|
| `GET /api/health` | Up check (no token) |
| `GET /api/notices?track&region&sector&q&min&open=1&status&sort=score\|deadline\|new` | Search stored notices |
| `GET /api/notices/:id`, `PATCH /api/notices/:id {status}` | One notice; shortlist or dismiss |
| `POST /api/notices` | Add an opportunity by hand |
| `GET/POST /api/{contacts,pipeline,activities,business_cases}`, `PATCH/DELETE …/:id` | Team data |
| `GET /api/export/contacts.csv` | Contacts export (formula-safe) |
| `GET /api/feeds`, `POST /api/feeds/run?feed&days` | Feed status; run feeds now (`feed` can also be `news`, `funding` or `hiring`) |
| `GET/POST /api/orgs`, `GET/PATCH/DELETE /api/orgs/:id` | Organisations (DELETE archives curated ones) |
| `GET /api/signals?org&kind&status&matched&days&min&q&sort`, `POST /api/signals`, `PATCH/DELETE /api/signals/:id` | Signals; log intel; mark or re-link |
| `GET /api/signals/suggestions` | New leads from funding |
| `GET /api/events?after&limit&type` | Change log for integrations (`type=org.*` filters) |
| `GET /api/integrations`, `POST /api/integrations/deliver` | Webhook and sync status; deliver pending events now |
| `POST /api/sync/orgs {system, records:[{external_id, url?, name, …}]}` | Inbound sync from a CRM |
| `GET/POST /api/external_refs`, `DELETE …/:id` | Links from records to other systems |

## Weekly digest

Every Monday at 07:05 UTC the Worker builds a digest of the previous seven days and keeps it (Signals → Weekly digest, `#digest`):

- **Why now: heating up**: organisations whose why-now score rose, with this week's signal count and owner.
- **Top signals** on tracked organisations, team intel and items marked useful first.
- **New leads** from UK funding, **new tenders** (score 50+), and **deadlines** in the next 14 days (shortlisted first).
- **Next steps due** within 7 days or overdue, by owner, and **pipeline moves**.
- Team activity and any feed that failed.

The page also shows a live preview of the week so far, can save a snapshot, and copies the digest as a formatted email.

Delivery is optional and needs no code change:

| Channel | Worker secrets |
|---|---|
| Slack or Google Chat channel | `DIGEST_CHAT_WEBHOOK`: the channel's incoming-webhook URL (receives `{"text": …}`) |
| Email via [Resend](https://resend.com) | `RESEND_API_KEY`, `DIGEST_EMAIL_TO` (comma-separated), `DIGEST_EMAIL_FROM` (an address on a domain verified in Resend, e.g. `market:plaice <digest@flyworld.me>`) |
| Webhook / event log | automatic: a `digest.created` event with the headline and counts |

**Email setup from GitHub.** Add the repository secrets `RESEND_API_KEY` (a Resend key with *Full access*) and `DIGEST_EMAIL_TO`, then re-run the deploy. `scripts/setup-email.ts` does the rest:
- registers the domain (`MARKET_PLAICE_DOMAIN`, or the `DIGEST_EMAIL_DOMAIN` variable) with Resend in the EU region;
- adds its DKIM, SPF and bounce MX records on the `send.` and `resend._domainkey.` subdomains to the Cloudflare zone, never touching existing records or the root domain's mail;
- asks Resend to verify the domain, then sets the Worker secrets.

If the Cloudflare token lacks *Zone: DNS Edit*, the run summary lists the records to add by hand. The sender defaults to `market:plaice <digest@<domain>>`; set the `DIGEST_EMAIL_FROM` variable to change it. `DIGEST_CHAT_WEBHOOK`, `WEBHOOK_URL` and `WEBHOOK_SECRET` repository secrets are copied to the Worker the same way.

Links in the digest point at `APP_URL` (set in `wrangler.jsonc`). With a channel set up, the digest page also has **Send now**. API: `GET /api/digests`, `GET /api/digests/preview?days=7`, `GET /api/digests/:id`, `GET /api/digests/:id/email` (HTML), `POST /api/digests {send}`.

## Integrations (CRM-ready)

No CRM is assumed. Three pieces make one easy to add later, with no change to the app:

1. **Event log.** Every change is recorded in `events`: `org.created/updated/archived/deleted`, `contact.*`, `pipeline.created`, `pipeline.stage_changed` (with from and to), `business_case.*`, `activity.created`, `signal.matched`, `notice.*`. A sync job pages through `GET /api/events?after=<last id>`.
2. **Webhook.** Set Worker secrets `WEBHOOK_URL` and `WEBHOOK_SECRET` and each event is POSTed as JSON right after the change (and retried by the cron, up to 8 times). The body is signed: `X-Market-Plaice-Signature: sha256=<hex HMAC-SHA256 of the body with WEBHOOK_SECRET>`. Works with Zapier, Make, n8n or a small function in front of HubSpot, Salesforce or Pipedrive.
3. **Inbound sync and record links.** `POST /api/sync/orgs` creates or updates organisations from a CRM export, matched first by the CRM id stored in `external_refs`, then by normalised name. Any organisation (or contact, or pipeline item) can also carry hand-added links to its CRM record, shown under "In other systems".

```bash
npx wrangler secret put WEBHOOK_URL
```

```bash
npx wrangler secret put WEBHOOK_SECRET
```

## Change who it is for

`src/config.ts` holds the company name and offer used in outreach and business cases.
