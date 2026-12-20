import { getAuthSession } from "../../../../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../../../../lib/cohortAuth";
import { query } from "../../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function authorizeEvaluationAdmin(request, cohortId, allowCourseRep = false) {
  const auth = await getAuthSession(request);
  if (!auth) return { error: Response.json({ error: "Unauthorized." }, { status: 401 }) };
  if (auth.role === "course_rep" && !allowCourseRep) {
    return { error: Response.json({ error: "Course Rep accounts can manage evaluation links but cannot view responses." }, { status: 403 }) };
  }
  const access = await authorizeCohort(request, cohortId);
  if (!access.authorized) {
    return { error: Response.json({ error: "You cannot access evaluations for this cohort." }, { status: 403 }) };
  }
  return { auth };
}

export async function GET(request, { params }) {
  const { id, windowId } = await params;
  if (!/^\d+$/.test(id) || !UUID_RE.test(windowId)) {
    return Response.json({ error: "Invalid evaluation window." }, { status: 400 });
  }
  const access = await authorizeEvaluationAdmin(request, id);
  if (access.error) return access.error;

  const [windowResult, aggregateResult, commentsResult] = await Promise.all([
    query(
      `SELECT w.id, w.title, w.lecturer_name, w.is_open,
              w.created_at, w.closed_at, co.course_code, co.course_name,
              h.name AS cohort_name
         FROM evaluation_windows w
         JOIN courses co ON co.id = w.course_id
         JOIN cohorts h ON h.id = w.cohort_id
        WHERE w.id = $1 AND w.cohort_id = $2`,
      [windowId, id],
    ),
    query(
      `SELECT COUNT(*)::int AS response_count,
              CASE WHEN COUNT(*) >= 5 THEN ROUND(AVG(clarity_score)::numeric, 2) END AS clarity_average,
              CASE WHEN COUNT(*) >= 5 THEN ROUND(AVG(punctuality_score)::numeric, 2) END AS punctuality_average,
              CASE WHEN COUNT(*) >= 5 THEN ROUND(AVG(materials_score)::numeric, 2) END AS materials_average,
              CASE WHEN COUNT(*) >= 5 THEN ROUND(AVG(engagement_score)::numeric, 2) END AS engagement_average,
              CASE WHEN COUNT(*) >= 5 THEN ROUND(AVG(fairness_score)::numeric, 2) END AS fairness_average,
              CASE WHEN COUNT(*) >= 5 THEN
                ROUND(AVG((clarity_score + punctuality_score + materials_score
                           + engagement_score + fairness_score)::numeric / 5), 2)
              END AS overall_average
         FROM lecturer_evaluations WHERE window_id = $1`,
      [windowId],
    ),
    query(
      `SELECT comment FROM lecturer_evaluations
        WHERE window_id = $1 AND NULLIF(BTRIM(comment), '') IS NOT NULL
          AND (SELECT COUNT(*) FROM lecturer_evaluations WHERE window_id = $1) >= 5
      `,
      [windowId],
    ),
  ]);
  if (!windowResult.rowCount) return Response.json({ error: "Evaluation window not found in this cohort." }, { status: 404 });

  const responseCount = aggregateResult.rows[0].response_count;
  const resultsAvailable = responseCount >= 5;
  return Response.json({
    window: windowResult.rows[0],
    summary: aggregateResult.rows[0],
    comments: commentsResult.rows.map((row) => row.comment),
    minimumResponseCount: 5,
    resultsAvailable,
  });
}

export async function PATCH(request, { params }) {
  const { id, windowId } = await params;
  if (!/^\d+$/.test(id) || !UUID_RE.test(windowId)) {
    return Response.json({ error: "Invalid evaluation window." }, { status: 400 });
  }
  const access = await authorizeEvaluationAdmin(request, id, true);
  if (access.error) return access.error;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  if (typeof body?.isOpen !== "boolean") {
    return Response.json({ error: "Choose whether to open or close this evaluation link." }, { status: 400 });
  }

  const result = await query(
    `UPDATE evaluation_windows
        SET is_open = $3,
            opened_at = CASE WHEN $3 THEN now() ELSE opened_at END,
            closed_at = CASE WHEN $3 THEN NULL ELSE now() END
      WHERE id = $1 AND cohort_id = $2
      RETURNING id, is_open, opened_at, closed_at`,
    [windowId, id, body.isOpen],
  );
  if (!result.rowCount) return Response.json({ error: "Evaluation window not found." }, { status: 404 });
  return Response.json({ success: true, window: result.rows[0] });
}
