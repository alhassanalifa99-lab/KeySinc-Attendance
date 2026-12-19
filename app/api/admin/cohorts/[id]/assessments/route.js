import { authorizeAssessmentAdmin, parseScores, saveScores } from "../../../../../../lib/assessments";
import { query, withTransaction } from "../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeAssessmentAdmin(request, id);
  if (access.error) return access.error;

  const [assessments, students] = await Promise.all([
    query(
      `SELECT a.id, a.title, a.course_id, c.course_code, c.course_name,
              a.max_score, a.is_completed, a.created_at, a.completed_at,
              (SELECT COUNT(*)::int
                 FROM student_assessments sa
                WHERE sa.assessment_id = a.id AND sa.source = 'manual') AS score_count
         FROM assessments a
         JOIN courses c ON c.id = a.course_id
        WHERE a.cohort_id = $1 AND a.source = 'manual'
        ORDER BY a.created_at DESC`,
      [id],
    ),
    query(
      `SELECT st.id AS student_id, st.index_number, st.full_name,
              c.id AS course_id, c.course_code, c.course_name,
              ROUND(COALESCE(SUM(
                CASE WHEN a.id IS NOT NULL
                  THEN LEAST(5::numeric,
                    GREATEST(0::numeric, COALESCE(sa.score, 0) / NULLIF(a.max_score, 0) * 5))
                  ELSE 0
                END
              ), 0), 2) AS ca_contribution,
              COUNT(DISTINCT a.id)::int AS completed_assessments
         FROM students st
         JOIN courses c ON c.cohort_id = st.cohort_id
         LEFT JOIN assessments a
           ON a.course_id = c.id AND a.cohort_id = st.cohort_id
          AND a.is_completed = TRUE AND a.source = 'manual'
         LEFT JOIN student_assessments sa
           ON sa.assessment_id = a.id AND sa.student_id = st.id AND sa.source = 'manual'
        WHERE st.cohort_id = $1 AND st.status = 'active'
        GROUP BY st.id, st.index_number, st.full_name, c.id, c.course_code, c.course_name
        ORDER BY st.index_number, c.course_code`,
      [id],
    ),
  ]);
  return Response.json({ assessments: assessments.rows, students: students.rows });
}

export async function POST(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeAssessmentAdmin(request, id);
  if (access.error) return access.error;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const courseId = Number(body?.courseId);
  const title = String(body?.title ?? "").trim();
  const maxScore = Number(body?.maxScore);
  const isCompleted = body?.isCompleted === true;
  const scores = parseScores(body?.scores ?? [], maxScore);
  if (
    !Number.isInteger(courseId) || courseId < 1 ||
    !title || title.length > 160 ||
    !Number.isFinite(maxScore) || maxScore <= 0 || maxScore > 100_000 ||
    typeof body?.isCompleted !== "boolean" ||
    !scores
  ) {
    return Response.json({ error: "Enter a course, title, valid maximum score, completion status, and valid student scores." }, { status: 400 });
  }

  try {
    const result = await withTransaction(async (client) => {
      const course = await client.query(
        "SELECT id FROM courses WHERE id = $1 AND cohort_id = $2",
        [courseId, id],
      );
      if (!course.rowCount) {
        const error = new Error("Course not found in this cohort.");
        error.code = "ASSESSMENT_COURSE_NOT_FOUND";
        throw error;
      }
      const inserted = await client.query(
        `INSERT INTO assessments (course_id, cohort_id, title, max_score, is_completed, completed_at, source)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 THEN now() ELSE NULL END, 'manual')
         RETURNING id, title, course_id, cohort_id, max_score, is_completed, created_at, completed_at`,
        [courseId, id, title, maxScore, isCompleted],
      );
      const assessment = inserted.rows[0];
      await saveScores(client, id, assessment.id, scores, maxScore);
      return assessment;
    });
    return Response.json({ assessment: result }, { status: 201 });
  } catch (error) {
    if (error?.code === "ASSESSMENT_COURSE_NOT_FOUND" || error?.code === "ASSESSMENT_STUDENT_INVALID") {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("[assessments] Assessment creation failed:", error);
    return Response.json({ error: "The assessment could not be saved." }, { status: 500 });
  }
}
