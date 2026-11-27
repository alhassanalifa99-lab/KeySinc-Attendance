import { getAuthSession } from "../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../lib/cohortAuth";
import { query } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const auth = await getAuthSession(request);
  if (!auth) return Response.json({ error: "Unauthorized." }, { status: 401 });

  if (auth.role === "course_rep") {
    const access = await authorizeCohort(request, auth.cohortId);
    if (!access.authorized) return Response.json({ error: "Unauthorized." }, { status: 403 });
  }

  const result = auth.role === "super_admin"
    ? await query(
      `SELECT id, name, program_code, level, stream, entry_year, is_active, created_at
         FROM cohorts ORDER BY level, program_code, stream, entry_year`,
    )
    : auth.role === "department_admin"
      ? await query(
        `SELECT c.id, c.department_id, c.name, c.program_code, c.level, c.stream, c.entry_year, c.is_active, c.created_at
           FROM cohorts c
           JOIN departments d ON d.id = c.department_id AND d.is_active = TRUE
             JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
          WHERE c.department_id = $1 ORDER BY c.level, c.name`,
        [auth.departmentId],
      )
      : auth.role === "faculty_admin"
        ? await query(
          `SELECT c.id, c.department_id, c.name, c.program_code, c.level, c.stream, c.entry_year, c.is_active, c.created_at
             FROM cohorts c
             JOIN departments d ON d.id = c.department_id AND d.is_active = TRUE
             JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
            WHERE f.id = $1 ORDER BY c.level, c.name`,
          [auth.facultyId],
        )
    : await query(
      `SELECT id, name, program_code, level, stream, entry_year, is_active, created_at
         FROM cohorts WHERE id = $1`,
      [auth.cohortId],
    );
  return Response.json({ cohorts: result.rows });
}

export async function POST(request) {
  const auth = await getAuthSession(request);
  if (!auth || auth.role === "course_rep") return Response.json({ error: "Unauthorized." }, { status: 403 });

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const name = String(body?.name ?? "").trim();
  const programCode = String(body?.programCode ?? "").trim().toUpperCase();
  const level = Number(body?.level);
  const stream = String(body?.stream ?? "Regular").trim();
  const entryYear = String(body?.entryYear ?? "").trim();
  const departmentId = auth.role === "department_admin"
    ? auth.departmentId
    : Number(body?.departmentId);
  if (
    !Number.isInteger(departmentId) || departmentId < 1 ||
    !name || name.length > 120 || !/^[A-Z0-9]{2,12}$/.test(programCode) ||
    ![100, 200, 300, 400].includes(level) || !stream || stream.length > 40 ||
    !/^\d{2,4}$/.test(entryYear)
  ) {
    return Response.json({ error: "Enter a valid cohort name, program, level, stream, and entry year." }, { status: 400 });
  }

  if (auth.role === "faculty_admin") {
    const department = await query(
      `SELECT 1 FROM departments d
        JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
       WHERE d.id = $1 AND f.id = $2 AND d.is_active = TRUE`,
      [departmentId, auth.facultyId],
    );
    if (!department.rowCount) return Response.json({ error: "You cannot manage another faculty's department." }, { status: 403 });
  }

  try {
    const result = await query(
      `INSERT INTO cohorts (department_id, name, program_code, level, stream, entry_year)
       SELECT d.id, $2, $3, $4, $5, $6
        FROM departments d
        JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
       WHERE d.id = $1 AND d.is_active = TRUE
           AND ($7::boolean OR d.faculty_id = $8)
       RETURNING id, department_id, name, program_code, level, stream, entry_year, is_active`,
      [departmentId, name, programCode, level, stream, entryYear, auth.role !== "faculty_admin", auth.facultyId ?? null],
    );
    if (!result.rowCount) return Response.json({ error: "Active department not found." }, { status: 404 });
    return Response.json({ cohort: result.rows[0] }, { status: 201 });
  } catch (error) {
    if (error?.code === "23505") {
      return Response.json({ error: "That program, level, stream, and entry year already exists." }, { status: 409 });
    }
    throw error;
  }
}

export async function PATCH(request) {
  const auth = await getAuthSession(request);
  if (!auth || auth.role === "course_rep") return Response.json({ error: "Unauthorized." }, { status: 403 });

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const id = Number(body?.id);
  const name = String(body?.name ?? "").trim();
  const programCode = String(body?.programCode ?? "").trim().toUpperCase();
  const level = Number(body?.level);
  const stream = String(body?.stream ?? "").trim();
  const entryYear = String(body?.entryYear ?? "").trim();
  const isActive = body?.isActive;
  if (
    !Number.isInteger(id) || id < 1 || typeof isActive !== "boolean" ||
    !name || name.length > 120 || !/^[A-Z0-9]{2,12}$/.test(programCode) ||
    ![100, 200, 300, 400].includes(level) || !stream || stream.length > 40 ||
    !/^\d{2,4}$/.test(entryYear)
  ) {
    return Response.json({ error: "Enter valid cohort details and an active state." }, { status: 400 });
  }

  const currentCohort = auth.role === "department_admin"
    ? await query(
      `SELECT c.department_id
         FROM cohorts c
         JOIN departments d ON d.id = c.department_id AND d.is_active = TRUE
         JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
        WHERE c.id = $1`,
      [id],
    )
    : auth.role === "faculty_admin"
      ? await query(
        `SELECT c.department_id
           FROM cohorts c
           JOIN departments d ON d.id = c.department_id AND d.is_active = TRUE
           JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
          WHERE c.id = $1 AND f.id = $2`,
        [id, auth.facultyId],
      )
      : await query("SELECT department_id FROM cohorts WHERE id = $1", [id]);
  if (!currentCohort.rowCount) return Response.json({ error: "Cohort not found." }, { status: 404 });
  if (
    auth.role === "department_admin" &&
    Number(currentCohort.rows[0].department_id) !== auth.departmentId
  ) {
    return Response.json({ error: "You cannot manage another department's cohort." }, { status: 403 });
  }

  try {
    const result = await query(
      `UPDATE cohorts
          SET name = $2, program_code = $3, level = $4, stream = $5, entry_year = $6, is_active = $7
        WHERE id = $1 AND department_id = $8
        RETURNING id, department_id, name, program_code, level, stream, entry_year, is_active`,
      [id, name, programCode, level, stream, entryYear, isActive, currentCohort.rows[0].department_id],
    );
    if (!result.rowCount) return Response.json({ error: "Cohort not found." }, { status: 404 });
    return Response.json({ cohort: result.rows[0] });
  } catch (error) {
    if (error?.code === "23505") {
      return Response.json({ error: "That program, level, stream, and entry year already exists." }, { status: 409 });
    }
    throw error;
  }
}
