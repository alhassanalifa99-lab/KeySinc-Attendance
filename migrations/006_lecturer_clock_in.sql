BEGIN;

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS scheduled_start_time TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lecturer_arrived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lecturer_status TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS lecturer_marked_by TEXT,
  ADD COLUMN IF NOT EXISTS lecturer_note TEXT;

ALTER TABLE sessions
  ALTER COLUMN lecturer_status SET DEFAULT 'PENDING',
  ALTER COLUMN lecturer_status SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'sessions_lecturer_status_valid'
       AND conrelid = 'sessions'::regclass
  ) THEN
    ALTER TABLE sessions ADD CONSTRAINT sessions_lecturer_status_valid
      CHECK (lecturer_status IN ('PENDING', 'PRESENT', 'LATE', 'ABSENT'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_sessions_lecturer_status_scheduled
  ON sessions (lecturer_status, scheduled_start_time);

COMMIT;
