import { getAuthSession } from "@/lib/adminAuth";
import { authorizeCohort } from "@/lib/cohortAuth";
import { query } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request, { params }) {
  const { sessionId } = await params;
  if (!UUID_RE.test(sessionId)) {
    return Response.json({ error: "A valid attendance session is required." }, { status: 400 });
  }

  const auth = await getAuthSession(request);
  if (!auth) return Response.json({ error: "Unauthorized." }, { status: 401 });

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const action = body?.action;
  if (action !== "clock_in" && action !== "absent") {
    return Response.json({ error: "Choose clock_in or absent." }, { status: 400 });
  }
  if (action === "clock_in" && body?.arrivedAt !== undefined && body.arrivedAt !== null) {
    if (typeof body.arrivedAt !== "string" || !Number.isFinite(Date.parse(body.arrivedAt))) {
      return Response.json({ error: "Enter a valid lecturer arrival time." }, { status: 400 });
    }
  }
  const note = body?.note == null ? null : String(body.note).trim();
  if (action === "absent" && note?.length > 500) {
    return Response.json({ error: "The lecturer note must be 500 characters or fewer." }, { status: 400 });
  }

  const sessionResult = await query(
    `SELECT s.cohort_id, r.index_number
       FROM sessions s
       LEFT JOIN course_reps r ON r.id = $2
      WHERE s.id = $1`,
    [sessionId, auth.role === "course_rep" ? auth.repId : null],
  );
  if (!sessionResult.rowCount) {
    return Response.json({ error: "Attendance session not found." }, { status: 404 });
  }

  const access = await authorizeCohort(request, sessionResult.rows[0].cohort_id);
  if (!access.authorized) {
    return Response.json({ error: "You cannot manage sessions for this cohort." }, { status: 403 });
  }

  const markedBy = auth.role === "course_rep"
    ? sessionResult.rows[0].index_number
    : `admin:${auth.role}`;

  let result;
  if (action === "clock_in") {
    const arrivedAt = body.arrivedAt ? new Date(body.arrivedAt).toISOString() : null;
    result = await query(
      `UPDATE sessions
          SET lecturer_arrived_at = COALESCE($2::timestamptz, CURRENT_TIMESTAMP),
              lecturer_status = CASE
                WHEN scheduled_start_time IS NULL
                  OR COALESCE($2::timestamptz, CURRENT_TIMESTAMP) <= scheduled_start_time
                THEN 'PRESENT'
                ELSE 'LATE'
              END,
              lecturer_marked_by = $3,
              is_active = TRUE,
              closed_at = NULL,
              report_due_at = NULL
        WHERE id = $1 AND is_active = TRUE AND lecturer_status = 'PENDING'
        RETURNING lecturer_arrived_at, lecturer_status, scheduled_start_time`,
      [sessionId, arrivedAt, markedBy],
    );
  } else {
    result = await query(
      `UPDATE sessions
          SET lecturer_status = 'ABSENT',
              lecturer_marked_by = $2,
              lecturer_note = $3,
              is_active = FALSE,
              closed_at = CURRENT_TIMESTAMP,
              report_due_at = NULL
        WHERE id = $1 AND is_active = TRUE AND lecturer_status = 'PENDING'
        RETURNING lecturer_arrived_at, lecturer_status, scheduled_start_time`,
      [sessionId, markedBy, note || null],
    );
  }

  if (!result.rowCount) {
    return Response.json(
      { error: "Only an open session with a pending lecturer status can be updated." },
      { status: 409 },
    );
  }

  return Response.json({
    sessionId,
    ...result.rows[0],
  });
}
