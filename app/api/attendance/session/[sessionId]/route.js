import { query } from "../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_request, { params }) {
  const { sessionId } = await params;
  if (!UUID_RE.test(sessionId)) {
    return Response.json({ error: "This attendance link is not valid." }, { status: 400 });
  }

  const result = await query(
    `SELECT s.id, s.is_active, s.scheduled_start_time, s.lecturer_status,
            s.lecturer_arrived_at, h.name AS cohort_name,
            c.course_code, c.course_name, c.venue, c.lecturer_email
       FROM sessions s
       JOIN courses c ON c.id = s.course_id
       LEFT JOIN cohorts h ON h.id = s.cohort_id
      WHERE s.id = $1`,
    [sessionId],
  );
  if (!result.rowCount) return Response.json({ error: "This attendance session does not exist." }, { status: 404 });

  const row = result.rows[0];
  return Response.json({
    sessionId: row.id,
    isActive: row.is_active,
    scheduledStartTime: row.scheduled_start_time,
    lecturerStatus: row.lecturer_status,
    lecturerArrivedAt: row.lecturer_arrived_at,
    requireGeofence: process.env.REQUIRE_GEOFENCE === "true",
    cohortName: row.cohort_name,
    courseCode: row.course_code,
    courseName: row.course_name,
    venue: row.venue,
    lecturer: row.lecturer_email,
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}
