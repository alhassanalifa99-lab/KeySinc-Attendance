// app/api/attendance/signin/route.js
// POST /api/attendance/signin
// Body: { sessionId: string(uuid), indexNumber: string, deviceFingerprint: string }

import { NextResponse } from 'next/server';
import { query } from '../../../../lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

function fail(status, code, message) {
  return json({ ok: false, code, message }, status);
}

// Trim, collapse inner whitespace, upper-case. Must match how students are stored.
function normaliseIndex(value) {
  return String(value ?? '').trim().replace(/\s+/g, '').toUpperCase();
}

export async function POST(request) {
  // ---- 1. Parse + validate input ------------------------------------
  let body;
  try {
    body = await request.json();
  } catch {
    return fail(400, 'BAD_REQUEST', 'Invalid request.');
  }

  const sessionId = String(body?.sessionId ?? '').trim();
  const indexNumber = normaliseIndex(body?.indexNumber);
  const deviceFingerprint = String(body?.deviceFingerprint ?? '').trim();

  if (!UUID_RE.test(sessionId)) {
    return fail(400, 'BAD_SESSION', 'This attendance link is not valid.');
  }
  if (indexNumber.length < 3 || indexNumber.length > 32) {
    return fail(400, 'BAD_INDEX', 'Please enter a valid index number.');
  }
  if (deviceFingerprint.length < 16 || deviceFingerprint.length > 128) {
    return fail(400, 'BAD_DEVICE', 'Could not identify your device. Refresh the page and try again.');
  }

  try {
    const result = await query(
      `WITH session_data AS MATERIALIZED (
         SELECT s.id, s.is_active, s.cohort_id, h.name AS cohort_name,
                c.course_name, c.venue, c.lecturer_email,
                (COALESCE(s.is_combined, FALSE) OR c.is_combined) AS is_combined
           FROM sessions s
           JOIN courses c ON c.id = s.course_id
           LEFT JOIN cohorts h ON h.id = s.cohort_id
          WHERE s.id = $1
       ),
       student_data AS MATERIALIZED (
         SELECT index_number, full_name, cohort_id, status
           FROM students
          WHERE index_number = $2
       ),
       attendance_insert AS (
         INSERT INTO attendance_logs (session_id, index_number, device_fingerprint)
         SELECT s.id, $2, $3
           FROM session_data s
           CROSS JOIN student_data st
          WHERE s.is_active = TRUE
             AND st.status = 'active'
            AND (
              s.is_combined = TRUE
              OR (s.cohort_id IS NOT NULL AND st.cohort_id = s.cohort_id)
            )
         RETURNING signed_at
       )
       SELECT s.id IS NOT NULL AS session_exists,
              s.is_active, s.cohort_id, s.cohort_name,
              s.course_name, s.venue, s.lecturer_email, s.is_combined,
              st.index_number IS NOT NULL AS student_exists,
              st.full_name, st.cohort_id AS student_cohort_id, st.status AS student_status,
              ai.signed_at
         FROM (VALUES (1)) AS seed(value)
         LEFT JOIN session_data s ON TRUE
         LEFT JOIN student_data st ON TRUE
         LEFT JOIN attendance_insert ai ON TRUE`,
      [sessionId, indexNumber, deviceFingerprint]
    );
    const row = result.rows[0];

    if (!row.session_exists) {
      return fail(404, 'SESSION_NOT_FOUND', 'This attendance session does not exist.');
    }
    if (!row.is_active) {
      return fail(410, 'SESSION_CLOSED', 'Attendance for this class has been closed.');
    }

    if (!row.student_exists) {
      return fail(404, 'STUDENT_NOT_FOUND', 'Index number not found. Check it and try again.');
    }
    if (row.student_status !== 'active') {
      const status = row.student_status.charAt(0).toUpperCase() + row.student_status.slice(1);
      return fail(
        403,
        'STUDENT_STATUS_INACTIVE',
        `Your student status is currently marked as ${status}. Contact your Department / HOD.`,
      );
    }
    if (!row.is_combined && row.cohort_id == null) {
      return fail(
        409,
        'COHORT_NOT_CONFIGURED',
        'This class session is not assigned to a cohort. Please contact your Department / HOD.',
      );
    }
    if (!row.is_combined && Number(row.student_cohort_id) !== Number(row.cohort_id)) {
      return fail(
        403,
        'WRONG_COHORT',
        'This index number is not on the roster for this class level. Check your cohort and try the correct class link.',
      );
    }

    if (row.signed_at == null) {
      return fail(410, 'SESSION_CLOSED', 'Attendance for this class has just been closed.');
    }

    return json({
      ok: true,
      message: 'Attendance recorded.',
      fullName: row.full_name,
      indexNumber,
      cohortName: row.cohort_name,
      courseName: row.course_name,
      venue: row.venue,
      lecturerEmail: row.lecturer_email,
      signedAt: row.signed_at,
    });
  } catch (err) {
    // ---- 5. Unique-violation handling -------------------------------
    if (err?.code === '23505') {
      if (String(err.constraint ?? "").includes("device")) {
        return fail(
          409,
          'DEVICE_ALREADY_USED',
          'This phone has already been used to sign in for this class. Each student must use their own phone.'
        );
      }
      // attendance_unique_student (or any other unique violation)
      return fail(409, 'ALREADY_SIGNED_IN', 'You have already signed in for this class.');
    }

    // Foreign-key violation: student removed between the check and the insert.
    if (err?.code === '23503') {
      return fail(404, 'STUDENT_NOT_FOUND', 'Index number not found. Check it and try again.');
    }

    console.error('[signin] Unexpected error:', err);
    const message = 'Something went wrong. Please try again.';
    return json({ ok: false, code: 'SERVER_ERROR', message, error: message }, 500);
  }
}