"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import CohortPromotion from "./CohortPromotion";

const fieldClass = "mt-1 h-11 w-full border border-[#bdcbc4] bg-white px-3 text-sm";
const buttonClass = "min-h-10 bg-[#245c4b] px-4 text-sm font-semibold text-white disabled:opacity-60";
const weekdays = [
  ["1", "Monday"], ["2", "Tuesday"], ["3", "Wednesday"], ["4", "Thursday"],
  ["5", "Friday"], ["6", "Saturday"], ["7", "Sunday"],
];
const statusNames = {
  active: "Active",
  withheld: "Withheld",
  deferred: "Deferred",
  dropped: "Dropped",
  graduated: "Graduated",
};
const statusBadgeClasses = {
  active: "bg-[#e8f2ed] text-[#245c4b]",
  withheld: "bg-[#fff4df] text-[#77520e]",
  deferred: "bg-[#edf1f8] text-[#3e5277]",
  dropped: "bg-[#fff0ee] text-[#8f3029]",
  graduated: "bg-[#eff2f0] text-[#52625b]",
};
const emptyCourse = {
  courseCode: "", courseName: "", venue: "", lecturerEmail: "",
  dayOfWeek: "1", startTime: "09:00", endTime: "11:00", isCombined: false,
};

async function sendJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const text = await response.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!response.ok) {
    const suffix = body?.code ? ` (${body.code})` : "";
    throw new Error(`${body?.error ?? `The request could not be completed (${response.status}).`}${suffix}`);
  }
  if (body === null) {
    throw new Error("The server returned an empty response.");
  }
  return body;
}

