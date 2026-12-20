import { adminSessionCookie, createAdminSessionToken } from "../../../../lib/adminAuth";
import { hashPin, verifyPin } from "../../../../lib/courseRepAuth";

export const runtime = "nodejs";
let dummyPinHashPromise;

async function query(...args) {
  const database = await import("../../../../lib/db");
  return database.query(...args);
}

async function consumeFailedAttempt(indexNumber) {
  const result = await query(
    `INSERT INTO course_rep_login_attempts (index_number, failed_attempts)
     VALUES ($1, 1)
     ON CONFLICT (index_number) DO UPDATE SET
       failed_attempts = CASE
         WHEN course_rep_login_attempts.window_started_at < now() - INTERVAL '15 minutes' THEN 1
         ELSE LEAST(course_rep_login_attempts.failed_attempts + 1, 5)
       END,
       window_started_at = CASE
         WHEN course_rep_login_attempts.window_started_at < now() - INTERVAL '15 minutes' THEN now()
         ELSE course_rep_login_attempts.window_started_at
       END,
       locked_until = CASE
         WHEN course_rep_login_attempts.window_started_at < now() - INTERVAL '15 minutes' THEN NULL
         WHEN course_rep_login_attempts.failed_attempts >= 4 THEN now() + INTERVAL '15 minutes'
         ELSE NULL
       END
     RETURNING failed_attempts`,
    [indexNumber],
  );
  return result.rows[0]?.failed_attempts >= 5;
}

async function dummyPinCheck(pin) {
  dummyPinHashPromise ??= hashPin("not-a-real-course-rep-pin");
  await verifyPin(pin, await dummyPinHashPromise);
}

async function consumeDepartmentLoginFailure(username) {
  await query(
    `INSERT INTO department_login_attempts (login_username, failed_attempts)
     VALUES ($1, 1)
     ON CONFLICT (login_username) DO UPDATE SET
       failed_attempts = CASE
         WHEN department_login_attempts.window_started_at < now() - INTERVAL '15 minutes' THEN 1
         ELSE LEAST(department_login_attempts.failed_attempts + 1, 5)
       END,
       window_started_at = CASE
         WHEN department_login_attempts.window_started_at < now() - INTERVAL '15 minutes' THEN now()
         ELSE department_login_attempts.window_started_at
       END,
       locked_until = CASE
         WHEN department_login_attempts.window_started_at < now() - INTERVAL '15 minutes' THEN NULL
         WHEN department_login_attempts.failed_attempts >= 4 THEN now() + INTERVAL '15 minutes'
         ELSE NULL
       END`,
    [username],
  );
}

async function consumeFacultyLoginFailure(username) {
  await query(
    `INSERT INTO faculty_login_attempts (login_username, failed_attempts)
     VALUES ($1, 1)
     ON CONFLICT (login_username) DO UPDATE SET
       failed_attempts = CASE
         WHEN faculty_login_attempts.window_started_at < now() - INTERVAL '15 minutes' THEN 1
         ELSE LEAST(faculty_login_attempts.failed_attempts + 1, 5)
       END,
       window_started_at = CASE
         WHEN faculty_login_attempts.window_started_at < now() - INTERVAL '15 minutes' THEN now()
         ELSE faculty_login_attempts.window_started_at
       END,
       locked_until = CASE
         WHEN faculty_login_attempts.window_started_at < now() - INTERVAL '15 minutes' THEN NULL
         WHEN faculty_login_attempts.failed_attempts >= 4 THEN now() + INTERVAL '15 minutes'
         ELSE NULL
       END`,
    [username],
  );
}

async function passwordsMatch(candidate, configured) {
  const [candidateHash, configuredHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(candidate)),
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(configured)),
  ]);
  const left = new Uint8Array(candidateHash);
  const right = new Uint8Array(configuredHash);
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

