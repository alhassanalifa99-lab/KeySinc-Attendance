import { withTransaction } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCORE_FIELDS = ["clarityScore", "punctualityScore", "materialsScore", "engagementScore", "fairnessScore"];
const MAX_SUBMISSIONS_PER_MINUTE = 120;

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
  const comment = typeof body?.comment === "string" ? body.comment.trim() : "";
  const scores = SCORE_FIELDS.map((field) => Number(body?.[field]));
  if (!UUID_RE.test(windowId)) return response({ error: "This evaluation link is not valid." }, 400);
  if (scores.some((score) => !Number.isInteger(score) || score < 1 || score > 5)) {
    return response({ error: "Please rate all five lecturer criteria from 1 to 5." }, 400);
  }
  if (comment.length > 500) return response({ error: "Comments must be 500 characters or fewer." }, 400);

  try {
    await withTransaction(async (client) => {
      const windowResult = await client.query(
        `SELECT w.id, w.is_open
           FROM evaluation_windows w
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
      if (!evaluationWindow.is_open) {
        const error = new Error("This evaluation link is closed.");
        error.code = "EVALUATION_WINDOW_CLOSED";
        throw error;
      }

      const rateLimit = await client.query(
        `INSERT INTO evaluation_submission_limits (window_id, minute_bucket, request_count)
         VALUES ($1, date_trunc('minute', now()), 1)
         ON CONFLICT (window_id, minute_bucket) DO UPDATE SET
           request_count = LEAST(evaluation_submission_limits.request_count + 1, $2)
         RETURNING request_count`,
        [windowId, MAX_SUBMISSIONS_PER_MINUTE + 1],
      );
      await client.query(
        "DELETE FROM evaluation_submission_limits WHERE minute_bucket < now() - INTERVAL '1 day'",
      );
      if (rateLimit.rows[0].request_count > MAX_SUBMISSIONS_PER_MINUTE) {
        const error = new Error("Too many evaluations were submitted recently. Please try again in a minute.");
        error.code = "EVALUATION_RATE_LIMITED";
        throw error;
      }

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
    if (error?.code === "EVALUATION_WINDOW_CLOSED") return response({ error: error.message, code: "EVALUATION_CLOSED" }, 403);
    if (error?.code === "EVALUATION_RATE_LIMITED") return response({ error: error.message, code: "RATE_LIMITED" }, 429);
    return response({ error: "The evaluation could not be submitted. Please try again." }, 500);
  }
}
