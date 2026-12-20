import { getAuthSession } from "../../../../../lib/adminAuth";
import { query } from "../../../../../lib/db";
import { buildQualityAssurancePdf } from "../../../../../lib/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const auth = await getAuthSession(request);
  if (!auth) return Response.json({ error: "Unauthorized." }, { status: 401 });
  if (!["super_admin", "faculty_admin"].includes(auth.role)) {
    return Response.json({ error: "Faculty quality assurance access is required." }, { status: 403 });
  }

  const facultyId = new URL(request.url).searchParams.get("facultyId");
  if (!/^\d+$/.test(facultyId ?? "")) return Response.json({ error: "Select a valid faculty." }, { status: 400 });
  if (auth.role === "faculty_admin" && Number(facultyId) !== auth.facultyId) {
    return Response.json({ error: "You cannot export another faculty's report." }, { status: 403 });
  }

  const facultyResult = await query(
    `SELECT id, name, code, campus FROM faculties
      WHERE id = $1 AND ($2 = 'super_admin' OR is_active = TRUE)`,
    [facultyId, auth.role],
  );
  if (!facultyResult.rowCount) return Response.json({ error: "Active faculty not found." }, { status: 404 });

  const [courseResult, feedbackResult] = await Promise.all([
    query(
      `WITH roster AS (
         SELECT c.id AS cohort_id, COUNT(s.index_number)::numeric AS roster_count
           FROM cohorts c
           LEFT JOIN students s ON s.cohort_id = c.id
          GROUP BY c.id
       ),
       session_data AS (
         SELECT s.course_id, s.cohort_id, s.id,
                COUNT(a.session_id)::numeric AS attendees
           FROM sessions s
           LEFT JOIN attendance_logs a ON a.session_id = s.id
        WHERE s.lecturer_status <> 'ABSENT'
          GROUP BY s.course_id, s.cohort_id, s.id
       ),
       attendance_summary AS (
         SELECT sd.course_id, sd.cohort_id,
                COUNT(*)::int AS session_count,
                SUM(sd.attendees)::int AS attendance_count,
                SUM(r.roster_count)::int AS possible_count
           FROM session_data sd
           JOIN roster r ON r.cohort_id = sd.cohort_id
          GROUP BY sd.course_id, sd.cohort_id
       ),
       evaluation_summary AS (
         SELECT w.course_id,
                ROUND(AVG(e.clarity_score)::numeric, 2) AS clarity_average,
                ROUND(AVG(e.punctuality_score)::numeric, 2) AS punctuality_average,
                ROUND(AVG(e.materials_score)::numeric, 2) AS materials_average,
                ROUND(AVG(e.engagement_score)::numeric, 2) AS engagement_average,
                ROUND(AVG(e.fairness_score)::numeric, 2) AS fairness_average,
                ROUND(AVG((e.clarity_score + e.punctuality_score + e.materials_score
                           + e.engagement_score + e.fairness_score)::numeric / 5), 2) AS overall_average
           FROM evaluation_windows w
           JOIN lecturer_evaluations e ON e.window_id = w.id
          WHERE w.id IN (
            SELECT window_id FROM lecturer_evaluations
             GROUP BY window_id HAVING COUNT(*) >= 5
          )
          GROUP BY w.course_id
       )
       SELECT d.name AS department_name, h.name AS cohort_name,
              co.course_code, co.course_name,
              COALESCE(a.session_count, 0) AS session_count,
              COALESCE(a.attendance_count, 0) AS attendance_count,
              COALESCE(a.possible_count, 0) AS possible_count,
              CASE WHEN COALESCE(a.possible_count, 0) > 0
                THEN LEAST(100, ROUND(100 * a.attendance_count::numeric / a.possible_count, 1))
                ELSE 0 END AS attendance_rate,
              e.clarity_average, e.punctuality_average, e.materials_average,
              e.engagement_average, e.fairness_average, e.overall_average
         FROM departments d
         JOIN cohorts h ON h.department_id = d.id
         JOIN courses co ON co.cohort_id = h.id
         LEFT JOIN attendance_summary a ON a.course_id = co.id AND a.cohort_id = h.id
         LEFT JOIN evaluation_summary e ON e.course_id = co.id
        WHERE d.faculty_id = $1
        ORDER BY d.name, h.level, h.name, co.course_code`,
      [facultyId],
    ),
    query(
      `SELECT co.course_code, co.course_name, e.comment
         FROM lecturer_evaluations e
         JOIN evaluation_windows w ON w.id = e.window_id
         JOIN courses co ON co.id = w.course_id
         JOIN departments d ON d.id = w.department_id
         WHERE d.faculty_id = $1
           AND NULLIF(BTRIM(e.comment), '') IS NOT NULL
           AND w.id IN (
             SELECT window_id FROM lecturer_evaluations
              GROUP BY window_id HAVING COUNT(*) >= 5
           )
        LIMIT 1000`,
      [facultyId],
    ),
  ]);

  const pdf = await buildQualityAssurancePdf({
    faculty: facultyResult.rows[0],
    courses: courseResult.rows,
    feedback: feedbackResult.rows,
  });
  const filename = `${facultyResult.rows[0].code}-uds-quality-assurance.pdf`.replace(/[^A-Za-z0-9._-]/g, "-");
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
