import { authorizeAssessmentAdmin, parseScores, saveScores } from "../../../../../../../lib/assessments";
import { withTransaction } from "../../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request, { params }) {
  const { id, assessmentId } = await params;
  if (!/^\d+$/.test(id) || !/^\d+$/.test(assessmentId)) {
    return Response.json({ error: "Invalid assessment." }, { status: 400 });
  }
  const access = await authorizeAssessmentAdmin(request, id);
  if (access.error) return access.error;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  if (
    (body?.isCompleted !== undefined && typeof body.isCompleted !== "boolean") ||
    (body?.scores !== undefined && !Array.isArray(body.scores))
  ) {
    return Response.json({ error: "Provide a valid completion status and score list." }, { status: 400 });
  }

  try {
    const assessment = await withTransaction(async (client) => {
      const existing = await client.query(
        "SELECT id, max_score FROM assessments WHERE id = $1 AND cohort_id = $2 FOR UPDATE",
        [assessmentId, id],
      );
      if (!existing.rowCount) {
        const error = new Error("Assessment not found in this cohort.");
        error.code = "ASSESSMENT_NOT_FOUND";
        throw error;
      }
      const maxScore = Number(existing.rows[0].max_score);
      const scores = body.scores === undefined ? [] : parseScores(body.scores, maxScore);
      if (!scores) {
        const error = new Error("Every score must be between zero and the assessment maximum, with no duplicate students.");
        error.code = "ASSESSMENT_SCORES_INVALID";
        throw error;
      }
      await saveScores(client, id, assessmentId, scores, maxScore);
      const updated = await client.query(
        `UPDATE assessments
            SET is_completed = COALESCE($3::boolean, is_completed),
                completed_at = CASE
                  WHEN COALESCE($3::boolean, is_completed) THEN COALESCE(completed_at, now())
                  ELSE NULL
                END
          WHERE id = $1 AND cohort_id = $2
          RETURNING id, title, course_id, cohort_id, max_score, is_completed, created_at, completed_at`,
        [assessmentId, id, body.isCompleted ?? null],
      );
      return updated.rows[0];
    });
    return Response.json({ assessment });
  } catch (error) {
    if (error?.code === "ASSESSMENT_NOT_FOUND" || error?.code === "ASSESSMENT_SCORES_INVALID" || error?.code === "ASSESSMENT_STUDENT_INVALID") {
      return Response.json({ error: error.message }, { status: error.code === "ASSESSMENT_NOT_FOUND" ? 404 : 400 });
    }
    console.error("[assessments] Assessment update failed:", error);
    return Response.json({ error: "The assessment could not be updated." }, { status: 500 });
  }
}
