"use client";

import { useEffect, useMemo, useState } from "react";

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "The request could not be completed.");
  return body;
}

const statusNames = {
  active: "Active",
  withheld: "Withheld",
  deferred: "Deferred",
  dropped: "Dropped",
  graduated: "Graduated",
};
const promotionStatuses = new Set(["active", "withheld", "deferred", "dropped"]);

export default function CohortPromotion({ cohort, cohorts, onClose, onComplete }) {
  const [students, setStudents] = useState([]);
  const [total, setTotal] = useState(0);
  const [updates, setUpdates] = useState({});
  const [targetChoice, setTargetChoice] = useState(() => {
    const level = Number(cohort.level) + 100;
    const matches = cohorts.filter((item) =>
      Number(item.department_id) === Number(cohort.department_id) &&
      Number(item.level) === level &&
      item.program_code === cohort.program_code &&
      item.stream === cohort.stream &&
      item.entry_year === cohort.entry_year
    );
    const existing = matches.find((item) => item.is_active) ?? matches[0];
    return existing ? String(existing.id) : "create";
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const nextLevel = Number(cohort.level) + 100;
  const isFinalLevel = Number(cohort.level) === 400;
  const availableTargets = useMemo(
    () => cohorts.filter((item) =>
      Number(item.department_id) === Number(cohort.department_id) &&
      Number(item.level) === nextLevel &&
      item.program_code === cohort.program_code &&
      item.stream === cohort.stream &&
      item.entry_year === cohort.entry_year
    ),
    [cohort, cohorts, nextLevel],
  );
  const queuedStudents = students.filter((student) =>
    student.status === "active" && !updates[student.id]
  );
  const excludedStudents = students.filter((student) =>
    ["withheld", "deferred", "dropped"].includes(student.status) ||
    (student.status === "active" && updates[student.id])
  );
  const graduatedStudents = students.filter((student) => student.status === "graduated");
  const archivedTargetExists = availableTargets.some((target) => !target.is_active);
  const selectedTarget = availableTargets.find((target) => String(target.id) === targetChoice);
  const selectedTargetIsArchived = selectedTarget && !selectedTarget.is_active;
  const invalidTargetChoice = !isFinalLevel && targetChoice !== "create" && !selectedTarget;

  useEffect(() => {
    let cancelled = false;
    requestJson(`/api/admin/cohorts/${cohort.id}/students?limit=5000`)
      .then((result) => {
        if (cancelled) return;
        setStudents(result.students);
        setTotal(result.total);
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
  }, [cohort.id]);

  function setQueuedStatus(student, status) {
    if (!promotionStatuses.has(status)) {
      setError("Select a valid promotion status.");
      return;
    }

    setUpdates((current) => {
      const next = { ...current };
      if (status === "active") {
        delete next[student.id];
      } else {
        next[student.id] = {
          status,
          statusNote: current[student.id]?.statusNote ?? student.status_note ?? "",
        };
      }
      return next;
    });
  }

  function updateNote(studentId, statusNote) {
    setUpdates((current) => ({
      ...current,
      [studentId]: { ...current[studentId], statusNote },
    }));
  }

  async function submitPromotion(event) {
    event.preventDefault();
    if (!isFinalLevel && !queuedStudents.length) {
      setError("At least one active student must remain queued for promotion.");
      return;
    }
    if (invalidTargetChoice) {
      setError("Select a valid next level cohort.");
      return;
    }
    if (!isFinalLevel && (selectedTargetIsArchived || (targetChoice === "create" && archivedTargetExists))) {
      setError("A matching next level cohort is archived. Reactivate it before promoting students.");
      return;
    }
    if (total > students.length) {
      setError("The complete roster could not be loaded. Refresh before promoting this cohort.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await requestJson(`/api/admin/cohorts/${cohort.id}/promote`, {
        method: "POST",
        body: JSON.stringify({
          ...(isFinalLevel
            ? {}
            : targetChoice === "create"
              ? { createNextCohort: true }
              : { targetCohortId: Number(targetChoice) }),
          statusUpdates: Object.entries(updates).map(([studentId, update]) => ({
            studentId: Number(studentId),
            status: update.status,
            statusNote: update.statusNote,
          })),
        }),
      });
      onComplete(result.message);
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10231fcc] p-4" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) onClose();
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="promotion-title" className="flex max-h-[92vh] w-full max-w-3xl flex-col border border-[#d6dfda] bg-white shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#edf1ee] p-5 sm:p-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#55766a]">Department / HOD workflow</p>
            <h2 id="promotion-title" className="mt-1 text-2xl font-semibold">Promote Class</h2>
            <p className="mt-1 text-sm text-[#718078]">{cohort.name}</p>
          </div>
          <button type="button" aria-label="Close dialog" disabled={saving} onClick={onClose} className="size-9 border border-[#bdcbc4] text-lg disabled:opacity-50">×</button>
        </div>

        <form onSubmit={submitPromotion} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
            {error && <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error}</p>}
            {isFinalLevel ? (
              <p className="border-l-2 border-[#25815d] bg-[#eef7f1] px-4 py-3 text-sm text-[#23724f]">
                Active students will be marked Graduated and this cohort will be archived. Withheld, deferred, and dropped students will remain unchanged.
              </p>
            ) : (
              <label className="block text-sm font-medium">
                Target Level {nextLevel} cohort
                <select
                  value={targetChoice}
                  onChange={(event) => setTargetChoice(event.target.value)}
                  className="mt-1 h-11 w-full border border-[#bdcbc4] bg-white px-3"
                >
                  <option value="create">Create next level cohort automatically</option>
                  {availableTargets.map((target) => (
                    <option key={target.id} value={target.id} disabled={!target.is_active}>
                      {target.name}{target.is_active ? "" : " (Archived — reactivate first)"}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-xs font-normal text-[#718078]">
                  The target must match this department, program, stream, and entry year.
                </span>
              </label>
            )}

            {loading ? (
              <p className="py-5 text-sm text-[#718078]">Loading the complete student roster...</p>
            ) : (
              <>
                <section>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <h3 className="font-semibold">Active students queued for promotion</h3>
                    <span className="text-sm text-[#718078]">{queuedStudents.length}</span>
                  </div>
                  <div className="max-h-64 overflow-auto border border-[#edf1ee]">
                    {queuedStudents.map((student) => (
                        <div key={student.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf1ee] px-3 py-2 text-sm last:border-0">
                          <span><span className="font-mono">{student.index_number}</span><span className="ml-3 text-[#65756e]">{student.full_name}</span></span>
                          <select
                            aria-label={`Promotion status for ${student.index_number}`}
                            value={updates[student.id]?.status ?? "active"}
                            onChange={(event) => setQueuedStatus(student, event.target.value)}
                            className="h-9 border border-[#bdcbc4] bg-white px-2"
                          >
                            <option value="active">Promote</option>
                            <option value="withheld">Exclude: Withheld</option>
                            <option value="deferred">Exclude: Deferred</option>
                            <option value="dropped">Exclude: Dropped</option>
                          </select>
                        </div>
                    ))}
                    {!queuedStudents.length && (
                      <p className="p-3 text-sm text-[#718078]">No active students are queued.</p>
                    )}
                  </div>
                </section>

                <section>
                  <h3 className="mb-2 font-semibold">Excluded from Promotion</h3>
                  <div className="max-h-48 overflow-auto border border-[#edf1ee]">
                    {excludedStudents.map((student) => {
                      const update = updates[student.id];
                      return (
                        <div key={student.id} className="flex flex-wrap items-center gap-3 border-b border-[#edf1ee] px-3 py-2 text-sm last:border-0">
                          <span className="font-mono">{student.index_number}</span>
                          <span className="text-[#65756e]">{student.full_name}</span>
                          {update ? (
                            <>
                              <select
                                aria-label={`Promotion status for ${student.index_number}`}
                                value={update.status}
                                onChange={(event) => setQueuedStatus(student, event.target.value)}
                                className="h-9 border border-[#bdcbc4] bg-white px-2"
                              >
                                <option value="active">Include in promotion</option>
                                <option value="withheld">Withheld</option>
                                <option value="deferred">Deferred</option>
                                <option value="dropped">Dropped</option>
                              </select>
                              <input
                                aria-label={`Status note for ${student.index_number}`}
                                maxLength={500}
                                value={update.statusNote}
                                onChange={(event) => updateNote(student.id, event.target.value)}
                                placeholder="Optional status note"
                                className="h-9 w-full border border-[#bdcbc4] px-2 sm:w-56"
                              />
                            </>
                          ) : (
                            <span className="ml-auto bg-[#fff4df] px-2 py-1 text-xs font-semibold text-[#77520e]">
                              {statusNames[student.status]}
                            </span>
                          )}
                        </div>
                      );
                    })}
                    {!excludedStudents.length && <p className="p-3 text-sm text-[#718078]">No withheld, deferred, or dropped students.</p>}
                  </div>
                  {graduatedStudents.length > 0 && (
                    <p className="mt-2 text-xs text-[#718078]">{graduatedStudents.length} already-graduated students are not included.</p>
                  )}
                </section>
                {total > students.length && (
                  <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">
                    This roster exceeds the 5,000-student preview limit. Refresh or contact support before promoting.
                  </p>
                )}
              </>
            )}
          </div>

          <div className="flex justify-end gap-3 border-t border-[#edf1ee] p-5 sm:p-6">
            <button type="button" disabled={saving} onClick={onClose} className="min-h-10 border border-[#bdcbc4] px-4 text-sm">Cancel</button>
            <button type="submit" disabled={loading || saving || total > students.length || invalidTargetChoice || selectedTargetIsArchived || (targetChoice === "create" && archivedTargetExists)} className="min-h-10 bg-[#245c4b] px-5 text-sm font-semibold text-white disabled:opacity-50">
              {saving ? "Promoting..." : isFinalLevel ? "Graduate Active Students & Archive" : "Promote Active Students"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
