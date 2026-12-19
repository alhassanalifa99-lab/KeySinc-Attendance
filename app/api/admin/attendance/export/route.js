import { getAuthSession } from "../../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../../lib/cohortAuth";
import { query } from "../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[\s=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function GET(request) {
  const auth = await getAuthSession(request);
  if (!auth) return Response.json({ error: "Unauthorized." }, { status: 401 });

  const url = new URL(request.url);
  const requestedCohortId = url.searchParams.get("cohortId");
  if (
    auth.role === "course_rep" &&
    requestedCohortId &&
    Number(requestedCohortId) !== auth.cohortId
  ) {
    return Response.json({ error: "You cannot export this cohort." }, { status: 403 });
  }
  const cohortId = auth.role === "course_rep" ? auth.cohortId : requestedCohortId;
  if (!cohortId) return Response.json({ error: "Select a cohort to export." }, { status: 400 });
  const access = await authorizeCohort(request, cohortId);
  if (!access.authorized) return Response.json({ error: "You cannot export this cohort." }, { status: 403 });

  const sessionId = url.searchParams.get("sessionId");
  const values = [String(Number(cohortId))];
  let sessionFilter = "";
  if (sessionId) {
    values.push(sessionId);
    sessionFilter = "AND s.id = $2";
  }
  const { rows } = await query(
    `SELECT h.name AS cohort_name, c.course_code, c.course_name, c.venue,
            s.id AS session_id, s.created_at, s.closed_at,
            a.index_number, st.full_name, a.signed_at
       FROM sessions s
       JOIN cohorts h ON h.id = s.cohort_id
       JOIN courses c ON c.id = s.course_id
       LEFT JOIN attendance_logs a ON a.session_id = s.id
       LEFT JOIN students st ON st.index_number = a.index_number
      WHERE s.cohort_id = $1 AND s.lecturer_status <> 'ABSENT' ${sessionFilter}
      ORDER BY s.created_at DESC, a.signed_at`,
    values,
  );
  const columns = [
    "Cohort", "Course code", "Course name", "Venue", "Session ID",
    "Opened at", "Closed at", "Index number", "Student name", "Signed in at",
  ];
  const csv = [
    columns.map(csvCell).join(","),
    ...rows.map((row) => [
      row.cohort_name, row.course_code, row.course_name, row.venue, row.session_id,
      row.created_at, row.closed_at, row.index_number, row.full_name, row.signed_at,
    ].map(csvCell).join(",")),
  ].join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="attendance-cohort-${Number(cohortId)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
