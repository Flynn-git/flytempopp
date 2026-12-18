# market:plaice

Global battery market intelligence for About:Energy. It replaces the earlier UK public-sector contracts prototype on flyworld.me ("GovContracts UK"), using the same idea (opportunity search, buyer contacts, suggested outreach) refocused on two tracks:

1. **Cell manufacturers**: who is building new cells and plants, and where the window is open to integrate early (before SOP, while samples and customer validation are still being set).
2. **Prospective data-platform clients**: organisations with battery-intensive programmes (automotive, drones, aerospace and eVTOL, defence, storage, robotics), plus live tenders and funding programmes.

Around both: an **opportunity tracker** per organisation, tender or programme (stage, owner, next step, activity log), a **business case builder** (problem, why now, value, cost to serve, customer return, payback, risks, decision-makers; copyable summary), contacts (import and export CSV), outreach drafting with logging, a pipeline board and a competitive landscape.

## How it works

| Part | What it is |
|---|---|
| `src/` | React + TypeScript front end (Vite). Hash routes (`#cells`, `#org-agratas`, `#opportunities`, …). |
| `worker/` | Cloudflare Worker: serves the built app and the `/api` backend. |
| `migrations/` | D1 (SQLite) schema: notices, contacts, pipeline, activities, business cases, feed runs. |
| `shared/` | Feed adapters and the battery-relevance classifier, used by the Worker, scripts and tests. |
| `src/data/` | Curated reference data: cell makers and sites, prospective clients, programmes, competitors, target roles. Seeded from public reporting to late 2026: **verify dates before quoting them.** |

**Live feeds.** A cron trigger (every 6 hours) pulls:

| Feed | Coverage | Needs |
|---|---|---|
| UK Find a Tender (OCDS API) | UK above-threshold notices | nothing |
| UK Contracts Finder (OCDS API) | UK lower-value notices | nothing |
| EU TED (API v3) | All EU/EEA notices, queried by battery, accumulator, UAV and testing CPV codes plus keywords | nothing |
| US SAM.gov (Opportunities API v2) | US federal opportunities | `SAM_API_KEY` secret (free key from a SAM.gov account) |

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
| `GET /api/feeds`, `POST /api/feeds/run?feed&days` | Feed status; run feeds now |

## Change who it is for

`src/config.ts` holds the company name and offer used in outreach and business cases.
