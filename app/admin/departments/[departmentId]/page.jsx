"use client";

import { use, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import BrandLogo from "../../../BrandLogo";
import LecturerAttendanceSummary from "../../LecturerAttendanceSummary";

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "The request could not be completed.");
  return body;
}

export default function DepartmentPage({ params }) {
  const { departmentId } = use(params);
  const router = useRouter();
  const [data, setData] = useState(null);
  const [authRole, setAuthRole] = useState("");
  const [facultyId, setFacultyId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ level: "100", stream: "Regular", entryYear: "", programCode: "" });

  async function loadDepartment() {
    const result = await requestJson(`/api/admin/departments/${departmentId}`, { cache: "no-store" });
    setData(result);
    setForm((current) => ({ ...current, programCode: result.department.code }));
  }

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      requestJson(`/api/admin/departments/${departmentId}`, { cache: "no-store" }),
      requestJson("/api/admin/departments", { cache: "no-store" }),
    ])
      .then(([departmentData, accountData]) => {
        if (cancelled) return;
        setData(departmentData);
        setAuthRole(accountData.role);
        setFacultyId(accountData.facultyId ?? null);
        setForm((current) => ({
          ...current,
          programCode: departmentData.department.code,
        }));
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
  }, [departmentId]);

  const levels = useMemo(() => {
    const grouped = new Map();
    for (const cohort of data?.cohorts ?? []) {
      if (!grouped.has(cohort.level)) grouped.set(cohort.level, []);
      grouped.get(cohort.level).push(cohort);
    }
    return [...grouped.entries()].sort(([left], [right]) => left - right);
  }, [data?.cohorts]);

  async function submitLevel(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await requestJson(`/api/admin/departments/${departmentId}/cohorts`, {
        method: "POST",
        body: JSON.stringify({
          ...form,
          programCode: form.programCode.toUpperCase(),
          level: Number(form.level),
        }),
      });
      setModalOpen(false);
      setForm({ level: "100", stream: "Regular", entryYear: "", programCode: data.department.code });
      await loadDepartment();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    try {
      const response = await fetch("/api/admin/logout", { method: "POST" });
      if (!response.ok) throw new Error("Sign out failed. Please try again.");
      router.replace("/admin/login");
    } catch (signOutError) {
      setError(signOutError.message);
    }
  }

  return (
    <main className="min-h-screen bg-[#f3f5f4] text-[#172b27]">
      <header className="border-b border-[#dce4df] bg-white">
        <div className="mx-auto flex min-h-[72px] max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
          <div className="flex items-center gap-3">
            <BrandLogo className="h-10 w-auto max-w-[55vw]" />
          </div>
          <button type="button" onClick={signOut} className="min-h-10 border border-[#cbd6d0] px-4 text-sm font-medium hover:bg-[#f4f7f5]">Sign out</button>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-5 py-9 sm:px-8 sm:py-12">
        <div className="mb-7">
          {authRole === "super_admin" && (
            <a href="/admin" className="mb-4 inline-block text-sm font-medium text-[#245c4b] underline underline-offset-4">← All faculties</a>
          )}
          {authRole === "faculty_admin" && facultyId && (
            <a href={`/admin/faculties/${facultyId}`} className="mb-4 inline-block text-sm font-medium text-[#245c4b] underline underline-offset-4">← Faculty / Dean overview</a>
          )}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.15em] text-[#55766a]">
                {authRole === "super_admin" || authRole === "faculty_admin" ? "Faculty / Dean" : "Department / HOD"}
                {" · "}
                {data?.department.code ?? "Department"}
              </p>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{data?.department.name ?? "Department levels"}</h1>
              <p className="mt-2 text-sm text-[#64756e]">Choose a level and cohort to open its workspace.</p>
            </div>
            <button type="button" onClick={() => setModalOpen(true)} disabled={!data?.department.is_active} className="min-h-11 bg-[#245c4b] px-5 text-sm font-semibold text-white disabled:opacity-50">
              + Add Level
            </button>
          </div>
        </div>

        {authRole === "department_admin" && <LecturerAttendanceSummary />}

        {error && <p role="alert" className="mb-5 border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error}</p>}
        {loading ? (
          <p className="border border-[#d6dfda] bg-white px-5 py-6 text-sm text-[#718078]">Loading department levels...</p>
        ) : levels.length ? (
          <div className="space-y-7">
            {levels.map(([level, cohorts]) => (
              <section key={level}>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-xl font-semibold">Level {level}</h2>
                  <span className="text-sm text-[#718078]">{cohorts.length} {cohorts.length === 1 ? "cohort" : "cohorts"}</span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {cohorts.map((cohort) => (
                    <a
                      key={cohort.id}
                      href={`/admin/cohorts/${cohort.id}`}
                      className="group border border-[#d6dfda] bg-white p-5 transition hover:border-[#9cb4a8] hover:shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wide text-[#55766a]">{cohort.program_code} · {cohort.entry_year}</p>
                          <h3 className="mt-2 text-lg font-semibold group-hover:text-[#245c4b]">{cohort.name}</h3>
                          <p className="mt-1 text-sm text-[#718078]">{cohort.stream}</p>
                        </div>
                        {!cohort.is_active && <span className="bg-[#eff2f0] px-2 py-1 text-xs text-[#718078]">Archived</span>}
                      </div>
                      <div className="mt-5 flex gap-5 border-t border-[#edf1ee] pt-3 text-sm">
                        <span><strong>{cohort.student_count}</strong> students</span>
                        <span><strong>{cohort.course_count}</strong> courses</span>
                      </div>
                    </a>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="border border-dashed border-[#bdcbc4] bg-white px-6 py-12 text-center">
            <h2 className="text-lg font-semibold">No levels configured</h2>
            <p className="mt-2 text-sm text-[#718078]">Add a level to begin setting up its courses and student roster.</p>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10231fcc] p-4" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setModalOpen(false);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="level-dialog-title" className="w-full max-w-lg border border-[#d6dfda] bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#55766a]">Department levels</p>
                <h2 id="level-dialog-title" className="mt-1 text-2xl font-semibold">Add a level / cohort</h2>
              </div>
              <button type="button" aria-label="Close dialog" onClick={() => setModalOpen(false)} className="size-9 border border-[#bdcbc4] text-lg">×</button>
            </div>
            <form className="space-y-4" onSubmit={submitLevel}>
              <label className="block text-sm font-medium">Program code
                <input required minLength={2} maxLength={12} value={form.programCode} onChange={(event) => setForm({ ...form, programCode: event.target.value.toUpperCase() })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
              </label>
              <label className="block text-sm font-medium">Level
                <select value={form.level} onChange={(event) => setForm({ ...form, level: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] bg-white px-3">
                  {[100, 200, 300, 400].map((level) => <option key={level} value={level}>Level {level}</option>)}
                </select>
              </label>
              <label className="block text-sm font-medium">Stream
                <input required maxLength={40} value={form.stream} onChange={(event) => setForm({ ...form, stream: event.target.value })} placeholder="Regular, Top-Up, Weekend" className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
              </label>
              <label className="block text-sm font-medium">Entry year
                <input required minLength={2} maxLength={4} value={form.entryYear} onChange={(event) => setForm({ ...form, entryYear: event.target.value })} placeholder="24" className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
              </label>
              <label className="block text-sm font-medium">Display name (optional)
                <input maxLength={120} value={form.name ?? ""} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="BSc HRM Level 300" className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
              </label>
              {error && <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-3 py-2 text-sm text-[#8f3029]">{error}</p>}
              <div className="flex justify-end gap-3 border-t border-[#edf1ee] pt-4">
                <button type="button" onClick={() => setModalOpen(false)} className="min-h-10 border border-[#bdcbc4] px-4 text-sm">Cancel</button>
                <button type="submit" disabled={saving} className="min-h-10 bg-[#245c4b] px-5 text-sm font-semibold text-white disabled:opacity-60">{saving ? "Saving..." : "Add level"}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
