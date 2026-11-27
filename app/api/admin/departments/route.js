import { getAuthSession } from "../../../../lib/adminAuth";
import { hashPin } from "../../../../lib/courseRepAuth";
import { query } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const auth = await getAuthSession(request);
  if (!auth) return Response.json({ error: "Unauthorized." }, { status: 401 });

  if (auth.role === "super_admin") {
    const result = await query(
      `SELECT d.id, d.faculty_id, d.name, d.code, d.login_username, d.is_active,
              COUNT(DISTINCT c.level)::int AS level_count,
              COUNT(DISTINCT s.id)::int AS student_count
         FROM departments d
         LEFT JOIN cohorts c ON c.department_id = d.id AND c.is_active = TRUE
         LEFT JOIN students s ON s.cohort_id = c.id
        GROUP BY d.id
        ORDER BY d.name`,
    );
    return Response.json({ role: auth.role, departments: result.rows });
  }

  if (auth.role === "faculty_admin") {
    const active = await query("SELECT 1 FROM faculties WHERE id = $1 AND is_active = TRUE", [auth.facultyId]);
    if (!active.rowCount) return Response.json({ error: "Faculty account is inactive." }, { status: 403 });
    return Response.json({ role: auth.role, facultyId: auth.facultyId });
  }

  if (auth.role !== "department_admin") {
    if (auth.role === "course_rep") {
      return Response.json({ role: auth.role, cohortId: auth.cohortId });
    }
    return Response.json({ error: "Unauthorized." }, { status: 403 });
  }
  const result = await query(
    `SELECT d.id, d.name, d.code, d.login_username, d.is_active
       FROM departments d
       JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
      WHERE d.id = $1 AND d.is_active = TRUE`,
    [auth.departmentId],
  );
  if (!result.rowCount) return Response.json({ error: "Department account is inactive." }, { status: 403 });
  return Response.json({ role: auth.role, department: result.rows[0] });
}

export async function POST(request) {
  const auth = await getAuthSession(request);
  if (!auth || !["super_admin", "faculty_admin"].includes(auth.role)) {
    return Response.json({ error: "Admin or Faculty / Dean access is required." }, { status: 403 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const name = String(body?.name ?? "").trim();
  const code = String(body?.code ?? "").trim().toUpperCase();
  const loginUsername = String(body?.loginUsername ?? "").trim().toLowerCase();
  const facultyId = auth.role === "faculty_admin" ? auth.facultyId : Number(body?.facultyId);
  const password = body?.password;
  if (
    !Number.isInteger(facultyId) || facultyId < 1 ||
    !name || name.length > 120 || !/^[A-Z0-9]{2,12}$/.test(code) ||
    !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(loginUsername) ||
    typeof password !== "string" || password.length < 12 || password.length > 256
  ) {
    return Response.json({
      error: "Enter a department name, code, username, and password (at least 12 characters).",
    }, { status: 400 });
  }

  try {
    const result = await query(
      `INSERT INTO departments (faculty_id, name, code, login_username, password_hash)
       SELECT f.id, $2, $3, $4, $5
         FROM faculties f
        WHERE f.id = $1 AND f.is_active = TRUE
          AND ($6::boolean OR f.id = $7)
       RETURNING id, name, code, login_username, is_active`,
      [facultyId, name, code, loginUsername, await hashPin(password), auth.role === "super_admin", auth.facultyId ?? null],
    );
    if (!result.rowCount) return Response.json({ error: "Active faculty not found." }, { status: 404 });
    return Response.json({ department: result.rows[0] }, { status: 201 });
  } catch (error) {
    if (error?.code === "23505") {
      return Response.json({ error: "That department code or username is already in use." }, { status: 409 });
    }
    throw error;
  }
}

export async function PATCH(request) {
  const auth = await getAuthSession(request);
  if (!auth || !["super_admin", "faculty_admin"].includes(auth.role)) {
    return Response.json({ error: "Admin or Faculty / Dean access is required." }, { status: 403 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const id = Number(body?.id);
  const name = String(body?.name ?? "").trim();
  const code = String(body?.code ?? "").trim().toUpperCase();
  const loginUsername = String(body?.loginUsername ?? "").trim().toLowerCase();
  const password = body?.password;
  const isActive = body?.isActive;
  if (
    !Number.isInteger(id) || id < 1 || !name || name.length > 120 ||
    !/^[A-Z0-9]{2,12}$/.test(code) ||
    !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(loginUsername) ||
    typeof isActive !== "boolean" ||
    (password !== undefined && (typeof password !== "string" || password.length < 12 || password.length > 256))
  ) {
    return Response.json({ error: "Enter valid department details and credentials." }, { status: 400 });
  }

  try {
    const result = await query(
      `UPDATE departments
          SET name = $2, code = $3, login_username = $4,
              password_hash = CASE WHEN $5::text IS NULL THEN password_hash ELSE $5 END,
              is_active = $6
        WHERE id = $1 AND (
          $7::boolean OR (
            faculty_id = $8
            AND EXISTS (SELECT 1 FROM faculties f WHERE f.id = $8 AND f.is_active = TRUE)
          )
        )
        RETURNING id, name, code, login_username, is_active`,
      [
        id, name, code, loginUsername,
        password === undefined ? null : await hashPin(password),
        isActive, auth.role === "super_admin", auth.facultyId ?? null,
      ],
    );
    if (!result.rowCount) return Response.json({ error: "Department not found." }, { status: 404 });
    return Response.json({ department: result.rows[0] });
  } catch (error) {
    if (error?.code === "23505") {
      return Response.json({ error: "That department code or username is already in use." }, { status: 409 });
    }
    throw error;
  }
}
