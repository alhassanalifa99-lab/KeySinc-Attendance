import { emailClosedAttendanceReport } from "../../../../lib/attendanceReport";
import { query } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const due = await query(
    `SELECT s.id
       FROM sessions s
       JOIN courses c ON c.id = s.course_id
      WHERE s.is_active = FALSE
        AND s.pdf_emailed_at IS NULL
        AND c.lecturer_email IS NOT NULL
        AND s.report_due_at <= CURRENT_TIMESTAMP
      ORDER BY s.closed_at
      LIMIT 50`,
  );
  const results = [];
  const errors = [];
  for (const row of due.rows) {
    try {
      const report = await emailClosedAttendanceReport(row.id);
      results.push({ sessionId: row.id, ...report });
      if (!report.ok) errors.push({ sessionId: row.id, message: report.message });
    } catch (error) {
      console.error("[attendance-cron] Scheduled report delivery failed:", row.id, error);
      errors.push({
        sessionId: row.id,
        message: error instanceof Error ? error.message : "Report delivery failed.",
      });
    }
  }
  return Response.json(
    { processed: results.length, results, errors },
    { status: errors.length ? 500 : 200 },
  );
}
