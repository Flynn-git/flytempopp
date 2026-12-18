-- Business case per tracked opportunity (one per pipeline item).
CREATE TABLE business_cases (
  id               TEXT PRIMARY KEY,
  pipeline_id      TEXT NOT NULL UNIQUE REFERENCES pipeline(id) ON DELETE CASCADE,
  status           TEXT NOT NULL DEFAULT 'Draft',  -- Draft | Ready | Shared | Agreed
  problem          TEXT NOT NULL DEFAULT '',       -- the customer's problem, in their terms
  why_now          TEXT NOT NULL DEFAULT '',       -- trigger: new plant, new platform, RFP, deadline
  solution         TEXT NOT NULL DEFAULT '',       -- what About:Energy provides
  benefits         TEXT NOT NULL DEFAULT '',       -- quantified where possible
  deal_value       REAL,                           -- annual contract value, in currency
  currency         TEXT NOT NULL DEFAULT 'GBP',
  cost_to_serve    REAL,                           -- our delivery cost (testing, engineering time)
  customer_savings REAL,                           -- what the customer saves / gains per year
  probability      INTEGER,                        -- 0-100 win likelihood
  decision_makers  TEXT NOT NULL DEFAULT '',
  risks            TEXT NOT NULL DEFAULT '',
  competitors      TEXT NOT NULL DEFAULT '',       -- comma-separated competitor ids or names
  success_criteria TEXT NOT NULL DEFAULT '',
  timeline         TEXT NOT NULL DEFAULT '',
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
