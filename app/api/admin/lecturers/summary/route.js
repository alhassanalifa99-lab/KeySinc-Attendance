import { getAuthSession } from "@/lib/adminAuth";
import { query } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export async function GET(request) {
  const auth = await getAuthSession(request);
  if (!auth) return Response.json({ error: "Unauthorized." }, { status: 401 });
  if (auth.role === "course_rep") {
    return Response.json({ error: "This summary is available to administrators only." }, { status: 403 });
  }

  const url = new URL(request.url);
  const startDate = url.searchParams.get("startDate");
  const endDate = url.searchParams.get("endDate");
  if (!isValidDate(startDate) || !isValidDate(endDate) || startDate > endDate) {
    return Response.json({ error: "Select a valid start and end date for the trimester." }, { status: 400 });
  }

  let facultyId = null;
  let departmentId = null;
  const requestedFacultyId = url.searchParams.get("facultyId");
  if (auth.role === "faculty_admin") {
    if (requestedFacultyId && Number(requestedFacultyId) !== auth.facultyId) {
      return Response.json({ error: "You cannot view attendance outside your faculty." }, { status: 403 });
    }
    facultyId = auth.facultyId;
  } else if (auth.role === "department_admin") {
    departmentId = auth.departmentId;
  } else if (requestedFacultyId) {
    facultyId = Number(requestedFacultyId);
    if (!Number.isInteger(facultyId) || facultyId < 1) {
      return Response.json({ error: "Select a valid faculty." }, { status: 400 });
    }
  }

  const { rows } = await query(
    `SELECT COALESCE(NULLIF(LOWER(BTRIM(c.lecturer_email)), ''), 'unassigned') AS lecturer_key,
            MIN(COALESCE(NULLIF(BTRIM(c.lecturer_email), ''), 'Unassigned lecturer')) AS lecturer,
            COUNT(*)::int AS total_scheduled,
            COUNT(*) FILTER (WHERE s.lecturer_status = 'PRESENT')::int AS present_count,
            COUNT(*) FILTER (WHERE s.lecturer_status = 'LATE')::int AS late_count,
            COUNT(*) FILTER (WHERE s.lecturer_status = 'ABSENT')::int AS absent_count
       FROM sessions s
       JOIN courses c ON c.id = s.course_id
       LEFT JOIN cohorts h ON h.id = s.cohort_id
       LEFT JOIN departments d ON d.id = h.department_id
       LEFT JOIN faculties f ON f.id = d.faculty_id
      WHERE COALESCE(s.scheduled_start_time, s.created_at) >= ($1::date AT TIME ZONE 'Africa/Accra')
        AND COALESCE(s.scheduled_start_time, s.created_at) < (($2::date + 1) AT TIME ZONE 'Africa/Accra')
        AND ($3::int IS NULL OR f.id = $3)
        AND ($4::int IS NULL OR d.id = $4)
      GROUP BY 1
      ORDER BY lecturer`,
    [startDate, endDate, facultyId, departmentId],
  );

  return Response.json({
    startDate,
    endDate,
    lecturers: rows.map((row) => ({
      lecturer: row.lecturer,
      lecturerKey: row.lecturer_key,
      present: row.present_count,
      late: row.late_count,
      absent: row.absent_count,
      totalScheduled: row.total_scheduled,
    })),
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}
