-- Idempotent migration for the existing single-class deployment.
-- All rows in the previous single-class deployment are assigned to the first
-- cohort. Attendance rows and their unique anti-fraud constraints are retained.
BEGIN;

CREATE TABLE IF NOT EXISTS cohorts (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  program_code TEXT NOT NULL,
  level INTEGER NOT NULL CHECK (level IN (100, 200, 300, 400)),
  stream TEXT NOT NULL DEFAULT 'Regular',
  entry_year TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT cohorts_program_level_stream_year_unique
    UNIQUE (program_code, level, stream, entry_year)
);

ALTER TABLE cohorts ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE courses ADD COLUMN IF NOT EXISTS cohort_id INTEGER REFERENCES cohorts(id) ON DELETE CASCADE;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS is_combined BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_course_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS courses_cohort_code_unique ON courses (cohort_id, course_code);
ALTER TABLE students ADD COLUMN IF NOT EXISTS cohort_id INTEGER REFERENCES cohorts(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS cohort_id INTEGER REFERENCES cohorts(id) ON DELETE CASCADE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS is_combined BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS course_reps (
  id SERIAL PRIMARY KEY,
  cohort_id INTEGER NOT NULL REFERENCES cohorts(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  index_number TEXT NOT NULL UNIQUE,
  pin_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS course_rep_login_attempts (
  index_number TEXT PRIMARY KEY REFERENCES course_reps(index_number) ON DELETE CASCADE ON UPDATE CASCADE,
  failed_attempts SMALLINT NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ
);

INSERT INTO cohorts (name, program_code, level, stream, entry_year)
VALUES ('BSc HRM Level 300', 'HRM', 300, 'Regular', '24')
ON CONFLICT DO NOTHING;

WITH initial_cohort AS (
  SELECT id FROM cohorts
   WHERE program_code = 'HRM' AND level = 300 AND stream = 'Regular' AND entry_year = '24'
)
UPDATE students
   SET cohort_id = (SELECT id FROM initial_cohort)
 WHERE cohort_id IS NULL;

WITH initial_cohort AS (
  SELECT id FROM cohorts
   WHERE program_code = 'HRM' AND level = 300 AND stream = 'Regular' AND entry_year = '24'
)
UPDATE courses
   SET cohort_id = (SELECT id FROM initial_cohort)
 WHERE cohort_id IS NULL;

UPDATE sessions s
   SET cohort_id = c.cohort_id,
       is_combined = c.is_combined
  FROM courses c
 WHERE s.course_id = c.id
   AND s.cohort_id IS NULL
   AND c.cohort_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS attendance_unique_student
  ON attendance_logs (session_id, index_number);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_unique_device
  ON attendance_logs (session_id, device_fingerprint);
CREATE INDEX IF NOT EXISTS idx_sessions_cohort_created
  ON sessions (cohort_id, created_at DESC);

COMMIT;
