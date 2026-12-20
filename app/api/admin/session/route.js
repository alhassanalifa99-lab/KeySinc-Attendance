import { getAuthSession } from "../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../lib/cohortAuth";
import { getDbErrorCode, query } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const auth = await getAuthSession(request);
  if (!auth) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const requestedCohortId = new URL(request.url).searchParams.get("cohortId");
  const cohortsResult = auth.role === "super_admin"
    ? await query(
      `SELECT id, department_id, name, program_code, level, stream, entry_year, is_active
         FROM cohorts ORDER BY is_active DESC, level, program_code, stream`,
    )
    : auth.role === "department_admin"
      ? await query(
        `SELECT c.id, c.department_id, c.name, c.program_code, c.level, c.stream, c.entry_year, c.is_active
           FROM cohorts c
           JOIN departments d ON d.id = c.department_id AND d.is_active = TRUE
           JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
          WHERE c.department_id = $1 ORDER BY c.is_active DESC, c.level, c.name`,
        [auth.departmentId],
      )
      : auth.role === "faculty_admin"
        ? await query(
          `SELECT c.id, c.department_id, c.name, c.program_code, c.level, c.stream, c.entry_year, c.is_active
             FROM cohorts c
             JOIN departments d ON d.id = c.department_id AND d.is_active = TRUE
             JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
            WHERE d.faculty_id = $1 ORDER BY c.is_active DESC, c.level, c.name`,
          [auth.facultyId],
        )
    : await query(
      `SELECT id, department_id, name, program_code, level, stream, entry_year, is_active
         FROM cohorts WHERE id = $1 AND is_active = TRUE`,
      [auth.cohortId],
    );
  if (
    auth.role !== "super_admin" &&
    requestedCohortId &&
    auth.role === "course_rep" &&
    Number(requestedCohortId) !== auth.cohortId
  ) {
    return Response.json({ error: "You cannot access this cohort." }, { status: 403 });
  }
  const cohortId = auth.role === "course_rep"
    ? auth.cohortId
    : (requestedCohortId ?? (auth.role === "department_admin"
      ? ""
      : String(cohortsResult.rows.find((item) => item.is_active)?.id ?? "")));
  if (!cohortId) {
    return Response.json({
      auth: { role: auth.role, cohortId: auth.cohortId ?? null },
      cohorts: cohortsResult.rows,
      selectedCohortId: null,
      courses: [],
      pastSessions: [],
    });
  }

  const access = await authorizeCohort(request, cohortId);
  if (!access.authorized) {
    return Response.json({ error: "You cannot access this cohort." }, { status: 403 });
  }

  const { rows } = await query(
    `WITH calendar AS (
       SELECT EXTRACT(ISODOW FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Accra'))::int AS today_day_of_week
     )
     SELECT c.id, c.course_code, c.course_name, c.venue, c.lecturer_email,
            c.day_of_week, c.start_time, c.end_time, c.is_combined,
            c.cohort_id, calendar.today_day_of_week,
            s.id AS session_id, s.created_at AS session_created_at,
            s.scheduled_start_time, s.lecturer_arrived_at, s.lecturer_status,
            (SELECT COUNT(*)::int FROM attendance_logs a WHERE a.session_id = s.id) AS attendance_count
       FROM courses c
       CROSS JOIN calendar
       LEFT JOIN sessions s ON s.course_id = c.id AND s.cohort_id = c.cohort_id AND s.is_active = TRUE
      WHERE c.cohort_id = $1
      ORDER BY c.day_of_week, c.start_time, c.course_code`,
    [cohortId],
  );

  const courses = await Promise.all(
    rows.map(async (row) => {
      if (!row.session_id) {
        return {
          id: row.id,
          courseCode: row.course_code,
          courseName: row.course_name,
          venue: row.venue,
          lecturerEmail: row.lecturer_email,
          dayOfWeek: row.day_of_week,
          startTime: row.start_time,
          endTime: row.end_time,
          isCombined: row.is_combined,
          isToday: row.day_of_week === row.today_day_of_week,
          activeSession: null,
        };
      }

      return {
        id: row.id,
        courseCode: row.course_code,
        courseName: row.course_name,
        venue: row.venue,
        lecturerEmail: row.lecturer_email,
        dayOfWeek: row.day_of_week,
        startTime: row.start_time,
        endTime: row.end_time,
        isCombined: row.is_combined,
        isToday: row.day_of_week === row.today_day_of_week,
        activeSession: {
          id: row.session_id,
          createdAt: row.session_created_at,
          scheduledStartTime: row.scheduled_start_time,
          lecturerArrivedAt: row.lecturer_arrived_at,
          lecturerStatus: row.lecturer_status,
          attendanceCount: row.attendance_count,
        },
      };
    }),
  );

  const historyResult = await query(
    `SELECT s.id, s.course_id, s.cohort_id, s.created_at, s.closed_at, s.pdf_emailed_at,
            s.lecturer_status,
            CASE WHEN s.lecturer_status = 'ABSENT' THEN NULL
                 ELSE COALESCE(s.report_due_at, s.closed_at + INTERVAL '24 hours')
            END AS report_due_at,
            c.course_code, c.course_name,
            (SELECT COUNT(*)::int FROM attendance_logs a WHERE a.session_id = s.id) AS attendance_count
       FROM sessions s
       JOIN courses c ON c.id = s.course_id
      WHERE s.is_active = FALSE AND s.cohort_id = $1
      ORDER BY s.closed_at DESC
      LIMIT 50`,
    [cohortId],
  );

  const departmentAnalytics = auth.role === "super_admin"
    ? (await query(
      `SELECT
         (SELECT COUNT(*)::int FROM cohorts WHERE is_active = TRUE) AS cohort_count,
         (SELECT COUNT(*)::int FROM courses c JOIN cohorts h ON h.id = c.cohort_id WHERE h.is_active = TRUE) AS course_count,
         (SELECT COUNT(*)::int FROM sessions s JOIN cohorts h ON h.id = s.cohort_id WHERE h.is_active = TRUE) AS session_count,
         (SELECT COUNT(*)::int FROM attendance_logs a JOIN sessions s ON s.id = a.session_id JOIN cohorts h ON h.id = s.cohort_id WHERE h.is_active = TRUE) AS sign_in_count`,
    )).rows[0]
    : null;

  return Response.json({
    auth: { role: auth.role, cohortId: auth.cohortId ?? null },
    cohorts: cohortsResult.rows,
    selectedCohortId: Number(cohortId),
    departmentAnalytics,
    todayDayOfWeek: rows[0]?.today_day_of_week ?? null,
    courses,
      pastSessions: historyResult.rows.map((row) => ({
        id: row.id,
        courseId: row.course_id,
        courseCode: row.course_code,
        courseName: row.course_name,
        createdAt: row.created_at,
        closedAt: row.closed_at,
        pdfEmailedAt: row.pdf_emailed_at,
        lecturerStatus: row.lecturer_status,
        reportDueAt: row.report_due_at,
        attendanceCount: row.attendance_count,
      })),
    });
  } catch (error) {
    const code = getDbErrorCode(error);
    console.error("[admin/session] GET failed:", {
      code,
      message: error?.message,
      cause: error?.sourceError?.cause?.message ?? error?.cause?.message,
    });
    return Response.json(
      { code, error: "Could not load session data." },
      { status: 500 },
    );
  }
}