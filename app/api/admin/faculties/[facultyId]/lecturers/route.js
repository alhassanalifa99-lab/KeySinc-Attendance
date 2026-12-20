import { getAuthSession } from "../../../../../../lib/adminAuth";
import { query } from "../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getThreshold() {
  const raw = process.env.LECTURER_GPA_THRESHOLD;
  const value = raw === undefined ? 3 : Number(raw);
  if (!Number.isFinite(value) || value < 1 || value > 5) {
    throw new Error("LECTURER_GPA_THRESHOLD must be a number from 1 to 5.");
  }
  return value;
}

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

  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const validDate = (value) => {
    if (!value) return true;
    if (!datePattern.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (!validDate(from) || !validDate(to)) {
    return Response.json({ error: "Date filters must use YYYY-MM-DD format." }, { status: 400 });
  }
  if (from && to && from > to) {
    return Response.json({ error: "The start date must not be after the end date." }, { status: 400 });
  }

  try {
    const threshold = getThreshold();
    const faculty = await query(
      "SELECT id FROM faculties WHERE id = $1 AND ($2 = 'super_admin' OR is_active = TRUE)",
      [facultyId, auth.role],
    );
    if (!faculty.rowCount) return Response.json({ error: "Active faculty not found." }, { status: 404 });

    const result = await query(
      `SELECT w.lecturer_name,
              COUNT(DISTINCT w.id)::int AS closed_windows,
              COUNT(e.id)::int AS response_count,
              ROUND(AVG((e.clarity_score + e.punctuality_score + e.materials_score
                         + e.engagement_score + e.fairness_score)::numeric / 5), 2) AS lecturer_gpa
         FROM evaluation_windows w
         JOIN departments d ON d.id = w.department_id
         LEFT JOIN lecturer_evaluations e ON e.window_id = w.id
        WHERE d.faculty_id = $1
          AND w.is_open = FALSE
          AND w.closed_at IS NOT NULL
          AND w.id IN (
            SELECT window_id FROM lecturer_evaluations
             GROUP BY window_id HAVING COUNT(*) >= 5
          )
          AND ($2::date IS NULL OR w.closed_at >= $2::date)
          AND ($3::date IS NULL OR w.closed_at < $3::date + INTERVAL '1 day')
        GROUP BY w.lecturer_name
        HAVING COUNT(e.id) >= 5
        ORDER BY lecturer_gpa DESC, w.lecturer_name`,
      [facultyId, from, to],
    );
    const lecturers = result.rows.map((row) => ({
      name: row.lecturer_name,
      gpa: Number(row.lecturer_gpa),
      closedWindows: row.closed_windows,
      responseCount: row.response_count,
      belowThreshold: Number(row.lecturer_gpa) < threshold,
    }));
    const facultyGpa = lecturers.length
      ? Number((lecturers.reduce((total, lecturer) => total + lecturer.gpa, 0) / lecturers.length).toFixed(2))
      : null;

    return Response.json({
      facultyGpa,
      threshold,
      lecturerCount: lecturers.length,
      lecturers,
      period: { from, to },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[lecturer-gpa] Aggregation failed:", error);
    return Response.json({ error: error.message }, { status: 500 });
  }
}
