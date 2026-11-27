import { getAuthSession } from "../../../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../../../lib/cohortAuth";
import { emailClosedAttendanceReport } from "../../../../../../lib/attendanceReport";
import { query } from "../../../../../../lib/db";

export const runtime = "nodejs";

export async function POST(request, { params }) {
  if (!(await getAuthSession(request))) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return Response.json({ error: "A valid session is required." }, { status: 400 });
  }

  const session = await query("SELECT cohort_id FROM sessions WHERE id = $1", [id]);
  if (!session.rowCount) {
    return Response.json({ error: "Session not found." }, { status: 404 });
  }
  const access = await authorizeCohort(request, session.rows[0].cohort_id);
  if (!access.authorized) {
    return Response.json({ error: "You cannot access this cohort." }, { status: 403 });
  }

  try {
    const result = await emailClosedAttendanceReport(id);
    if (!result.ok) {
      return Response.json({ error: result.message }, { status: result.status });
    }
    return Response.json(result);
  } catch (error) {
    console.error("[attendance-email] Resend failed:", error);
    return Response.json({
      ok: true,
      emailed: false,
      message: error instanceof Error ? error.message : "PDF generation or email delivery failed.",
    });
  }
}