import { getAuthSession } from "../../../../../lib/adminAuth";
import { query } from "../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  const auth = await getAuthSession(request);
  if (!auth) return Response.json({ error: "Unauthorized." }, { status: 401 });
  if (auth.role !== "super_admin" && auth.role !== "faculty_admin") {
    return Response.json({ error: "Faculty access is required." }, { status: 403 });
  }
  const { facultyId } = await params;
  if (!/^\d+$/.test(facultyId)) return Response.json({ error: "Invalid faculty." }, { status: 400 });
  if (auth.role === "faculty_admin" && Number(facultyId) !== auth.facultyId) {
    return Response.json({ error: "You cannot access another faculty." }, { status: 403 });
  }

  const faculty = await query(
    `SELECT id, name, code, campus, geofence_latitude, geofence_longitude,
            geofence_radius_meters, login_username, is_active
       FROM faculties
      WHERE id = $1 AND ($2 = 'super_admin' OR is_active = TRUE)`,
    [facultyId, auth.role],
  );
  if (!faculty.rowCount) return Response.json({ error: "Active faculty not found." }, { status: 404 });

  const [departments, totals] = await Promise.all([
    query(
      `SELECT d.id, d.name, d.code, d.login_username, d.is_active,
              (SELECT COUNT(*)::int FROM cohorts c WHERE c.department_id = d.id) AS cohort_count,
              (SELECT COUNT(*)::int FROM cohorts c JOIN students s ON s.cohort_id = c.id
                WHERE c.department_id = d.id) AS student_count
         FROM departments d
        WHERE d.faculty_id = $1
        ORDER BY d.name`,
      [facultyId],
    ),
    query(
      `WITH faculty_cohorts AS (
         SELECT c.id, COUNT(s.index_number)::numeric AS roster_count
           FROM cohorts c
           JOIN departments d ON d.id = c.department_id
           LEFT JOIN students s ON s.cohort_id = c.id
          WHERE d.faculty_id = $1
          GROUP BY c.id
       ),
       attendance AS (
         SELECT COUNT(a.session_id)::numeric AS present,
                COALESCE(SUM(fc.roster_count), 0) AS possible
           FROM sessions se
           JOIN faculty_cohorts fc ON fc.id = se.cohort_id
           LEFT JOIN attendance_logs a ON a.session_id = se.id
       ),
       evaluation_average AS (
         SELECT AVG((e.clarity_score + e.punctuality_score + e.materials_score
                     + e.engagement_score + e.fairness_score)::numeric / 5) AS score
           FROM lecturer_evaluations e
           JOIN evaluation_windows w ON w.id = e.window_id
           JOIN departments d ON d.id = w.department_id
           WHERE d.faculty_id = $1
             AND w.id IN (
               SELECT window_id FROM lecturer_evaluations
                GROUP BY window_id HAVING COUNT(*) >= 5
             )
       )
       SELECT
         (SELECT COUNT(*)::int FROM departments WHERE faculty_id = $1) AS department_count,
         (SELECT COUNT(*)::int FROM cohorts c JOIN departments d ON d.id = c.department_id
           WHERE d.faculty_id = $1) AS cohort_count,
         (SELECT COUNT(*)::int FROM students s JOIN cohorts c ON c.id = s.cohort_id
           JOIN departments d ON d.id = c.department_id WHERE d.faculty_id = $1) AS student_count,
         CASE WHEN attendance.possible > 0
              THEN LEAST(100, ROUND(100 * attendance.present / attendance.possible, 1))
              ELSE 0 END AS attendance_rate,
         ROUND(COALESCE(evaluation_average.score, 0), 2) AS lecturer_average
       FROM attendance CROSS JOIN evaluation_average`,
      [facultyId],
    ),
  ]);
  return Response.json({
    role: auth.role,
    faculty: faculty.rows[0],
    departments: departments.rows,
    summary: totals.rows[0],
  });
}
