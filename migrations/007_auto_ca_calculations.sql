BEGIN;

ALTER TABLE faculties
  ADD COLUMN IF NOT EXISTS study_weeks INTEGER NOT NULL DEFAULT 12,
  ADD COLUMN IF NOT EXISTS attendance_ca_weight NUMERIC(5, 2) NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS ca_denominator_mode TEXT NOT NULL DEFAULT 'subtract_absent_weeks';
ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS study_weeks INTEGER,
  ADD COLUMN IF NOT EXISTS attendance_ca_weight NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS ca_denominator_mode TEXT;
ALTER TABLE assessments
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE student_assessments
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'faculties_study_weeks_valid' AND conrelid = 'faculties'::regclass) THEN
    ALTER TABLE faculties ADD CONSTRAINT faculties_study_weeks_valid CHECK (study_weeks BETWEEN 1 AND 52);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'faculties_attendance_ca_weight_valid' AND conrelid = 'faculties'::regclass) THEN
    ALTER TABLE faculties ADD CONSTRAINT faculties_attendance_ca_weight_valid CHECK (attendance_ca_weight BETWEEN 0 AND 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'faculties_ca_denominator_mode_valid' AND conrelid = 'faculties'::regclass) THEN
    ALTER TABLE faculties ADD CONSTRAINT faculties_ca_denominator_mode_valid
      CHECK (ca_denominator_mode IN ('subtract_absent_weeks', 'fixed_weeks', 'held_sessions'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'courses_study_weeks_valid' AND conrelid = 'courses'::regclass) THEN
    ALTER TABLE courses ADD CONSTRAINT courses_study_weeks_valid CHECK (study_weeks IS NULL OR study_weeks BETWEEN 1 AND 52);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'courses_attendance_ca_weight_valid' AND conrelid = 'courses'::regclass) THEN
    ALTER TABLE courses ADD CONSTRAINT courses_attendance_ca_weight_valid CHECK (attendance_ca_weight IS NULL OR attendance_ca_weight BETWEEN 0 AND 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'courses_ca_denominator_mode_valid' AND conrelid = 'courses'::regclass) THEN
    ALTER TABLE courses ADD CONSTRAINT courses_ca_denominator_mode_valid
      CHECK (ca_denominator_mode IS NULL OR ca_denominator_mode IN ('subtract_absent_weeks', 'fixed_weeks', 'held_sessions'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assessments_source_valid' AND conrelid = 'assessments'::regclass) THEN
    ALTER TABLE assessments ADD CONSTRAINT assessments_source_valid CHECK (source IN ('manual', 'attendance_auto'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'student_assessments_source_valid' AND conrelid = 'student_assessments'::regclass) THEN
    ALTER TABLE student_assessments ADD CONSTRAINT student_assessments_source_valid
      CHECK (source IN ('manual', 'attendance_auto'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS ca_snapshots (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id INTEGER NOT NULL REFERENCES faculties(id) ON DELETE CASCADE,
  cohort_id INTEGER NOT NULL REFERENCES cohorts(id) ON DELETE CASCADE,
  course_id BIGINT NOT NULL,
  course_code TEXT NOT NULL,
  course_name TEXT NOT NULL,
  lecturer_email TEXT,
  cohort_name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  study_weeks INTEGER NOT NULL,
  attendance_ca_weight NUMERIC(5, 2) NOT NULL,
  ca_denominator_mode TEXT NOT NULL,
  lecturer_absent_weeks INTEGER NOT NULL,
  lecturer_summary JSONB NOT NULL,
  finalized_by TEXT NOT NULL,
  finalized_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ca_snapshots_date_range_valid CHECK (end_date >= start_date),
  CONSTRAINT ca_snapshots_study_weeks_valid CHECK (study_weeks BETWEEN 1 AND 52),
  CONSTRAINT ca_snapshots_weight_valid CHECK (attendance_ca_weight BETWEEN 0 AND 100),
  CONSTRAINT ca_snapshots_mode_valid
    CHECK (ca_denominator_mode IN ('subtract_absent_weeks', 'fixed_weeks', 'held_sessions')),
  CONSTRAINT ca_snapshots_course_cohort_fk
    FOREIGN KEY (course_id, cohort_id) REFERENCES courses(id, cohort_id) ON DELETE CASCADE,
  CONSTRAINT ca_snapshots_course_range_unique UNIQUE (course_id, cohort_id, start_date, end_date)
);

CREATE TABLE IF NOT EXISTS ca_snapshot_students (
  snapshot_id BIGINT NOT NULL REFERENCES ca_snapshots(id) ON DELETE CASCADE,
  student_id BIGINT NOT NULL,
  index_number TEXT NOT NULL,
  full_name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'attendance_auto' CHECK (source = 'attendance_auto'),
  weeks_attended INTEGER NOT NULL CHECK (weeks_attended >= 0),
  scheduled_weeks INTEGER NOT NULL CHECK (scheduled_weeks >= 0),
  lecturer_absent_weeks INTEGER NOT NULL CHECK (lecturer_absent_weeks >= 0),
  effective_weeks INTEGER NOT NULL CHECK (effective_weeks >= 0),
  attendance_ca_score NUMERIC(7, 2) NOT NULL CHECK (attendance_ca_score >= 0),
  ca_score_5 NUMERIC(7, 2) NOT NULL CHECK (ca_score_5 >= 0 AND ca_score_5 <= 5),
  manual_ca_contribution NUMERIC(9, 2) NOT NULL CHECK (manual_ca_contribution >= 0),
  total_ca_contribution NUMERIC(9, 2) NOT NULL CHECK (total_ca_contribution >= 0),
  PRIMARY KEY (snapshot_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_ca_snapshots_school_range
  ON ca_snapshots (school_id, start_date, end_date);

COMMIT;
