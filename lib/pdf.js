import { randomBytes } from "node:crypto";
import PDFDocument from "pdfkit";

const TIME_ZONE = "Africa/Accra";
const PAGE_MARGIN = 42;
const FOOTER_HEIGHT = 34;
const TABLE_COLUMNS = [
  { key: "number", label: "#", width: 34, align: "right" },
  { key: "indexNumber", label: "Index number", width: 142 },
  { key: "fullName", label: "Full name", width: 218 },
  { key: "signedAt", label: "Sign-in time", width: 117 },
];

function formatDateTime(value) {
  return new Intl.DateTimeFormat("en-GH", {
    timeZone: TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function scheduledTime(value) {
  return value ? String(value).slice(0, 5) : "";
}

function drawCellText(doc, text, x, y, width, height, options = {}) {
  doc.fillColor(options.color ?? "#172b27");
  doc.text(String(text ?? ""), x + 7, y + 6, {
    width: width - 14,
    height: height - 12,
    ellipsis: true,
    align: options.align ?? "left",
    valign: "center",
  });
}

function drawBrandBadge(doc, x, y, width) {
  doc.save().roundedRect(x, y, width, 64, 10).fillAndStroke("#f1f5f2", "#dce5df").restore();

  const iconX = x + 12;
  const iconY = y + 10;
  doc.save().roundedRect(iconX, iconY, 44, 44, 9).fill("#064e3b").restore();
  doc.save()
    .lineWidth(1)
    .strokeColor("#10b981")
    .roundedRect(iconX + 1, iconY + 1, 42, 42, 8)
    .stroke()
    .restore();
  doc.save()
    .lineWidth(3.2)
    .lineCap("round")
    .strokeColor("#ffffff")
    .moveTo(iconX + 13, iconY + 11)
    .lineTo(iconX + 13, iconY + 33)
    .stroke()
    .moveTo(iconX + 29, iconY + 11)
    .lineTo(iconX + 18, iconY + 22)
    .lineTo(iconX + 25, iconY + 29)
    .lineTo(iconX + 34, iconY + 19)
    .stroke()
    .restore();
  doc.circle(iconX + 13, iconY + 11, 1.8).fill("#34d399");

  const textX = iconX + 58;
  doc.font("Helvetica-Bold").fontSize(13).fillColor("#0f172a")
    .text("KeySinc Attendance", textX, y + 13, { lineBreak: false });
  doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#065f46")
    .text("BY KEYSINC SOLUTIONS", textX, y + 35, { characterSpacing: 1.1, lineBreak: false });
}

export async function buildAttendancePdf({ course, session, rows }) {
  const document = new PDFDocument({
    size: "A4",
    margins: { top: PAGE_MARGIN, right: PAGE_MARGIN, bottom: PAGE_MARGIN, left: PAGE_MARGIN },
    bufferPages: true,
    ownerPassword: randomBytes(32).toString("hex"),
    userPassword: "",
    permissions: {
      modifying: false,
      annotating: false,
      copying: true,
      printing: "highResolution",
    },
  });

  const code = course.course_code ?? course.courseCode;
  const name = course.course_name ?? course.courseName;
  const sessionStart = session.created_at ?? session.createdAt;
  const sessionEnd = session.closed_at ?? session.closedAt;
  const safeRows = Array.isArray(rows) ? rows : [];
  const contentWidth = document.page.width - PAGE_MARGIN * 2;
  let y = PAGE_MARGIN;

  const drawTableHeader = () => {
    const height = 28;
    let x = PAGE_MARGIN;
    document.font("Helvetica-Bold").fontSize(9).fillColor("#ffffff");
    for (const column of TABLE_COLUMNS) {
      document.rect(x, y, column.width, height).fill("#245c4b");
      drawCellText(document, column.label, x, y, column.width, height, {
        align: column.align,
        color: "#ffffff",
      });
      x += column.width;
    }
    y += height;
  };

  const content = new Promise((resolve, reject) => {
    const chunks = [];
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);

    try {
      drawBrandBadge(document, PAGE_MARGIN, y, contentWidth);
      y += 78;

      document.font("Helvetica-Bold").fontSize(19).fillColor("#172b27");
      document.text("Attendance report", PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 13;

      document.font("Helvetica-Bold").fontSize(11).fillColor("#245c4b");
      document.text(`${code}  |  ${name}`, PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 6;

      document.font("Helvetica").fontSize(9).fillColor("#41574e");
      document.text(`Venue: ${course.venue ?? "Not specified"}`, PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 3;
      if (course.cohort_name) {
        document.text(`Cohort: ${course.cohort_name}`, PAGE_MARGIN, y, { width: contentWidth });
        y = document.y + 3;
      }
      document.text(`Date: ${formatDateTime(sessionStart)}`, PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 3;

      const startTime = scheduledTime(course.start_time ?? course.startTime);
      const endTime = scheduledTime(course.end_time ?? course.endTime);
      if (startTime && endTime) {
        document.text(`Scheduled time: ${startTime} - ${endTime} (Africa/Accra)`, PAGE_MARGIN, y, {
          width: contentWidth,
        });
        y = document.y + 3;
      }
      if (sessionEnd) {
        document.text(`Closed: ${formatDateTime(sessionEnd)}`, PAGE_MARGIN, y, { width: contentWidth });
        y = document.y + 3;
      }
      document.font("Helvetica-Bold").text(`Total attendance: ${safeRows.length}`, PAGE_MARGIN, y, {
        width: contentWidth,
      });
      y = document.y + 16;

      drawTableHeader();
      document.font("Helvetica").fontSize(8.5).fillColor("#172b27");

      safeRows.forEach((row, index) => {
        const values = {
          number: index + 1,
          indexNumber: row.index_number ?? row.indexNumber,
          fullName: row.full_name ?? row.fullName,
          signedAt: formatDateTime(row.signed_at ?? row.signedAt),
        };
        const heights = TABLE_COLUMNS.map((column) =>
          document.heightOfString(String(values[column.key] ?? ""), {
            width: column.width - 14,
            font: "Helvetica",
            fontSize: 8.5,
          }),
        );
        const rowHeight = Math.max(25, ...heights.map((height) => height + 12));
        const bottomLimit = document.page.height - PAGE_MARGIN - FOOTER_HEIGHT;

        if (y + rowHeight > bottomLimit) {
          document.addPage();
          y = PAGE_MARGIN;
          drawTableHeader();
          document.font("Helvetica").fontSize(8.5).fillColor("#172b27");
        }

        let x = PAGE_MARGIN;
        TABLE_COLUMNS.forEach((column) => {
          const background = index % 2 === 0 ? "#f1f5f2" : "#ffffff";
          document.rect(x, y, column.width, rowHeight).fillAndStroke(background, "#dce5df");
          drawCellText(document, values[column.key], x, y, column.width, rowHeight, {
            align: column.align,
            color: "#172b27",
          });
          x += column.width;
        });
        y += rowHeight;
      });

      const pageRange = document.bufferedPageRange();
      for (let pageIndex = pageRange.start; pageIndex < pageRange.start + pageRange.count; pageIndex += 1) {
        document.switchToPage(pageIndex);
        document
          .font("Helvetica")
          .fontSize(7)
          .fillColor("#65756e")
          .text(
            `Generated automatically by KeySinc Attendance • Session ${session.id}`,
            PAGE_MARGIN,
            document.page.height - 27,
            { width: contentWidth, align: "center", lineBreak: false },
          );
      }

      document.end();
    } catch (error) {
      reject(error);
    }
  });

  return content;
}

export async function buildCaSummaryPdf({ summary, report = "both" }) {
  const studentsOnly = report === "students";
  const document = new PDFDocument({
    size: "A4",
    layout: studentsOnly ? "portrait" : "landscape",
    margins: { top: 32, right: 28, bottom: 32, left: 28 },
    bufferPages: true,
  });
  const pageWidth = document.page.width - 56;
  let y = 32;

  const content = new Promise((resolve, reject) => {
    const chunks = [];
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);

    try {
      document.font("Helvetica-Bold").fontSize(18).fillColor("#172b27")
        .text("Continuous Assessment Summary", 28, y, { width: pageWidth });
      y = document.y + 8;
      document.font("Helvetica-Bold").fontSize(10).fillColor("#245c4b")
        .text(`${summary.course.courseCode} · ${summary.course.courseName}`, 28, y, { width: pageWidth });
      y = document.y + 5;
      document.font("Helvetica").fontSize(9).fillColor("#41574e")
        .text(
          studentsOnly
            ? `Cohort: ${summary.course.cohortName}`
            : `Cohort: ${summary.course.cohortName}  |  Lecturer: ${summary.course.lecturerEmail || "Unassigned lecturer"}`,
          28,
          y,
          { width: pageWidth },
        );
      y = document.y + 4;
      const reportDetails = studentsOnly
        ? `Date range: ${summary.dateRange.startDate ?? "All"} to ${summary.dateRange.endDate ?? "dates"}`
        : `Date range: ${summary.dateRange.startDate ?? "All"} to ${summary.dateRange.endDate ?? "dates"}  |  Study weeks: ${summary.settings.studyWeeks}  |  Attendance weight: ${summary.settings.attendanceCaWeight}  |  Denominator: ${summary.settings.denominatorMode}`;
      document.text(reportDetails, 28, y, { width: pageWidth });
      y = document.y + 13;

      if (!studentsOnly) {
        document.font("Helvetica-Bold").fontSize(12).fillColor("#172b27")
          .text("Lecturer accountability (administrative metric)", 28, y, { width: pageWidth });
        y = document.y + 5;
        const lecturerDetails = [
          `Scheduled weeks: ${summary.lecturer.scheduledWeeks}`,
          `Total sessions: ${summary.lecturer.sessionsTotal}`,
          `Present: ${summary.lecturer.presentCount}`,
          `Late: ${summary.lecturer.lateCount}`,
          `Absent: ${summary.lecturer.absentCount}`,
          `Pending: ${summary.lecturer.pendingCount}`,
          `Reliability rate: ${summary.lecturer.reliabilityRate}%`,
        ].join("  |  ");
        document.font("Helvetica").fontSize(9).fillColor("#41574e")
          .text(lecturerDetails, 28, y, { width: pageWidth });
        y = document.y + 12;
      }

      if (report !== "lecturers") {
        document.font("Helvetica-Bold").fontSize(12).fillColor("#172b27")
          .text("Student attendance CA (source: attendance_auto)", 28, y, { width: pageWidth });
        y = document.y + 6;

        const columns = studentsOnly
          ? [
            { key: "indexNumber", label: "Index Number", width: 210 },
            { key: "attendanceCaScore", label: "Attendance CA Score", width: 300 },
          ]
          : [
            { key: "indexNumber", label: "Index number", width: 82 },
            { key: "fullName", label: "Student", width: 140 },
            { key: "weeksAttended", label: "weeks_attended", width: 70 },
            { key: "scheduledWeeks", label: "scheduled_weeks", width: 78 },
            { key: "lecturerAbsentWeeks", label: "lecturer_absent_weeks", width: 95 },
            { key: "effectiveWeeks", label: "effective_weeks", width: 78 },
            { key: "caScore5", label: "ca_score_5", width: 68 },
            { key: "attendanceCaScore", label: "attendance CA", width: 78 },
            { key: "manualCaContribution", label: "manual CA", width: 75 },
          ];
        const drawRow = (values, header = false, index = 0) => {
          const height = 26;
          let x = 28;
          columns.forEach((column) => {
            const fill = header ? "#245c4b" : index % 2 === 0 ? "#f1f5f2" : "#ffffff";
            document.rect(x, y, column.width, height).fillAndStroke(fill, "#dce5df");
            document.font(header ? "Helvetica-Bold" : "Helvetica").fontSize(header ? 7 : 8)
              .fillColor(header ? "#ffffff" : "#172b27")
              .text(String(values[column.key] ?? ""), x + 4, y + 7, {
                width: column.width - 8,
                height: height - 12,
                ellipsis: true,
                lineBreak: false,
              });
            x += column.width;
          });
          y += height;
        };
        drawRow(Object.fromEntries(columns.map((column) => [column.key, column.label])), true);
        summary.students.forEach((student, index) => {
          if (y + 26 > document.page.height - 32) {
            document.addPage();
            y = 32;
            drawRow(Object.fromEntries(columns.map((column) => [column.key, column.label])), true);
          }
          drawRow(student, false, index);
        });
        if (!summary.students.length) {
          document.font("Helvetica").fontSize(9).fillColor("#65756e")
            .text("No active students are enrolled in this cohort.", 28, y + 7, { width: pageWidth });
        }
      }

      const pageRange = document.bufferedPageRange();
      for (let pageIndex = pageRange.start; pageIndex < pageRange.start + pageRange.count; pageIndex += 1) {
        document.switchToPage(pageIndex);
        document.font("Helvetica").fontSize(7).fillColor("#65756e")
          .text("Administrative CA report · Attendance CA is not a student assessment score.", 28, document.page.height - 22, {
            width: pageWidth,
            align: "center",
            lineBreak: false,
          });
      }
      document.end();
    } catch (error) {
      reject(error);
    }
  });

  return content;
}

export async function buildQualityAssurancePdf({ faculty, courses, feedback, generatedAt = new Date() }) {
  const document = new PDFDocument({
    size: "A4",
    margins: { top: PAGE_MARGIN, right: PAGE_MARGIN, bottom: PAGE_MARGIN, left: PAGE_MARGIN },
    bufferPages: true,
  });
  const contentWidth = document.page.width - PAGE_MARGIN * 2;
  let y = PAGE_MARGIN;

  const ensureSpace = (height) => {
    if (y + height > document.page.height - PAGE_MARGIN - FOOTER_HEIGHT) {
      document.addPage();
      y = PAGE_MARGIN;
    }
  };

  const content = new Promise((resolve, reject) => {
    const chunks = [];
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);

    try {
      drawBrandBadge(document, PAGE_MARGIN, y, contentWidth);
      y += 78;
      document.font("Helvetica-Bold").fontSize(9).fillColor("#245c4b")
        .text("UNIVERSITY FOR DEVELOPMENT STUDIES", PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 5;
      document.font("Helvetica-Bold").fontSize(19).fillColor("#172b27")
        .text("Faculty / Dean Quality Assurance Executive Report", PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 7;
      document.font("Helvetica").fontSize(10).fillColor("#41574e")
        .text(`${faculty.name} (${faculty.code}) · ${faculty.campus}`, PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 4;
      document.font("Helvetica").fontSize(8).fillColor("#65756e")
        .text(`Generated ${formatDateTime(generatedAt)} · Aggregated and anonymized evaluation feedback`, PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 18;

      document.font("Helvetica-Bold").fontSize(13).fillColor("#172b27")
        .text("Course attendance and lecturer appraisal", PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 7;

      if (!courses.length) {
        document.font("Helvetica").fontSize(9).fillColor("#65756e")
          .text("No course sessions or lecturer evaluations are available for this faculty.", PAGE_MARGIN, y, { width: contentWidth });
        y = document.y + 10;
      }

      for (const course of courses) {
        const title = `${course.course_code} · ${course.course_name}`;
        const courseTitleHeight = document.font("Helvetica-Bold").fontSize(10).heightOfString(title, { width: contentWidth - 16 });
        const detailText = [
          `Department: ${course.department_name}  |  Cohort: ${course.cohort_name}`,
          `Sessions: ${course.session_count}  |  Attendance: ${course.attendance_rate}% (${course.attendance_count}/${course.possible_count})`,
          `Appraisal avg / 5 — Clarity ${course.clarity_average ?? "—"}  |  Punctuality ${course.punctuality_average ?? "—"}  |  Materials ${course.materials_average ?? "—"}  |  Engagement ${course.engagement_average ?? "—"}  |  Fairness ${course.fairness_average ?? "—"}  |  Overall ${course.overall_average ?? "—"}`,
        ].join("\n");
        const detailsHeight = document.font("Helvetica").fontSize(8.5).heightOfString(detailText, { width: contentWidth - 16, lineGap: 2 });
        const cardHeight = courseTitleHeight + detailsHeight + 20;
        ensureSpace(cardHeight + 7);
        document.save().roundedRect(PAGE_MARGIN, y, contentWidth, cardHeight, 5).fillAndStroke("#f8faf8", "#dce5df").restore();
        document.font("Helvetica-Bold").fontSize(10).fillColor("#064e3b")
          .text(title, PAGE_MARGIN + 8, y + 7, { width: contentWidth - 16 });
        document.font("Helvetica").fontSize(8.5).fillColor("#41574e")
          .text(detailText, PAGE_MARGIN + 8, y + 7 + courseTitleHeight + 3, { width: contentWidth - 16, lineGap: 2 });
        y += cardHeight + 7;
      }

      ensureSpace(34);
      document.font("Helvetica-Bold").fontSize(13).fillColor("#172b27")
        .text("Anonymized student feedback", PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 7;
      document.font("Helvetica").fontSize(8).fillColor("#65756e")
        .text("Comments below are presented without student identifiers or submission timestamps.", PAGE_MARGIN, y, { width: contentWidth });
      y = document.y + 8;

      if (!feedback.length) {
        document.font("Helvetica").fontSize(9).fillColor("#65756e")
          .text("No written feedback has been submitted.", PAGE_MARGIN, y, { width: contentWidth });
        y = document.y + 8;
      }
      for (const item of feedback) {
        const label = `${item.course_code} · ${item.course_name}`;
        const comment = String(item.comment ?? "").trim();
        if (!comment) continue;
        const labelHeight = document.font("Helvetica-Bold").fontSize(8.5).heightOfString(label, { width: contentWidth - 20 });
        const commentHeight = document.font("Helvetica").fontSize(9).heightOfString(comment, { width: contentWidth - 20, lineGap: 2 });
        const blockHeight = labelHeight + commentHeight + 16;
        ensureSpace(blockHeight + 5);
        document.save().rect(PAGE_MARGIN, y, contentWidth, blockHeight).fillAndStroke("#ffffff", "#e4ebe6").restore();
        document.font("Helvetica-Bold").fontSize(8.5).fillColor("#245c4b")
          .text(label, PAGE_MARGIN + 10, y + 6, { width: contentWidth - 20 });
        document.font("Helvetica").fontSize(9).fillColor("#172b27")
          .text(comment, PAGE_MARGIN + 10, y + 6 + labelHeight + 3, { width: contentWidth - 20, lineGap: 2 });
        y += blockHeight + 5;
      }

      const pageRange = document.bufferedPageRange();
      for (let pageIndex = pageRange.start; pageIndex < pageRange.start + pageRange.count; pageIndex += 1) {
        document.switchToPage(pageIndex);
        document.font("Helvetica").fontSize(7).fillColor("#65756e")
          .text("University for Development Studies · KeySinc Attendance by KeySinc Solutions", PAGE_MARGIN, document.page.height - 27, {
            width: contentWidth,
            align: "center",
            lineBreak: false,
          });
      }
      document.end();
    } catch (error) {
      reject(error);
    }
  });

  return content;
}