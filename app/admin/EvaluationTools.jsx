"use client";

import { useEffect, useState } from "react";

const initialForm = { courseId: "", lecturerName: "", title: "End-of-Semester Lecturer Appraisal" };
const criteria = [
  ["clarity_average", "Clarity"],
  ["punctuality_average", "Punctuality"],
  ["materials_average", "Materials"],
  ["engagement_average", "Engagement"],
  ["fairness_average", "Fairness"],
];

async function requestJson(url, options = {}) {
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

export default function EvaluationTools({ auth, cohortId, courses, cohortIsActive }) {
  const [windows, setWindows] = useState([]);
  const [selectedWindowId, setSelectedWindowId] = useState("");
  const [details, setDetails] = useState(null);
  const [form, setForm] = useState(initialForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const baseUrl = `/api/admin/cohorts/${encodeURIComponent(cohortId)}/evaluations`;
  const canViewResults = auth?.role !== "course_rep";

  async function loadWindows() {
    const result = await requestJson(baseUrl, { cache: "no-store" });
    setWindows(result.windows);
  }

  useEffect(() => {
    let cancelled = false;
    requestJson(baseUrl, { cache: "no-store" })
      .then((result) => {
        if (!cancelled) setWindows(result.windows);
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError.message);
      });
    return () => {
      cancelled = true;
    };
  }, [baseUrl]);

  async function loadDetails(windowId) {
    setSelectedWindowId(windowId);
    setDetails(null);
    setError("");
    try {
      const result = await requestJson(`${baseUrl}/${encodeURIComponent(windowId)}`, { cache: "no-store" });
      setDetails(result);
    } catch (loadError) {
      setError(loadError.message);
    }
  }

  async function createWindow(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await requestJson(baseUrl, {
        method: "POST",
        body: JSON.stringify({
          ...form,
          courseId: Number(form.courseId),
        }),
      });
      setForm(initialForm);
      await loadWindows();
      setNotice("Evaluation link created and opened. Copy the student link from its card.");
    } catch (createError) {
      setError(createError.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleWindow(item) {
    const isOpen = !item.is_open;
    if (!isOpen && !window.confirm("Close this evaluation link? Students will no longer be able to submit.")) return;
    setBusy(true);
    setError("");
    try {
      await requestJson(`${baseUrl}/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ isOpen }),
      });
      await loadWindows();
      if (selectedWindowId === item.id) await loadDetails(item.id);
      setNotice(`Evaluation link ${isOpen ? "opened" : "closed"}.`);
    } catch (toggleError) {
      setError(toggleError.message);
    } finally {
      setBusy(false);
    }
  }

  async function copyLink(windowId) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/evaluate/${windowId}`);
      setNotice("Evaluation link copied.");
      setError("");
    } catch {
      setError("Could not copy the evaluation link. Open it and copy it manually.");
    }
  }

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error}</p>}
      {notice && <p role="status" className="border-l-2 border-[#25815d] bg-[#eef7f1] px-4 py-3 text-sm text-[#23724f]">{notice}</p>}

      {cohortIsActive && (
        <section className="border border-[#d6dfda] bg-white p-5 sm:p-6">
          <h2 className="text-xl font-semibold">{canViewResults ? "Open lecturer evaluation" : "Manage class evaluation links"}</h2>
          <p className="mt-1 text-sm text-[#718078]">Anyone with the persistent link can submit an anonymous evaluation while it is open.</p>
          <form onSubmit={createWindow} className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium">Course
              <select required value={form.courseId} onChange={(event) => {
                setForm((current) => ({ ...current, courseId: event.target.value }));
              }} className="mt-1 h-11 w-full border border-[#bdcbc4] bg-white px-3 text-sm">
                <option value="">Choose a course</option>
                {courses.map((course) => <option key={course.id} value={course.id}>{course.courseCode} · {course.courseName}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium">Lecturer name
              <input required maxLength={120} value={form.lecturerName} onChange={(event) => setForm({ ...form, lecturerName: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3 text-sm" />
            </label>
            <label className="block text-sm font-medium">Evaluation title
              <input required maxLength={160} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3 text-sm" />
            </label>
            <div className="sm:col-span-2">
              <button type="submit" disabled={busy || !courses.length} className="min-h-10 bg-[#064e3b] px-4 text-sm font-semibold text-white disabled:opacity-60">
                {busy ? "Opening..." : "Open evaluation window"}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="border border-[#d6dfda] bg-white">
        <div className="border-b border-[#e5ebe7] px-5 py-4">
          <h2 className="text-xl font-semibold">Evaluation windows</h2>
          <p className="mt-1 text-sm text-[#718078]">Breakdowns and comments stay hidden until at least 5 responses are received.</p>
        </div>
        {windows.length ? (
          <div className="divide-y divide-[#edf1ee]">
            {windows.map((item) => (
              <article key={item.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold">{item.title}</h3>
                      <span className={`px-2 py-1 text-xs font-medium ${item.is_open ? "bg-[#e5f2eb] text-[#23724f]" : "bg-[#eff2f0] text-[#718078]"}`}>{item.is_open ? "Open" : "Closed"}</span>
                    </div>
                    <p className="mt-1 text-sm text-[#65756e]">{item.course_code} · {item.course_name} · {item.lecturer_name}</p>
                    {canViewResults && (
                      <p className="mt-2 text-sm text-[#41574e]">
                        {item.response_count} responses
                        {item.response_count >= 5 ? ` · Overall ${item.overall_average}/5` : " · Results hidden until 5 responses"}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-3 text-sm">
                    {canViewResults && item.response_count >= 5 && <button type="button" onClick={() => loadDetails(item.id)} className="font-medium text-[#245c4b] underline underline-offset-4">View anonymized results</button>}
                    <button type="button" disabled={busy} onClick={() => toggleWindow(item)} className="font-medium text-[#8f3029] underline underline-offset-4 disabled:opacity-50">
                      {item.is_open ? "Close link" : "Open link"}
                    </button>
                    <button type="button" onClick={() => copyLink(item.id)} className="font-medium text-[#245c4b] underline underline-offset-4">Copy student link</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="px-5 py-8 text-sm text-[#718078]">No evaluation windows have been opened for this cohort.</p>
        )}
      </section>

      {details && canViewResults && !details.resultsAvailable && (
        <p role="status" className="border-l-4 border-[#c28a20] bg-[#fff8e8] px-4 py-3 text-sm text-[#77520e]">
          Results and comments remain hidden until at least {details.minimumResponseCount} evaluations have been submitted.
        </p>
      )}

      {details?.resultsAvailable && canViewResults && (
        <section className="border border-[#d6dfda] bg-white">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e5ebe7] p-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[#55766a]">Anonymous results</p>
              <h2 className="mt-1 text-xl font-semibold">{details.window.title}</h2>
              <p className="mt-1 text-sm text-[#65756e]">{details.window.course_code} · {details.window.lecturer_name}</p>
            </div>
            <div className="flex gap-3">
              <a href={`${baseUrl}/${encodeURIComponent(selectedWindowId)}/export`} className="min-h-9 border border-[#bdcbc4] px-3 py-2 text-sm font-medium text-[#245c4b]">Export anonymous CSV</a>
              <button type="button" onClick={() => setDetails(null)} className="size-9 border border-[#bdcbc4] text-lg" aria-label="Close evaluation results">×</button>
            </div>
          </div>
          <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
            {criteria.map(([key, label]) => (
              <div key={key} className="border border-[#edf1ee] p-4">
                <p className="text-sm text-[#718078]">{label}</p>
                <p className="mt-1 text-xl font-semibold">{details.summary[key] ?? "—"} <span className="text-sm font-normal text-[#718078]">/ 5</span></p>
              </div>
            ))}
          </div>
          <div className="mx-5 mb-5 border-t border-[#edf1ee] pt-4">
            <p className="text-sm font-semibold">Overall average: {details.summary.overall_average ?? "—"} / 5 · {details.summary.response_count} responses</p>
          </div>
          <div className="border-t border-[#e5ebe7] p-5">
            <h3 className="font-semibold">Anonymized comments</h3>
            {details.comments.length ? (
              <ul className="mt-3 space-y-3">
                {details.comments.map((text, index) => <li key={`${index}-${text.slice(0, 20)}`} className="border-l-2 border-[#10b981] bg-[#f7faf8] px-4 py-3 text-sm text-[#41574e]">{text}</li>)}
              </ul>
            ) : <p className="mt-2 text-sm text-[#718078]">No written comments were submitted.</p>}
          </div>
        </section>
      )}
    </div>
  );
}
