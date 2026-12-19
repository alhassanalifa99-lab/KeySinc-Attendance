import { getAuthSession } from "./adminAuth";
import { authorizeCohort } from "./cohortAuth";

export async function authorizeAssessmentAdmin(request, cohortId) {
  const auth = await getAuthSession(request);
  if (!auth) return { error: Response.json({ error: "Unauthorized." }, { status: 401 }) };
  if (auth.role === "course_rep") {
    return { error: Response.json({ error: "Course Rep accounts cannot access assessment scores." }, { status: 403 }) };
  }
  const access = await authorizeCohort(request, cohortId);
  if (!access.authorized) {
    return { error: Response.json({ error: "You cannot access assessments for this cohort." }, { status: 403 }) };
  }
  return { auth };
}

export function parseScores(input, maxScore) {
  if (!Array.isArray(input) || input.length > 5000) return null;
  const seen = new Set();
  const scores = [];
  for (const item of input) {
    const indexNumber = String(item?.indexNumber ?? "").trim().replace(/\s+/g, "").toUpperCase();
    const rawScore = item?.score;
    const score = Number(rawScore);
    if (
      indexNumber.length < 3 || indexNumber.length > 32 ||
      (typeof rawScore !== "number" && typeof rawScore !== "string") ||
      rawScore == null || (typeof rawScore === "string" && !rawScore.trim()) ||
      !Number.isFinite(score) || score < 0 || score > maxScore ||
      seen.has(indexNumber)
    ) return null;
    seen.add(indexNumber);
    scores.push({ indexNumber, score });
  }
  return scores;
}

export async function saveScores(client, cohortId, assessmentId, scores, maxScore) {
  if (!scores.length) return;
  const result = await client.query(
    `SELECT COUNT(*)::int AS valid_count
       FROM students
      WHERE cohort_id = $1 AND status = 'active'
        AND index_number = ANY($2::text[])`,
    [cohortId, scores.map((item) => item.indexNumber)],
  );
  if (result.rows[0].valid_count !== scores.length) {
    const error = new Error("Every score must match a unique active student in this cohort.");
    error.code = "ASSESSMENT_STUDENT_INVALID";
    throw error;
  }
  await client.query(
    `INSERT INTO student_assessments (assessment_id, student_id, cohort_id, score, max_score, source)
     SELECT $1, st.id, $2, input.score, $4, 'manual'
       FROM jsonb_to_recordset($3::jsonb) AS input(index_number text, score numeric)
       JOIN students st
         ON st.index_number = input.index_number
        AND st.cohort_id = $2 AND st.status = 'active'
     ON CONFLICT (assessment_id, student_id)
     DO UPDATE SET score = EXCLUDED.score, max_score = EXCLUDED.max_score,
                   source = 'manual', recorded_at = now()`,
    [
      assessmentId,
      cohortId,
      JSON.stringify(scores.map(({ indexNumber, score }) => ({ index_number: indexNumber, score }))),
      maxScore,
    ],
  );
}
