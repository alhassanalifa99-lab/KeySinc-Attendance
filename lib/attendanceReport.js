import { query, withTransaction } from "./db";
import { sendAttendanceEmail } from "./mailer";
import { buildAttendancePdf } from "./pdf";

export async function emailClosedAttendanceReport(sessionId) {
  const sessionResult = await query(
    `SELECT s.id, s.course_id, s.cohort_id, s.is_active, s.lecturer_status, s.created_at, s.closed_at,
            s.pdf_emailed_at, s.report_due_at, s.pdf_email_claimed_at,
            h.name AS cohort_name,
            c.course_code, c.course_name, c.venue, c.lecturer_email, c.start_time, c.end_time
       FROM sessions s
       JOIN courses c ON c.id = s.course_id
       LEFT JOIN cohorts h ON h.id = s.cohort_id
      WHERE s.id = $1`,
    [sessionId],
  );

  if (!sessionResult.rowCount) {
    return { ok: false, status: 404, message: "Session not found." };
  }

  const session = sessionResult.rows[0];
  if (session.lecturer_status === "ABSENT") {
    return { ok: true, emailed: false, message: "No attendance report is generated for sessions where the lecturer was marked absent." };
  }
  if (session.is_active || !session.closed_at) {
    return { ok: false, status: 409, message: "Only closed sessions can be emailed." };
  }
  const reportDueAt = session.report_due_at ??
    new Date(new Date(session.closed_at).getTime() + 24 * 60 * 60 * 1000);
  if (new Date(reportDueAt).getTime() > Date.now()) {
    return {
      ok: true,
      emailed: false,
      queued: true,
      availableAt: reportDueAt,
      message: "The attendance email is held for 24 hours after session close to include offline syncs.",
    };
  }
  if (!session.lecturer_email) {
    return { ok: true, emailed: false, message: "No lecturer email set for this course" };
  }
  if (session.pdf_emailed_at) {
    return { ok: true, emailed: false, message: "The attendance report has already been emailed." };
  }

  const claim = await withTransaction((client) =>
    client.query(
      `UPDATE sessions
          SET pdf_email_claimed_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND is_active = FALSE AND pdf_emailed_at IS NULL
          AND report_due_at <= CURRENT_TIMESTAMP
          AND (
            pdf_email_claimed_at IS NULL
            OR pdf_email_claimed_at < CURRENT_TIMESTAMP - INTERVAL '15 minutes'
          )
        RETURNING id`,
      [sessionId],
    ),
  );
  if (!claim.rowCount) {
    const current = await query(
      `SELECT pdf_emailed_at, report_due_at
         FROM sessions WHERE id = $1`,
      [sessionId],
    );
    if (current.rows[0]?.pdf_emailed_at) {
      return { ok: true, emailed: false, message: "The attendance report has already been emailed." };
    }
    return {
      ok: true,
      emailed: false,
      queued: true,
      availableAt: current.rows[0]?.report_due_at ?? reportDueAt,
      message: "The attendance report is waiting for its delivery window or another delivery attempt.",
    };
  }

  try {
    const { rows } = await query(
      `SELECT a.index_number, s.full_name, a.signed_at
         FROM attendance_logs a
         JOIN students s ON s.index_number = a.index_number
        WHERE a.session_id = $1
        ORDER BY a.signed_at`,
      [sessionId],
    );
    const course = {
      course_code: session.course_code,
      course_name: session.course_name,
      cohort_name: session.cohort_name,
      venue: session.venue,
      lecturer_email: session.lecturer_email,
      start_time: session.start_time,
      end_time: session.end_time,
    };

    const pdfBuffer = await buildAttendancePdf({ course, session, rows });
    await sendAttendanceEmail({
      to: course.lecturer_email,
      course,
      session,
      count: rows.length,
      pdfBuffer,
    });

    await query(
      `UPDATE sessions
          SET pdf_emailed_at = CURRENT_TIMESTAMP, pdf_email_claimed_at = NULL
        WHERE id = $1 AND is_active = FALSE`,
      [sessionId],
    );
    return { ok: true, emailed: true, message: "Attendance PDF emailed to the lecturer." };
  } catch (error) {
    await query(
      `UPDATE sessions SET pdf_email_claimed_at = NULL
        WHERE id = $1 AND pdf_emailed_at IS NULL`,
      [sessionId],
    );
    throw error;
  }
}