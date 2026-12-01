-- Questions Ask could not answer from the library (Phase 11, S2): the "gaps" list. The question text stays in this
-- database only (it is never sent to an AI) and travels with backup/restore. Idempotent: safe to run more than once.
CREATE TABLE IF NOT EXISTS ask_gaps (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  question            TEXT        NOT NULL,
  -- lower-cased, punctuation and extra spaces removed: the same question asked twice is one row
  question_key        TEXT        NOT NULL UNIQUE,
  reason              TEXT        NOT NULL CHECK (reason IN ('no_sources', 'low_relevance', 'model_unknown', 'user_flagged')),
  status              TEXT        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'maybe_answered', 'answered', 'dismissed')),
  times_asked         INTEGER     NOT NULL DEFAULT 1,
  first_asked_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_asked_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_by_item_id UUID        REFERENCES items(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_ask_gaps_status ON ask_gaps (status, last_asked_at DESC);
