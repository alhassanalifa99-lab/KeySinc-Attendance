"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "The request could not be completed.");
  return body;
}

const emptyDepartment = { name: "", code: "", loginUsername: "", password: "" };

export default function AdminHomePage() {
  const router = useRouter();
  const [departments, setDepartments] = useState([]);
  const [role, setRole] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [form, setForm] = useState(emptyDepartment);

  async function loadDepartments() {
    const result = await requestJson("/api/admin/departments", { cache: "no-store" });
    setRole(result.role);
    if (result.role === "department_admin") {
      router.replace(`/admin/departments/${result.department.id}`);
      return;
    }
    if (result.role === "course_rep") {
      router.replace(`/admin/cohorts/${result.cohortId}`);
      return;
    }
    setDepartments(result.departments ?? []);
  }

  useEffect(() => {
    let cancelled = false;
    requestJson("/api/admin/departments", { cache: "no-store" })
      .then((result) => {
        if (cancelled) return;
        setRole(result.role);
        if (result.role === "department_admin") router.replace(`/admin/departments/${result.department.id}`);
        else if (result.role === "course_rep") router.replace(`/admin/cohorts/${result.cohortId}`);
        else setDepartments(result.departments ?? []);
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
    setForm(emptyDepartment);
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
          code: form.code.toUpperCase(),
          loginUsername: form.loginUsername.toLowerCase(),
          password: form.password || undefined,
          isActive: form.isActive ?? true,
        }),
      });
      setModalOpen(false);
      setForm(emptyDepartment);
      await loadDepartments();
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
            <span className="grid size-9 place-items-center bg-[#245c4b] text-sm font-bold text-white">K</span>
            <div>
              <p className="text-sm font-semibold">Keys Inc.</p>
              <p className="text-xs text-[#6b7a74]">Department attendance</p>
            </div>
          </div>
          <button type="button" onClick={signOut} className="min-h-10 border border-[#cbd6d0] px-4 text-sm font-medium hover:bg-[#f4f7f5]">
            Sign out
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.15em] text-[#55766a]">Super admin</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Departments</h1>
            <p className="mt-2 text-sm text-[#64756e]">Choose a department to view its levels and cohorts.</p>
          </div>
          {role === "super_admin" && (
            <button type="button" onClick={openCreate} className="min-h-11 bg-[#245c4b] px-5 text-sm font-semibold text-white">
              + New Department
            </button>
          )}
        </div>

        {error && <p role="alert" className="mb-5 border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error}</p>}

        {loading ? (
          <p className="border border-[#d6dfda] bg-white px-5 py-6 text-sm text-[#718078]">Loading departments...</p>
        ) : departments.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {departments.map((department) => (
              <article key={department.id} className="border border-[#d6dfda] bg-white p-6 transition hover:border-[#9cb4a8]">
                <a href={`/admin/departments/${department.id}`} className="block rounded-sm outline-none focus:ring-2 focus:ring-[#245c4b]">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#55766a]">{department.code}</p>
                      <h2 className="mt-2 text-xl font-semibold">{department.name}</h2>
                    </div>
                    {!department.is_active && <span className="bg-[#eff2f0] px-2 py-1 text-xs text-[#718078]">Inactive</span>}
                  </div>
                  <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#edf1ee] pt-4">
                    <div>
                      <p className="text-xs text-[#718078]">Levels</p>
                      <p className="mt-1 text-lg font-semibold">{department.level_count}</p>
                    </div>
                    <div>
                      <p className="text-xs text-[#718078]">Students</p>
                      <p className="mt-1 text-lg font-semibold">{department.student_count}</p>
                    </div>
                  </div>
                </a>
                {role === "super_admin" && (
                  <button type="button" onClick={() => openEdit(department)} className="mt-4 text-sm font-medium text-[#245c4b] underline underline-offset-4">
                    Manage department account
                  </button>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="border border-dashed border-[#bdcbc4] bg-white px-6 py-12 text-center">
            <h2 className="text-lg font-semibold">No departments yet</h2>
            <p className="mt-2 text-sm text-[#718078]">Create your first department to start organizing levels.</p>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10231fcc] p-4" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setModalOpen(false);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="department-dialog-title" className="w-full max-w-lg border border-[#d6dfda] bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#55766a]">Department accounts</p>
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
              <label className="block text-sm font-medium">Login username
                <input required minLength={3} maxLength={40} autoComplete="username" value={form.loginUsername} onChange={(event) => setForm({ ...form, loginUsername: event.target.value.toLowerCase() })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
              </label>
              <label className="block text-sm font-medium">{editingId ? "Set / reset password (optional)" : "Initial password"}
                <input type="password" required={!editingId} minLength={12} maxLength={256} autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
                <span className="mt-1 block text-xs font-normal text-[#718078]">At least 12 characters. Leave blank to keep the current password.</span>
              </label>
              {editingId && (
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} />
                  Account active
                </label>
              )}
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
    </main>
  );
}
