import QRCode from "qrcode";
import { query } from "../../../../lib/db";
import { QR_TOKEN_LIFETIME_MS, signAttendanceToken } from "../../../../lib/attendanceTokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request) {
  const sessionId = new URL(request.url).searchParams.get("sessionId") ?? "";
  if (!UUID_RE.test(sessionId)) {
    return Response.json({ error: "A valid attendance session is required." }, { status: 400 });
  }

  try {
    const result = await query(
      `SELECT s.id, s.is_active, s.lecturer_status, s.created_at,
              f.geofence_latitude, f.geofence_longitude
         FROM sessions s
         JOIN cohorts h ON h.id = s.cohort_id
         JOIN departments d ON d.id = h.department_id
         JOIN faculties f ON f.id = d.faculty_id
        WHERE s.id = $1`,
      [sessionId],
    );
    if (!result.rowCount) {
      return Response.json({ error: "This attendance session is not open." }, { status: 404 });
    }
    const session = result.rows[0];
    if (session.lecturer_status === "PENDING") {
      return Response.json(
        { error: "Lecturer has not been clocked in for this session yet." },
        { status: 409 },
      );
    }
    if (session.lecturer_status === "ABSENT") {
      return Response.json(
        { error: "The lecturer was marked absent for this session. Student sign-in is closed." },
        { status: 409 },
      );
    }
    if (!session.is_active) {
      return Response.json({ error: "This attendance session is not open." }, { status: 404 });
    }
    if (session.geofence_latitude == null || session.geofence_longitude == null) {
      return Response.json({ error: "Campus geofence coordinates have not been configured for this faculty." }, { status: 503 });
    }

    const issuedAt = Date.now();
    const expiresAt = issuedAt + QR_TOKEN_LIFETIME_MS;
    const token = signAttendanceToken({
      type: "attendance-qr",
      sessionId: session.id,
      issuedAt,
      expiresAt,
    });
    const url = new URL(`/class/${session.id}`, request.url);
    url.searchParams.set("qrToken", token);
    const qrCode = await QRCode.toDataURL(url.toString(), {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 240,
    });

    return Response.json(
      { token, url: url.toString(), qrCode, issuedAt, expiresAt },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error?.message?.includes("ATTENDANCE_TOKEN_SECRET")) {
      return Response.json({ error: "Attendance token signing is not configured." }, { status: 503 });
    }
    console.error("[attendance-qr] Token generation failed:", error);
    return Response.json({ error: "Could not generate an attendance QR code." }, { status: 500 });
  }
}
