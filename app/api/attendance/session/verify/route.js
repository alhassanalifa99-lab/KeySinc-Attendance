import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import {
  OFFLINE_SYNC_GRACE_MS,
  QR_TOKEN_LIFETIME_MS,
  SCAN_GRANT_LIFETIME_MS,
  signAttendanceToken,
  verifyAttendanceToken,
} from "@/lib/attendanceTokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status, code, message) {
  return NextResponse.json({ ok: false, code, message }, { status });
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const earthRadiusMeters = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return earthRadiusMeters * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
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
      return fail(500, "SERVER_CONFIG", "Attendance token configuration error.");
    }
    return fail(400, "INVALID_QR", "This QR code has expired or is invalid. Scan the current QR code.");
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

  const sessionId = token.sessionId;
  if (body?.sessionId && String(body.sessionId).trim() !== sessionId) {
    return fail(400, "INVALID_QR", "This attendance QR code is not valid for this class.");
  }
  const indexNumber = String(body?.indexNumber ?? "").trim().toUpperCase();
  const latitude = Number(body?.latitude);
  const longitude = Number(body?.longitude);
  const accuracy = Number(body?.accuracy);
  const deviceFingerprint = String(body?.deviceFingerprint ?? "").trim();
  const requireGeofence = process.env.REQUIRE_GEOFENCE === "true";

  if (!sessionId) {
    return fail(400, "BAD_SESSION", "Missing class session.");
  }
  if (indexNumber.length < 3 || indexNumber.length > 32) {
    return fail(400, "BAD_INDEX", "Please enter a valid index number.");
  }

  const maxAccuracyMeters = process.env.NODE_ENV === "production" ? 150 : 500;
  if (requireGeofence && (
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180 ||
    !Number.isFinite(accuracy) ||
    accuracy < 0 ||
    accuracy > maxAccuracyMeters
  )) {
    return fail(
      400,
      "BAD_LOCATION",
      "A precise browser location is required. Check location access and try again.",
    );
  }

  if (deviceFingerprint.length < 16 || deviceFingerprint.length > 128) {
    return fail(400, "BAD_DEVICE", "Could not identify your device. Refresh the page and try again.");
  }

  try {
    const result = await query(
      `SELECT
         s.id,
         s.is_active,
         s.lecturer_status,
         s.created_at,
         s.closed_at,
         s.cohort_id,
         s.is_combined,
         f.geofence_latitude,
         f.geofence_longitude,
         f.geofence_radius_meters
       FROM sessions s
       LEFT JOIN cohorts h ON h.id = s.cohort_id
       LEFT JOIN departments d ON d.id = h.department_id
       LEFT JOIN faculties f ON f.id = d.faculty_id
       WHERE s.id = $1
       LIMIT 1`,
      [sessionId],
    );

    const session = result.rows?.[0];
    if (!session) {
      return fail(404, "SESSION_NOT_FOUND", "Class session not found.");
    }
    if (session.lecturer_status === "PENDING") {
      return fail(409, "LECTURER_NOT_CLOCKED_IN", "Lecturer has not been clocked in for this session yet.");
    }
    if (session.lecturer_status === "ABSENT") {
      return fail(409, "LECTURER_ABSENT", "The lecturer was marked absent for this session. Student sign-in is closed.");
    }

    const sessionCreatedAt = new Date(session.created_at).getTime();
    const sessionClosedAt = session.closed_at ? new Date(session.closed_at).getTime() : null;
    if (
      token.issuedAt < sessionCreatedAt ||
      (sessionClosedAt !== null && token.issuedAt > sessionClosedAt) ||
      (!session.is_active &&
        (!sessionClosedAt || now > sessionClosedAt + OFFLINE_SYNC_GRACE_MS))
    ) {
      return fail(400, "SESSION_CLOSED", "This attendance session is closed.");
    }

    const fenceLat = Number(session.geofence_latitude);
    const fenceLon = Number(session.geofence_longitude);
    const radiusMeters = Number(session.geofence_radius_meters ?? 120);

    if (
      requireGeofence &&
      Number.isFinite(fenceLat) &&
      Number.isFinite(fenceLon)
    ) {
      const distanceMeters = haversineMeters(latitude, longitude, fenceLat, fenceLon);
      if (distanceMeters > radiusMeters) {
        return fail(
          400,
          "OUT_OF_GEOFENCE",
          `You are outside the allowed class area (${Math.round(distanceMeters)}m away; limit is ${radiusMeters}m).`,
        );
      }
    }

    const grantIssuedAt = Date.now();
    const grantExpiresAt = grantIssuedAt + SCAN_GRANT_LIFETIME_MS;
    const deviceMetadata = {
      userAgent: String(body?.deviceMetadata?.userAgent ?? "").slice(0, 300),
      platform: String(body?.deviceMetadata?.platform ?? "").slice(0, 100),
    };
    const scanGrant = signAttendanceToken({
      type: "attendance-scan-grant",
      grantId: randomUUID(),
      sessionId: session.id,
      indexNumber,
      deviceFingerprint,
      latitude: requireGeofence ? latitude : null,
      longitude: requireGeofence ? longitude : null,
      accuracy: requireGeofence ? accuracy : null,
      deviceMetadata,
      issuedAt: grantIssuedAt,
      expiresAt: grantExpiresAt,
    });

    return NextResponse.json({
      ok: true,
      scanGrant,
      expiresAt: grantExpiresAt,
    });
  } catch (dbError) {
    console.error("[attendance/session/verify] Error:", dbError);
    return fail(500, "SERVER_ERROR", "Could not verify attendance right now.");
  }
}