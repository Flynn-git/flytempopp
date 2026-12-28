-- Editable organisations, buying signals linked to them, and the integration layer
-- (external system ids + an event log for CRM sync and webhooks).

CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('maker', 'account')),
  name TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',
  region TEXT NOT NULL DEFAULT 'Europe',
  hq TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  sector TEXT NOT NULL DEFAULT '',
  priority TEXT CHECK (priority IN ('A', 'B', 'C')),
  owner TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Target',
  summary TEXT NOT NULL DEFAULT '',
  angle TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT 'team' CHECK (source IN ('seed', 'team')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS orgs_kind ON orgs (kind, status);

-- News, funding awards and hiring, from feeds or added by the team.
CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('news', 'funding', 'hiring', 'tender', 'note')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  published_at TEXT,
  -- The company named in the source data (e.g. a funding recipient), used to suggest new organisations.
  org_hint TEXT NOT NULL DEFAULT '',
  value REAL,
  currency TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  tags TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'useful', 'dismissed')),
  first_seen TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS signals_published ON signals (published_at);
CREATE INDEX IF NOT EXISTS signals_kind ON signals (kind, status);

CREATE TABLE IF NOT EXISTS signal_orgs (
  signal_id TEXT NOT NULL REFERENCES signals (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL,
  how TEXT NOT NULL DEFAULT 'auto' CHECK (how IN ('auto', 'team')),
  PRIMARY KEY (signal_id, org_id)
);
CREATE INDEX IF NOT EXISTS signal_orgs_org ON signal_orgs (org_id);

-- Ids of the same record in other systems (CRM, accounting, ...): one row per record per system.
CREATE TABLE IF NOT EXISTS external_refs (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL CHECK (entity IN ('org', 'contact', 'pipeline')),
  entity_id TEXT NOT NULL,
  system TEXT NOT NULL,
  external_id TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  synced_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (entity, entity_id, system)
);
CREATE INDEX IF NOT EXISTS external_refs_lookup ON external_refs (system, external_id);

-- Append-only log of changes, read by integrations (GET /api/events) and pushed to a webhook if one is set.
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  type TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  delivered_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS events_pending ON events (delivered_at, id);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
