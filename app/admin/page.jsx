"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import BrandLogo from "../BrandLogo";
import LecturerAttendanceSummary from "./LecturerAttendanceSummary";

const emptyFaculty = {
  name: "",
  code: "",
  campus: "City Campus",
  geofenceLatitude: "",
  geofenceLongitude: "",
  geofenceRadiusMeters: "120",
  loginUsername: "",
  password: "",
  isActive: true,
};
const campuses = ["City Campus", "Dungu Campus", "Nyankpala Campus"];

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "The request could not be completed.");
  return body;
}

export default function AdminHomePage() {
  const router = useRouter();
  const [faculties, setFaculties] = useState([]);
  const [role, setRole] = useState("");
  const [campus, setCampus] = useState("All campuses");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [form, setForm] = useState(emptyFaculty);

  useEffect(() => {
    let cancelled = false;
    requestJson("/api/admin/faculties", { cache: "no-store" })
      .then((result) => {
        if (cancelled) return;
        setRole(result.role);
        if (result.role === "faculty_admin") router.replace(`/admin/faculties/${result.faculty.id}`);
        else if (result.role === "department_admin") router.replace(`/admin/departments/${result.departmentId}`);
        else if (result.role === "course_rep") router.replace(`/admin/cohorts/${result.cohortId}`);
        else setFaculties(result.faculties ?? []);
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
  }, [router]);

  function openCreate() {
    setEditingId("");
    setForm(emptyFaculty);
    setError("");
    setModalOpen(true);
  }

  function openEdit(faculty) {
    setEditingId(String(faculty.id));
    setForm({
      name: faculty.name,
      code: faculty.code,
      campus: faculty.campus,
      geofenceLatitude: faculty.geofence_latitude ?? "",
      geofenceLongitude: faculty.geofence_longitude ?? "",
      geofenceRadiusMeters: String(faculty.geofence_radius_meters ?? 120),
      loginUsername: faculty.login_username,
      password: "",
      isActive: faculty.is_active,
    });
    setError("");
    setModalOpen(true);
  }

  async function submitFaculty(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await requestJson("/api/admin/faculties", {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify({
          ...form,
          id: editingId ? Number(editingId) : undefined,
          code: form.code.toUpperCase(),
          loginUsername: form.loginUsername.toLowerCase(),
          geofenceLatitude: form.geofenceLatitude === "" ? null : Number(form.geofenceLatitude),
          geofenceLongitude: form.geofenceLongitude === "" ? null : Number(form.geofenceLongitude),
          geofenceRadiusMeters: Number(form.geofenceRadiusMeters),
          password: form.password || undefined,
        }),
      });
      setModalOpen(false);
      const result = await requestJson("/api/admin/faculties", { cache: "no-store" });
      setFaculties(result.faculties ?? []);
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

  const visibleFaculties = campus === "All campuses"
    ? faculties
    : faculties.filter((faculty) => faculty.campus === campus);

  return (
    <main className="min-h-screen bg-[#f3f5f4] text-[#172b27]">
      <header className="border-b border-[#dce4df] bg-white">
        <div className="mx-auto flex min-h-[72px] max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
          <BrandLogo className="h-10 w-auto max-w-[55vw]" />
          <button type="button" onClick={signOut} className="min-h-10 border border-[#cbd6d0] px-4 text-sm font-medium hover:bg-[#f4f7f5]">
            Sign out
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.15em] text-[#55766a]">Faculty / Dean · University for Development Studies</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Faculties &amp; Schools</h1>
            <p className="mt-2 text-sm text-[#64756e]">Choose a UDS faculty to view departments and quality assurance insights.</p>
          </div>
          <button type="button" onClick={openCreate} className="min-h-11 bg-[#245c4b] px-5 text-sm font-semibold text-white">
            + New Faculty
          </button>
        </div>

        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[#718078]">{faculties.length} faculties and schools</p>
          <label className="flex items-center gap-2 text-sm font-medium">
            Campus
            <select value={campus} onChange={(event) => setCampus(event.target.value)} className="h-10 border border-[#bdcbc4] bg-white px-3">
              <option>All campuses</option>
              {campuses.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
        </div>

        {error && <p role="alert" className="mb-5 border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error}</p>}
        {loading ? (
          <p className="border border-[#d6dfda] bg-white px-5 py-6 text-sm text-[#718078]">Loading UDS faculties...</p>
        ) : visibleFaculties.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleFaculties.map((faculty) => (
              <article key={faculty.id} className="border border-[#d6dfda] bg-white p-6 transition hover:border-[#9cb4a8]">
                <a href={`/admin/faculties/${faculty.id}`} className="block rounded-sm outline-none focus:ring-2 focus:ring-[#245c4b]">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#55766a]">{faculty.code}</p>
                      <h2 className="mt-2 text-xl font-semibold">{faculty.name}</h2>
                    </div>
                    {!faculty.is_active && <span className="bg-[#eff2f0] px-2 py-1 text-xs text-[#718078]">Inactive</span>}
                  </div>
                  <span className="mt-4 inline-flex bg-[#e8f2ed] px-2.5 py-1 text-xs font-semibold text-[#245c4b]">{faculty.campus}</span>
                  <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[#edf1ee] pt-4">
                    <div><p className="text-xs text-[#718078]">Departments</p><p className="mt-1 text-lg font-semibold">{faculty.department_count}</p></div>
                    <div><p className="text-xs text-[#718078]">Students</p><p className="mt-1 text-lg font-semibold">{faculty.student_count}</p></div>
                  </div>
                </a>
                <button type="button" onClick={() => openEdit(faculty)} className="mt-4 text-sm font-medium text-[#245c4b] underline underline-offset-4">
                  Manage Faculty / Dean account
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="border border-dashed border-[#bdcbc4] bg-white px-6 py-12 text-center">
            <h2 className="text-lg font-semibold">{faculties.length ? "No faculties at this campus" : "No faculties configured"}</h2>
            <p className="mt-2 text-sm text-[#718078]">Create or choose a faculty to organize UDS departments.</p>
          </div>
        )}
        {role === "super_admin" && <LecturerAttendanceSummary />}
      </div>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#10231fcc] p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setModalOpen(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="faculty-dialog-title"
            className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden border border-[#d6dfda] bg-white shadow-xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[#edf1ee] px-6 py-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#55766a]">Faculty / Dean accounts</p>
                <h2 id="faculty-dialog-title" className="mt-1 text-2xl font-semibold">{editingId ? "Manage faculty" : "New faculty / school"}</h2>
              </div>
              <button type="button" aria-label="Close dialog" onClick={() => setModalOpen(false)} className="size-9 border border-[#bdcbc4] text-lg">×</button>
            </div>

            <form className="flex min-h-0 flex-1 flex-col" onSubmit={submitFaculty}>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
                <label className="block text-sm font-medium">Faculty / School name
                  <input required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
                </label>
                <label className="block text-sm font-medium">Faculty code
                  <input required minLength={2} maxLength={12} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3 uppercase" />
                </label>
                <label className="block text-sm font-medium">Campus
                  <select value={form.campus} onChange={(event) => setForm({ ...form, campus: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] bg-white px-3">
                    {campuses.map((item) => <option key={item}>{item}</option>)}
                  </select>
                </label>
                <fieldset className="space-y-3 border-t border-[#edf1ee] pt-3">
                  <legend className="text-sm font-semibold">Attendance geofence</legend>
                  <p className="text-xs font-normal text-[#718078]">Set the campus center coordinates. Sign-in remains disabled until both coordinates are set.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-medium">Latitude
                      <input type="number" step="any" min="-90" max="90" value={form.geofenceLatitude} onChange={(event) => setForm({ ...form, geofenceLatitude: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
                    </label>
                    <label className="block text-sm font-medium">Longitude
                      <input type="number" step="any" min="-180" max="180" value={form.geofenceLongitude} onChange={(event) => setForm({ ...form, geofenceLongitude: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
                    </label>
                  </div>
                  <label className="block text-sm font-medium">Geofence radius (metres)
                    <input required type="number" min="80" max="150" value={form.geofenceRadiusMeters} onChange={(event) => setForm({ ...form, geofenceRadiusMeters: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
                  </label>
                </fieldset>
                <label className="block text-sm font-medium">Faculty / Dean login username
                  <input required minLength={3} maxLength={40} autoComplete="username" value={form.loginUsername} onChange={(event) => setForm({ ...form, loginUsername: event.target.value.toLowerCase() })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
                </label>
                <label className="block text-sm font-medium">{editingId ? "Set / reset password (optional)" : "Initial password"}
                  <input type="password" required={!editingId} minLength={12} maxLength={256} autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
                  <span className="mt-1 block text-xs font-normal text-[#718078]">At least 12 characters. Leave blank to keep the current password.</span>
                </label>
                {editingId && <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} />Account active</label>}
                {error && <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-3 py-2 text-sm text-[#8f3029]">{error}</p>}
              </div>

              <div className="sticky bottom-0 z-10 flex shrink-0 justify-end gap-3 border-t border-[#edf1ee] bg-white px-6 py-4">
                <button type="button" onClick={() => setModalOpen(false)} className="min-h-10 border border-[#bdcbc4] px-4 text-sm">Cancel</button>
                <button type="submit" disabled={saving} className="min-h-10 bg-[#245c4b] px-5 text-sm font-semibold text-white disabled:opacity-60">
                  {saving ? "Saving..." : editingId ? "Save faculty" : "Create faculty"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}