-- Weekly digests: what changed, built every Monday (and on demand), kept so the team can look back.
CREATE TABLE IF NOT EXISTS digests (
  id            TEXT PRIMARY KEY,               -- ISO week of the period end, e.g. 2026-W53; manual runs add a suffix
  period_start  TEXT NOT NULL,
  period_end    TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  data          TEXT NOT NULL,                  -- JSON Digest (shared/digest.ts)
  delivery      TEXT NOT NULL DEFAULT '{}'      -- JSON: channel -> 'sent' | 'skipped: …' | 'error: …'
);
CREATE INDEX IF NOT EXISTS digests_created ON digests (created_at DESC);
