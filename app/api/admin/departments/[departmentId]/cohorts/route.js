import { authorizeDepartment } from "../../../../../../lib/cohortAuth";
import { query } from "../../../../../../lib/db";

export const runtime = "nodejs";

export async function POST(request, { params }) {
  const { departmentId } = await params;
  if (!/^\d+$/.test(departmentId)) {
    return Response.json({ error: "Invalid department." }, { status: 400 });
  }
  const access = await authorizeDepartment(request, departmentId);
  if (!access.authorized) return Response.json({ error: "You cannot manage this department." }, { status: 403 });

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const level = Number(body?.level);
  const programCode = String(body?.programCode ?? "").trim().toUpperCase();
  const stream = String(body?.stream ?? "Regular").trim();
  const entryYear = String(body?.entryYear ?? "").trim();
  const name = String(body?.name ?? "").trim() ||
    `${programCode} Level ${level}${stream === "Regular" ? "" : ` (${stream})`}`;
  if (
    ![100, 200, 300, 400].includes(level) ||
    !/^[A-Z0-9]{2,12}$/.test(programCode) ||
    !stream || stream.length > 40 ||
    !/^\d{2,4}$/.test(entryYear) || name.length > 120
  ) {
    return Response.json({ error: "Enter a valid program code, level, stream, and entry year." }, { status: 400 });
  }

  try {
    const result = await query(
      `INSERT INTO cohorts (department_id, name, program_code, level, stream, entry_year)
       SELECT d.id, $2, $3, $4, $5, $6
         FROM departments d WHERE d.id = $1 AND d.is_active = TRUE
       RETURNING id, department_id, name, program_code, level, stream, entry_year, is_active`,
      [departmentId, name, programCode, level, stream, entryYear],
    );
    if (!result.rowCount) return Response.json({ error: "Active department not found." }, { status: 404 });
    return Response.json({ cohort: result.rows[0] }, { status: 201 });
  } catch (error) {
    if (error?.code === "23505") {
      return Response.json({ error: "That program, level, stream, and entry year already exists in this department." }, { status: 409 });
    }
    throw error;
  }
}
