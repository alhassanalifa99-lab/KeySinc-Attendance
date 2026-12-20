import { getAuthSession } from "../../../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../../../lib/cohortAuth";
import { getDbErrorCode, query } from "../../../../../../lib/db";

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

  try {
    const access = await authorizeEvaluationAdmin(request, id);
    if (access.error) return access.error;
    if (access.auth.role === "course_rep") {
      const result = await query(
        `SELECT w.id, w.title, w.lecturer_name, w.created_at,
                w.is_open, w.opened_at, w.closed_at,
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
      `SELECT w.id, w.title, w.lecturer_name, w.course_id,
              w.is_open, w.opened_at, w.created_at, w.closed_at, co.course_code, co.course_name,
              stats.response_count, stats.clarity_average, stats.punctuality_average,
              stats.materials_average, stats.engagement_average, stats.fairness_average,
              stats.overall_average
         FROM evaluation_windows w
         JOIN courses co ON co.id = w.course_id
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS response_count,
                  CASE WHEN COUNT(*) >= 5 THEN ROUND(AVG(e.clarity_score)::numeric, 2) END AS clarity_average,
                  CASE WHEN COUNT(*) >= 5 THEN ROUND(AVG(e.punctuality_score)::numeric, 2) END AS punctuality_average,
                  CASE WHEN COUNT(*) >= 5 THEN ROUND(AVG(e.materials_score)::numeric, 2) END AS materials_average,
                  CASE WHEN COUNT(*) >= 5 THEN ROUND(AVG(e.engagement_score)::numeric, 2) END AS engagement_average,
                  CASE WHEN COUNT(*) >= 5 THEN ROUND(AVG(e.fairness_score)::numeric, 2) END AS fairness_average,
                  CASE WHEN COUNT(*) >= 5 THEN
                    ROUND(AVG((e.clarity_score + e.punctuality_score + e.materials_score
                               + e.engagement_score + e.fairness_score)::numeric / 5), 2)
                  END AS overall_average
             FROM lecturer_evaluations e WHERE e.window_id = w.id
         ) stats ON TRUE
        WHERE w.cohort_id = $1
        ORDER BY w.created_at DESC`,
      [id],
    );
    return Response.json({ windows: result.rows });
  } catch (error) {
    const code = getDbErrorCode(error);
    console.error("[cohort-evaluations] GET failed:", {
      cohortId: id,
      code,
      message: error?.message,
      cause: error?.sourceError?.cause?.message ?? error?.cause?.message,
    });
    return Response.json({ code, error: "Could not load evaluation windows." }, { status: 500 });
  }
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
  if (
    !Number.isInteger(courseId) || courseId < 1 ||
    !lecturerName || lecturerName.length > 120 ||
    !title || title.length > 160
  ) {
    return Response.json({ error: "Enter a course, lecturer, and title." }, { status: 400 });
  }

  const result = await query(
    `INSERT INTO evaluation_windows (department_id, cohort_id, course_id, lecturer_name, title, is_open, opened_at)
     SELECT d.id, h.id, c.id, $3, $4, TRUE, now()
       FROM courses c
       JOIN cohorts h ON h.id = c.cohort_id AND h.is_active = TRUE
       JOIN departments d ON d.id = h.department_id AND d.is_active = TRUE
       LEFT JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
      WHERE c.id = $1 AND h.id = $2
        AND ($5 = 'super_admin'
        OR ($5 = 'department_admin' AND d.id = $6)
        OR ($5 = 'faculty_admin' AND f.id = $7)
        OR ($5 = 'course_rep' AND h.id = $8))
     RETURNING id, title, lecturer_name, is_open, opened_at, closed_at, created_at`,
    [
      courseId, id, lecturerName, title,
      access.auth.role, access.auth.departmentId ?? null, access.auth.facultyId ?? null,
      access.auth.cohortId ?? null,
    ],
  );
  if (!result.rowCount) return Response.json({ error: "Course not found in an active cohort you can manage." }, { status: 404 });
  return Response.json({ window: result.rows[0] }, { status: 201 });
}
