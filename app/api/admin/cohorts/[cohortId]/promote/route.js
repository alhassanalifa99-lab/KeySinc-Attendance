import { authorizeCohort } from "../../../../../../lib/cohortAuth";
import { withTransaction } from "../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROMOTION_ROLES = new Set(["super_admin", "faculty_admin", "department_admin"]);

function promotionError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function parseStatusUpdates(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 5000) return null;

  const seen = new Set();
  const updates = [];
  for (const item of value) {
    const studentId = Number(item?.studentId);
    const status = item?.status;
    const statusNote = item?.statusNote === undefined ? null : item.statusNote;
    if (
      !Number.isSafeInteger(studentId) || studentId < 1 || seen.has(studentId) ||
      !["withheld", "deferred", "dropped"].includes(status) ||
      (statusNote !== null && (typeof statusNote !== "string" || statusNote.trim().length > 500))
    ) {
      return null;
    }
    seen.add(studentId);
    updates.push({ studentId, status, statusNote: statusNote?.trim() || null });
  }
  return updates;
}

export async function POST(request, { params }) {
  const { cohortId } = await params;
  if (!/^\d+$/.test(cohortId)) return Response.json({ error: "Invalid cohort." }, { status: 400 });

  const access = await authorizeCohort(request, cohortId);
  if (!access.authorized) return Response.json({ error: "You cannot manage this cohort." }, { status: 403 });
  if (!PROMOTION_ROLES.has(access.session.role)) {
    return Response.json({ error: "Only Admin, Faculty / Dean, or Department / HOD can promote a class." }, { status: 403 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const statusUpdates = parseStatusUpdates(body?.statusUpdates);
  if (!statusUpdates) {
    return Response.json({ error: "Promotion status updates are invalid." }, { status: 400 });
  }
  const createNextCohort = body?.createNextCohort === true;
  const hasTarget = body?.targetCohortId !== undefined && body.targetCohortId !== null && body.targetCohortId !== "";
  const targetCohortId = hasTarget ? Number(body.targetCohortId) : null;
  if (
    (hasTarget && (!Number.isSafeInteger(targetCohortId) || targetCohortId < 1)) ||
    (hasTarget && createNextCohort)
  ) {
    return Response.json({ error: "Choose an existing target cohort or create the next cohort, not both." }, { status: 400 });
  }

  try {
    const result = await withTransaction(async (client) => {
      const sourceResult = await client.query(
        `SELECT id, department_id, name, program_code, level, stream, entry_year, is_active
           FROM cohorts WHERE id = $1 FOR UPDATE`,
        [cohortId],
      );
      if (!sourceResult.rowCount || !sourceResult.rows[0].is_active) {
        throw promotionError("COHORT_NOT_ACTIVE", "This cohort is archived and cannot be promoted.");
      }
      const source = sourceResult.rows[0];
      const sourceLevel = Number(source.level);
      if (sourceLevel === 400 && (hasTarget || createNextCohort)) {
        throw promotionError("FINAL_LEVEL_TARGET", "Level 400 cohorts graduate students instead of moving to another level.");
      }

      if (statusUpdates.length) {
        const statusResult = await client.query(
          `UPDATE students s
              SET status = staged.status,
                  status_note = staged.status_note,
                  status_updated_at = now()
             FROM unnest($2::bigint[], $3::text[], $4::text[])
                  AS staged(student_id, status, status_note)
            WHERE s.id = staged.student_id
              AND s.cohort_id = $1
              AND s.status = 'active'
            RETURNING s.id`,
          [
            cohortId,
            statusUpdates.map((item) => item.studentId),
            statusUpdates.map((item) => item.status),
            statusUpdates.map((item) => item.statusNote),
          ],
        );
        if (statusResult.rowCount !== statusUpdates.length) {
          throw promotionError("ROSTER_CHANGED", "The roster changed while preparing promotion. Refresh and try again.");
        }
      }

      if (sourceLevel === 400) {
        const graduated = await client.query(
          `UPDATE students
              SET status = 'graduated',
                  status_note = COALESCE(NULLIF(BTRIM(status_note), ''), 'Graduated through class promotion'),
                  status_updated_at = now()
            WHERE cohort_id = $1 AND status = 'active'
            RETURNING id`,
          [cohortId],
        );
        await client.query("UPDATE cohorts SET is_active = FALSE WHERE id = $1", [cohortId]);
        return { graduated: graduated.rowCount, targetCohort: null, archived: true };
      }

      if (![100, 200, 300].includes(sourceLevel)) {
        throw promotionError("INVALID_LEVEL", "Only Level 100 through Level 400 cohorts can be promoted.");
      }
      if (!hasTarget && !createNextCohort) {
        throw promotionError("TARGET_REQUIRED", "Choose the next level cohort or create it automatically.");
      }

      const nextLevel = sourceLevel + 100;
      let target;
      if (hasTarget) {
        const targetResult = await client.query(
          `SELECT id, department_id, name, program_code, level, stream, entry_year, is_active
             FROM cohorts
            WHERE id = $1 AND department_id = $2 AND program_code = $3
              AND level = $4 AND stream = $5 AND entry_year = $6
            FOR UPDATE`,
          [targetCohortId, source.department_id, source.program_code, nextLevel, source.stream, source.entry_year],
        );
        if (!targetResult.rowCount) {
          throw promotionError("INVALID_TARGET", "Choose the next level with the same program, stream, and entry year in this department.");
        }
        target = targetResult.rows[0];
      } else {
        const targetName = source.name.replace(/\blevel\s+\d+\b/i, `Level ${nextLevel}`);
        const fallbackName = `${source.program_code} Level ${nextLevel}${source.stream === "Regular" ? "" : ` (${source.stream})`}`;
        await client.query(
          `INSERT INTO cohorts (department_id, name, program_code, level, stream, entry_year)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (department_id, program_code, level, stream, entry_year) DO NOTHING`,
          [source.department_id, targetName === source.name ? fallbackName : targetName, source.program_code, nextLevel, source.stream, source.entry_year],
        );
        const targetResult = await client.query(
          `SELECT id, department_id, name, program_code, level, stream, entry_year, is_active
             FROM cohorts
            WHERE department_id = $1 AND program_code = $2 AND level = $3
              AND stream = $4 AND entry_year = $5
            FOR UPDATE`,
          [source.department_id, source.program_code, nextLevel, source.stream, source.entry_year],
        );
        if (!targetResult.rowCount) {
          throw promotionError("TARGET_CREATE_FAILED", "The next level cohort could not be created.");
        }
        target = targetResult.rows[0];
      }

      if (!target.is_active) {
        throw promotionError("TARGET_ARCHIVED", "The matching next level cohort is archived. Reactivate it before promoting students.");
      }

      const promoted = await client.query(
        `UPDATE students
            SET cohort_id = $2
          WHERE cohort_id = $1 AND status = 'active'
          RETURNING id`,
        [cohortId, target.id],
      );
      if (!promoted.rowCount) {
        throw promotionError("NO_ACTIVE_STUDENTS", "There are no active students left to promote.");
      }
      return {
        promoted: promoted.rowCount,
        targetCohort: { id: target.id, name: target.name, level: target.level },
        archived: false,
      };
    });

    return Response.json({
      success: true,
      ...result,
      message: result.archived
        ? `${result.graduated} active students graduated. The cohort has been archived.`
        : `${result.promoted} active students promoted to ${result.targetCohort.name}.`,
    });
  } catch (error) {
    const errors = {
      COHORT_NOT_ACTIVE: [409, error?.message],
      ROSTER_CHANGED: [409, error?.message],
      INVALID_LEVEL: [400, error?.message],
      TARGET_REQUIRED: [400, error?.message],
      INVALID_TARGET: [400, error?.message],
      FINAL_LEVEL_TARGET: [400, error?.message],
      TARGET_CREATE_FAILED: [500, error?.message],
      TARGET_ARCHIVED: [409, error?.message],
      NO_ACTIVE_STUDENTS: [409, error?.message],
    };
    const mapped = errors[error?.code];
    if (mapped) return Response.json({ error: mapped[1] }, { status: mapped[0] });
    throw error;
  }
}
