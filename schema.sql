-- =====================================================================
-- KeySinc Attendance — Neon PostgreSQL schema
-- Safe to re-run. Apply migrations/001_department_cohorts.sql,
-- migrations/002_departments.sql, migrations/003_uds_faculties_and_evaluations.sql,
-- migrations/004_student_status_and_promotion.sql,
-- migrations/005_attendance_offline_ca.sql, then
-- migrations/006_lecturer_clock_in.sql, then
-- migrations/007_auto_ca_calculations.sql.
-- =====================================================================

CREATE TABLE IF NOT EXISTS faculties (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  campus TEXT NOT NULL DEFAULT 'City Campus',
  login_username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  study_weeks INTEGER NOT NULL DEFAULT 12,
  attendance_ca_weight NUMERIC(5, 2) NOT NULL DEFAULT 5,
  ca_denominator_mode TEXT NOT NULL DEFAULT 'subtract_absent_weeks',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS departments (
  id SERIAL PRIMARY KEY,
  faculty_id INTEGER REFERENCES faculties(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  login_username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE departments ADD COLUMN IF NOT EXISTS faculty_id INTEGER REFERENCES faculties(id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS cohorts (
  id          SERIAL PRIMARY KEY,
  department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  program_code TEXT NOT NULL,
  level       INTEGER NOT NULL CHECK (level IN (100, 200, 300, 400)),
  stream      TEXT NOT NULL DEFAULT 'Regular',
  entry_year  TEXT NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT cohorts_department_program_level_stream_year_unique
    UNIQUE (department_id, program_code, level, stream, entry_year)
);

ALTER TABLE cohorts ADD COLUMN IF NOT EXISTS department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE;
ALTER TABLE cohorts DROP CONSTRAINT IF EXISTS cohorts_program_level_stream_year_unique;
CREATE UNIQUE INDEX IF NOT EXISTS cohorts_department_program_level_stream_year_unique
  ON cohorts (department_id, program_code, level, stream, entry_year);

CREATE TABLE IF NOT EXISTS department_login_attempts (
  login_username TEXT PRIMARY KEY REFERENCES departments(login_username) ON DELETE CASCADE ON UPDATE CASCADE,
  failed_attempts SMALLINT NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS faculty_login_attempts (
  login_username TEXT PRIMARY KEY REFERENCES faculties(login_username) ON DELETE CASCADE ON UPDATE CASCADE,
  failed_attempts SMALLINT NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS course_reps (
  id           SERIAL PRIMARY KEY,
  cohort_id    INTEGER NOT NULL REFERENCES cohorts(id) ON DELETE CASCADE,
  full_name    TEXT NOT NULL,
  index_number TEXT NOT NULL UNIQUE,
  pin_hash     TEXT NOT NULL,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS course_rep_login_attempts (
  index_number   TEXT PRIMARY KEY REFERENCES course_reps(index_number) ON DELETE CASCADE ON UPDATE CASCADE,
  failed_attempts SMALLINT NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS courses (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_code    TEXT NOT NULL,
  course_name    TEXT NOT NULL,
  venue          TEXT NOT NULL,
  lecturer_email TEXT,
  day_of_week    SMALLINT NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  start_time     TIME NOT NULL,
  end_time       TIME NOT NULL,
  cohort_id      INTEGER REFERENCES cohorts(id) ON DELETE CASCADE,
  is_combined    BOOLEAN NOT NULL DEFAULT FALSE,
  study_weeks INTEGER,
  attendance_ca_weight NUMERIC(5, 2),
  ca_denominator_mode TEXT,
  CONSTRAINT courses_cohort_code_unique UNIQUE (cohort_id, course_code),
  CONSTRAINT courses_time_order CHECK (end_time > start_time)
);

ALTER TABLE courses ADD COLUMN IF NOT EXISTS cohort_id INTEGER REFERENCES cohorts(id) ON DELETE CASCADE;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS is_combined BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_course_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS courses_cohort_code_unique ON courses (cohort_id, course_code);

CREATE TABLE IF NOT EXISTS students (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  index_number TEXT NOT NULL UNIQUE,
  full_name    TEXT NOT NULL,
  cohort_id    INTEGER REFERENCES cohorts(id) ON DELETE SET NULL,
  status       TEXT NOT NULL DEFAULT 'active',
  status_note  TEXT,
  status_updated_at TIMESTAMPTZ,
  CONSTRAINT students_status_valid
    CHECK (status IN ('active', 'withheld', 'deferred', 'dropped', 'graduated'))
);

ALTER TABLE students ADD COLUMN IF NOT EXISTS cohort_id INTEGER REFERENCES cohorts(id) ON DELETE SET NULL;
ALTER TABLE students ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE students ADD COLUMN IF NOT EXISTS status_note TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS status_updated_at TIMESTAMPTZ;
UPDATE students SET status = 'active'
 WHERE status IS NULL OR status NOT IN ('active', 'withheld', 'deferred', 'dropped', 'graduated');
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

CREATE TABLE IF NOT EXISTS sessions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id      BIGINT NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  cohort_id      INTEGER REFERENCES cohorts(id) ON DELETE CASCADE,
  is_combined    BOOLEAN NOT NULL DEFAULT FALSE,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at      TIMESTAMPTZ,
  scheduled_start_time TIMESTAMPTZ,
  lecturer_arrived_at TIMESTAMPTZ,
  lecturer_status TEXT NOT NULL DEFAULT 'PENDING',
  lecturer_marked_by TEXT,
  lecturer_note TEXT,
  pdf_emailed_at TIMESTAMPTZ,
  CONSTRAINT sessions_active_matches_closed
    CHECK ((is_active AND closed_at IS NULL) OR (NOT is_active AND closed_at IS NOT NULL)),
  CONSTRAINT sessions_lecturer_status_valid
    CHECK (lecturer_status IN ('PENDING', 'PRESENT', 'LATE', 'ABSENT'))
);

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS cohort_id INTEGER REFERENCES cohorts(id) ON DELETE CASCADE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS is_combined BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS scheduled_start_time TIMESTAMPTZ;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS lecturer_arrived_at TIMESTAMPTZ;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS lecturer_status TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS lecturer_marked_by TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS lecturer_note TEXT;
ALTER TABLE sessions ALTER COLUMN lecturer_status SET DEFAULT 'PENDING';
ALTER TABLE sessions ALTER COLUMN lecturer_status SET NOT NULL;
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

CREATE UNIQUE INDEX IF NOT EXISTS uniq_one_active_session_per_course
  ON sessions (course_id) WHERE is_active;
CREATE INDEX IF NOT EXISTS idx_sessions_course_created
  ON sessions (course_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_cohort_created
  ON sessions (cohort_id, created_at DESC);

CREATE TABLE IF NOT EXISTS attendance_logs (
  session_id         UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  index_number       TEXT NOT NULL REFERENCES students(index_number) ON UPDATE CASCADE ON DELETE RESTRICT,
  device_fingerprint TEXT NOT NULL,
  signed_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT attendance_unique_student UNIQUE (session_id, index_number),
  CONSTRAINT attendance_unique_device UNIQUE (session_id, device_fingerprint)
);

CREATE UNIQUE INDEX IF NOT EXISTS attendance_unique_student
  ON attendance_logs (session_id, index_number);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_unique_device
  ON attendance_logs (session_id, device_fingerprint);
CREATE INDEX IF NOT EXISTS idx_attendance_session_signed
  ON attendance_logs (session_id, signed_at);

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

-- Seed the existing timetable. Newly-managed courses are created for a cohort.
INSERT INTO courses (course_code, course_name, venue, day_of_week, start_time, end_time)
SELECT seed.course_code, seed.course_name, seed.venue, seed.day_of_week, seed.start_time, seed.end_time
  FROM (VALUES
    ('SOB-301', 'Quantitative Research Method',   'L.H.2', 1, '13:45'::TIME, '15:45'::TIME),
    ('HRM-305', 'Law and Procedures of Meetings', 'L.H.2', 1, '17:55'::TIME, '19:55'::TIME),
    ('HRM-303', 'Strategic HRM',                  'L.H.1', 2, '09:35'::TIME, '11:35'::TIME),
    ('HRM-301', 'Change Management',              'L.H.1', 2, '13:45'::TIME, '15:45'::TIME),
    ('BIS-307', 'Management Information System',  'L.H.2', 3, '07:30'::TIME, '09:30'::TIME),
    ('HRM=307', 'Recruitment and Staffing',       'L.H.1', 5, '17:55'::TIME, '19:55'::TIME)
  ) AS seed(course_code, course_name, venue, day_of_week, start_time, end_time)
 WHERE NOT EXISTS (
   SELECT 1 FROM courses existing WHERE existing.course_code = seed.course_code
 )
ON CONFLICT DO NOTHING;
