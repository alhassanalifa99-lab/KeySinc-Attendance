import { authorizeAssessmentAdmin } from "@/lib/assessments";
import { CA_DENOMINATOR_MODES } from "@/lib/caCalculations.mjs";
import { getCaSnapshot, getCourseCaSummary } from "@/lib/continuousAssessment";
import { buildCaSummaryPdf } from "@/lib/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REPORTS = new Set(["students", "lecturers", "both"]);

function isValidDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[\s=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function csvRow(type, student, summary) {
  return [
    type,
    student?.indexNumber,
    student?.fullName,
    summary.course.lecturerEmail || "Unassigned lecturer",
    student?.weeksAttended,
    student?.scheduledWeeks,
    student?.lecturerAbsentWeeks ?? summary.lecturerAbsentWeeks,
    student?.effectiveWeeks,
    student?.caScore5,
    student?.attendanceCaScore,
    student?.manualCaContribution,
    student?.totalCaContribution,
    summary.lecturer.sessionsTotal,
    summary.lecturer.presentCount,
    summary.lecturer.lateCount,
    summary.lecturer.absentCount,
    summary.lecturer.pendingCount,
    summary.lecturer.reliabilityRate,
  ].map(csvCell).join(",");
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
    const format = url.searchParams.get("format") ?? "csv";
    const report = url.searchParams.get("report") ?? "both";
    const schoolId = url.searchParams.get("schoolId");
    if (!["csv", "pdf"].includes(format) || !REPORTS.has(report)) {
      return Response.json({ error: "Choose a valid CA export format and report." }, { status: 400 });
    }
    if (schoolId && !/^\d+$/.test(schoolId)) {
      return Response.json({ error: "Select a valid school." }, { status: 400 });
    }

    let summary;
    if (snapshotId) {
      if (!/^\d+$/.test(snapshotId)) {
        return Response.json({ error: "Select a valid CA snapshot." }, { status: 400 });
      }
      summary = await getCaSnapshot({ cohortId: id, snapshotId });
      if (!summary) return Response.json({ error: "CA snapshot not found in this cohort." }, { status: 404 });
    } else {
      if (!/^\d+$/.test(courseId ?? "") || Number(courseId) < 1) {
        return Response.json({ error: "Select a valid course." }, { status: 400 });
      }
      if ((startDate || endDate) && (
        !isValidDate(startDate) || !isValidDate(endDate) || startDate > endDate
      )) {
        return Response.json({ error: "Select both valid dates for the CA date range." }, { status: 400 });
      }
      if (denominatorMode && !CA_DENOMINATOR_MODES.includes(denominatorMode)) {
        return Response.json({ error: "Select a valid denominator mode." }, { status: 400 });
      }
      summary = await getCourseCaSummary({
        cohortId: id,
        courseId,
        startDate,
        endDate,
        denominatorMode,
      });
      if (!summary) return Response.json({ error: "Course not found in this cohort." }, { status: 404 });
    }
    if (schoolId && Number(schoolId) !== Number(summary.course.schoolId)) {
      return Response.json({ error: "You cannot export CA data outside this school." }, { status: 403 });
    }

    const fileStem = `${summary.course.courseCode}-${summary.dateRange.startDate ?? "all"}-${summary.dateRange.endDate ?? "dates"}`
      .replace(/[^A-Za-z0-9._-]/g, "-");
    if (format === "pdf") {
      const pdf = await buildCaSummaryPdf({ summary, report });
      return new Response(pdf, {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${fileStem}-ca.pdf"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const studentColumns = [
      "index_number",
      "ca_score_5",
      "attendance_ca_score",
      "manual_ca_contribution",
      "total_ca_contribution",
    ];
    const columns = report === "students"
      ? studentColumns
      : [
        "record_type", "index_number", "full_name", "lecturer_email",
        "weeks_attended", "scheduled_weeks", "lecturer_absent_weeks",
        "effective_weeks", "ca_score_5", "attendance_ca_score",
        "manual_ca_contribution", "total_ca_contribution", "sessions_total",
        "present_count", "late_count", "absent_count", "pending_count",
        "reliability_rate",
      ];
    const rows = [columns.map(csvCell).join(",")];
    if (report === "students") {
      rows.push(...summary.students.map((student) => [
        student.indexNumber,
        student.caScore5,
        student.attendanceCaScore,
        student.manualCaContribution,
        student.totalCaContribution,
      ].map(csvCell).join(",")));
    } else {
      if (report !== "lecturers") {
        rows.push(...summary.students.map((student) => csvRow("student", student, summary)));
      }
      rows.push(csvRow("lecturer", null, summary));
    }
    return new Response(rows.join("\r\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileStem}-ca.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[continuous-assessment] Export failed:", error);
    return Response.json(
      { error: error?.message || "Failed to export CA report." },
      { status: 500 },
    );
  }
}
