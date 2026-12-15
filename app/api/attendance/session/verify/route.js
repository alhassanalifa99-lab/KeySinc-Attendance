import { query } from "../../../../../lib/db";
import {
  OFFLINE_SYNC_GRACE_MS,
  QR_TOKEN_LIFETIME_MS,
  SCAN_GRANT_LIFETIME_MS,
  signAttendanceToken,
  verifyAttendanceToken,
} from "../../../../../lib/attendanceTokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status, code, message) {
  return Response.json({ ok: false, code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

function normaliseIndex(value) {
  return String(value ?? "").trim().replace(/\s+/g, "").toUpperCase();
}

function distanceMeters(latitude, longitude, targetLatitude, targetLongitude) {
  const radians = (degrees) => degrees * Math.PI / 180;
  const deltaLatitude = radians(targetLatitude - latitude);
  const deltaLongitude = radians(targetLongitude - longitude);
  const haversine =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(radians(latitude)) * Math.cos(radians(targetLatitude)) *
    Math.sin(deltaLongitude / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return fail(400, "BAD_REQUEST", "Invalid request.");
  }

  let token;
  try {
    token = verifyAttendanceToken(body?.qrToken, "attendance-qr");
  } catch (error) {
    if (error?.message?.includes("ATTENDANCE_TOKEN_SECRET")) {
      return fail(503, "TOKEN_SERVICE_UNAVAILABLE", "Attendance token signing is not configured.");
    }
    throw error;
  }
  if (!token || !UUID_RE.test(token.sessionId)) {
    return fail(400, "INVALID_QR", "This attendance QR code is not valid.");
  }
  const now = Date.now();
  if (
    token.expiresAt <= token.issuedAt ||
    token.expiresAt - token.issuedAt > QR_TOKEN_LIFETIME_MS ||
    token.issuedAt > now + 30_000 ||
    now - token.issuedAt > OFFLINE_SYNC_GRACE_MS
  ) {
    return fail(410, "QR_EXPIRED", "This attendance QR code has expired. Scan the current code.");
  }

  const indexNumber = normaliseIndex(body?.indexNumber);
  const { latitude, longitude, accuracy } = body ?? {};
  const deviceFingerprint = String(body?.deviceFingerprint ?? "").trim();
  if (indexNumber.length < 3 || indexNumber.length > 32) {
    return fail(400, "BAD_INDEX", "Please enter a valid index number.");
  }
  if (
    !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
    !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
    !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100
  ) {
    return fail(400, "BAD_LOCATION", "A precise browser location is required. Check location access and try again.");
  }
  if (deviceFingerprint.length < 16 || deviceFingerprint.length > 128) {
    return fail(400, "BAD_DEVICE", "Could not identify your device. Refresh the page and try again.");
  }

  try {
    const result = await query(
      `SELECT s.id, s.is_active, s.created_at, s.closed_at, s.cohort_id,
              s.is_combined, f.geofence_latitude, f.geofence_longitude,
              f.geofence_radius_meters,
              st.id AS student_id, st.status AS student_status, st.cohort_id AS student_cohort_id,
              EXISTS (
                SELECT 1 FROM attendance_logs a
                 WHERE a.session_id = s.id AND a.index_number = st.index_number
              ) AS already_signed_in
         FROM sessions s
         JOIN cohorts h ON h.id = s.cohort_id
         JOIN departments d ON d.id = h.department_id
         JOIN faculties f ON f.id = d.faculty_id
         LEFT JOIN students st ON st.index_number = $2
        WHERE s.id = $1`,
      [token.sessionId, indexNumber],
    );
    if (!result.rowCount) return fail(404, "SESSION_NOT_FOUND", "This attendance session does not exist.");
    const row = result.rows[0];
    if (row.geofence_latitude == null || row.geofence_longitude == null) {
      return fail(503, "GEOFENCE_NOT_CONFIGURED", "Campus geofence coordinates have not been configured for this faculty.");
    }
    const issuedAt = new Date(token.issuedAt);
    const sessionCreatedAt = new Date(row.created_at).getTime();
    const sessionClosedAt = row.closed_at ? new Date(row.closed_at).getTime() : null;
    if (
      token.issuedAt < sessionCreatedAt ||
      (sessionClosedAt != null && token.issuedAt > sessionClosedAt) ||
      (!row.is_active && (!sessionClosedAt || now > sessionClosedAt + OFFLINE_SYNC_GRACE_MS))
    ) {
      return fail(410, "SESSION_CLOSED", "The offline attendance sync window for this session has ended.");
    }
    if (issuedAt.getTime() > now + 30_000) {
      return fail(400, "INVALID_QR", "This attendance QR code is not valid.");
    }
    if (!row.student_id) return fail(404, "STUDENT_NOT_FOUND", "Index number not found. Check it and try again.");
    if (row.student_status !== "active") {
      return fail(403, "STUDENT_STATUS_INACTIVE", "Only active students may sign in. Contact your Department / HOD.");
    }
    if (!row.is_combined && Number(row.student_cohort_id) !== Number(row.cohort_id)) {
      return fail(403, "WRONG_COHORT", "This index number is not on the roster for this class level.");
    }
    if (row.already_signed_in) {
      return fail(409, "ALREADY_SIGNED_IN", "You have already signed in for this class.");
    }

    const radius = Number(row.geofence_radius_meters);
    const distance = distanceMeters(
      latitude,
      longitude,
      Number(row.geofence_latitude),
      Number(row.geofence_longitude),
    );
    if (distance > radius) {
      return fail(403, "OUTSIDE_GEOFENCE", `You must be within ${radius} metres of the campus geofence to sign in.`);
    }

    const deviceMetadata = {
      userAgent: String(body?.deviceMetadata?.userAgent ?? "").slice(0, 300),
      platform: String(body?.deviceMetadata?.platform ?? "").slice(0, 100),
    };
    const grantIssuedAt = Date.now();
    const grantExpiresAt = grantIssuedAt + SCAN_GRANT_LIFETIME_MS;
    const scanGrant = signAttendanceToken({
      type: "attendance-scan-grant",
      grantId: crypto.randomUUID(),
      sessionId: row.id,
      indexNumber,
      deviceFingerprint,
      latitude,
      longitude,
      accuracy,
      deviceMetadata,
      issuedAt: grantIssuedAt,
      expiresAt: grantExpiresAt,
    });
    return Response.json(
      { ok: true, scanGrant, expiresAt: grantExpiresAt },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error?.message?.includes("ATTENDANCE_TOKEN_SECRET")) {
      return fail(503, "TOKEN_SERVICE_UNAVAILABLE", "Attendance token signing is not configured.");
    }
    console.error("[attendance-verify] Verification failed:", error);
    return fail(500, "SERVER_ERROR", "Could not verify this attendance scan.");
  }
}
