-- Change history for items (Phase 11, S4): what an item looked like BEFORE a change, who changed it, and which fields.
-- Only the fields that changed are stored in `before`. Never written for encrypted/password items (application rule).
-- Pruned to the last 20 per item by the application. Idempotent: safe to run more than once.
CREATE TABLE IF NOT EXISTS item_revisions (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id        UUID        NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- 'user' | 'ai:<provider:model>' | 'import:<kind>' | 'system'
  actor          TEXT        NOT NULL,
  changed_fields TEXT[]      NOT NULL,
  before         JSONB       NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_item_revisions_item ON item_revisions (item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_item_revisions_actor ON item_revisions (actor, created_at DESC);
