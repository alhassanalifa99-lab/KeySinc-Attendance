import { getAuthSession } from "../../../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../../../lib/cohortAuth";
import { query } from "../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authorizeEvaluationAdmin(request, cohortId) {
  const auth = await getAuthSession(request);
  if (!auth) return { error: Response.json({ error: "Unauthorized." }, { status: 401 }) };
  const access = await authorizeCohort(request, cohortId);
  if (!access.authorized) {
    return { error: Response.json({ error: "You cannot access evaluations for this cohort." }, { status: 403 }) };
  }
  return { auth };
}

export async function GET(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeEvaluationAdmin(request, id);
  if (access.error) return access.error;

  if (access.auth.role === "course_rep") {
    const result = await query(
      `SELECT w.id, w.title, w.lecturer_name, w.is_active, w.created_at,
              co.course_code, co.course_name
         FROM evaluation_windows w
         JOIN courses co ON co.id = w.course_id
        WHERE w.cohort_id = $1
        ORDER BY w.created_at DESC`,
      [id],
    );
    return Response.json({ windows: result.rows });
  }

  const result = await query(
    `SELECT w.id, w.title, w.lecturer_name, w.course_id, w.min_attendance,
            w.is_active, w.created_at, w.closed_at, co.course_code, co.course_name,
            stats.response_count, stats.clarity_average, stats.punctuality_average,
            stats.materials_average, stats.engagement_average, stats.fairness_average,
            stats.overall_average,
            eligible.eligible_count,
            CASE WHEN eligible.eligible_count > 0
              THEN ROUND(100 * stats.response_count::numeric / eligible.eligible_count, 1)
              ELSE 0 END AS response_rate
       FROM evaluation_windows w
       JOIN courses co ON co.id = w.course_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS response_count,
                ROUND(AVG(e.clarity_score)::numeric, 2) AS clarity_average,
                ROUND(AVG(e.punctuality_score)::numeric, 2) AS punctuality_average,
                ROUND(AVG(e.materials_score)::numeric, 2) AS materials_average,
                ROUND(AVG(e.engagement_score)::numeric, 2) AS engagement_average,
                ROUND(AVG(e.fairness_score)::numeric, 2) AS fairness_average,
                ROUND(AVG((e.clarity_score + e.punctuality_score + e.materials_score
                           + e.engagement_score + e.fairness_score)::numeric / 5), 2) AS overall_average
           FROM lecturer_evaluations e WHERE e.window_id = w.id
       ) stats ON TRUE
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS eligible_count
           FROM students st
          WHERE (st.cohort_id = w.cohort_id OR co.is_combined = TRUE)
            AND st.status = 'active'
            AND (
              SELECT COUNT(*) FROM attendance_logs a
              JOIN sessions s ON s.id = a.session_id
              WHERE a.index_number = st.index_number AND s.course_id = w.course_id
                AND (s.cohort_id = w.cohort_id OR s.is_combined = TRUE OR co.is_combined = TRUE)
            ) >= w.min_attendance
       ) eligible ON TRUE
      WHERE w.cohort_id = $1
      ORDER BY w.created_at DESC`,
    [id],
  );
  return Response.json({ windows: result.rows });
}

export async function POST(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeEvaluationAdmin(request, id);
  if (access.error) return access.error;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const courseId = Number(body?.courseId);
  const lecturerName = String(body?.lecturerName ?? "").trim();
  const title = String(body?.title ?? "").trim();
  const minAttendance = Number(body?.minAttendance ?? 0);
  if (
    !Number.isInteger(courseId) || courseId < 1 ||
    !lecturerName || lecturerName.length > 120 ||
    !title || title.length > 160 ||
    !Number.isInteger(minAttendance) || minAttendance < 0 || minAttendance > 500
  ) {
    return Response.json({ error: "Enter a course, lecturer, title, and valid minimum attendance." }, { status: 400 });
  }

  const result = await query(
    `INSERT INTO evaluation_windows (department_id, cohort_id, course_id, lecturer_name, title, min_attendance)
     SELECT d.id, h.id, c.id, $3, $4, $5
       FROM courses c
       JOIN cohorts h ON h.id = c.cohort_id AND h.is_active = TRUE
       JOIN departments d ON d.id = h.department_id AND d.is_active = TRUE
       LEFT JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
      WHERE c.id = $1 AND h.id = $2
        AND ($6 = 'super_admin'
        OR ($6 = 'department_admin' AND d.id = $7)
        OR ($6 = 'faculty_admin' AND f.id = $8)
        OR ($6 = 'course_rep' AND h.id = $9))
     RETURNING id, title, lecturer_name, min_attendance, is_active, created_at`,
    [
      courseId, id, lecturerName, title, minAttendance,
      access.auth.role, access.auth.departmentId ?? null, access.auth.facultyId ?? null,
      access.auth.cohortId ?? null,
    ],
  );
  if (!result.rowCount) return Response.json({ error: "Course not found in an active cohort you can manage." }, { status: 404 });
  return Response.json({ window: result.rows[0] }, { status: 201 });
}
