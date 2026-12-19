import assert from "node:assert/strict";
import test from "node:test";
import { buildStudentAttendanceCa, calculateEffectiveWeeks } from "../lib/caCalculations.mjs";

test("calculates attendance CA for 0, 1, 8, and 12 lecturer-absent weeks", () => {
  const expected = new Map([
    [0, { effectiveWeeks: 12, attendanceCaScore: 1.67 }],
    [1, { effectiveWeeks: 11, attendanceCaScore: 1.82 }],
    [8, { effectiveWeeks: 4, attendanceCaScore: 5 }],
    [12, { effectiveWeeks: 0, attendanceCaScore: 0 }],
  ]);

  for (const [absentWeeks, result] of expected) {
    const effectiveWeeks = calculateEffectiveWeeks({
      studyWeeks: 12,
      denominatorMode: "subtract_absent_weeks",
      lecturerAbsentWeeks: absentWeeks,
      heldSessions: 12 - absentWeeks,
    });
    const [student] = buildStudentAttendanceCa({
      students: [{ studentId: 1, indexNumber: "STU1", fullName: "Student", weeksAttended: 4 }],
      settings: { studyWeeks: 12, attendanceCaWeight: 5, denominatorMode: "subtract_absent_weeks" },
      lecturerAbsentWeeks: absentWeeks,
      heldSessions: 12 - absentWeeks,
    });
    assert.equal(effectiveWeeks, result.effectiveWeeks);
    assert.equal(student.effectiveWeeks, result.effectiveWeeks);
    assert.equal(student.attendanceCaScore, result.attendanceCaScore);
  }
});

test("returns zero attendance CA when every study week is lecturer-absent", () => {
  const [student] = buildStudentAttendanceCa({
    students: [{ studentId: 1, indexNumber: "STU1", fullName: "Student", weeksAttended: 8 }],
    settings: { studyWeeks: 12, attendanceCaWeight: 5, denominatorMode: "subtract_absent_weeks" },
    lecturerAbsentWeeks: 12,
    heldSessions: 0,
  });

  assert.equal(student.effectiveWeeks, 0);
  assert.equal(student.attendanceCaScore, 0);
  assert.equal(student.caScore5, 0);
});

test("caps attendance CA at its configured weight and supports zero enrollment", () => {
  const rows = buildStudentAttendanceCa({
    students: [{ studentId: 1, indexNumber: "STU1", fullName: "Student", weeksAttended: 12 }],
    settings: { studyWeeks: 12, attendanceCaWeight: 5, denominatorMode: "fixed_weeks" },
    lecturerAbsentWeeks: 0,
    heldSessions: 12,
  });
  assert.equal(rows[0].attendanceCaScore, 5);
  assert.equal(rows[0].caScore5, 5);
  assert.equal(buildStudentAttendanceCa({
    students: [],
    settings: { studyWeeks: 12, attendanceCaWeight: 5, denominatorMode: "subtract_absent_weeks" },
    lecturerAbsentWeeks: 0,
    heldSessions: 12,
  }).length, 0);
});

test("calculates held-session CA against held sessions rather than study weeks", () => {
  const effectiveWeeks = calculateEffectiveWeeks({
    studyWeeks: 12,
    denominatorMode: "held_sessions",
    lecturerAbsentWeeks: 4,
    heldSessions: 9,
  });
  const [student] = buildStudentAttendanceCa({
    students: [{ studentId: 1, indexNumber: "STU1", fullName: "Student", weeksAttended: 7 }],
    settings: { studyWeeks: 12, attendanceCaWeight: 5, denominatorMode: "held_sessions" },
    lecturerAbsentWeeks: 4,
    heldSessions: 9,
  });

  assert.equal(effectiveWeeks, 9);
  assert.equal(student.effectiveWeeks, 9);
  assert.equal(student.attendanceCaScore, 3.89);
  assert.equal(student.caScore5, 3.89);
});
