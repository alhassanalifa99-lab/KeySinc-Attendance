import { query } from "./db";
import { buildStudentAttendanceCa, CA_DENOMINATOR_MODES } from "./caCalculations.mjs";

const DEFAULT_SETTINGS = {
  studyWeeks: 12,
  attendanceCaWeight: 5,
  denominatorMode: "subtract_absent_weeks",
};

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundToTwo(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export async function getCourseCaSummary({
  cohortId,
  courseId,
  startDate = null,
  endDate = null,
  denominatorMode = null,
  executor = query,
}) {
  const courseResult = await executor(
    `SELECT c.id, c.course_code, c.course_name, c.lecturer_email, c.cohort_id,
            h.name AS cohort_name, d.faculty_id AS school_id, f.name AS school_name,
            f.study_weeks AS school_study_weeks,
            f.attendance_ca_weight AS school_attendance_ca_weight,
            f.ca_denominator_mode AS school_ca_denominator_mode,
            c.study_weeks AS course_study_weeks,
            c.attendance_ca_weight AS course_attendance_ca_weight,
            c.ca_denominator_mode AS course_ca_denominator_mode
       FROM courses c
       JOIN cohorts h ON h.id = c.cohort_id
       LEFT JOIN departments d ON d.id = h.department_id
       LEFT JOIN faculties f ON f.id = d.faculty_id
      WHERE c.id = $1 AND c.cohort_id = $2`,
    [courseId, cohortId],
  );
  if (!courseResult.rowCount) return null;
  const course = courseResult.rows[0];

  const schoolSettings = {
    studyWeeks: number(course.school_study_weeks) || DEFAULT_SETTINGS.studyWeeks,
    attendanceCaWeight: course.school_attendance_ca_weight == null
      ? DEFAULT_SETTINGS.attendanceCaWeight
      : number(course.school_attendance_ca_weight),
    denominatorMode: course.school_ca_denominator_mode || DEFAULT_SETTINGS.denominatorMode,
  };
  const courseSettings = {
    studyWeeks: course.course_study_weeks == null ? null : number(course.course_study_weeks),
    attendanceCaWeight: course.course_attendance_ca_weight == null
      ? null
      : number(course.course_attendance_ca_weight),
    denominatorMode: course.course_ca_denominator_mode || null,
  };
  const settings = {
    studyWeeks: courseSettings.studyWeeks ?? schoolSettings.studyWeeks,
    attendanceCaWeight: courseSettings.attendanceCaWeight ?? schoolSettings.attendanceCaWeight,
    denominatorMode: denominatorMode ?? courseSettings.denominatorMode ?? schoolSettings.denominatorMode,
  };

  if (!CA_DENOMINATOR_MODES.includes(settings.denominatorMode)) {
    throw new TypeError("Unsupported CA denominator mode.");
  }

  const params = [courseId, cohortId, startDate, endDate];
  const sessionStatsResult = await executor(
    `WITH filtered_sessions AS MATERIALIZED (
       SELECT s.id, s.lecturer_status,
              DATE_TRUNC('week', COALESCE(s.scheduled_start_time, s.created_at)
                AT TIME ZONE 'Africa/Accra')::date AS week_start
         FROM sessions s
        WHERE s.course_id = $1 AND s.cohort_id = $2
          AND ($3::date IS NULL OR COALESCE(s.scheduled_start_time, s.created_at)
               >= ($3::date AT TIME ZONE 'Africa/Accra'))
          AND ($4::date IS NULL OR COALESCE(s.scheduled_start_time, s.created_at)
               < (($4::date + 1) AT TIME ZONE 'Africa/Accra'))
     ),
     session_metrics AS (
       SELECT COUNT(*)::int AS sessions_total,
              COUNT(DISTINCT week_start)::int AS scheduled_weeks,
              COUNT(*) FILTER (WHERE lecturer_status = 'PRESENT')::int AS present_count,
              COUNT(*) FILTER (WHERE lecturer_status = 'LATE')::int AS late_count,
              COUNT(*) FILTER (WHERE lecturer_status = 'ABSENT')::int AS absent_count,
              COUNT(*) FILTER (WHERE lecturer_status = 'PENDING')::int AS pending_count,
              COUNT(*) FILTER (WHERE lecturer_status IN ('PRESENT', 'LATE'))::int AS held_sessions
         FROM filtered_sessions
     ),
     absent_metrics AS (
       SELECT COUNT(DISTINCT absent.week_start)::int AS lecturer_absent_weeks
         FROM filtered_sessions absent
        WHERE absent.lecturer_status = 'ABSENT'
          AND NOT EXISTS (
            SELECT 1 FROM filtered_sessions held
             WHERE held.week_start = absent.week_start
               AND held.lecturer_status IN ('PRESENT', 'LATE')
          )
     )
     SELECT session_metrics.*, absent_metrics.lecturer_absent_weeks
       FROM session_metrics CROSS JOIN absent_metrics`,
    params,
  );
  const metrics = sessionStatsResult.rows[0];
  const heldSessions = number(metrics.held_sessions);
  const sessionsTotal = number(metrics.sessions_total);
  const presentCount = number(metrics.present_count);
  const lateCount = number(metrics.late_count);
  const absentCount = number(metrics.absent_count);
  const pendingCount = number(metrics.pending_count);
  const reliabilityDenominator = presentCount + lateCount + absentCount;
  const lecturer = {
    lecturer: course.lecturer_email || "Unassigned lecturer",
    scheduledWeeks: number(metrics.scheduled_weeks),
    lecturerAbsentWeeks: number(metrics.lecturer_absent_weeks),
    sessionsTotal,
    presentCount,
    lateCount,
    absentCount,
    pendingCount,
    reliabilityRate: reliabilityDenominator
      ? roundToTwo(((presentCount + lateCount) / reliabilityDenominator) * 100)
      : 0,
  };

  const studentResult = await executor(
    `WITH filtered_sessions AS MATERIALIZED (
       SELECT s.id, s.lecturer_status,
              DATE_TRUNC('week', COALESCE(s.scheduled_start_time, s.created_at)
                AT TIME ZONE 'Africa/Accra')::date AS week_start
         FROM sessions s
        WHERE s.course_id = $1 AND s.cohort_id = $2
          AND ($3::date IS NULL OR COALESCE(s.scheduled_start_time, s.created_at)
               >= ($3::date AT TIME ZONE 'Africa/Accra'))
          AND ($4::date IS NULL OR COALESCE(s.scheduled_start_time, s.created_at)
               < (($4::date + 1) AT TIME ZONE 'Africa/Accra'))
     ),
     student_attendance AS (
      SELECT a.index_number,
             CASE
               WHEN $5 = 'held_sessions' THEN COUNT(DISTINCT a.session_id)::int
               ELSE COUNT(DISTINCT s.week_start)::int
             END AS weeks_attended
         FROM attendance_logs a
         JOIN filtered_sessions s ON s.id = a.session_id
        WHERE s.lecturer_status IN ('PRESENT', 'LATE')
        GROUP BY a.index_number
     ),
     manual_ca AS (
       SELECT sa.student_id,
              SUM(LEAST(5::numeric,
                    GREATEST(0::numeric, sa.score / NULLIF(sa.max_score, 0) * 5))) AS contribution
         FROM student_assessments sa
         JOIN assessments a ON a.id = sa.assessment_id
        WHERE a.course_id = $1 AND a.cohort_id = $2
          AND a.is_completed = TRUE AND a.source = 'manual'
          AND sa.source = 'manual'
          AND ($3::date IS NULL OR a.created_at >= ($3::date AT TIME ZONE 'Africa/Accra'))
          AND ($4::date IS NULL OR a.created_at < (($4::date + 1) AT TIME ZONE 'Africa/Accra'))
        GROUP BY sa.student_id
     )
     SELECT st.id::text AS student_id, st.index_number, st.full_name,
            COALESCE(student_attendance.weeks_attended, 0)::int AS weeks_attended,
            COALESCE(manual_ca.contribution, 0)::numeric AS manual_ca_contribution
       FROM students st
       LEFT JOIN student_attendance ON student_attendance.index_number = st.index_number
       LEFT JOIN manual_ca ON manual_ca.student_id = st.id
      WHERE st.cohort_id = $2 AND st.status = 'active'
      ORDER BY st.index_number`,
    [...params, settings.denominatorMode],
  );
  const students = buildStudentAttendanceCa({
    students: studentResult.rows.map((row) => ({
      studentId: row.student_id,
      indexNumber: row.index_number,
      fullName: row.full_name,
      weeksAttended: row.weeks_attended,
      manualCaContribution: row.manual_ca_contribution,
    })),
    settings,
    lecturerAbsentWeeks: number(metrics.lecturer_absent_weeks),
    heldSessions,
  });

  return {
    course: {
      id: String(course.id),
      courseCode: course.course_code,
      courseName: course.course_name,
      lecturerEmail: course.lecturer_email,
      cohortName: course.cohort_name,
      schoolId: course.school_id,
      schoolName: course.school_name,
    },
    settings,
    schoolSettings,
    courseSettings,
    dateRange: { startDate, endDate },
    lecturerAbsentWeeks: number(metrics.lecturer_absent_weeks),
    lecturer,
    students,
  };
}

export async function getCaSnapshot({ cohortId, snapshotId, executor = query }) {
  const snapshotResult = await executor(
    `SELECT id, school_id, cohort_id, course_id, course_code, course_name,
            lecturer_email, cohort_name, start_date, end_date, study_weeks,
            attendance_ca_weight, ca_denominator_mode, lecturer_summary,
            lecturer_absent_weeks,
            finalized_by, finalized_at
       FROM ca_snapshots
      WHERE id = $1 AND cohort_id = $2`,
    [snapshotId, cohortId],
  );
  if (!snapshotResult.rowCount) return null;

  const snapshot = snapshotResult.rows[0];
  const studentResult = await executor(
    `SELECT student_id::text AS student_id, index_number, full_name, source,
            weeks_attended, scheduled_weeks, lecturer_absent_weeks,
            effective_weeks, attendance_ca_score, ca_score_5,
            manual_ca_contribution, total_ca_contribution
       FROM ca_snapshot_students
      WHERE snapshot_id = $1
      ORDER BY index_number`,
    [snapshotId],
  );
  const lecturer = typeof snapshot.lecturer_summary === "string"
    ? JSON.parse(snapshot.lecturer_summary)
    : snapshot.lecturer_summary;

  return {
    snapshotId: String(snapshot.id),
    course: {
      id: String(snapshot.course_id),
      courseCode: snapshot.course_code,
      courseName: snapshot.course_name,
      lecturerEmail: snapshot.lecturer_email,
      cohortName: snapshot.cohort_name,
      schoolId: snapshot.school_id,
    },
    settings: {
      studyWeeks: number(snapshot.study_weeks),
      attendanceCaWeight: number(snapshot.attendance_ca_weight),
      denominatorMode: snapshot.ca_denominator_mode,
    },
    dateRange: { startDate: snapshot.start_date, endDate: snapshot.end_date },
    lecturerAbsentWeeks: number(snapshot.lecturer_absent_weeks),
    lecturer,
    students: studentResult.rows.map((row) => ({
      studentId: row.student_id,
      indexNumber: row.index_number,
      fullName: row.full_name,
      source: row.source,
      weeksAttended: number(row.weeks_attended),
      scheduledWeeks: number(row.scheduled_weeks),
      lecturerAbsentWeeks: number(row.lecturer_absent_weeks),
      effectiveWeeks: number(row.effective_weeks),
      attendanceCaScore: number(row.attendance_ca_score),
      caScore5: number(row.ca_score_5),
      manualCaContribution: number(row.manual_ca_contribution),
      totalCaContribution: number(row.total_ca_contribution),
    })),
    finalizedBy: snapshot.finalized_by,
    finalizedAt: snapshot.finalized_at,
  };
}