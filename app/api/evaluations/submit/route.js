import { createHmac } from "node:crypto";
import { withTransaction } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCORE_FIELDS = ["clarityScore", "punctualityScore", "materialsScore", "engagementScore", "fairnessScore"];

function response(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return response({ error: "Invalid request." }, 400);
  }

  const windowId = String(body?.windowId ?? "").trim();
  const indexNumber = String(body?.indexNumber ?? "").trim().replace(/\s+/g, "").toUpperCase();
  const deviceFingerprint = String(body?.deviceFingerprint ?? "").trim();
  const comment = typeof body?.comment === "string" ? body.comment.trim() : "";
  const scores = SCORE_FIELDS.map((field) => Number(body?.[field]));
  if (!UUID_RE.test(windowId)) return response({ error: "This evaluation link is not valid." }, 400);
  if (indexNumber.length < 3 || indexNumber.length > 32) return response({ error: "Enter a valid student index number." }, 400);
  if (deviceFingerprint.length < 16 || deviceFingerprint.length > 128) return response({ error: "Could not identify your device. Refresh and try again." }, 400);
  if (scores.some((score) => !Number.isInteger(score) || score < 1 || score > 5)) {
    return response({ error: "Please rate all five lecturer criteria from 1 to 5." }, 400);
  }
  if (comment.length > 500) return response({ error: "Comments must be 500 characters or fewer." }, 400);

  const secret = process.env.EVALUATION_HASH_SECRET || process.env.ADMIN_PASSWORD;
  if (!secret) return response({ error: "Anonymous evaluation is not configured." }, 503);
  const receiptHash = createHmac("sha256", secret).update(`${windowId}:${indexNumber}`).digest("hex");

  try {
    await withTransaction(async (client) => {
      const windowResult = await client.query(
        `SELECT w.id, w.cohort_id, w.course_id, w.min_attendance, w.is_active,
                co.is_combined
           FROM evaluation_windows w
           JOIN courses co ON co.id = w.course_id
          WHERE w.id = $1
          FOR UPDATE OF w`,
        [windowId],
      );
      if (!windowResult.rowCount) {
        const error = new Error("This evaluation window does not exist.");
        error.code = "EVALUATION_WINDOW_NOT_FOUND";
        throw error;
      }
      const evaluationWindow = windowResult.rows[0];
      if (!evaluationWindow.is_active) {
        const error = new Error("This evaluation window has closed.");
        error.code = "EVALUATION_WINDOW_CLOSED";
        throw error;
      }

      const studentResult = await client.query(
        "SELECT cohort_id, status FROM students WHERE index_number = $1",
        [indexNumber],
      );
      if (!studentResult.rowCount) {
        const error = new Error("Index number not found. Check it and try again.");
        error.code = "EVALUATION_STUDENT_NOT_FOUND";
        throw error;
      }
      if (studentResult.rows[0].status !== "active") {
        const status = String(studentResult.rows[0].status);
        const error = new Error(
          `Your student status is currently marked as ${status.charAt(0).toUpperCase()}${status.slice(1)}. Contact your Department / HOD.`,
        );
        error.code = "EVALUATION_STUDENT_STATUS_INACTIVE";
        throw error;
      }
      if (!evaluationWindow.is_combined && Number(studentResult.rows[0].cohort_id) !== Number(evaluationWindow.cohort_id)) {
        const error = new Error("This index number is not on the roster for this class level.");
        error.code = "EVALUATION_WRONG_COHORT";
        throw error;
      }

      const attendance = await client.query(
        `SELECT COUNT(*)::int AS attendance_count
           FROM attendance_logs a
           JOIN sessions s ON s.id = a.session_id
          WHERE a.index_number = $1 AND s.course_id = $2
            AND (s.cohort_id = $3 OR s.is_combined = TRUE OR $4::boolean = TRUE)`,
        [indexNumber, evaluationWindow.course_id, evaluationWindow.cohort_id, evaluationWindow.is_combined],
      );
      if (attendance.rows[0].attendance_count < evaluationWindow.min_attendance) {
        const error = new Error(`You need at least ${evaluationWindow.min_attendance} attendance record(s) for this course to submit an evaluation.`);
        error.code = "EVALUATION_ATTENDANCE_REQUIRED";
        throw error;
      }

      await client.query(
        `INSERT INTO evaluation_receipts (window_id, receipt_hash, device_fingerprint)
         VALUES ($1, $2, $3)`,
        [windowId, receiptHash, deviceFingerprint],
      );
      await client.query(
        `INSERT INTO lecturer_evaluations (
           window_id, clarity_score, punctuality_score, materials_score,
           engagement_score, fairness_score, comment
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [windowId, ...scores, comment || null],
      );
    });
    return response({ success: true, message: "Your anonymous evaluation has been submitted. Thank you." }, 201);
  } catch (error) {
    if (error?.code === "EVALUATION_WINDOW_NOT_FOUND") return response({ error: error.message }, 404);
    if (error?.code === "EVALUATION_WINDOW_CLOSED") return response({ error: error.message }, 409);
    if (error?.code === "EVALUATION_STUDENT_NOT_FOUND") return response({ error: error.message }, 404);
    if (error?.code === "EVALUATION_STUDENT_STATUS_INACTIVE") return response({ error: error.message }, 403);
    if (error?.code === "EVALUATION_WRONG_COHORT") return response({ error: error.message }, 403);
    if (error?.code === "EVALUATION_ATTENDANCE_REQUIRED") return response({ error: error.message }, 403);
    if (error?.code === "23505") {
      const deviceConflict = String(error.constraint ?? "").includes("device");
      return response({
        error: deviceConflict
          ? "This device has already submitted an evaluation for this window."
          : "This student has already submitted an evaluation for this window.",
      }, 409);
    }
    return response({ error: "The evaluation could not be submitted. Please try again." }, 500);
  }
}
