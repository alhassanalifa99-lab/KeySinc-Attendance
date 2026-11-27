import { getAuthSession } from "../../../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../../../lib/cohortAuth";
import { generatePin, hashPin } from "../../../../../../lib/courseRepAuth";
import { query } from "../../../../../../lib/db";

export const runtime = "nodejs";
const INDEX_NUMBER_RE = /^[A-Z0-9-]+\/[A-Z0-9-]+\/\d{2,4}$/;

async function cohortExists(id) {
  const result = await query("SELECT 1 FROM cohorts WHERE id = $1 AND is_active = TRUE", [id]);
  return result.rowCount === 1;
}

export async function GET(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const auth = await getAuthSession(request);
  if (!auth || auth.role === "course_rep") return Response.json({ error: "Unauthorized." }, { status: 403 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "You cannot access this cohort." }, { status: 403 });
  const result = await query(
    `SELECT r.id, r.full_name, r.index_number, r.is_active, r.created_at
       FROM course_reps r WHERE r.cohort_id = $1 ORDER BY r.full_name`,
    [id],
  );
  return Response.json({ reps: result.rows });
}

export async function POST(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const auth = await getAuthSession(request);
  if (!auth || auth.role === "course_rep") return Response.json({ error: "Unauthorized." }, { status: 403 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "You cannot manage this cohort." }, { status: 403 });
  if (!(await cohortExists(id))) return Response.json({ error: "Active cohort not found." }, { status: 404 });

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const fullName = String(body?.fullName ?? "").trim();
  const indexNumber = String(body?.indexNumber ?? "").trim().replace(/\s+/g, "").toUpperCase();
  if (!fullName || fullName.length > 120 || !INDEX_NUMBER_RE.test(indexNumber) || indexNumber.length > 32) {
    return Response.json({ error: "Enter a valid rep name and index number." }, { status: 400 });
  }
  const student = await query(
    "SELECT 1 FROM students WHERE index_number = $1 AND cohort_id = $2",
    [indexNumber, id],
  );
  if (!student.rowCount) {
    return Response.json({ error: "The rep's index number must belong to this cohort's student roster." }, { status: 400 });
  }

  const pin = generatePin();
  const pinHash = await hashPin(pin);
  try {
    const result = await query(
      `INSERT INTO course_reps (cohort_id, full_name, index_number, pin_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING id, full_name, index_number, is_active`,
      [id, fullName, indexNumber, pinHash],
    );
    return Response.json({ rep: result.rows[0], pin }, { status: 201 });
  } catch (error) {
    if (error?.code === "23505") {
      return Response.json({ error: "A course rep already uses that index number." }, { status: 409 });
    }
    throw error;
  }
}

export async function PATCH(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const auth = await getAuthSession(request);
  if (!auth || auth.role === "course_rep") return Response.json({ error: "Unauthorized." }, { status: 403 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "You cannot manage this cohort." }, { status: 403 });
  if (!(await cohortExists(id))) return Response.json({ error: "Active cohort not found." }, { status: 404 });
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const repId = Number(body?.repId);
  if (!Number.isInteger(repId) || repId < 1) {
    return Response.json({ error: "A valid rep is required." }, { status: 400 });
  }

  if (typeof body?.isActive === "boolean") {
    const result = await query(
      `UPDATE course_reps SET is_active = $3
        WHERE id = $1 AND cohort_id = $2
        RETURNING id, full_name, index_number, is_active`,
      [repId, id, body.isActive],
    );
    if (!result.rowCount) return Response.json({ error: "Course rep not found." }, { status: 404 });
    return Response.json({ rep: result.rows[0] });
  }

  const pin = generatePin();
  const result = await query(
    `UPDATE course_reps SET pin_hash = $3
      WHERE id = $1 AND cohort_id = $2
      RETURNING id, full_name, index_number, is_active`,
    [repId, id, await hashPin(pin)],
  );
  if (!result.rowCount) return Response.json({ error: "Course rep not found." }, { status: 404 });
  await query("DELETE FROM course_rep_login_attempts WHERE index_number = $1", [result.rows[0].index_number]);
  return Response.json({ rep: result.rows[0], pin });
}
