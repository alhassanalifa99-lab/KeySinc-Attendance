-- Add geofencing, offline attendance/reporting, and continuous assessment.
BEGIN;

ALTER TABLE faculties
  ADD COLUMN IF NOT EXISTS geofence_latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS geofence_longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS geofence_radius_meters INTEGER NOT NULL DEFAULT 120;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'faculties_geofence_valid'
       AND conrelid = 'faculties'::regclass
  ) THEN
    ALTER TABLE faculties ADD CONSTRAINT faculties_geofence_valid CHECK (
      (geofence_latitude IS NULL AND geofence_longitude IS NULL)
      OR (
        geofence_latitude IS NOT NULL
        AND geofence_longitude IS NOT NULL
        AND
        geofence_latitude BETWEEN -90 AND 90
        AND geofence_longitude BETWEEN -180 AND 180
      )
    );
  END IF;
END $$;

ALTER TABLE faculties
  DROP CONSTRAINT IF EXISTS faculties_geofence_radius_valid;
ALTER TABLE faculties
  ADD CONSTRAINT faculties_geofence_radius_valid
  CHECK (geofence_radius_meters BETWEEN 80 AND 150);

ALTER TABLE attendance_logs
  ADD COLUMN IF NOT EXISTS scan_grant_id UUID,
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS accuracy DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS device_metadata JSONB;
CREATE UNIQUE INDEX IF NOT EXISTS attendance_scan_grant_unique
  ON attendance_logs (scan_grant_id) WHERE scan_grant_id IS NOT NULL;
ALTER TABLE attendance_logs
  DROP CONSTRAINT IF EXISTS attendance_location_valid;
ALTER TABLE attendance_logs
  ADD CONSTRAINT attendance_location_valid CHECK (
    (latitude IS NULL AND longitude IS NULL AND accuracy IS NULL)
    OR (
      latitude IS NOT NULL
      AND longitude IS NOT NULL
      AND accuracy IS NOT NULL
      AND
      latitude BETWEEN -90 AND 90
      AND longitude BETWEEN -180 AND 180
      AND accuracy >= 0
    )
  );

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS report_due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pdf_email_claimed_at TIMESTAMPTZ;
UPDATE sessions
   SET report_due_at = closed_at + INTERVAL '24 hours'
 WHERE is_active = FALSE AND closed_at IS NOT NULL AND report_due_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_pending_report_due
  ON sessions (report_due_at)
  WHERE is_active = FALSE AND pdf_emailed_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS courses_id_cohort_unique
  ON courses (id, cohort_id);
CREATE UNIQUE INDEX IF NOT EXISTS students_id_cohort_unique
  ON students (id, cohort_id);

CREATE TABLE IF NOT EXISTS assessments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id BIGINT NOT NULL,
  cohort_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  max_score NUMERIC(8, 2) NOT NULL CHECK (max_score > 0),
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  CONSTRAINT assessments_course_cohort_fk
    FOREIGN KEY (course_id, cohort_id)
    REFERENCES courses (id, cohort_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS assessments_id_cohort_unique
  ON assessments (id, cohort_id);
CREATE INDEX IF NOT EXISTS idx_assessments_cohort_course
  ON assessments (cohort_id, course_id, created_at DESC);

CREATE TABLE IF NOT EXISTS student_assessments (
  assessment_id BIGINT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  student_id BIGINT NOT NULL,
  cohort_id INTEGER NOT NULL,
  score NUMERIC(8, 2) NOT NULL,
  max_score NUMERIC(8, 2) NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT student_assessments_score_valid
    CHECK (max_score > 0 AND score >= 0 AND score <= max_score),
  CONSTRAINT student_assessments_assessment_student_unique
    UNIQUE (assessment_id, student_id),
  CONSTRAINT student_assessments_cohort_fk
    FOREIGN KEY (assessment_id, cohort_id)
    REFERENCES assessments (id, cohort_id) ON DELETE CASCADE,
  CONSTRAINT student_assessments_student_cohort_fk
    FOREIGN KEY (student_id, cohort_id)
    REFERENCES students (id, cohort_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_student_assessments_student
  ON student_assessments (student_id, assessment_id);

COMMIT;
