import { getAuthSession } from "../../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../../lib/cohortAuth";
import { query } from "../../../../../lib/db";

export const runtime = "nodejs";

export async function POST(request) {
  const auth = await getAuthSession(request);
  if (!auth) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  let courseId;
  let cohortId;
  try {
    ({ courseId, cohortId } = await request.json());
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  cohortId = String(cohortId ?? (auth.role === "course_rep" ? auth.cohortId : ""));
  const access = await authorizeCohort(request, cohortId);
  if (!access.authorized) {
    return Response.json({ error: "You cannot manage sessions for this cohort." }, { status: 403 });
  }

  if (typeof courseId !== "string" && typeof courseId !== "number") {
    return Response.json({ error: "A valid course is required." }, { status: 400 });
  }
  courseId = String(courseId);
  if (!/^\d+$/.test(courseId)) {
    return Response.json({ error: "A valid course is required." }, { status: 400 });
  }

  let inserted;
  try {
    inserted = await query(
      `INSERT INTO sessions (course_id, cohort_id, is_combined)
       SELECT c.id, c.cohort_id, c.is_combined
         FROM courses c
         JOIN cohorts h ON h.id = c.cohort_id AND h.is_active = TRUE
        WHERE c.id = $1 AND c.cohort_id = $2
       ON CONFLICT (course_id) WHERE is_active DO NOTHING
       RETURNING id, course_id, cohort_id, created_at`,
      [courseId, cohortId],
    );
  } catch (error) {
    if (error?.code === "23503") {
      return Response.json({ error: "Course not found." }, { status: 404 });
    }
    throw error;
  }

  if (inserted.rowCount) {
    return Response.json({ session: inserted.rows[0] }, { status: 201 });
  }

  const existing = await query(
    `SELECT id, course_id, cohort_id, created_at
       FROM sessions
      WHERE course_id = $1 AND cohort_id = $2 AND is_active = TRUE`,
    [courseId, cohortId],
  );

  if (existing.rowCount) {
    return Response.json(
      { error: "This course already has an open session.", session: existing.rows[0] },
      { status: 409 },
    );
  }

  return Response.json({ error: "Course not found." }, { status: 404 });
}