function Field({ label, children }) {
  return (
    <label className="block text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

function TextInput({ label, value, onChange, ...props }) {
  return (
    <Field label={label}>
      <input {...props} value={value} onChange={onChange} className={fieldClass} />
    </Field>
  );
}

function StudentRosterRow({ student, edit, cohorts, cohort, canManageStatus, busy, onChange, onSave }) {
  const current = edit ?? {
    status: student.status,
    statusNote: student.status_note ?? "",
    targetCohortId: "",
  };
  const targets = cohorts.filter((item) =>
    Number(item.department_id) === Number(cohort?.department_id) &&
    Number(item.id) !== Number(cohort?.id) &&
    Number(item.level) !== Number(cohort?.level) &&
    item.is_active
  );
  const hasChanges = current.status !== student.status ||
    current.statusNote !== (student.status_note ?? "") ||
    Boolean(current.targetCohortId);
  const isGraduated = student.status === "graduated";

  return (
    <div className="border-b border-[#edf1ee] px-3 py-3 last:border-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span className="font-mono">{student.index_number}</span>
        <span className="text-[#65756e]">{student.full_name}</span>
        <span className={`ml-auto px-2 py-1 text-xs font-semibold ${statusBadgeClasses[student.status] ?? "bg-[#eff2f0] text-[#52625b]"}`}>
          {statusNames[student.status] ?? student.status}
        </span>
      </div>
      {canManageStatus && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(130px,0.8fr)_minmax(180px,1.3fr)_minmax(180px,1.3fr)_auto]">
          <select
            aria-label={`Academic status for ${student.index_number}`}
            value={current.status}
            disabled={busy || isGraduated}
            onChange={(event) => onChange({
              status: event.target.value,
              targetCohortId: event.target.value === "active" ? current.targetCohortId : "",
            })}
            className="h-10 border border-[#bdcbc4] bg-white px-2 text-sm disabled:bg-[#f3f5f4]"
          >
            {isGraduated && <option value="graduated">Graduated</option>}
            <option value="active">Active</option>
            <option value="withheld">Withheld</option>
            <option value="deferred">Deferred</option>
            <option value="dropped">Dropped</option>
          </select>
          <input
            aria-label={`Status note for ${student.index_number}`}
            value={current.statusNote}
            onChange={(event) => onChange({ statusNote: event.target.value })}
            maxLength={500}
            placeholder="Optional status note"
            disabled={busy || isGraduated}
            className="h-10 border border-[#bdcbc4] px-2 text-sm disabled:bg-[#f3f5f4]"
          />
          <select
            aria-label={`Transfer ${student.index_number} to another level`}
            value={current.targetCohortId}
            disabled={busy || current.status !== "active" || isGraduated}
            onChange={(event) => onChange({ targetCohortId: event.target.value })}
            className="h-10 border border-[#bdcbc4] bg-white px-2 text-sm disabled:bg-[#f3f5f4]"
          >
            <option value="">No level transfer</option>
            {targets.map((target) => (
              <option key={target.id} value={target.id}>{target.name}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || !hasChanges || isGraduated}
            onClick={onSave}
            className="min-h-10 border border-[#bdcbc4] px-3 text-sm font-medium disabled:opacity-50"
          >
            Save
          </button>
        </div>
      )}
    </div>
  );
}

export default function DepartmentTools({
  auth,
  cohorts,
  selectedCohortId,
  courses,
  activeTab,
  onRefresh,
}) {
  const cohort = cohorts.find((item) => String(item.id) === String(selectedCohortId));
  const cohortIsActive = cohort?.is_active !== false;
  const canManage = cohortIsActive;
  const canManageReps = auth?.role !== "course_rep" && cohortIsActive;
  const canManageStudentStatus = ["super_admin", "faculty_admin", "department_admin"].includes(auth?.role);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [generator, setGenerator] = useState({
    programCode: cohort?.program_code ?? "",
    startNumber: "1",
    endNumber: "250",
    padLength: "4",
    entryYear: cohort?.entry_year ?? "",
  });
  const [pasteText, setPasteText] = useState("");
  const [manualStudent, setManualStudent] = useState({ indexNumber: "", fullName: "" });
  const [roster, setRoster] = useState({ students: [], total: 0 });
  const [rosterSearch, setRosterSearch] = useState("");
  const [rosterStatus, setRosterStatus] = useState("all");
  const [rosterEdits, setRosterEdits] = useState({});
  const [promotionOpen, setPromotionOpen] = useState(false);
  const [courseForm, setCourseForm] = useState(emptyCourse);
  const [editingCourseId, setEditingCourseId] = useState("");
  const [repData, setRepData] = useState({ cohortId: "", reps: [] });
  const [repForm, setRepForm] = useState({ fullName: "", indexNumber: "" });
  const [repCredential, setRepCredential] = useState("");
  const cohortId = String(selectedCohortId);
  const reps = repData.cohortId === cohortId ? repData.reps : [];

  const loadRoster = useCallback(async (limit = 100, status = rosterStatus, search = rosterSearch) => {
    const params = new URLSearchParams({ limit: String(limit), status });
    if (search) params.set("q", search);
    return sendJson(`/api/admin/cohorts/${cohortId}/students?${params}`);
  }, [cohortId, rosterSearch, rosterStatus]);

  useEffect(() => {
    if (activeTab !== "roster" || !cohortId) return;
    let cancelled = false;
    loadRoster()
      .then((body) => {
        if (!cancelled) setRoster({ students: body.students, total: body.total });
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError.message);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, cohortId, loadRoster]);

  useEffect(() => {
    if (activeTab !== "reps" || !cohortId || auth?.role === "course_rep") return;
    let cancelled = false;
    sendJson(`/api/admin/cohorts/${cohortId}/reps`)
      .then((body) => {
        if (!cancelled) setRepData({ cohortId, reps: body.reps });
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError.message);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, auth?.role, cohortId]);

  async function perform(action, refresh = true) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const message = await action();
      setNotice(message ?? "Changes saved.");
      if (refresh) await onRefresh();
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitRoster(event, mode, values) {
    event.preventDefault();
    await perform(async () => {
      const result = await sendJson(`/api/admin/cohorts/${cohortId}/students`, {
        method: "POST",
        body: JSON.stringify({ mode, ...values }),
      });
      const latest = await loadRoster();
      setRoster({ students: latest.students, total: latest.total });
      if (mode === "paste") setPasteText("");
      if (mode === "manual") setManualStudent({ indexNumber: "", fullName: "" });
      return `Processed ${result.processed} entries; ${result.changed} added or updated, ${result.skipped} unchanged.`;
    }, false);
  }

  async function saveStudent(student) {
    const edit = rosterEdits[student.id] ?? {
      status: student.status,
      statusNote: student.status_note ?? "",
      targetCohortId: "",
    };
    await perform(async () => {
      await sendJson(`/api/admin/cohorts/${cohortId}/students`, {
        method: "PATCH",
        body: JSON.stringify({
          studentId: student.id,
          status: edit.status,
          statusNote: edit.statusNote,
          ...(edit.targetCohortId ? { targetCohortId: Number(edit.targetCohortId) } : {}),
        }),
      });
      const latest = await loadRoster();
      setRoster({ students: latest.students, total: latest.total });
      setRosterEdits((current) => {
        const next = { ...current };
        delete next[student.id];
        return next;
      });
      return edit.targetCohortId ? "Student transferred to the selected level." : "Student status updated.";
    });
  }

  async function completePromotion(message) {
    setPromotionOpen(false);
    setNotice(message);
    setError("");
    try {
      const latest = await loadRoster();
      setRoster({ students: latest.students, total: latest.total });
      await onRefresh();
    } catch (refreshError) {
      setError(`Promotion completed, but the roster refresh failed: ${refreshError.message}`);
    }
  }

  async function saveCourse(event) {
    event.preventDefault();
    await perform(async () => {
      await sendJson(`/api/admin/cohorts/${cohortId}/courses`, {
        method: editingCourseId ? "PATCH" : "POST",
        body: JSON.stringify({
          ...courseForm,
          id: editingCourseId,
          courseCode: courseForm.courseCode.toUpperCase(),
          dayOfWeek: Number(courseForm.dayOfWeek),
        }),
      });
      setCourseForm(emptyCourse);
      setEditingCourseId("");
      return editingCourseId ? "Course updated." : "Course created.";
    });
  }

  async function saveRep(event) {
    event.preventDefault();
    await perform(async () => {
      const result = await sendJson(`/api/admin/cohorts/${cohortId}/reps`, {
        method: "POST",
        body: JSON.stringify({
          ...repForm,
          indexNumber: repForm.indexNumber.toUpperCase(),
        }),
      });
      setRepCredential(`Initial PIN for ${result.rep.full_name}: ${result.pin}. Copy it now; it will not be shown again.`);
      setRepForm({ fullName: "", indexNumber: "" });
      const latest = await sendJson(`/api/admin/cohorts/${cohortId}/reps`);
      setRepData({ cohortId, reps: latest.reps });
      return "Course Rep created.";
    }, false);
  }

  async function repAction(rep, body) {
    await perform(async () => {
      const result = await sendJson(`/api/admin/cohorts/${cohortId}/reps`, {
        method: "PATCH",
        body: JSON.stringify({ repId: rep.id, ...body }),
      });
      if (result.pin) {
        setRepCredential(`New PIN for ${rep.full_name}: ${result.pin}. Copy it now; it will not be shown again.`);
      }
      const latest = await sendJson(`/api/admin/cohorts/${cohortId}/reps`);
      setRepData({ cohortId, reps: latest.reps });
      return body.isActive === false ? "Course Rep deactivated." : body.isActive === true ? "Course Rep reactivated." : "PIN reset.";
    }, false);
  }

  const sectionClass = "border border-[#d6dfda] bg-white p-5 sm:p-6";
  const gridClass = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3";

  return (
    <div>
      {error && <p role="alert" className="mb-4 border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error}</p>}
      {notice && <p role="status" className="mb-4 border-l-2 border-[#25815d] bg-[#eef7f1] px-4 py-3 text-sm text-[#23724f]">{notice}</p>}
      {repCredential && (
        <p role="status" className="mb-4 border-l-2 border-[#c28a20] bg-[#fff8e8] px-4 py-3 text-sm text-[#77520e]">
          {repCredential}
          <button type="button" className="ml-3 underline" onClick={() => setRepCredential("")}>Dismiss</button>
        </p>
      )}
      {!cohortIsActive && (
        <p role="status" className="mb-4 border-l-2 border-[#c28a20] bg-[#fff8e8] px-4 py-3 text-sm text-[#77520e]">
          This cohort is archived and read-only.
        </p>
      )}

      {activeTab === "roster" && (
        <div className="space-y-6">
          {canManage && (
            <section className={sectionClass}>
              <h2 className="text-xl font-semibold">Bulk index number generator</h2>
              <p className="mt-1 text-sm text-[#718078]">Generated names start as their index number; paste real names when ready.</p>
              <form className={`${gridClass} mt-4`} onSubmit={(event) => submitRoster(event, "generate", generator)}>
                <TextInput label="Program code" value={generator.programCode} onChange={(event) => setGenerator({ ...generator, programCode: event.target.value.toUpperCase() })} required />
                <TextInput label="Start number" type="number" min="0" value={generator.startNumber} onChange={(event) => setGenerator({ ...generator, startNumber: event.target.value })} required />
                <TextInput label="End number (maximum 5,000)" type="number" min="0" value={generator.endNumber} onChange={(event) => setGenerator({ ...generator, endNumber: event.target.value })} required />
                <TextInput label="Pad length" type="number" min="1" max="10" value={generator.padLength} onChange={(event) => setGenerator({ ...generator, padLength: event.target.value })} required />
                <TextInput label="Entry year" value={generator.entryYear} onChange={(event) => setGenerator({ ...generator, entryYear: event.target.value })} required />
                <div className="flex items-end"><button type="submit" disabled={busy} className={buttonClass}>Generate students</button></div>
              </form>
            </section>
          )}

          <section className={sectionClass}>
            {canManage && (
              <>
                <h2 className="text-xl font-semibold">Paste / CSV name importer</h2>
                <p className="mt-1 text-sm text-[#718078]">Use <code>HRM/0001/24, Kwame Mensah</code> or tab-separated columns.</p>
                <form className="mt-4 space-y-3" onSubmit={(event) => submitRoster(event, "paste", { text: pasteText })}>
                  <textarea
                    value={pasteText}
                    onChange={(event) => setPasteText(event.target.value)}
                    rows={5}
                    maxLength={500000}
                    placeholder={"HRM/0001/24, Kwame Mensah\nHRM/0002/24\tAma Boateng"}
                    className="w-full border border-[#bdcbc4] bg-white p-3 font-mono text-sm"
                  />
                  <button type="submit" disabled={busy} className={buttonClass}>Import names</button>
                </form>
                <form className="mt-5 grid gap-4 border-t border-[#edf1ee] pt-5 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(event) => submitRoster(event, "manual", manualStudent)}>
                  <TextInput label="Manual / top-up index number" value={manualStudent.indexNumber} onChange={(event) => setManualStudent({ ...manualStudent, indexNumber: event.target.value.toUpperCase() })} placeholder="HRM/TOP001/25" required />
                  <TextInput label="Full name" value={manualStudent.fullName} onChange={(event) => setManualStudent({ ...manualStudent, fullName: event.target.value })} required />
                  <div className="flex items-end"><button type="submit" disabled={busy} className={buttonClass}>Save student</button></div>
                </form>
                <p className="mt-2 text-xs text-[#718078]">Use the year the student entered as a top-up; it may differ from the cohort entry year. Index numbers are globally unique, so a number already assigned to another cohort cannot be added here.</p>
              </>
            )}
            <div className={canManage ? "mt-6 border-t border-[#edf1ee] pt-5" : ""}>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold">Student roster ({roster.total})</h2>
                  <p className="mt-1 text-sm text-[#718078]">Showing up to 100 matching students.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canManageStudentStatus && cohortIsActive && (
                    <button type="button" onClick={() => setPromotionOpen(true)} className="min-h-10 bg-[#245c4b] px-4 text-sm font-semibold text-white">
                      Promote Class
                    </button>
                  )}
                  <input
                    aria-label="Search roster"
                    value={rosterSearch}
                    onChange={(event) => setRosterSearch(event.target.value)}
                    placeholder="Search index or name"
                    className="h-10 border border-[#bdcbc4] px-3 text-sm"
                  />
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2" aria-label="Filter students by academic status">
                {[
                  ["all", "All"],
                  ["active", "Active"],
                  ["withheld", "Withheld"],
                  ["deferred", "Deferred"],
                  ["dropped", "Dropped"],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={rosterStatus === value}
                    onClick={() => setRosterStatus(value)}
                    className={`min-h-9 border px-3 text-sm font-medium ${rosterStatus === value ? "border-[#245c4b] bg-[#245c4b] text-white" : "border-[#bdcbc4] text-[#41574e]"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="mt-3 max-h-[32rem] overflow-auto border border-[#edf1ee]">
                {roster.students.map((student) => (
                  <StudentRosterRow
                    key={student.id}
                    student={student}
                    edit={rosterEdits[student.id]}
                    cohorts={cohorts}
                    cohort={cohort}
                    canManageStatus={canManageStudentStatus && cohortIsActive}
                    busy={busy}
                    onChange={(changes) => setRosterEdits((current) => ({
                      ...current,
                      [student.id]: {
                        status: current[student.id]?.status ?? student.status,
                        statusNote: current[student.id]?.statusNote ?? student.status_note ?? "",
                        targetCohortId: current[student.id]?.targetCohortId ?? "",
                        ...changes,
                      },
                    }))}
                    onSave={() => saveStudent(student)}
                  />
                ))}
                {!roster.students.length && <p className="p-3 text-sm text-[#718078]">No students found for this cohort.</p>}
              </div>
            </div>
          </section>
        </div>
      )}

      {activeTab === "courses" && (
        <section className={sectionClass}>
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">Courses</h2>
              <p className="mt-1 text-sm text-[#718078]">Manage this level&apos;s timetable and lecturer emails.</p>
            </div>
            <a href={`/api/admin/attendance/export?cohortId=${encodeURIComponent(cohortId)}`} className="min-h-10 border border-[#bdcbc4] px-4 py-2 text-sm font-medium text-[#245c4b]">
              Export cohort CSV
            </a>
          </div>
          <div className="mb-5 divide-y divide-[#edf1ee] border-y border-[#edf1ee]">
            {courses.map((course) => (
              <div key={course.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-semibold">
                    {auth?.role === "course_rep" ? (
                      `${course.courseCode} · ${course.courseName}`
                    ) : (
                      <Link
                        href={`/admin/cohorts/${encodeURIComponent(cohortId)}/courses/${encodeURIComponent(course.id)}/ca`}
                        className="text-[#245c4b] underline-offset-4 hover:underline"
                      >
                        {course.courseCode} · {course.courseName}
                      </Link>
                    )}
                  </p>
                  <p className="text-sm text-[#718078]">{course.venue} · {course.lecturerEmail || "No lecturer email"}{course.isCombined ? " · Combined cohort class" : ""}</p>
                </div>
                {canManage && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="min-h-9 border border-[#bdcbc4] px-3 text-sm"
                      onClick={() => {
                        setEditingCourseId(String(course.id));
                        setCourseForm({
                          courseCode: course.courseCode,
                          courseName: course.courseName,
                          venue: course.venue,
                          lecturerEmail: course.lecturerEmail ?? "",
                          dayOfWeek: String(course.dayOfWeek),
                          startTime: String(course.startTime).slice(0, 5),
                          endTime: String(course.endTime).slice(0, 5),
                          isCombined: course.isCombined,
                        });
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="min-h-9 border border-[#d3aaa5] px-3 text-sm text-[#8f3029]"
                      onClick={() => {
                        if (!window.confirm(`Delete ${course.courseCode}? Courses with session history cannot be deleted.`)) return;
                        perform(async () => {
                          await sendJson(`/api/admin/cohorts/${cohortId}/courses`, {
                            method: "DELETE", body: JSON.stringify({ courseId: course.id }),
                          });
                          return "Course deleted.";
                        });
                      }}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </div>
            ))}
            {!courses.length && <p className="py-4 text-sm text-[#718078]">No courses have been created for this cohort.</p>}
          </div>
          {canManageReps && (
            <form className="space-y-4" onSubmit={saveCourse}>
              <h3 className="font-semibold">{editingCourseId ? "Edit course" : "Add course"}</h3>
              <div className={gridClass}>
                <TextInput label="Course code" value={courseForm.courseCode} onChange={(event) => setCourseForm({ ...courseForm, courseCode: event.target.value.toUpperCase() })} required />
                <TextInput label="Course name" value={courseForm.courseName} onChange={(event) => setCourseForm({ ...courseForm, courseName: event.target.value })} required />
                <TextInput label="Venue" value={courseForm.venue} onChange={(event) => setCourseForm({ ...courseForm, venue: event.target.value })} required />
                <TextInput label="Lecturer email" type="email" value={courseForm.lecturerEmail} onChange={(event) => setCourseForm({ ...courseForm, lecturerEmail: event.target.value })} />
                <Field label="Day of week">
                  <select value={courseForm.dayOfWeek} onChange={(event) => setCourseForm({ ...courseForm, dayOfWeek: event.target.value })} className={fieldClass}>
                    {weekdays.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                  </select>
                </Field>
                <TextInput label="Start time" type="time" value={courseForm.startTime} onChange={(event) => setCourseForm({ ...courseForm, startTime: event.target.value })} required />
                <TextInput label="End time" type="time" value={courseForm.endTime} onChange={(event) => setCourseForm({ ...courseForm, endTime: event.target.value })} required />
                <label className="flex items-center gap-2 self-end pb-3 text-sm">
                  <input type="checkbox" checked={courseForm.isCombined} onChange={(event) => setCourseForm({ ...courseForm, isCombined: event.target.checked })} />
                  Shared / combined lecture
                </label>
              </div>
              <div className="flex gap-3">
                <button type="submit" disabled={busy} className={buttonClass}>{editingCourseId ? "Save course" : "Create course"}</button>
                {editingCourseId && <button type="button" className="min-h-10 border border-[#bdcbc4] px-4 text-sm" onClick={() => { setEditingCourseId(""); setCourseForm(emptyCourse); }}>Cancel</button>}
              </div>
            </form>
          )}
        </section>
      )}
      {promotionOpen && cohort && (
        <CohortPromotion
          cohort={cohort}
          cohorts={cohorts}
          onClose={() => setPromotionOpen(false)}
          onComplete={completePromotion}
        />
      )}

      {activeTab === "reps" && auth?.role !== "course_rep" && (
        <section className={sectionClass}>
          <h2 className="text-xl font-semibold">Course Reps</h2>
          {canManageReps && (
            <form className={`${gridClass} mt-4`} onSubmit={saveRep}>
              <TextInput label="Rep full name" value={repForm.fullName} onChange={(event) => setRepForm({ ...repForm, fullName: event.target.value })} required />
              <TextInput label="Rep student index number" value={repForm.indexNumber} onChange={(event) => setRepForm({ ...repForm, indexNumber: event.target.value.toUpperCase() })} required />
              <div className="flex items-end"><button type="submit" disabled={busy} className={buttonClass}>Create rep and PIN</button></div>
            </form>
          )}
          <div className="mt-5 divide-y divide-[#edf1ee] border-y border-[#edf1ee]">
            {reps.map((rep) => (
              <div key={rep.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-semibold">{rep.full_name} {rep.is_active ? "" : "· Inactive"}</p>
                  <p className="text-sm text-[#718078]">{rep.index_number}</p>
                </div>
                {canManageReps && (
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} className="min-h-9 border border-[#bdcbc4] px-3 text-sm" onClick={() => repAction(rep, {})}>Reset PIN</button>
                    <button type="button" disabled={busy} className="min-h-9 border border-[#bdcbc4] px-3 text-sm" onClick={() => repAction(rep, { isActive: !rep.is_active })}>{rep.is_active ? "Deactivate" : "Reactivate"}</button>
                  </div>
                )}
              </div>
            ))}
            {!reps.length && <p className="py-4 text-sm text-[#718078]">No reps are assigned to this cohort.</p>}
          </div>
        </section>
      )}
    </div>
  );
}
