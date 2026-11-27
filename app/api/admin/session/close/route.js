import { getAuthSession } from "../../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../../lib/cohortAuth";
import { emailClosedAttendanceReport } from "../../../../../lib/attendanceReport";
import { query, withTransaction } from "../../../../../lib/db";

export const runtime = "nodejs";

export async function POST(request) {
  const auth = await getAuthSession(request);
  if (!auth) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  let sessionId;
  try {
    ({ sessionId } = await request.json());
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  if (typeof sessionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) {
    return Response.json({ error: "A valid session is required." }, { status: 400 });
  }

  const sessionCohort = await query(
    "SELECT cohort_id FROM sessions WHERE id = $1",
    [sessionId],
  );
  if (!sessionCohort.rowCount) {
    return Response.json({ error: "Open session not found." }, { status: 404 });
  }
  const access = await authorizeCohort(request, sessionCohort.rows[0].cohort_id);
  if (!access.authorized) {
    return Response.json({ error: "You cannot manage sessions for this cohort." }, { status: 403 });
  }

  const result = await withTransaction((client) =>
    client.query(
      `UPDATE sessions
          SET is_active = FALSE, closed_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND cohort_id = $2 AND is_active = TRUE
        RETURNING id, course_id, created_at, closed_at`,
      [sessionId, sessionCohort.rows[0].cohort_id],
    ),
  );

  if (!result.rowCount) {
    return Response.json({ error: "Open session not found." }, { status: 404 });
  }

  try {
    const report = await emailClosedAttendanceReport(sessionId);
    return Response.json(report);
  } catch (error) {
    console.error("[attendance-email] Report delivery failed:", error);
    return Response.json({
      ok: true,
      emailed: false,
      message: error instanceof Error ? error.message : "PDF generation or email delivery failed.",
    });
  }
}