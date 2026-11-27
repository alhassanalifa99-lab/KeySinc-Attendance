import { query } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_request, { params }) {
  const { windowId } = await params;
  if (!UUID_RE.test(windowId)) return Response.json({ error: "This evaluation link is not valid." }, { status: 400 });

  const result = await query(
    `SELECT w.id, w.title, w.lecturer_name, w.min_attendance, w.is_active,
            f.name AS faculty_name, f.campus, d.name AS department_name,
            h.name AS cohort_name, co.course_name, co.course_code
       FROM evaluation_windows w
       JOIN departments d ON d.id = w.department_id
       JOIN faculties f ON f.id = d.faculty_id
       JOIN cohorts h ON h.id = w.cohort_id
       JOIN courses co ON co.id = w.course_id
      WHERE w.id = $1`,
    [windowId],
  );
  if (!result.rowCount) return Response.json({ error: "This evaluation window does not exist." }, { status: 404 });
  const row = result.rows[0];
  return Response.json({
    windowId: row.id,
    title: row.title,
    lecturerName: row.lecturer_name,
    minAttendance: row.min_attendance,
    isActive: row.is_active,
    facultyName: row.faculty_name,
    campus: row.campus,
    departmentName: row.department_name,
    cohortName: row.cohort_name,
    courseName: row.course_name,
    courseCode: row.course_code,
  }, { headers: { "Cache-Control": "no-store" } });
}
