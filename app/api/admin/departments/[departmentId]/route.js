import { authorizeDepartment } from "../../../../../lib/cohortAuth";
import { query } from "../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  const { departmentId } = await params;
  if (!/^\d+$/.test(departmentId)) {
    return Response.json({ error: "Invalid department." }, { status: 400 });
  }
  const access = await authorizeDepartment(request, departmentId);
  if (!access.authorized) return Response.json({ error: "You cannot access this department." }, { status: 403 });

  const [department, cohorts] = await Promise.all([
    query(
      `SELECT id, name, code, login_username, is_active
         FROM departments
        WHERE id = $1 AND ($2 = 'super_admin' OR is_active = TRUE)`,
      [departmentId, access.session.role],
    ),
    query(
      `SELECT c.id, c.department_id, c.name, c.program_code, c.level, c.stream,
              c.entry_year, c.is_active,
              COUNT(DISTINCT s.index_number)::int AS student_count,
              COUNT(DISTINCT co.id)::int AS course_count
         FROM cohorts c
         LEFT JOIN students s ON s.cohort_id = c.id
         LEFT JOIN courses co ON co.cohort_id = c.id
        WHERE c.department_id = $1
        GROUP BY c.id
        ORDER BY c.level, c.name, c.stream, c.entry_year`,
      [departmentId],
    ),
  ]);
  if (!department.rowCount) return Response.json({ error: "Active department not found." }, { status: 404 });
  return Response.json({ department: department.rows[0], cohorts: cohorts.rows });
}
