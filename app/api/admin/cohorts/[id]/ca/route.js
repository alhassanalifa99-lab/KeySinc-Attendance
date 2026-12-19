import { authorizeAssessmentAdmin } from "@/lib/assessments";
import { CA_DENOMINATOR_MODES } from "@/lib/caCalculations.mjs";
import { getCaSnapshot, getCourseCaSummary } from "@/lib/continuousAssessment";
import { query, withTransaction } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validDateRange(startDate, endDate, required = false) {
  if (startDate == null && endDate == null) return !required;
  return isValidDate(startDate) && isValidDate(endDate) && startDate <= endDate;
}

function validSettings(body) {
  return Number.isInteger(body?.studyWeeks) &&
    body.studyWeeks >= 1 && body.studyWeeks <= 52 &&
    Number.isFinite(body?.attendanceCaWeight) &&
    body.attendanceCaWeight >= 0 && body.attendanceCaWeight <= 100 &&
    CA_DENOMINATOR_MODES.includes(body?.denominatorMode);
}

function validCourseId(value) {
  return /^\d+$/.test(String(value ?? "")) && Number(value) > 0;
}

export async function GET(request, { params }) {
  try {
    const { id } = await params;
    if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
    const access = await authorizeAssessmentAdmin(request, id);
    if (access.error) return access.error;

    const url = new URL(request.url);
    const snapshotId = url.searchParams.get("snapshotId");
    const courseId = url.searchParams.get("courseId");
    const startDate = url.searchParams.get("startDate");
    const endDate = url.searchParams.get("endDate");
    const denominatorMode = url.searchParams.get("denominatorMode");
    const schoolId = url.searchParams.get("schoolId");
    if (schoolId && !/^\d+$/.test(schoolId)) {
      return Response.json({ error: "Select a valid school." }, { status: 400 });
    }

    if (snapshotId) {
      if (!/^\d+$/.test(snapshotId)) {
        return Response.json({ error: "Select a valid CA snapshot." }, { status: 400 });
      }
      const snapshot = await getCaSnapshot({ cohortId: id, snapshotId });
      if (!snapshot) return Response.json({ error: "CA snapshot not found in this cohort." }, { status: 404 });
      if (schoolId && Number(schoolId) !== Number(snapshot.course.schoolId)) {
        return Response.json({ error: "You cannot view CA data outside this school." }, { status: 403 });
      }
      return Response.json(snapshot, { headers: { "Cache-Control": "no-store" } });
    }

    if (!validCourseId(courseId)) {
      return Response.json({ error: "Select a valid course." }, { status: 400 });
    }
    if (!validDateRange(startDate, endDate)) {
      return Response.json({ error: "Select both valid dates for the CA date range." }, { status: 400 });
    }
    if (denominatorMode && !CA_DENOMINATOR_MODES.includes(denominatorMode)) {
      return Response.json({ error: "Select a valid denominator mode." }, { status: 400 });
    }

    const summary = await getCourseCaSummary({
      cohortId: id,
      courseId: String(courseId),
      startDate,
      endDate,
      denominatorMode,
    });
    if (!summary) return Response.json({ error: "Course not found in this cohort." }, { status: 404 });
    if (schoolId && Number(schoolId) !== Number(summary.course.schoolId)) {
      return Response.json({ error: "You cannot view CA data outside this school." }, { status: 403 });
    }
    const snapshots = await query(
      `SELECT id::text AS id, start_date, end_date, finalized_at, ca_denominator_mode
         FROM ca_snapshots
        WHERE course_id = $1 AND cohort_id = $2
        ORDER BY finalized_at DESC
        LIMIT 12`,
      [courseId, id],
    );
    return Response.json({ ...summary, snapshots: snapshots.rows }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[continuous-assessment] GET failed:", error);
    return Response.json(
      { error: error?.message || "Failed to load CA summary." },
      { status: 500 },
    );
  }
}

export async function POST(request, { params }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return Response.json({ error: "Invalid cohort." }, { status: 400 });
  const access = await authorizeAssessmentAdmin(request, id);
  if (access.error) return access.error;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  if (!validCourseId(body?.courseId)) {
    return Response.json({ error: "Select a valid course." }, { status: 400 });
  }

  if (body?.action === "settings") {
    try {
      if (body.scope !== "course" && body.scope !== "school") {
        return Response.json({ error: "Choose course or school settings." }, { status: 400 });
      }
      if (body.scope === "course" && body.inheritSchoolSettings !== true && !validSettings(body)) {
        return Response.json({ error: "Enter valid CA settings." }, { status: 400 });
      }

      const course = await getCourseCaSummary({
        cohortId: id,
        courseId: String(body.courseId),
      });
      if (!course) return Response.json({ error: "Course not found in this cohort." }, { status: 404 });

      if (body.scope === "school") {
        if (!["super_admin", "faculty_admin"].includes(access.auth.role)) {
          return Response.json({ error: "Only faculty administrators can change school CA defaults." }, { status: 403 });
        }
        if (!course.course.schoolId) {
          return Response.json({ error: "This course is not assigned to a school." }, { status: 409 });
        }
        if (!validSettings(body)) return Response.json({ error: "Enter valid CA settings." }, { status: 400 });
        const { rows } = await query(
          `UPDATE faculties
              SET study_weeks = $2, attendance_ca_weight = $3, ca_denominator_mode = $4
            WHERE id = $1
            RETURNING study_weeks, attendance_ca_weight, ca_denominator_mode`,
          [course.course.schoolId, body.studyWeeks, body.attendanceCaWeight, body.denominatorMode],
        );
        if (!rows.length) return Response.json({ error: "School not found." }, { status: 404 });
        return Response.json({ scope: "school", settings: rows[0] });
      }

      if (body.inheritSchoolSettings === true) {
        await query(
          `UPDATE courses
              SET study_weeks = NULL, attendance_ca_weight = NULL, ca_denominator_mode = NULL
            WHERE id = $1 AND cohort_id = $2`,
          [body.courseId, id],
        );
        return Response.json({ scope: "course", inherited: true });
      }
      const { rows } = await query(
        `UPDATE courses
            SET study_weeks = $3, attendance_ca_weight = $4, ca_denominator_mode = $5
          WHERE id = $1 AND cohort_id = $2
          RETURNING study_weeks, attendance_ca_weight, ca_denominator_mode`,
        [body.courseId, id, body.studyWeeks, body.attendanceCaWeight, body.denominatorMode],
      );
      if (!rows.length) return Response.json({ error: "Course not found in this cohort." }, { status: 404 });
      return Response.json({ scope: "course", settings: rows[0] });
    } catch (error) {
      console.error("[continuous-assessment] Settings update failed:", error);
      return Response.json(
        { error: error?.message || "Failed to update CA settings." },
        { status: 500 },
      );
    }
  }

  if (body?.action !== "finalize_snapshot") {
    return Response.json({ error: "Choose settings or finalize_snapshot." }, { status: 400 });
  }
  if (!validDateRange(body.startDate, body.endDate, true)) {
    return Response.json({ error: "Select a valid start and end date before finalizing CA." }, { status: 400 });
  }
  if (body.denominatorMode && !CA_DENOMINATOR_MODES.includes(body.denominatorMode)) {
    return Response.json({ error: "Select a valid denominator mode." }, { status: 400 });
  }

  try {
    const result = await withTransaction(async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      const summary = await getCourseCaSummary({
        cohortId: id,
        courseId: String(body.courseId),
        startDate: body.startDate,
        endDate: body.endDate,
        denominatorMode: body.denominatorMode ?? null,
        executor: (text, values) => client.query(text, values),
      });
      if (!summary) {
        const error = new Error("Course not found in this cohort.");
        error.code = "CA_COURSE_NOT_FOUND";
        throw error;
      }
      if (!summary.course.schoolId) {
        const error = new Error("This course is not assigned to a school.");
        error.code = "CA_SCHOOL_MISSING";
        throw error;
      }

      const inserted = await client.query(
        `INSERT INTO ca_snapshots (
           school_id, cohort_id, course_id, course_code, course_name,
           lecturer_email, cohort_name, start_date, end_date, study_weeks,
           attendance_ca_weight, ca_denominator_mode, lecturer_absent_weeks,
           lecturer_summary, finalized_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15)
         ON CONFLICT (course_id, cohort_id, start_date, end_date) DO NOTHING
         RETURNING id, finalized_at`,
        [
          summary.course.schoolId,
          id,
          summary.course.id,
          summary.course.courseCode,
          summary.course.courseName,
          summary.course.lecturerEmail,
          summary.course.cohortName,
          body.startDate,
          body.endDate,
          summary.settings.studyWeeks,
          summary.settings.attendanceCaWeight,
          summary.settings.denominatorMode,
          summary.lecturerAbsentWeeks,
          JSON.stringify(summary.lecturer),
          `admin:${access.auth.role}`,
        ],
      );
      if (!inserted.rowCount) return { exists: true };

      const snapshotId = inserted.rows[0].id;
      await client.query(
        `INSERT INTO ca_snapshot_students (
           snapshot_id, student_id, index_number, full_name, weeks_attended,
           scheduled_weeks, lecturer_absent_weeks, effective_weeks,
           attendance_ca_score, ca_score_5, manual_ca_contribution, total_ca_contribution
         )
         SELECT $1, row.student_id, row.index_number, row.full_name,
                row.weeks_attended, row.scheduled_weeks, row.lecturer_absent_weeks,
                row.effective_weeks, row.attendance_ca_score, row.ca_score_5,
                row.manual_ca_contribution, row.total_ca_contribution
           FROM jsonb_to_recordset($2::jsonb) AS row(
             student_id bigint, index_number text, full_name text,
             weeks_attended integer, scheduled_weeks integer,
             lecturer_absent_weeks integer, effective_weeks integer,
             attendance_ca_score numeric, ca_score_5 numeric,
             manual_ca_contribution numeric, total_ca_contribution numeric
           )`,
        [
          snapshotId,
          JSON.stringify(summary.students.map((student) => ({
            student_id: student.studentId,
            index_number: student.indexNumber,
            full_name: student.fullName,
            weeks_attended: student.weeksAttended,
            scheduled_weeks: student.scheduledWeeks,
            lecturer_absent_weeks: student.lecturerAbsentWeeks,
            effective_weeks: student.effectiveWeeks,
            attendance_ca_score: student.attendanceCaScore,
            ca_score_5: student.caScore5,
            manual_ca_contribution: student.manualCaContribution,
            total_ca_contribution: student.totalCaContribution,
          }))),
        ],
      );
      return {
        exists: false,
        snapshotId: String(snapshotId),
        finalizedAt: inserted.rows[0].finalized_at,
        summary,
      };
    });

    if (result.exists) {
      return Response.json(
        { error: "A CA snapshot already exists for this course and date range.", locked: true },
        { status: 409 },
      );
    }
    return Response.json(
      { snapshotId: result.snapshotId, finalizedAt: result.finalizedAt, summary: result.summary },
      { status: 201 },
    );
  } catch (error) {
    if (error?.code === "CA_COURSE_NOT_FOUND" || error?.code === "CA_SCHOOL_MISSING") {
      return Response.json({ error: error.message }, { status: 404 });
    }
    if (error?.code === "40001") {
      return Response.json({ error: "A CA snapshot was finalized concurrently. Reload the preview." }, { status: 409 });
    }
    console.error("[continuous-assessment] Snapshot finalization failed:", error);
    return Response.json({ error: "The CA snapshot could not be finalized." }, { status: 500 });
  }
}