import { authorizeCohort } from "../../../../../../lib/cohortAuth";
import { query, withTransaction } from "../../../../../../lib/db";

export const runtime = "nodejs";
const INDEX_NUMBER_RE = /^[A-Z0-9-]+\/[A-Z0-9-]+\/\d{2,4}$/;

export async function GET(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "Unauthorized." }, { status: 403 });

  const search = new URL(request.url).searchParams.get("q")?.trim().slice(0, 100) ?? "";
  const pattern = search ? `%${search}%` : "%";
  const [list, count] = await Promise.all([
    query(
      `SELECT index_number, full_name
         FROM students
        WHERE cohort_id = $1 AND (index_number ILIKE $2 OR full_name ILIKE $2)
        ORDER BY index_number
        LIMIT 100`,
      [id, pattern],
    ),
    query(
      `SELECT COUNT(*)::int AS total
         FROM students
        WHERE cohort_id = $1 AND (index_number ILIKE $2 OR full_name ILIKE $2)`,
      [id, pattern],
    ),
  ]);
  return Response.json({
    students: list.rows,
    total: count.rows[0].total,
    returned: list.rowCount,
  });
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
