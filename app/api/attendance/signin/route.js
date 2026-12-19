import { query } from "../../../../lib/db";
import {
  OFFLINE_SYNC_GRACE_MS,
  SCAN_GRANT_LIFETIME_MS,
  verifyAttendanceToken,
} from "../../../../lib/attendanceTokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function response(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function fail(status, code, message) {
  return response({ ok: false, code, message }, status);
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return fail(400, "BAD_REQUEST", "Invalid request.");
  }

  let grant;
  try {
    grant = verifyAttendanceToken(body?.scanGrant, "attendance-scan-grant");
  } catch (error) {
    if (error?.message?.includes("ATTENDANCE_TOKEN_SECRET")) {
      return fail(503, "TOKEN_SERVICE_UNAVAILABLE", "Attendance token signing is not configured.");
    }
    throw error;
  }
  const requireGeofence = process.env.REQUIRE_GEOFENCE === "true";
  const hasLocation =
    Number.isFinite(grant?.latitude) &&
    Number.isFinite(grant?.longitude) &&
    Number.isFinite(grant?.accuracy);
  const hasNoLocation = [grant?.latitude, grant?.longitude, grant?.accuracy].every(
    (value) => value === null || value === undefined,
  );
  const now = Date.now();
  if (
    !grant ||
    !UUID_RE.test(grant.sessionId) ||
    !UUID_RE.test(grant.grantId) ||
    typeof grant.indexNumber !== "string" ||
    typeof grant.deviceFingerprint !== "string" ||
    (requireGeofence ? !hasLocation : !hasLocation && !hasNoLocation)
  ) {
    return fail(400, "INVALID_GRANT", "A valid campus scan grant is required.");
  }
  if (
    grant.expiresAt <= now ||
    grant.expiresAt <= grant.issuedAt ||
    grant.expiresAt - grant.issuedAt > SCAN_GRANT_LIFETIME_MS ||
    grant.issuedAt > now + 30_000
  ) {
    return fail(410, "GRANT_EXPIRED", "Your scan grant has expired. Scan the current attendance QR again.");
  }

  try {
    const result = await query(
      `WITH session_data AS MATERIALIZED (
         SELECT s.id, s.is_active, s.lecturer_status, s.cohort_id, s.closed_at, h.name AS cohort_name,
                c.course_name, c.venue, c.lecturer_email,
                (COALESCE(s.is_combined, FALSE) OR c.is_combined) AS is_combined,
                f.geofence_latitude, f.geofence_longitude, f.geofence_radius_meters
           FROM sessions s
           JOIN courses c ON c.id = s.course_id
           JOIN cohorts h ON h.id = s.cohort_id
           JOIN departments d ON d.id = h.department_id
           JOIN faculties f ON f.id = d.faculty_id
          WHERE s.id = $1
       ),
       student_data AS MATERIALIZED (
         SELECT id, index_number, full_name, cohort_id, status
           FROM students
          WHERE index_number = $2
       ),
       attendance_insert AS (
         INSERT INTO attendance_logs (
           session_id, index_number, device_fingerprint, scan_grant_id,
           latitude, longitude, accuracy, device_metadata
         )
         SELECT s.id, st.index_number, $3, $4, $5, $6, $7, $8::jsonb
           FROM session_data s
           CROSS JOIN student_data st
          WHERE (s.is_active = TRUE OR (
                   s.closed_at IS NOT NULL
                   AND s.closed_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
                 ))
            AND s.lecturer_status IN ('PRESENT', 'LATE')
            AND (
              NOT $9::boolean
              OR (
                s.geofence_latitude IS NOT NULL
                AND s.geofence_longitude IS NOT NULL
              )
            )
            AND st.status = 'active'
            AND (s.is_combined = TRUE OR st.cohort_id = s.cohort_id)
          ON CONFLICT (session_id, index_number)
          DO UPDATE SET scan_grant_id = EXCLUDED.scan_grant_id
            WHERE attendance_logs.scan_grant_id = EXCLUDED.scan_grant_id
          RETURNING signed_at
       )
       SELECT s.id IS NOT NULL AS session_exists,
              s.is_active, s.lecturer_status, s.closed_at, s.cohort_id, s.cohort_name,
              s.course_name, s.venue, s.lecturer_email, s.is_combined,
              s.geofence_latitude, s.geofence_longitude, s.geofence_radius_meters,
              st.id IS NOT NULL AS student_exists,
              st.index_number, st.full_name, st.cohort_id AS student_cohort_id,
              st.status AS student_status, ai.signed_at
         FROM (VALUES (1)) AS seed(value)
         LEFT JOIN session_data s ON TRUE
         LEFT JOIN student_data st ON TRUE
         LEFT JOIN attendance_insert ai ON TRUE`,
      [
        grant.sessionId,
        grant.indexNumber,
        grant.deviceFingerprint,
        grant.grantId,
        grant.latitude ?? null,
        grant.longitude ?? null,
        grant.accuracy ?? null,
        JSON.stringify(grant.deviceMetadata ?? {}),
        requireGeofence,
      ],
    );
    const row = result.rows[0];
    if (!row.session_exists) return fail(404, "SESSION_NOT_FOUND", "This attendance session does not exist.");
    if (row.lecturer_status === "PENDING") {
      return fail(409, "LECTURER_NOT_CLOCKED_IN", "Lecturer has not been clocked in for this session yet.");
    }
    if (row.lecturer_status === "ABSENT") {
      return fail(409, "LECTURER_ABSENT", "The lecturer was marked absent for this session. Student sign-in is closed.");
    }
    if (
      !row.is_active &&
      (!row.closed_at || new Date(row.closed_at).getTime() < now - OFFLINE_SYNC_GRACE_MS)
    ) {
      return fail(410, "SESSION_CLOSED", "The offline attendance sync window for this session has ended.");
    }
    if (
      requireGeofence &&
      (row.geofence_latitude == null || row.geofence_longitude == null)
    ) {
      return fail(503, "GEOFENCE_NOT_CONFIGURED", "Campus geofence coordinates have not been configured for this faculty.");
    }
    if (!row.student_exists) return fail(404, "STUDENT_NOT_FOUND", "Index number not found. Check it and try again.");
    if (row.student_status !== "active") {
      return fail(403, "STUDENT_STATUS_INACTIVE", "Only active students may sign in. Contact your Department / HOD.");
    }
    if (!row.is_combined && Number(row.student_cohort_id) !== Number(row.cohort_id)) {
      return fail(403, "WRONG_COHORT", "This index number is not on the roster for this class level.");
    }
    if (row.signed_at == null) {
      return fail(409, "ALREADY_SIGNED_IN", "You have already signed in for this class.");
    }

    return response({
      ok: true,
      message: "Attendance recorded.",
      fullName: row.full_name,
      indexNumber: row.index_number,
      cohortName: row.cohort_name,
      courseName: row.course_name,
      venue: row.venue,
      lecturerEmail: row.lecturer_email,
      signedAt: row.signed_at,
    });
  } catch (error) {
    if (error?.code === "23505") {
      if (String(error.constraint ?? "").includes("device")) {
        return fail(409, "DEVICE_ALREADY_USED", "This phone has already been used to sign in for this class.");
      }
      return fail(409, "ALREADY_SIGNED_IN", "You have already signed in for this class.");
    }
    if (error?.code === "23503") {
      return fail(404, "STUDENT_NOT_FOUND", "Index number not found. Check it and try again.");
    }
    console.error("[signin] Unexpected error:", error);
    return fail(500, "SERVER_ERROR", "Something went wrong. Please try again.");
  }
}
