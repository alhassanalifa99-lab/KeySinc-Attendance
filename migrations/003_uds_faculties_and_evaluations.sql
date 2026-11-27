-- Add UDS faculty ownership and anonymous lecturer evaluations.
-- Existing departments are attached to the School of Business without
-- changing their cohorts, courses, students, sessions, or attendance.
BEGIN;

CREATE TABLE IF NOT EXISTS faculties (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  campus TEXT NOT NULL DEFAULT 'City Campus',
  login_username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE departments
  ADD COLUMN IF NOT EXISTS faculty_id INTEGER REFERENCES faculties(id) ON DELETE CASCADE;

INSERT INTO faculties (name, code, campus, login_username, password_hash)
VALUES (
  'School of Business',
  'SOB',
  'City Campus',
  'sob-admin',
  'disabled$setup-required'
)
ON CONFLICT (code) DO NOTHING;

UPDATE departments
   SET faculty_id = (SELECT id FROM faculties WHERE code = 'SOB')
 WHERE faculty_id IS NULL;

ALTER TABLE departments ALTER COLUMN faculty_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS idx_departments_faculty
  ON departments (faculty_id, name);

CREATE TABLE IF NOT EXISTS faculty_login_attempts (
  login_username TEXT PRIMARY KEY REFERENCES faculties(login_username) ON DELETE CASCADE ON UPDATE CASCADE,
  failed_attempts SMALLINT NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS evaluation_windows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  cohort_id INTEGER NOT NULL REFERENCES cohorts(id) ON DELETE CASCADE,
  course_id BIGINT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  lecturer_name TEXT NOT NULL,
  title TEXT NOT NULL,
  min_attendance INTEGER NOT NULL DEFAULT 0 CHECK (min_attendance >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_evaluation_windows_cohort_created
  ON evaluation_windows (cohort_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_evaluation_windows_department_created
  ON evaluation_windows (department_id, created_at DESC);

CREATE TABLE IF NOT EXISTS evaluation_receipts (
  id SERIAL PRIMARY KEY,
  window_id UUID NOT NULL REFERENCES evaluation_windows(id) ON DELETE CASCADE,
  receipt_hash TEXT NOT NULL,
  device_fingerprint TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT evaluation_receipts_window_hash_unique UNIQUE (window_id, receipt_hash),
  CONSTRAINT evaluation_receipts_window_device_unique UNIQUE (window_id, device_fingerprint)
);

CREATE TABLE IF NOT EXISTS lecturer_evaluations (
  id SERIAL PRIMARY KEY,
  window_id UUID NOT NULL REFERENCES evaluation_windows(id) ON DELETE CASCADE,
  clarity_score SMALLINT NOT NULL CHECK (clarity_score BETWEEN 1 AND 5),
  punctuality_score SMALLINT NOT NULL CHECK (punctuality_score BETWEEN 1 AND 5),
  materials_score SMALLINT NOT NULL CHECK (materials_score BETWEEN 1 AND 5),
  engagement_score SMALLINT NOT NULL CHECK (engagement_score BETWEEN 1 AND 5),
  fairness_score SMALLINT NOT NULL CHECK (fairness_score BETWEEN 1 AND 5),
  comment TEXT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lecturer_evaluations_window_submitted
  ON lecturer_evaluations (window_id, submitted_at DESC);

COMMIT;
