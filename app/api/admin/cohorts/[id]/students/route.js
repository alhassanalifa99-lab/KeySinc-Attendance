import { authorizeCohort } from "../../../../../../lib/cohortAuth";
import { getDbErrorCode, query, withTransaction } from "../../../../../../lib/db";

export const runtime = "nodejs";
const INDEX_NUMBER_RE = /^[A-Z0-9-]+\/[A-Z0-9-]+\/\d{2,4}$/;

export async function GET(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "Unauthorized." }, { status: 403 });

  const searchParams = new URL(request.url).searchParams;
  const search = searchParams.get("q")?.trim().slice(0, 100) ?? "";
  const status = searchParams.get("status") ?? "all";
  const limitValue = searchParams.get("limit");
  const limit = limitValue === null ? 100 : Number(limitValue);
  if (!["all", "active", "withheld", "deferred", "dropped", "graduated"].includes(status)) {
    return Response.json({ error: "Invalid student status filter." }, { status: 400 });
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) {
    return Response.json({ error: "Roster limit must be between 1 and 5,000." }, { status: 400 });
  }
  const pattern = search ? `%${search}%` : "%";
  const canViewStatusNote = access.session.role !== "course_rep";
  try {
    const [list, count] = await Promise.all([
      query(
        `SELECT id, index_number, full_name, status,
                CASE WHEN $4::boolean THEN status_note ELSE NULL END AS status_note,
                status_updated_at
           FROM students
          WHERE cohort_id = $1 AND ($2 = 'all' OR status = $2)
            AND (index_number ILIKE $3 OR full_name ILIKE $3)
          ORDER BY index_number
          LIMIT $5`,
        [id, status, pattern, canViewStatusNote, limit],
      ),
      query(
        `SELECT COUNT(*)::int AS total
           FROM students
          WHERE cohort_id = $1 AND ($2 = 'all' OR status = $2)
            AND (index_number ILIKE $3 OR full_name ILIKE $3)`,
        [id, status, pattern],
      ),
    ]);
    return Response.json({
      students: list.rows,
      total: count.rows[0].total,
      returned: list.rowCount,
    });
  } catch (error) {
    const code = getDbErrorCode(error);
    console.error("[cohort-students] GET failed:", {
      cohortId: id,
      code,
      message: error?.message,
      cause: error?.sourceError?.cause?.message ?? error?.cause?.message,
    });
    return Response.json(
      { code, error: "Could not load student roster." },
      { status: 500 },
    );
  }
}

