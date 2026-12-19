"use client";

import { useEffect, useState } from "react";

const initialForm = { courseId: "", title: "", maxScore: "100", isCompleted: false, scoreText: "" };

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "The request could not be completed.");
  return body;
}

function parseScoreText(value, maxScore) {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const [indexNumber, score, ...extra] = line.split(/[,\t]/).map((item) => item.trim());
    if (!indexNumber || !score || extra.length) {
      throw new Error("Enter scores as one index number and score per line, separated by a comma or tab.");
    }
    const parsedScore = Number(score);
    if (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > maxScore) {
      throw new Error(`Manual scores must be between zero and the maximum score (${maxScore}).`);
    }
    return { indexNumber, score: parsedScore };
  });
}

export default function AssessmentTools({ cohortId, courses }) {
  const [data, setData] = useState({ assessments: [], students: [] });
  const [form, setForm] = useState({ ...initialForm, courseId: String(courses[0]?.id ?? "") });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const url = `/api/admin/cohorts/${encodeURIComponent(cohortId)}/assessments`;

  async function load() {
    const result = await requestJson(url, { cache: "no-store" });
    setData(result);
  }

  useEffect(() => {
    let cancelled = false;
    requestJson(url, { cache: "no-store" })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError.message);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  async function createAssessment(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const maxScore = Number(form.maxScore);
      const scores = parseScoreText(form.scoreText, maxScore);
      await requestJson(url, {
        method: "POST",
        body: JSON.stringify({
          courseId: Number(form.courseId),
          title: form.title,
          maxScore: Number(form.maxScore),
          isCompleted: form.isCompleted,
          scores,
        }),
      });
      setForm((current) => ({ ...initialForm, courseId: current.courseId }));
      await load();
      setNotice("Assessment and student scores saved.");
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  async function completeAssessment(assessmentId) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await requestJson(`${url}/${encodeURIComponent(assessmentId)}`, {
        method: "PATCH",
        body: JSON.stringify({ isCompleted: true }),
      });
      await load();
      setNotice("Assessment marked complete. CA contributions have been recalculated.");
    } catch (completeError) {
      setError(completeError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error}</p>}
      {notice && <p role="status" className="border-l-2 border-[#25815d] bg-[#eef7f1] px-4 py-3 text-sm text-[#23724f]">{notice}</p>}

      <section className="border border-[#d6dfda] bg-white p-5 sm:p-6">
        <h2 className="text-xl font-semibold">Record a Continuous Assessment</h2>
        <p className="mt-1 text-sm text-[#718078]">Each completed assessment contributes its normalized score at a 5% weight.</p>
        <form onSubmit={createAssessment} className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium">Course
            <select required value={form.courseId} onChange={(event) => setForm({ ...form, courseId: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] bg-white px-3">
              <option value="">Choose a course</option>
              {courses.map((course) => <option key={course.id} value={course.id}>{course.courseCode} · {course.courseName}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium">Assessment title
            <input required maxLength={160} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
          </label>
          <label className="block text-sm font-medium">Maximum score
            <input required type="number" min="0.01" step="any" max="100000" value={form.maxScore} onChange={(event) => setForm({ ...form, maxScore: event.target.value })} className="mt-1 h-11 w-full border border-[#bdcbc4] px-3" />
          </label>
          <label className="flex items-center gap-2 self-end pb-3 text-sm font-medium">
            <input type="checkbox" checked={form.isCompleted} onChange={(event) => setForm({ ...form, isCompleted: event.target.checked })} />
            Assessment is complete
          </label>
          <label className="block text-sm font-medium sm:col-span-2">Student scores (one index number,score per line)
            <textarea
              rows={5}
              value={form.scoreText}
              onChange={(event) => setForm({ ...form, scoreText: event.target.value })}
              placeholder={"UDS1234, 78\nUDS1235, 65"}
              className="mt-1 w-full border border-[#bdcbc4] bg-white p-3 font-mono text-sm"
            />
          </label>
          <div className="sm:col-span-2">
            <button type="submit" disabled={busy || !courses.length} className="min-h-10 bg-[#245c4b] px-4 text-sm font-semibold text-white disabled:opacity-60">
              {busy ? "Saving..." : "Save assessment"}
            </button>
          </div>
        </form>
      </section>

      <section className="border border-[#d6dfda] bg-white">
        <div className="border-b border-[#e5ebe7] px-5 py-4">
          <h2 className="text-xl font-semibold">Assessments</h2>
          <p className="mt-1 text-sm text-[#718078]">Only completed assessments contribute to running CA.</p>
        </div>
        {data.assessments.length ? (
          <div className="divide-y divide-[#edf1ee]">
            {data.assessments.map((assessment) => (
              <article key={assessment.id} className="flex flex-wrap items-center justify-between gap-3 p-5">
                <div>
                  <h3 className="font-semibold">{assessment.title}</h3>
                  <p className="mt-1 text-sm text-[#65756e]">{assessment.course_code} · {assessment.course_name} · Maximum {assessment.max_score} · {assessment.score_count} student scores</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`px-2 py-1 text-xs font-medium ${assessment.is_completed ? "bg-[#e5f2eb] text-[#23724f]" : "bg-[#fff4df] text-[#77520e]"}`}>
                    {assessment.is_completed ? "Completed" : "In progress"}
                  </span>
                  {!assessment.is_completed && (
                    <button type="button" disabled={busy} onClick={() => completeAssessment(assessment.id)} className="text-sm font-medium text-[#245c4b] underline underline-offset-4 disabled:opacity-50">
                      Mark complete
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : <p className="px-5 py-6 text-sm text-[#718078]">No assessments recorded for this cohort.</p>}
      </section>

      <section className="overflow-hidden border border-[#d6dfda] bg-white">
        <div className="border-b border-[#e5ebe7] px-5 py-4">
          <h2 className="text-xl font-semibold">Manual assessment CA by course</h2>
          <p className="mt-1 text-sm text-[#718078]">Completed manual assessments are normalized against their maximum scores. Attendance CA is calculated and reported separately.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-[#f8faf8] text-xs uppercase tracking-wide text-[#718078]">
              <tr>
                <th className="px-5 py-3 font-medium">Index number</th>
                <th className="px-5 py-3 font-medium">Student</th>
                <th className="px-5 py-3 font-medium">Course</th>
                <th className="px-5 py-3 font-medium">Completed assessments</th>
                <th className="px-5 py-3 font-medium">CA contribution</th>
              </tr>
            </thead>
            <tbody>
              {data.students.map((student) => (
                <tr key={`${student.student_id}:${student.course_id}`} className="border-t border-[#edf1ee]">
                  <td className="px-5 py-3 font-mono">{student.index_number}</td>
                  <td className="px-5 py-3">{student.full_name}</td>
                  <td className="px-5 py-3">{student.course_code} · {student.course_name}</td>
                  <td className="px-5 py-3">{student.completed_assessments}</td>
                  <td className="px-5 py-3 font-semibold">{student.ca_contribution} points</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.students.length && <p className="px-5 py-6 text-sm text-[#718078]">No active students in this cohort.</p>}
        </div>
      </section>
    </div>
  );
}
