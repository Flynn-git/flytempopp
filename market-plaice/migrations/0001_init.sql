-- market:plaice schema. Apply with: npx wrangler d1 migrations apply market-plaice [--local|--remote]

-- Procurement notices ingested from live feeds, plus opportunities the team adds by hand (feed = 'manual').
CREATE TABLE notices (
  id            TEXT PRIMARY KEY,           -- `${feed}:${native id}`
  feed          TEXT NOT NULL,              -- fts | cf | ted | sam | manual
  title         TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  buyer         TEXT NOT NULL DEFAULT '',
  country       TEXT NOT NULL DEFAULT '',
  region        TEXT NOT NULL DEFAULT '',
  url           TEXT NOT NULL DEFAULT '',
  published_at  TEXT NOT NULL DEFAULT '',
  deadline      TEXT,
  value         REAL,
  currency      TEXT,
  cpv           TEXT NOT NULL DEFAULT '[]',  -- JSON array
  notice_type   TEXT NOT NULL DEFAULT '',
  score         INTEGER NOT NULL DEFAULT 0,
  track         TEXT NOT NULL DEFAULT 'clients',
  sector        TEXT NOT NULL DEFAULT 'Other',
  tags          TEXT NOT NULL DEFAULT '[]',  -- JSON array
  reasons       TEXT NOT NULL DEFAULT '[]',  -- JSON array
  status        TEXT NOT NULL DEFAULT 'new', -- new | shortlisted | dismissed
  first_seen    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX notices_score ON notices (score DESC);
CREATE INDEX notices_deadline ON notices (deadline);
CREATE INDEX notices_track ON notices (track, region);

-- People the team targets. org_id points at a manufacturer or account id from the reference data, or is free text.
CREATE TABLE contacts (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT '',
  org         TEXT NOT NULL DEFAULT '',
  org_id      TEXT,
  email       TEXT NOT NULL DEFAULT '',
  phone       TEXT NOT NULL DEFAULT '',
  linkedin    TEXT NOT NULL DEFAULT '',
  notes       TEXT NOT NULL DEFAULT '',
  owner       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX contacts_org ON contacts (org_id);

-- Pipeline: one row per tracked target (a manufacturer, account or notice).
CREATE TABLE pipeline (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,               -- maker | account | notice
  ref_id      TEXT NOT NULL,
  title       TEXT NOT NULL,
  track       TEXT NOT NULL,               -- cells | clients
  stage       TEXT NOT NULL DEFAULT 'Identified',
  owner       TEXT NOT NULL DEFAULT '',
  next_step   TEXT NOT NULL DEFAULT '',
  next_date   TEXT,
  value       REAL,
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (kind, ref_id)
);

-- Activity log: outreach sent, calls, meetings, notes. Linked to a pipeline item and/or contact.
CREATE TABLE activities (
  id           TEXT PRIMARY KEY,
  pipeline_id  TEXT REFERENCES pipeline(id) ON DELETE CASCADE,
  contact_id   TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  type         TEXT NOT NULL,              -- email | call | meeting | note | linkedin
  subject      TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL DEFAULT '',
  at           TEXT NOT NULL DEFAULT (datetime('now')),
  author       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX activities_pipeline ON activities (pipeline_id, at DESC);

-- One row per feed per run, so the UI can show freshness and errors.
CREATE TABLE feed_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  feed        TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  fetched     INTEGER NOT NULL DEFAULT 0,
  kept        INTEGER NOT NULL DEFAULT 0,
  error       TEXT
);
CREATE INDEX feed_runs_feed ON feed_runs (feed, started_at DESC);
