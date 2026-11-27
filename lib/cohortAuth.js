import { getAuthSession } from "./adminAuth";
import { query } from "./db";

export async function authorizeCohort(request, targetCohortId) {
  const session = await getAuthSession(request);
  if (!session) return { session: null, authorized: false };
  const targetId = Number(targetCohortId);
  if (!Number.isInteger(targetId) || targetId < 1) {
    return { session, authorized: false };
  }

  if (session.role === "super_admin") {
    const existingCohort = await query(
      "SELECT 1 FROM cohorts WHERE id = $1",
      [targetId],
    );
    return { session, authorized: existingCohort.rowCount === 1 };
  }
  if (session.role === "department_admin") {
    const result = await query(
      `SELECT 1 FROM cohorts c
        JOIN departments d ON d.id = c.department_id AND d.is_active = TRUE
        JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
       WHERE c.id = $1 AND c.department_id = $2`,
      [targetId, session.departmentId],
    );
    return { session, authorized: result.rowCount === 1 };
  }
  if (session.role === "faculty_admin") {
    const result = await query(
      `SELECT 1
         FROM cohorts c
         JOIN departments d ON d.id = c.department_id AND d.is_active = TRUE
         JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
        WHERE c.id = $1 AND f.id = $2`,
      [targetId, session.facultyId],
    );
    return { session, authorized: result.rowCount === 1 };
  }
  if (session.role !== "course_rep") return { session, authorized: false };
  if (session.cohortId !== targetId) return { session, authorized: false };

  const result = await query(
    `SELECT 1
       FROM course_reps r
       JOIN cohorts c ON c.id = r.cohort_id
       JOIN departments d ON d.id = c.department_id AND d.is_active = TRUE
       JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
      WHERE r.id = $1 AND r.cohort_id = $2
        AND r.is_active = TRUE AND c.is_active = TRUE`,
    [session.repId, targetId],
  );
  return { session, authorized: result.rowCount === 1 };
}

export async function authorizeDepartment(request, departmentId) {
  const session = await getAuthSession(request);
  if (!session) return { session: null, authorized: false };

  const targetId = Number(departmentId);
  if (!Number.isInteger(targetId) || targetId < 1) {
    return { session, authorized: false };
  }
  if (session.role === "super_admin") return { session, authorized: true };
  if (session.role === "department_admin") {
    const result = await query(
      `SELECT 1 FROM departments d
        JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
       WHERE d.id = $1 AND d.is_active = TRUE`,
      [targetId],
    );
    return { session, authorized: session.departmentId === targetId && result.rowCount === 1 };
  }
  if (session.role === "faculty_admin") {
    const result = await query(
      `SELECT 1 FROM departments d
        JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
       WHERE d.id = $1 AND f.id = $2`,
      [targetId, session.facultyId],
    );
    return { session, authorized: result.rowCount === 1 };
  }
  return { session, authorized: false };
}
