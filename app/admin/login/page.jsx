"use client";

import { useState } from "react";
import BrandLogo from "../../BrandLogo";

export default function AdminLoginPage() {
  const [role, setRole] = useState("super_admin");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [indexNumber, setIndexNumber] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSubmitting(true);

    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          role === "course_rep"
            ? { indexNumber, pin }
            : { role, username: ["faculty_admin", "department_admin"].includes(role) ? username : undefined, password },
        ),
      });
      const result = await response.json();

      if (!response.ok) {
        setError(result.error ?? "Sign in failed.");
        return;
      }

      const destination = new URLSearchParams(window.location.search).get("next");
      window.location.assign(destination?.startsWith("/admin") ? destination : result.redirectTo ?? "/admin");
    } catch {
      setError("Unable to sign in. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f3f5f4] px-5 py-12 text-[#172b27]">
      <section className="w-full max-w-md border border-[#d6dfda] bg-white px-8 py-10 shadow-[0_18px_60px_rgba(23,43,39,0.08)] sm:px-10">
        <div className="mb-9 border-b border-[#e5ebe7] pb-6">
          <BrandLogo className="mb-6 h-auto w-[230px] sm:w-[252px]" />
          <h1 className="text-3xl font-semibold tracking-tight">Attendance sign in</h1>
          <p className="mt-2 text-sm text-[#64756e]">Sign in as an Admin, Faculty / Dean, Department / HOD, or Course Rep.</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-2 gap-1 border border-[#bdcbc4] p-1 sm:grid-cols-4">
            {[
              ["super_admin", "Admin"],
              ["faculty_admin", "Faculty / Dean"],
              ["department_admin", "Department / HOD"],
              ["course_rep", "Course Rep"],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setRole(value)}
                className={`min-h-10 px-2 text-sm font-medium ${role === value ? "bg-[#245c4b] text-white" : "text-[#41574e]"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {role === "course_rep" ? (
            <>
              <div>
                <label htmlFor="rep-index" className="mb-2 block text-sm font-medium">Course Rep index number</label>
                <input
                  id="rep-index"
                  name="indexNumber"
                  autoComplete="username"
                  autoCapitalize="characters"
                  required
                  value={indexNumber}
                  onChange={(event) => setIndexNumber(event.target.value.toUpperCase())}
                  className="h-12 w-full border border-[#bdcbc4] bg-white px-3 text-base outline-none transition focus:border-[#245c4b] focus:ring-2 focus:ring-[#245c4b]/20"
                />
              </div>
              <div>
                <label htmlFor="rep-pin" className="mb-2 block text-sm font-medium">PIN</label>
                <input
                  id="rep-pin"
                  name="pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="current-password"
                  required
                  minLength={4}
                  maxLength={12}
                  value={pin}
                  onChange={(event) => setPin(event.target.value)}
                  className="h-12 w-full border border-[#bdcbc4] bg-white px-3 text-base outline-none transition focus:border-[#245c4b] focus:ring-2 focus:ring-[#245c4b]/20"
                />
              </div>
            </>
          ) : role === "department_admin" || role === "faculty_admin" ? (
            <>
              <div>
                <label htmlFor="department-username" className="mb-2 block text-sm font-medium">{role === "faculty_admin" ? "Faculty / Dean username" : "Department / HOD username"}</label>
                <input
                  id="department-username"
                  name="username"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(event) => setUsername(event.target.value.toLowerCase())}
                  className="h-12 w-full border border-[#bdcbc4] bg-white px-3 text-base outline-none transition focus:border-[#245c4b] focus:ring-2 focus:ring-[#245c4b]/20"
                />
              </div>
              <div>
                <label htmlFor="department-password" className="mb-2 block text-sm font-medium">{role === "faculty_admin" ? "Faculty / Dean password" : "Department / HOD password"}</label>
                <input
                  id="department-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="h-12 w-full border border-[#bdcbc4] bg-white px-3 text-base outline-none transition focus:border-[#245c4b] focus:ring-2 focus:ring-[#245c4b]/20"
                />
              </div>
            </>
          ) : (
            <div>
              <label htmlFor="admin-password" className="mb-2 block text-sm font-medium">Admin password</label>
              <input
                id="admin-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="h-12 w-full border border-[#bdcbc4] bg-white px-3 text-base outline-none transition focus:border-[#245c4b] focus:ring-2 focus:ring-[#245c4b]/20"
              />
            </div>
          )}

          {error && (
            <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-3 py-2 text-sm text-[#8f3029]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex h-12 w-full items-center justify-center bg-[#245c4b] px-4 text-sm font-semibold text-white transition hover:bg-[#194938] disabled:cursor-wait disabled:opacity-60"
          >
            {submitting ? "Signing in..." : "Sign in"}
          </button>
        </form>
      </section>
    </main>
  );
}