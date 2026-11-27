-- Add academic status without changing student identity or attendance history.
BEGIN;

ALTER TABLE students ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE students ADD COLUMN IF NOT EXISTS status_note TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS status_updated_at TIMESTAMPTZ;

UPDATE students
   SET status = 'active'
 WHERE status IS NULL
    OR status NOT IN ('active', 'withheld', 'deferred', 'dropped', 'graduated');

ALTER TABLE students ALTER COLUMN status SET DEFAULT 'active';
ALTER TABLE students ALTER COLUMN status SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'students_status_valid'
       AND conrelid = 'students'::regclass
  ) THEN
    ALTER TABLE students ADD CONSTRAINT students_status_valid
      CHECK (status IN ('active', 'withheld', 'deferred', 'dropped', 'graduated'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_students_cohort_status
  ON students (cohort_id, status);

COMMIT;
