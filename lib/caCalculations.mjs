export const CA_DENOMINATOR_MODES = Object.freeze([
  "subtract_absent_weeks",
  "fixed_weeks",
  "held_sessions",
]);

function count(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

function roundToTwo(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateEffectiveWeeks({
  studyWeeks,
  denominatorMode,
  lecturerAbsentWeeks,
  heldSessions,
}) {
  const weeks = count(studyWeeks);
  if (denominatorMode === "subtract_absent_weeks") {
    return Math.max(0, weeks - count(lecturerAbsentWeeks));
  }
  if (denominatorMode === "fixed_weeks") return weeks;
  if (denominatorMode === "held_sessions") return count(heldSessions);
  throw new TypeError("Unsupported CA denominator mode.");
}

export function buildStudentAttendanceCa({
  students,
  settings,
  lecturerAbsentWeeks,
  heldSessions,
}) {
  const effectiveWeeks = calculateEffectiveWeeks({
    studyWeeks: settings.studyWeeks,
    denominatorMode: settings.denominatorMode,
    lecturerAbsentWeeks,
    heldSessions,
  });
  const attendanceCaWeight = Math.max(0, Number(settings.attendanceCaWeight) || 0);
  const scheduledWeeks = settings.denominatorMode === "held_sessions"
    ? count(heldSessions)
    : count(settings.studyWeeks);

  return students.map((student) => {
    const weeksAttended = count(student.weeksAttended);
    const attendanceCaScore = effectiveWeeks > 0 && attendanceCaWeight > 0
      ? roundToTwo(Math.min(attendanceCaWeight, (weeksAttended / effectiveWeeks) * attendanceCaWeight))
      : 0;
    const caScore5 = attendanceCaWeight > 0
      ? roundToTwo((attendanceCaScore / attendanceCaWeight) * 5)
      : 0;
    const manualCaContribution = roundToTwo(Math.max(0, Number(student.manualCaContribution) || 0));

    return {
      studentId: student.studentId,
      indexNumber: student.indexNumber,
      fullName: student.fullName,
      source: "attendance_auto",
      weeksAttended,
      scheduledWeeks,
      lecturerAbsentWeeks: count(lecturerAbsentWeeks),
      effectiveWeeks,
      attendanceCaScore,
      caScore5,
      manualCaContribution,
      totalCaContribution: roundToTwo(attendanceCaScore + manualCaContribution),
    };
  });
}
