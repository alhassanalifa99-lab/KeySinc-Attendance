BEGIN;

ALTER TABLE evaluation_windows
  ADD COLUMN IF NOT EXISTS is_open BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE evaluation_windows
  ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'evaluation_windows'
       AND column_name = 'is_active'
  ) THEN
    EXECUTE 'UPDATE evaluation_windows
                SET is_open = is_active,
                    opened_at = COALESCE(opened_at, created_at),
                    closed_at = CASE WHEN is_active THEN NULL ELSE COALESCE(closed_at, created_at) END';
  ELSE
    UPDATE evaluation_windows
       SET opened_at = COALESCE(opened_at, created_at);
  END IF;
END $$;

ALTER TABLE evaluation_windows
  ALTER COLUMN opened_at SET DEFAULT now(),
  ALTER COLUMN opened_at SET NOT NULL,
  DROP COLUMN IF EXISTS is_active,
  DROP COLUMN IF EXISTS min_attendance;

DROP TABLE IF EXISTS evaluation_receipts;

CREATE TABLE IF NOT EXISTS evaluation_submission_limits (
  window_id UUID NOT NULL REFERENCES evaluation_windows(id) ON DELETE CASCADE,
  minute_bucket TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count > 0),
  PRIMARY KEY (window_id, minute_bucket)
);

COMMIT;