export async function POST(request) {
  const configuredPassword = process.env.ADMIN_PASSWORD;
  if (!process.env.ADMIN_SESSION_SECRET) {
    console.error("[admin/login] Missing ADMIN_SESSION_SECRET");
    return Response.json({ code: "SERVER_ERROR", error: "Authentication service is unavailable." }, { status: 500 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  if (typeof body?.password === "string" && body.password.length > 0) {
    if (body.role === "faculty_admin") {
      const username = String(body.username ?? "").trim().toLowerCase();
      const password = body.password;
      if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username) || password.length > 256) {
        return Response.json({ error: "Invalid username or password." }, { status: 400 });
      }

      const lock = await query(
        `SELECT locked_until > now() AS is_locked
           FROM faculty_login_attempts WHERE login_username = $1`,
        [username],
      );
      if (lock.rows[0]?.is_locked) {
        return Response.json({ error: "Invalid username or password." }, { status: 401 });
      }

      const result = await query(
        `SELECT id, password_hash FROM faculties
          WHERE login_username = $1 AND is_active = TRUE`,
        [username],
      );
      if (!result.rowCount || !(await verifyPin(password, result.rows[0].password_hash))) {
        if (result.rowCount) await consumeFacultyLoginFailure(username);
        else await dummyPinCheck(password);
        return Response.json({ error: "Invalid username or password." }, { status: 401 });
      }

      const facultyId = Number(result.rows[0].id);
      await query("DELETE FROM faculty_login_attempts WHERE login_username = $1", [username]);
      const token = await createAdminSessionToken({ role: "faculty_admin", facultyId });
      return Response.json(
        { success: true, role: "faculty_admin", redirectTo: `/admin/faculties/${facultyId}` },
        { headers: { "Set-Cookie": adminSessionCookie(token) } },
      );
    }

    if (body.role === "department_admin") {
      const username = String(body.username ?? "").trim().toLowerCase();
      const password = body.password;
      if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username) || password.length > 256) {
        return Response.json({ error: "Invalid username or password." }, { status: 400 });
      }

      const lock = await query(
        `SELECT locked_until > now() AS is_locked
           FROM department_login_attempts WHERE login_username = $1`,
        [username],
      );
      if (lock.rows[0]?.is_locked) {
        return Response.json({ error: "Invalid username or password." }, { status: 401 });
      }

      const result = await query(
        `SELECT d.id, d.password_hash FROM departments d
          JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
          WHERE d.login_username = $1 AND d.is_active = TRUE`,
        [username],
      );
      if (!result.rowCount || !(await verifyPin(password, result.rows[0].password_hash))) {
        if (result.rowCount) await consumeDepartmentLoginFailure(username);
        else await dummyPinCheck(password);
        return Response.json({ error: "Invalid username or password." }, { status: 401 });
      }

      const departmentId = Number(result.rows[0].id);
      await query("DELETE FROM department_login_attempts WHERE login_username = $1", [username]);
      const token = await createAdminSessionToken({ role: "department_admin", departmentId });
      return Response.json(
        { success: true, role: "department_admin", redirectTo: `/admin/departments/${departmentId}` },
        { headers: { "Set-Cookie": adminSessionCookie(token) } },
      );
    }

    if (!configuredPassword) {
      return Response.json({ error: "Authentication is not configured." }, { status: 503 });
    }
    if (!(await passwordsMatch(body.password, configuredPassword))) {
      return Response.json({ error: "Incorrect password." }, { status: 401 });
    }

    const token = await createAdminSessionToken({ role: "super_admin" });
    return Response.json(
      { success: true, role: "super_admin", redirectTo: "/admin" },
      { headers: { "Set-Cookie": adminSessionCookie(token) } },
    );
  }

  const indexNumber = String(body?.indexNumber ?? "").trim().replace(/\s+/g, "").toUpperCase();
  const pin = typeof body?.pin === "string" ? body.pin.trim() : "";
  if (indexNumber.length < 3 || indexNumber.length > 32 || pin.length < 4 || pin.length > 12) {
    return Response.json({ code: "INVALID_INPUT", error: "Enter a valid index number and PIN." }, { status: 400 });
  }

  try {
    const result = await query(
      `SELECT r.id, r.cohort_id, r.index_number, r.pin_hash
         FROM course_reps r
         JOIN cohorts c ON c.id = r.cohort_id
         JOIN departments d ON d.id = c.department_id AND d.is_active = TRUE
         JOIN faculties f ON f.id = d.faculty_id AND f.is_active = TRUE
        WHERE UPPER(REGEXP_REPLACE(r.index_number, '[[:space:]]', '', 'g')) = $1
          AND r.is_active = TRUE AND c.is_active = TRUE`,
      [indexNumber],
    );
    if (!result.rowCount) {
      await dummyPinCheck(pin);
      return Response.json({ code: "INVALID_CREDENTIALS", error: "Invalid index number or PIN." }, { status: 401 });
    }

    const rep = result.rows[0];
    const attemptKey = rep.index_number;

    const lock = await query(
      `SELECT locked_until > now() AS is_locked
         FROM course_rep_login_attempts WHERE index_number = $1`,
      [attemptKey],
    );
    if (lock.rows[0]?.is_locked) {
      return Response.json({ code: "ACCOUNT_LOCKED", error: "Too many failed attempts. Try again in 15 minutes." }, { status: 429 });
    }

    const valid = await verifyPin(pin, rep.pin_hash);
    if (!valid) {
      await consumeFailedAttempt(attemptKey);
      return Response.json({ code: "INVALID_CREDENTIALS", error: "Invalid index number or PIN." }, { status: 401 });
    }

    await query("DELETE FROM course_rep_login_attempts WHERE index_number = $1", [attemptKey]);
    const token = await createAdminSessionToken({
      role: "course_rep",
      repId: rep.id,
      cohortId: rep.cohort_id,
    });
    return Response.json(
      { success: true, role: "course_rep", redirectTo: `/admin/cohorts/${rep.cohort_id}` },
      { headers: { "Set-Cookie": adminSessionCookie(token) } },
    );
  } catch (err) {
    const code = err?.code || err?.sourceError?.code || err?.sourceError?.cause?.code || err?.cause?.code || "SERVER_ERROR";
    console.error("[admin/login] course_rep auth error:", {
      code,
      message: err?.message,
      cause: err?.sourceError?.cause?.message ?? err?.cause?.message,
    });
    return Response.json({ code, error: "Authentication service is unavailable." }, { status: 500 });
  }
}