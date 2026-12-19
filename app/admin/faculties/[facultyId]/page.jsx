"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import BrandLogo from "../../../BrandLogo";
import LecturerAttendanceSummary from "../../LecturerAttendanceSummary";

const emptyDepartment = { name: "", code: "", loginUsername: "", password: "", isActive: true };

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "The request could not be completed.");
  return body;
}

export default function FacultyPage({ params }) {
  const { facultyId } = use(params);
  const router = useRouter();
  const [data, setData] = useState(null);
  const [lecturerSummary, setLecturerSummary] = useState(null);
  const [lecturersOpen, setLecturersOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [form, setForm] = useState(emptyDepartment);

  async function loadFaculty() {
    const [result, lecturerResult] = await Promise.all([
      requestJson(`/api/admin/faculties/${facultyId}`, { cache: "no-store" }),
      requestJson(`/api/admin/faculties/${facultyId}/lecturers`, { cache: "no-store" }),
    ]);
    setData(result);
    setLecturerSummary(lecturerResult);
  }

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      requestJson(`/api/admin/faculties/${facultyId}`, { cache: "no-store" }),
      requestJson(`/api/admin/faculties/${facultyId}/lecturers`, { cache: "no-store" }),
    ])
      .then(([result, lecturerResult]) => {
        if (!cancelled) setData(result);
        if (!cancelled) setLecturerSummary(lecturerResult);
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
  }, [facultyId]);

  function openCreate() {
    setEditingId("");
    setForm(emptyDepartment);
    setError("");
    setModalOpen(true);
  }

  function openEdit(department) {
    setEditingId(String(department.id));
    setForm({
      name: department.name,
      code: department.code,
      loginUsername: department.login_username,
      password: "",
      isActive: department.is_active,
    });
    setError("");
    setModalOpen(true);
  }

  async function submitDepartment(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await requestJson("/api/admin/departments", {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify({
          ...form,
          id: editingId ? Number(editingId) : undefined,
          facultyId: Number(facultyId),
          code: form.code.toUpperCase(),
          loginUsername: form.loginUsername.toLowerCase(),
          password: form.password || undefined,
        }),
      });
      setModalOpen(false);
      await loadFaculty();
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

  const summary = data?.summary;
  const kpis = [
    ["Departments", summary?.department_count ?? 0],
    ["Students", summary?.student_count ?? 0],
    ["Attendance rate", `${summary?.attendance_rate ?? 0}%`],
    ["Faculty lecturer GPA", lecturerSummary?.facultyGpa == null ? "— / 5.0" : `${lecturerSummary.facultyGpa} / 5.0`],
  ];

  return (
    <main className="min-h-screen bg-[#f3f5f4] text-[#172b27]">
      <header className="border-b border-[#dce4df] bg-white">
        <div className="mx-auto flex min-h-[72px] max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
          <BrandLogo className="h-10 w-auto max-w-[55vw]" />
          <button type="button" onClick={signOut} className="min-h-10 border border-[#cbd6d0] px-4 text-sm font-medium hover:bg-[#f4f7f5]">Sign out</button>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-5 py-9 sm:px-8 sm:py-12">
        {data?.role === "super_admin" && <a href="/admin" className="mb-5 inline-block text-sm font-medium text-[#245c4b] underline underline-offset-4">← All UDS faculties</a>}
        {error && <p role="alert" className="mb-5 border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error}</p>}
        {loading ? (
          <p className="border border-[#d6dfda] bg-white px-5 py-6 text-sm text-[#718078]">Loading faculty quality summary...</p>
        ) : data ? (
          <>
            <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.15em] text-[#55766a]">Faculty / Dean · {data.faculty.code} · {data.faculty.campus}</p>
                <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{data.faculty.name}</h1>
                <p className="mt-2 text-sm text-[#64756e]">Faculty departments and quality assurance overview.</p>
              </div>
              <a
                href={`/api/admin/reports/qa-pdf?facultyId=${encodeURIComponent(facultyId)}`}
                className="inline-flex min-h-11 items-center bg-[#064e3b] px-5 text-sm font-semibold text-white hover:bg-[#053f30]"
              >
                Download UDS Quality Assurance Report (PDF)
              </a>
            </div>

            <section aria-label="Faculty summary" className="mb-9 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {kpis.map(([label, value]) => (
                <article key={label} className="border border-[#d6dfda] bg-white p-5">
                  <p className="text-xs font-medium text-[#718078]">{label}</p>
                  <p className="mt-2 text-2xl font-semibold">{value}</p>
                </article>
              ))}
            </section>

            <LecturerAttendanceSummary facultyId={facultyId} />

            <section aria-label="Lecturer GPA alerts" className="mb-9 border border-[#d6dfda] bg-white p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold">Lecturer GPA alerts</h2>
                  <p className="mt-1 text-sm text-[#718078]">
                    Closed evaluation windows · threshold {lecturerSummary?.threshold ?? "—"} / 5.0
                  </p>
                </div>
                <button type="button" onClick={() => setLecturersOpen(true)} className="min-h-10 border border-[#bdcbc4] px-4 text-sm font-medium text-[#245c4b]">
                  View All Lecturers
                </button>
              </div>
              {lecturerSummary?.lecturers?.some((lecturer) => lecturer.belowThreshold) ? (
                <ul className="mt-4 divide-y divide-[#edf1ee] border-t border-[#edf1ee]">
                  {lecturerSummary.lecturers.filter((lecturer) => lecturer.belowThreshold).map((lecturer) => (
                    <li key={lecturer.name} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <p className="font-medium">{lecturer.name}</p>
                        <p className="mt-1 text-sm text-[#718078]">Check with the HOD for anonymized evaluation details.</p>
                      </div>
                      <span className="bg-[#fff0ee] px-2.5 py-1 text-sm font-semibold text-[#8f3029]">{lecturer.gpa} / 5.0</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 border-t border-[#edf1ee] pt-4 text-sm text-[#718078]">
                  {lecturerSummary?.lecturers?.length ? "No evaluated lecturers are below the configured threshold." : "No completed lecturer evaluations are available yet."}
                </p>
              )}
            </section>

            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold">Departments</h2>
                <p className="mt-1 text-sm text-[#718078]">Open a department to view its levels and cohorts.</p>
              </div>
              <button type="button" onClick={openCreate} disabled={!data.faculty.is_active} className="min-h-10 bg-[#245c4b] px-4 text-sm font-semibold text-white disabled:opacity-50">
                + Add Department
              </button>
            </div>
            {data.departments.length ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {data.departments.map((department) => (
                  <article key={department.id} className="border border-[#d6dfda] bg-white p-5">
                    <a href={`/admin/departments/${department.id}`} className="block">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#55766a]">{department.code}</p>
                          <h3 className="mt-2 text-lg font-semibold">{department.name}</h3>
                        </div>
                        {!department.is_active && <span className="bg-[#eff2f0] px-2 py-1 text-xs text-[#718078]">Inactive</span>}
                      </div>
                      <div className="mt-4 flex gap-5 border-t border-[#edf1ee] pt-3 text-sm text-[#65756e]">
                        <span><strong className="text-[#172b27]">{department.cohort_count}</strong> cohorts</span>
                        <span><strong className="text-[#172b27]">{department.student_count}</strong> students</span>
                      </div>
                    </a>
                    <button type="button" onClick={() => openEdit(department)} className="mt-4 text-sm font-medium text-[#245c4b] underline underline-offset-4">
                      Manage Department / HOD account
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <div className="border border-dashed border-[#bdcbc4] bg-white px-6 py-12 text-center">
                <h3 className="text-lg font-semibold">No departments yet</h3>
                <p className="mt-2 text-sm text-[#718078]">Add a department to begin organizing cohorts.</p>
              </div>
            )}
          </>
        ) : null}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10231fcc] p-4" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setModalOpen(false);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="department-dialog-title" className="w-full max-w-lg border border-[#d6dfda] bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#55766a]">Department / HOD accounts</p>
                <h2 id="department-dialog-title" className="mt-1 text-2xl font-semibold">{editingId ? "Manage department" : "New department"}</h2>
              </div>
              <button type="button" aria-label="Close dialog" onClick={() => setModalOpen(false)} className="size-9 border border-[#bdcbc4] text-lg">×</button>
            </div>
            <form className="space-y-4" onSubmit={submitDepartment}>
              <label className="block text-sm font-medium">Department name
                <input required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
              </label>
              <label className="block text-sm font-medium">Department code
                <input required minLength={2} maxLength={12} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3 uppercase" />
              </label>
              <label className="block text-sm font-medium">Department / HOD username
                <input required minLength={3} maxLength={40} autoComplete="username" value={form.loginUsername} onChange={(event) => setForm({ ...form, loginUsername: event.target.value.toLowerCase() })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
              </label>
              <label className="block text-sm font-medium">{editingId ? "Set / reset password (optional)" : "Initial password"}
                <input type="password" required={!editingId} minLength={12} maxLength={256} autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
                <span className="mt-1 block text-xs font-normal text-[#718078]">At least 12 characters. Leave blank to keep the current password.</span>
              </label>
              {editingId && <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} />Account active</label>}
              {error && <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-3 py-2 text-sm text-[#8f3029]">{error}</p>}
              <div className="flex justify-end gap-3 border-t border-[#edf1ee] pt-4">
                <button type="button" onClick={() => setModalOpen(false)} className="min-h-10 border border-[#bdcbc4] px-4 text-sm">Cancel</button>
                <button type="submit" disabled={saving} className="min-h-10 bg-[#245c4b] px-5 text-sm font-semibold text-white disabled:opacity-60">
                  {saving ? "Saving..." : editingId ? "Save account" : "Create department"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {lecturersOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10231fcc] p-4" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setLecturersOpen(false);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="lecturers-dialog-title" className="max-h-[85vh] w-full max-w-3xl overflow-y-auto border border-[#d6dfda] bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#55766a]">Completed evaluation windows</p>
                <h2 id="lecturers-dialog-title" className="mt-1 text-2xl font-semibold">All evaluated lecturers</h2>
                <p className="mt-1 text-sm text-[#718078]">Threshold: {lecturerSummary?.threshold ?? "—"} / 5.0</p>
              </div>
              <button type="button" aria-label="Close lecturer list" onClick={() => setLecturersOpen(false)} className="size-9 border border-[#bdcbc4] text-lg">×</button>
            </div>
            {lecturerSummary?.lecturers?.length ? (
              <div className="overflow-x-auto border border-[#edf1ee]">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="bg-[#f8faf8] text-xs uppercase tracking-wide text-[#718078]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Lecturer</th>
                      <th className="px-4 py-3 font-medium">Lecturer GPA</th>
                      <th className="px-4 py-3 font-medium">Closed windows</th>
                      <th className="px-4 py-3 font-medium">Responses</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lecturerSummary.lecturers.map((lecturer) => (
                      <tr key={lecturer.name} className="border-t border-[#edf1ee]">
                        <td className="px-4 py-3">{lecturer.name}</td>
                        <td className="px-4 py-3 font-semibold">{lecturer.gpa} / 5.0 {lecturer.belowThreshold && <span className="ml-1 text-xs text-[#8f3029]">Below threshold</span>}</td>
                        <td className="px-4 py-3">{lecturer.closedWindows}</td>
                        <td className="px-4 py-3">{lecturer.responseCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="border border-dashed border-[#bdcbc4] px-5 py-8 text-center text-sm text-[#718078]">No completed lecturer evaluations are available yet.</p>}
          </section>
        </div>
      )}
    </main>
  );
}