export async function PATCH(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "Unauthorized." }, { status: 403 });
  if (access.session.role === "course_rep") {
    return Response.json({ error: "Only Faculty / Dean or Department / HOD can manage academic status or transfer students." }, { status: 403 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const studentId = Number(body?.studentId);
  const hasStatus = Object.prototype.hasOwnProperty.call(body ?? {}, "status");
  const hasStatusNote = Object.prototype.hasOwnProperty.call(body ?? {}, "statusNote");
  const hasTarget = body?.targetCohortId !== undefined && body.targetCohortId !== null && body.targetCohortId !== "";
  const status = hasStatus ? body.status : undefined;
  const statusNote = hasStatusNote ? String(body.statusNote ?? "").trim() : undefined;
  const targetCohortId = hasTarget ? Number(body.targetCohortId) : null;

  if (!Number.isSafeInteger(studentId) || studentId < 1) {
    return Response.json({ error: "Select a valid student." }, { status: 400 });
  }
  if (hasStatus && !["active", "withheld", "deferred", "dropped"].includes(status)) {
    return Response.json({ error: "Choose Active, Withheld, Deferred, or Dropped." }, { status: 400 });
  }
  if (hasStatusNote && (typeof body.statusNote !== "string" || statusNote.length > 500)) {
    return Response.json({ error: "Status notes must be 500 characters or fewer." }, { status: 400 });
  }
  if (hasTarget && (!Number.isSafeInteger(targetCohortId) || targetCohortId < 1)) {
    return Response.json({ error: "Select a valid target cohort." }, { status: 400 });
  }
  if (!hasStatus && !hasStatusNote && !hasTarget) {
    return Response.json({ error: "Provide a status, note, or target cohort change." }, { status: 400 });
  }

  try {
    const updatedStudent = await withTransaction(async (client) => {
      const sourceResult = await client.query(
        "SELECT department_id, level, is_active FROM cohorts WHERE id = $1 FOR UPDATE",
        [id],
      );
      if (!sourceResult.rowCount || !sourceResult.rows[0].is_active) {
        const error = new Error("Archived cohorts are read-only.");
        error.code = "COHORT_READ_ONLY";
        throw error;
      }

      const studentResult = await client.query(
        "SELECT id, status FROM students WHERE id = $1 AND cohort_id = $2 FOR UPDATE",
        [studentId, id],
      );
      if (!studentResult.rowCount) {
        const error = new Error("Student not found in this cohort.");
        error.code = "STUDENT_NOT_FOUND";
        throw error;
      }

      const currentStatus = studentResult.rows[0].status;
      const nextStatus = status ?? currentStatus;
      if (currentStatus === "graduated" && hasStatus) {
        const error = new Error("Graduated students cannot be changed through roster controls.");
        error.code = "STUDENT_ALREADY_GRADUATED";
        throw error;
      }

      let nextCohortId = null;
      if (hasTarget) {
        if (nextStatus !== "active" || currentStatus === "graduated") {
          const error = new Error("Only cleared, active students can be transferred to another level.");
          error.code = "STUDENT_NOT_CLEARED";
          throw error;
        }
        const targetResult = await client.query(
          `SELECT id, level
             FROM cohorts
            WHERE id = $1 AND department_id = $2 AND is_active = TRUE
            FOR UPDATE`,
          [targetCohortId, sourceResult.rows[0].department_id],
        );
        if (!targetResult.rowCount || Number(targetResult.rows[0].level) === Number(sourceResult.rows[0].level)) {
          const error = new Error("Choose an active cohort in a different level of the same department.");
          error.code = "INVALID_TARGET_COHORT";
          throw error;
        }
        nextCohortId = targetCohortId;
      }

      const updateResult = await client.query(
        `UPDATE students
            SET status = $2,
                status_note = CASE WHEN $3::boolean THEN $4::text ELSE status_note END,
                status_updated_at = CASE WHEN $5::boolean THEN now() ELSE status_updated_at END,
                cohort_id = COALESCE($6::integer, cohort_id)
          WHERE id = $1 AND cohort_id = $7
          RETURNING id, index_number, full_name, cohort_id, status, status_note, status_updated_at`,
        [studentId, nextStatus, hasStatusNote, statusNote ?? null, hasStatus || hasStatusNote, nextCohortId, id],
      );
      return updateResult.rows[0];
    });
    return Response.json({ student: updatedStudent });
  } catch (error) {
    if (["COHORT_READ_ONLY", "STUDENT_NOT_FOUND", "STUDENT_ALREADY_GRADUATED", "STUDENT_NOT_CLEARED", "INVALID_TARGET_COHORT"].includes(error?.code)) {
      const statusCode = error.code === "STUDENT_NOT_FOUND" ? 404 : error.code === "COHORT_READ_ONLY" ? 409 : 400;
      return Response.json({ error: error.message }, { status: statusCode });
    }
    throw error;
  }
}

function parsePastedRows(text) {
  const students = new Map();
  const invalidLines = [];
  for (const [index, rawLine] of String(text ?? "").split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line) continue;
    const splitAt = line.search(/[,\t]/);
    if (splitAt < 0) {
      invalidLines.push(index + 1);
      continue;
    }
    const indexNumber = line.slice(0, splitAt).trim().replace(/\s+/g, "").toUpperCase();
    const fullName = line.slice(splitAt + 1).trim();
    if (!INDEX_NUMBER_RE.test(indexNumber) || indexNumber.length > 32 || !fullName || fullName.length > 120) {
      invalidLines.push(index + 1);
      continue;
    }
    students.set(indexNumber, fullName);
  }
  return { students: [...students.entries()], invalidLines };
}

export async function POST(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "Unauthorized." }, { status: 403 });
  const cohort = await query("SELECT 1 FROM cohorts WHERE id = $1 AND is_active = TRUE", [id]);
  if (!cohort.rowCount) return Response.json({ error: "Archived cohorts are read-only." }, { status: 409 });

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  let students;
  if (body?.mode === "generate") {
    const programCode = String(body.programCode ?? "").trim().toUpperCase();
    const startNumber = Number(body.startNumber);
    const endNumber = Number(body.endNumber);
    const padLength = Number(body.padLength);
    const entryYear = String(body.entryYear ?? "").trim();
    if (
      !/^[A-Z0-9]{2,12}$/.test(programCode) ||
      !Number.isInteger(startNumber) || startNumber < 0 ||
      !Number.isInteger(endNumber) || endNumber < startNumber ||
      endNumber - startNumber > 4999 ||
      !Number.isInteger(padLength) || padLength < 1 || padLength > 10 ||
      !/^\d{2,4}$/.test(entryYear)
    ) {
      return Response.json({ error: "Enter a valid code, number range, pad length, and entry year (maximum 5,000 students)." }, { status: 400 });
    }
    students = Array.from({ length: endNumber - startNumber + 1 }, (_, offset) => {
      const number = String(startNumber + offset).padStart(padLength, "0");
      const indexNumber = `${programCode}/${number}/${entryYear}`;
      return [indexNumber, indexNumber];
    });
  } else if (body?.mode === "paste") {
    if (typeof body.text !== "string" || body.text.length > 500000) {
      return Response.json({ error: "The pasted roster must be 500,000 characters or fewer." }, { status: 413 });
    }
    const parsed = parsePastedRows(body.text);
    if (!parsed.students.length || parsed.students.length > 5000) {
      return Response.json({ error: "Paste between 1 and 5,000 valid student rows." }, { status: 400 });
    }
    if (parsed.invalidLines.length) {
      return Response.json({
        error: `Invalid roster rows on line${parsed.invalidLines.length === 1 ? "" : "s"} ${parsed.invalidLines.join(", ")}.`,
      }, { status: 400 });
    }
    students = parsed.students;
  } else if (body?.mode === "manual") {
    const indexNumber = String(body.indexNumber ?? "").trim().replace(/\s+/g, "").toUpperCase();
    const fullName = String(body.fullName ?? "").trim();
    if (!INDEX_NUMBER_RE.test(indexNumber) || indexNumber.length > 32 || !fullName || fullName.length > 120) {
      return Response.json({ error: "Enter a valid index number and full name." }, { status: 400 });
    }
    students = [[indexNumber, fullName]];
  } else {
    return Response.json({ error: "Choose a supported roster operation." }, { status: 400 });
  }

  try {
    const result = await withTransaction(async (client) => {
      const conflicts = body.mode === "generate" ? { rowCount: 0, rows: [] } : await client.query(
        `SELECT index_number FROM students
          WHERE index_number = ANY($1::text[])
            AND cohort_id IS NOT NULL AND cohort_id <> $2`,
        [students.map(([indexNumber]) => indexNumber), id],
      );
      if (conflicts.rowCount) {
        const conflict = new Error("Some index numbers already belong to another cohort.");
        conflict.code = "ROSTER_COHORT_CONFLICT";
        conflict.indexNumbers = conflicts.rows.map((row) => row.index_number);
        throw conflict;
      }

      const indexNumbers = students.map(([indexNumber]) => indexNumber);
      const fullNames = students.map(([, fullName]) => fullName);
      const inserted = body.mode === "generate"
        ? await client.query(
          `INSERT INTO students (index_number, full_name, cohort_id)
           SELECT item, item, $2 FROM unnest($1::text[]) AS item
           ON CONFLICT (index_number) DO NOTHING
           RETURNING index_number`,
          [indexNumbers, id],
        )
        : await client.query(
          `INSERT INTO students (index_number, full_name, cohort_id)
           SELECT item.index_number, item.full_name, $3
             FROM unnest($1::text[], $2::text[]) AS item(index_number, full_name)
           ON CONFLICT (index_number) DO UPDATE
             SET full_name = EXCLUDED.full_name, cohort_id = EXCLUDED.cohort_id
           WHERE students.cohort_id IS NULL OR students.cohort_id = EXCLUDED.cohort_id
           RETURNING index_number`,
          [indexNumbers, fullNames, id],
        );
      const conflictsAfterWrite = body.mode === "generate"
        ? { rowCount: 0, rows: [] }
        : await client.query(
        `SELECT index_number FROM students
          WHERE index_number = ANY($1::text[])
            AND cohort_id IS NOT NULL AND cohort_id <> $2`,
        [indexNumbers, id],
      );
      if (conflictsAfterWrite.rowCount) {
        const conflict = new Error("Some index numbers already belong to another cohort.");
        conflict.code = "ROSTER_COHORT_CONFLICT";
        conflict.indexNumbers = conflictsAfterWrite.rows.map((row) => row.index_number);
        throw conflict;
      }
      return { changed: inserted.rowCount };
    });

    return Response.json({
      success: true,
      processed: students.length,
      changed: result.changed,
      skipped: students.length - result.changed,
    });
  } catch (error) {
    if (error?.code === "ROSTER_COHORT_CONFLICT") {
      const conflictList = error.indexNumbers.join(", ");
      return Response.json({
        error: `Index number${error.indexNumbers.length === 1 ? "" : "s"} ${conflictList} already belong${error.indexNumbers.length === 1 ? "s" : ""} to another cohort. Index numbers are unique across the department.`,
        conflicts: error.indexNumbers,
      }, { status: 409 });
    }
    console.error("[cohort-roster] Import failed:", error);
    return Response.json({ error: "The roster could not be saved. Please try again." }, { status: 500 });
  }
}
