"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const MODES = [
  ["subtract_absent_weeks", "Subtract lecturer-absent weeks"],
  ["fixed_weeks", "Fixed study weeks"],
  ["held_sessions", "Held sessions"],
];

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "The request could not be completed.");
  return body;
}

export default function AttendanceCaTools({ cohortId, course, auth }) {
  const courseId = String(course.id);
  const [dateRange, setDateRange] = useState({ startDate: "", endDate: "" });
  const [summary, setSummary] = useState(null);
  const [availableSnapshots, setAvailableSnapshots] = useState([]);
  const [settingsScope, setSettingsScope] = useState("course");
  const [settingsForm, setSettingsForm] = useState({
    studyWeeks: "12",
    attendanceCaWeight: "5",
    denominatorMode: "subtract_absent_weeks",
  });
  const [snapshotId, setSnapshotId] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const previewOptions = useRef({ dateRange, denominatorMode: settingsForm.denominatorMode });
  const baseUrl = `/api/admin/cohorts/${encodeURIComponent(cohortId)}/ca`;
  const canEditSchoolSettings = auth?.role === "super_admin" || auth?.role === "faculty_admin";

  const applySummary = useCallback((result) => {
    setSummary(result);
    if (result?.settings && result.schoolSettings && result.courseSettings) {
      const source = settingsScope === "school"
        ? result.schoolSettings
        : {
          studyWeeks: result.courseSettings.studyWeeks ?? result.schoolSettings.studyWeeks,
          attendanceCaWeight: result.courseSettings.attendanceCaWeight ?? result.schoolSettings.attendanceCaWeight,
          denominatorMode: result.courseSettings.denominatorMode ?? result.schoolSettings.denominatorMode,
        };
      const nextSettings = {
        studyWeeks: String(source.studyWeeks),
        attendanceCaWeight: String(source.attendanceCaWeight),
        denominatorMode: source.denominatorMode,
      };
      setSettingsForm(nextSettings);
      previewOptions.current = { ...previewOptions.current, denominatorMode: nextSettings.denominatorMode };
    }
  }, [settingsScope]);

  function updateDateRange(nextDateRange) {
    previewOptions.current = { ...previewOptions.current, dateRange: nextDateRange };
    setDateRange(nextDateRange);
  }

  function updateDenominatorMode(denominatorMode) {
    previewOptions.current = { ...previewOptions.current, denominatorMode };
    setSettingsForm((current) => ({ ...current, denominatorMode }));
    setSnapshotId("");
  }

  async function loadSummary(range = dateRange, denominatorMode = settingsForm.denominatorMode) {
    if (!courseId) return;
    if (Boolean(range.startDate) !== Boolean(range.endDate)) {
      throw new Error("Choose both dates, or leave both blank to include all sessions.");
    }
    const params = new URLSearchParams({ courseId });
    if (range.startDate && range.endDate) {
      params.set("startDate", range.startDate);
      params.set("endDate", range.endDate);
    }
    if (denominatorMode) params.set("denominatorMode", denominatorMode);
    const result = await requestJson(`${baseUrl}?${params}`, { cache: "no-store" });
    applySummary(result);
    setAvailableSnapshots(result.snapshots ?? []);
    return result;
  }

  useEffect(() => {
    if (!courseId) return;
    let cancelled = false;
    const { dateRange: range, denominatorMode } = previewOptions.current;
    const params = new URLSearchParams({ courseId });
    if (range.startDate && range.endDate) {
      params.set("startDate", range.startDate);
      params.set("endDate", range.endDate);
    }
    if (denominatorMode) params.set("denominatorMode", denominatorMode);
    requestJson(`${baseUrl}?${params}`, { cache: "no-store" })
      .then((result) => {
        if (cancelled) return;
        applySummary(result);
        setAvailableSnapshots(result.snapshots ?? []);
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applySummary, baseUrl, courseId, settingsScope]);

  async function preview(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setNotice("");
    setSnapshotId("");
    try {
      await loadSummary();
    } catch (previewError) {
      setError(previewError.message);
      setSummary(null);
    } finally {
      setLoading(false);
    }
  }

  async function saveSettings(event) {
    event.preventDefault();
    if (Boolean(dateRange.startDate) !== Boolean(dateRange.endDate)) {
      setError("Choose both dates, or leave both blank before saving settings.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    setSnapshotId("");
    try {
      await requestJson(baseUrl, {
        method: "POST",
        body: JSON.stringify({
          action: "settings",
          scope: settingsScope,
          courseId: Number(courseId),
          studyWeeks: Number(settingsForm.studyWeeks),
          attendanceCaWeight: Number(settingsForm.attendanceCaWeight),
          denominatorMode: settingsForm.denominatorMode,
        }),
      });
      await loadSummary();
      setNotice(`${settingsScope === "school" ? "School defaults" : "Course settings"} saved.`);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  async function inheritSchoolSettings() {
    if (Boolean(dateRange.startDate) !== Boolean(dateRange.endDate)) {
      setError("Choose both dates, or leave both blank before changing settings.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    setSnapshotId("");
    try {
      await requestJson(baseUrl, {
        method: "POST",
        body: JSON.stringify({
          action: "settings",
          scope: "course",
          courseId: Number(courseId),
          inheritSchoolSettings: true,
        }),
      });
      await loadSummary();
      setNotice("This course now inherits its school CA defaults.");
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  async function finalizeSnapshot() {
    if (!dateRange.startDate || !dateRange.endDate) {
      setError("Choose a start and end date before finalizing a trimester snapshot.");
      return;
    }
    setFinalizing(true);
    setError("");
    setNotice("");
    try {
      const result = await requestJson(baseUrl, {
        method: "POST",
        body: JSON.stringify({
          action: "finalize_snapshot",
          courseId: Number(courseId),
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          denominatorMode: settingsForm.denominatorMode,
        }),
      });
      setSnapshotId(result.snapshotId);
      applySummary(result.summary);
      setAvailableSnapshots((current) => [
        {
          id: result.snapshotId,
          start_date: dateRange.startDate,
          end_date: dateRange.endDate,
          finalized_at: result.finalizedAt,
          ca_denominator_mode: settingsForm.denominatorMode,
        },
        ...current.filter((snapshot) => snapshot.id !== result.snapshotId),
      ].slice(0, 12));
      setNotice(`CA snapshot ${result.snapshotId} is finalized and locked.`);
    } catch (finalizeError) {
      setError(finalizeError.message);
    } finally {
      setFinalizing(false);
    }
  }

  function exportUrl(format, report) {
    const params = new URLSearchParams({ format, report });
    if (snapshotId) {
      params.set("snapshotId", snapshotId);
    } else {
      params.set("courseId", courseId);
      if (dateRange.startDate && dateRange.endDate) {
        params.set("startDate", dateRange.startDate);
        params.set("endDate", dateRange.endDate);
      }
      params.set("denominatorMode", settingsForm.denominatorMode);
    }
    if (summary?.course?.schoolId) params.set("schoolId", String(summary.course.schoolId));
    return `/api/admin/cohorts/${encodeURIComponent(cohortId)}/ca/export?${params}`;
  }

  function changeScope(value) {
    setSettingsScope(value);
    setSnapshotId("");
  }

  async function loadSnapshot(value) {
    if (!value) {
      setSnapshotId("");
      setLoading(true);
      try {
        await loadSummary();
      } catch (loadError) {
        setError(loadError.message);
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ snapshotId: value });
      if (summary?.course?.schoolId) params.set("schoolId", String(summary.course.schoolId));
      const result = await requestJson(`${baseUrl}?${params}`, { cache: "no-store" });
      setSummary(result);
      setSnapshotId(value);
      updateDateRange(result.dateRange);
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="space-y-5 border border-[#d6dfda] bg-white p-5 sm:p-6">
      <div>
        <h2 className="text-xl font-semibold">Automatic Student Attendance CA</h2>
        <p className="mt-1 text-sm font-medium text-[#245c4b]">
          {course.courseCode} · {course.courseName}
        </p>
        <p className="mt-1 text-sm text-[#718078]">
          The attendance CA is calculated separately from manual assessments. Lecturer accountability is an administrative metric, not a student grade.
        </p>
      </div>

      {error && <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error}</p>}
      {notice && <p role="status" className="border-l-2 border-[#25815d] bg-[#eef7f1] px-4 py-3 text-sm text-[#23724f]">{notice}</p>}

      {canEditSchoolSettings && (
        <div className="max-w-sm">
          <label className="block text-sm font-medium">
            Settings scope
            <select
              value={settingsScope}
              onChange={(event) => changeScope(event.target.value)}
              className="mt-1 h-11 w-full border border-[#bdcbc4] bg-white px-3"
            >
              <option value="course">Selected course override</option>
              <option value="school">School defaults</option>
            </select>
          </label>
        </div>
      )}

      <form onSubmit={saveSettings} className="grid gap-4 border-t border-[#edf1ee] pt-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-sm font-medium">
          Study weeks
          <input
            type="number"
            min="1"
            max="52"
            step="1"
            required
            value={settingsForm.studyWeeks}
            onChange={(event) => setSettingsForm({ ...settingsForm, studyWeeks: event.target.value })}
            className="mt-1 h-10 w-full border border-[#bdcbc4] px-3"
          />
        </label>
        <label className="block text-sm font-medium">
          Attendance CA weight
          <input
            type="number"
            min="0"
            max="100"
            step="0.25"
            required
            value={settingsForm.attendanceCaWeight}
            onChange={(event) => setSettingsForm({ ...settingsForm, attendanceCaWeight: event.target.value })}
            className="mt-1 h-10 w-full border border-[#bdcbc4] px-3"
          />
        </label>
        <label className="block text-sm font-medium">
          Denominator mode
          <select
            value={settingsForm.denominatorMode}
            onChange={(event) => updateDenominatorMode(event.target.value)}
            className="mt-1 h-10 w-full border border-[#bdcbc4] bg-white px-3"
          >
            {MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <button type="submit" disabled={saving || !courseId} className="min-h-10 bg-[#245c4b] px-4 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? "Saving..." : "Save settings"}
          </button>
          {settingsScope === "course" && (
            <button type="button" disabled={saving || !courseId} onClick={inheritSchoolSettings} className="min-h-10 border border-[#bdcbc4] px-3 text-sm text-[#245c4b] disabled:opacity-60">
              Use school defaults
            </button>
          )}
        </div>
      </form>

      <form onSubmit={preview} className="flex flex-wrap items-end gap-3 border-t border-[#edf1ee] pt-4">
        <label className="text-sm font-medium">
          From
          <input
            type="date"
            value={dateRange.startDate}
            onChange={(event) => {
              updateDateRange({ ...dateRange, startDate: event.target.value });
              setSnapshotId("");
            }}
            className="mt-1 block h-10 border border-[#bdcbc4] bg-white px-3"
          />
        </label>
        <label className="text-sm font-medium">
          To
          <input
            type="date"
            value={dateRange.endDate}
            onChange={(event) => {
              updateDateRange({ ...dateRange, endDate: event.target.value });
              setSnapshotId("");
            }}
            className="mt-1 block h-10 border border-[#bdcbc4] bg-white px-3"
          />
        </label>
        <button type="submit" disabled={loading || !courseId} className="min-h-10 border border-[#bdcbc4] px-4 text-sm font-semibold text-[#245c4b] disabled:opacity-60">
          {loading ? "Calculating..." : "Preview CA"}
        </button>
        <button type="button" disabled={finalizing || !courseId} onClick={finalizeSnapshot} className="min-h-10 bg-[#245c4b] px-4 text-sm font-semibold text-white disabled:opacity-60">
          {finalizing ? "Finalizing..." : "Finalize & lock dates"}
        </button>
      </form>

      <div className="flex flex-wrap gap-3 text-sm">
        <a href={exportUrl("csv", "students")} className="font-medium text-[#245c4b] underline underline-offset-4">Download student CA CSV</a>
        <a href={exportUrl("pdf", "students")} className="font-medium text-[#245c4b] underline underline-offset-4">Download student CA PDF</a>
      </div>

      {availableSnapshots.length > 0 && (
        <label className="block max-w-lg text-sm font-medium">
          Locked CA snapshot
          <select
            value={snapshotId}
            onChange={(event) => loadSnapshot(event.target.value)}
            className="mt-1 h-10 w-full border border-[#bdcbc4] bg-white px-3"
          >
            <option value="">Live calculation</option>
            {availableSnapshots.map((snapshot) => (
              <option key={snapshot.id} value={snapshot.id}>
                {snapshot.start_date} to {snapshot.end_date} · {snapshot.ca_denominator_mode} · snapshot {snapshot.id}
              </option>
            ))}
          </select>
        </label>
      )}

      {snapshotId && <p className="text-sm font-medium text-[#23724f]">Locked snapshot: {snapshotId}</p>}

      {summary && (
        <div className="space-y-5">
          <section aria-label="Lecturer accountability summary" className="overflow-x-auto border border-[#edf1ee]">
            <div className="border-b border-[#edf1ee] px-4 py-3">
              <h3 className="font-semibold">Lecturer Accountability Summary</h3>
              <p className="mt-1 text-xs text-[#718078]">Reliability rate is based on present, late, and absent sessions; pending sessions are excluded from its denominator.</p>
            </div>
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="bg-[#f8faf8] text-xs uppercase tracking-wide text-[#718078]">
                <tr>
                  <th className="px-3 py-3 font-medium">Lecturer</th>
                  <th className="px-3 py-3 font-medium">Scheduled weeks</th>
                  <th className="px-3 py-3 font-medium">Sessions total</th>
                  <th className="px-3 py-3 font-medium">Present</th>
                  <th className="px-3 py-3 font-medium">Late</th>
                  <th className="px-3 py-3 font-medium">Absent</th>
                  <th className="px-3 py-3 font-medium">Pending</th>
                  <th className="px-3 py-3 font-medium">Reliability</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-[#edf1ee]">
                  <td className="px-3 py-3">{summary.lecturer.lecturer}</td>
                  <td className="px-3 py-3">{summary.lecturer.scheduledWeeks}</td>
                  <td className="px-3 py-3">{summary.lecturer.sessionsTotal}</td>
                  <td className="px-3 py-3">{summary.lecturer.presentCount}</td>
                  <td className="px-3 py-3">{summary.lecturer.lateCount}</td>
                  <td className="px-3 py-3">{summary.lecturer.absentCount}</td>
                  <td className="px-3 py-3">{summary.lecturer.pendingCount}</td>
                  <td className="px-3 py-3 font-semibold">{summary.lecturer.reliabilityRate}%</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section aria-label="Student attendance CA" className="overflow-x-auto border border-[#edf1ee]">
            <div className="border-b border-[#edf1ee] px-4 py-3">
              <h3 className="font-semibold">Student Attendance CA</h3>
              <p className="mt-1 text-xs text-[#718078]">
                {summary.settings.studyWeeks} study weeks · {summary.settings.attendanceCaWeight} weight · {summary.settings.denominatorMode} · {summary.lecturerAbsentWeeks} lecturer-absent weeks removed where no session was held that week.
              </p>
            </div>
            <table className="w-full min-w-[1080px] text-left text-sm">
              <thead className="bg-[#f8faf8] text-xs uppercase tracking-wide text-[#718078]">
                <tr>
                  <th className="px-3 py-3 font-medium">Index number</th>
                  <th className="px-3 py-3 font-medium">Student</th>
                  <th className="px-3 py-3 font-medium">weeks_attended</th>
                  <th className="px-3 py-3 font-medium">scheduled_weeks</th>
                  <th className="px-3 py-3 font-medium">lecturer_absent_weeks</th>
                  <th className="px-3 py-3 font-medium">effective_weeks</th>
                  <th className="px-3 py-3 font-medium">ca_score_5</th>
                  <th className="px-3 py-3 font-medium">Attendance CA</th>
                  <th className="px-3 py-3 font-medium">Manual CA</th>
                  <th className="px-3 py-3 font-medium">Total CA</th>
                </tr>
              </thead>
              <tbody>
                {summary.students.map((student) => (
                  <tr key={student.studentId} className="border-t border-[#edf1ee]">
                    <td className="px-3 py-3 font-mono">{student.indexNumber}</td>
                    <td className="px-3 py-3">{student.fullName}</td>
                    <td className="px-3 py-3">{student.weeksAttended}</td>
                    <td className="px-3 py-3">{student.scheduledWeeks}</td>
                    <td className="px-3 py-3">{student.lecturerAbsentWeeks}</td>
                    <td className="px-3 py-3">{student.effectiveWeeks}</td>
                    <td className="px-3 py-3 font-semibold">{student.caScore5}</td>
                    <td className="px-3 py-3">{student.attendanceCaScore}</td>
                    <td className="px-3 py-3">{student.manualCaContribution}</td>
                    <td className="px-3 py-3">{student.totalCaContribution}</td>
                  </tr>
                ))}
                {!summary.students.length && (
                  <tr>
                    <td colSpan={10} className="px-3 py-6 text-center text-[#718078]">
                      No active students are enrolled in this cohort.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </section>
  );
}
