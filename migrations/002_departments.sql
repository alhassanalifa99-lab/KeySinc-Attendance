-- Adds department accounts and assigns existing cohorts without moving or
-- deleting student, course, session, or attendance data.
BEGIN;

CREATE TABLE IF NOT EXISTS departments (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  login_username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE departments ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE cohorts
  ADD COLUMN IF NOT EXISTS department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE;

INSERT INTO departments (name, code, login_username, password_hash)
VALUES (
  'Human Resource Management',
  'HRM',
  'hrm-admin',
  'disabled$setup-required'
)
ON CONFLICT (code) DO NOTHING;

UPDATE cohorts
   SET department_id = (SELECT id FROM departments WHERE code = 'HRM')
 WHERE department_id IS NULL;

ALTER TABLE cohorts ALTER COLUMN department_id SET NOT NULL;
ALTER TABLE cohorts DROP CONSTRAINT IF EXISTS cohorts_program_level_stream_year_unique;
CREATE UNIQUE INDEX IF NOT EXISTS cohorts_department_program_level_stream_year_unique
  ON cohorts (department_id, program_code, level, stream, entry_year);
CREATE INDEX IF NOT EXISTS idx_cohorts_department_level
  ON cohorts (department_id, level);

CREATE TABLE IF NOT EXISTS department_login_attempts (
  login_username TEXT PRIMARY KEY REFERENCES departments(login_username) ON DELETE CASCADE ON UPDATE CASCADE,
  failed_attempts SMALLINT NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ
);

COMMIT;
