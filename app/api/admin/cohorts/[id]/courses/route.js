import { authorizeCohort } from "../../../../../../lib/cohortAuth";
import { query } from "../../../../../../lib/db";

export const runtime = "nodejs";

function validCourse(body) {
  const courseCode = String(body?.courseCode ?? "").trim().toUpperCase();
  const courseName = String(body?.courseName ?? "").trim();
  const venue = String(body?.venue ?? "").trim();
  const lecturerEmail = String(body?.lecturerEmail ?? "").trim();
  const dayOfWeek = Number(body?.dayOfWeek);
  const startTime = String(body?.startTime ?? "");
  const endTime = String(body?.endTime ?? "");
  if (
    !/^[A-Z0-9=-]{2,24}$/.test(courseCode) ||
    !courseName || courseName.length > 160 || !venue || venue.length > 120 ||
    (lecturerEmail && (lecturerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lecturerEmail))) ||
    !Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 7 ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(endTime) ||
    startTime >= endTime
  ) return null;

  return {
    courseCode, courseName, venue, lecturerEmail: lecturerEmail || null,
    dayOfWeek, startTime, endTime, isCombined: body?.isCombined === true,
  };
}

async function cohortIsActive(id) {
  const result = await query("SELECT 1 FROM cohorts WHERE id = $1 AND is_active = TRUE", [id]);
  return result.rowCount === 1;
}

export async function GET(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "Unauthorized." }, { status: 403 });
  const result = await query(
    `SELECT id, course_code, course_name, venue, lecturer_email, day_of_week,
            start_time, end_time, is_combined
       FROM courses WHERE cohort_id = $1 ORDER BY day_of_week, start_time, course_code`,
    [id],
  );
  return Response.json({ courses: result.rows });
}

export async function POST(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "Unauthorized." }, { status: 403 });
  if (!(await cohortIsActive(id))) return Response.json({ error: "Archived cohorts are read-only." }, { status: 409 });
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const course = validCourse(body);
  if (!course) return Response.json({ error: "Enter valid course details and a time range." }, { status: 400 });

  try {
    const result = await query(
      `INSERT INTO courses
         (course_code, course_name, venue, lecturer_email, day_of_week, start_time, end_time, cohort_id, is_combined)
       SELECT $1, $2, $3, $4, $5, $6, $7, h.id, $8
         FROM cohorts h WHERE h.id = $9 AND h.is_active = TRUE
       RETURNING id, course_code, course_name, venue, lecturer_email, day_of_week, start_time, end_time, is_combined`,
      [
        course.courseCode, course.courseName, course.venue, course.lecturerEmail,
        course.dayOfWeek, course.startTime, course.endTime, course.isCombined, id,
      ],
    );
    if (!result.rowCount) return Response.json({ error: "Active cohort not found." }, { status: 404 });
    return Response.json({ course: result.rows[0] }, { status: 201 });
  } catch (error) {
    if (error?.code === "23505") return Response.json({ error: "That course code is already in use." }, { status: 409 });
    throw error;
  }
}

export async function PATCH(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "Unauthorized." }, { status: 403 });
  if (!(await cohortIsActive(id))) return Response.json({ error: "Archived cohorts are read-only." }, { status: 409 });
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const courseId = String(body?.id ?? "");
  const course = validCourse(body);
  if (!/^\d+$/.test(courseId) || !course) {
    return Response.json({ error: "Enter valid course details." }, { status: 400 });
  }

  try {
    const result = await query(
      `UPDATE courses SET course_code = $3, course_name = $4, venue = $5, lecturer_email = $6,
              day_of_week = $7, start_time = $8, end_time = $9, is_combined = $10
        WHERE id = $1 AND cohort_id = $2
        RETURNING id, course_code, course_name, venue, lecturer_email, day_of_week, start_time, end_time, is_combined`,
      [
        courseId, id, course.courseCode, course.courseName, course.venue, course.lecturerEmail,
        course.dayOfWeek, course.startTime, course.endTime, course.isCombined,
      ],
    );
    if (!result.rowCount) return Response.json({ error: "Course not found in this cohort." }, { status: 404 });
    return Response.json({ course: result.rows[0] });
  } catch (error) {
    if (error?.code === "23505") return Response.json({ error: "That course code is already in use." }, { status: 409 });
    throw error;
  }
}

export async function DELETE(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "Unauthorized." }, { status: 403 });
  if (!(await cohortIsActive(id))) return Response.json({ error: "Archived cohorts are read-only." }, { status: 409 });
  let courseId;
  try {
    ({ courseId } = await request.json());
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!/^\d+$/.test(String(courseId ?? ""))) {
    return Response.json({ error: "A valid course is required." }, { status: 400 });
  }

  try {
    const result = await query("DELETE FROM courses WHERE id = $1 AND cohort_id = $2", [courseId, id]);
    if (!result.rowCount) return Response.json({ error: "Course not found in this cohort." }, { status: 404 });
    return Response.json({ success: true });
  } catch (error) {
    if (error?.code === "23503") {
      return Response.json({ error: "A course with session history cannot be deleted." }, { status: 409 });
    }
    throw error;
  }
}
