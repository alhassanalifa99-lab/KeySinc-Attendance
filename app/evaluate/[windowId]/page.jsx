"use client";

import { use, useEffect, useState } from "react";
import BrandLogo from "../../BrandLogo";

const criteria = [
  ["clarityScore", "Clarity of teaching"],
  ["punctualityScore", "Punctuality"],
  ["materialsScore", "Learning materials"],
  ["engagementScore", "Student engagement"],
  ["fairnessScore", "Grading fairness"],
];
const emptyScores = Object.fromEntries(criteria.map(([key]) => [key, 0]));

function getDeviceFingerprint() {
  try {
    const stored = window.localStorage.getItem("keysinc_evaluation_device");
    if (stored) return stored;
    const generated = window.crypto.randomUUID();
    window.localStorage.setItem("keysinc_evaluation_device", generated);
    return generated;
  } catch {
    return window.crypto.randomUUID();
  }
}

export default function EvaluationPage({ params }) {
  const { windowId } = use(params);
  const [evaluation, setEvaluation] = useState(null);
  const [indexNumber, setIndexNumber] = useState("");
  const [scores, setScores] = useState(emptyScores);
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/evaluations/${encodeURIComponent(windowId)}`, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Could not load evaluation details.");
        if (!cancelled) setEvaluation(body);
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
  }, [windowId]);

  async function submit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/evaluations/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          windowId,
          indexNumber: indexNumber.trim().toUpperCase(),
          deviceFingerprint: getDeviceFingerprint(),
          ...scores,
          comment,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Your evaluation could not be submitted.");
      setSubmitted(true);
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f3f5f4] px-4 py-8 text-[#172b27] sm:px-6 sm:py-12">
      <section className="mx-auto w-full max-w-2xl border border-[#d6dfda] bg-white px-6 py-7 shadow-[0_18px_60px_rgba(23,43,39,0.08)] sm:px-10 sm:py-9">
        <header className="mb-6 border-b border-[#e5ebe7] pb-6">
          <BrandLogo className="mb-6 h-auto w-[230px] sm:w-[270px]" />
          <p className="text-xs font-semibold uppercase tracking-[0.15em] text-[#55766a]">University for Development Studies</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{evaluation?.title ?? "Lecturer evaluation"}</h1>
          {evaluation && (
            <dl className="mt-5 grid gap-2 border-t border-[#e5ebe7] pt-4 text-sm">
              <div><dt className="inline font-medium">Campus: </dt><dd className="inline text-[#65756e]">{evaluation.campus}</dd></div>
              <div><dt className="inline font-medium">Faculty / School: </dt><dd className="inline text-[#65756e]">{evaluation.facultyName}</dd></div>
              <div><dt className="inline font-medium">Department: </dt><dd className="inline text-[#65756e]">{evaluation.departmentName}</dd></div>
              <div><dt className="inline font-medium">Cohort: </dt><dd className="inline text-[#65756e]">{evaluation.cohortName}</dd></div>
              <div><dt className="inline font-medium">Course: </dt><dd className="inline text-[#65756e]">{evaluation.courseName} ({evaluation.courseCode})</dd></div>
              <div><dt className="inline font-medium">Lecturer: </dt><dd className="inline text-[#65756e]">{evaluation.lecturerName}</dd></div>
            </dl>
          )}
        </header>

        <aside className="mb-6 border-l-4 border-[#10b981] bg-[#eff8f3] px-4 py-3 text-sm text-[#235642]">
          <p className="font-semibold">Your evaluation is anonymous</p>
          <p className="mt-1">Your index number is immediately converted into an irreversible one-way HMAC-SHA256 code to prevent duplicate submissions. We never store your index number or link it to your answers.</p>
        </aside>

        {loading ? (
          <p className="py-6 text-sm text-[#718078]">Loading evaluation details...</p>
        ) : submitted ? (
          <div role="status" className="border-l-4 border-[#25815d] bg-[#eef7f1] px-5 py-5">
            <h2 className="text-lg font-semibold text-[#23724f]">Thank you</h2>
            <p className="mt-1 text-sm text-[#41574e]">Your anonymous evaluation has been submitted.</p>
          </div>
        ) : evaluation && !evaluation.isActive ? (
          <p role="status" className="border-l-4 border-[#c28a20] bg-[#fff8e8] px-4 py-3 text-sm text-[#77520e]">This evaluation window has closed.</p>
        ) : evaluation ? (
          <form onSubmit={submit} className="space-y-6">
            <div>
              <label htmlFor="evaluation-index" className="mb-2 block text-sm font-medium">Student index number</label>
              <input
                id="evaluation-index"
                name="indexNumber"
                autoComplete="off"
                autoCapitalize="characters"
                required
                minLength={3}
                maxLength={32}
                value={indexNumber}
                onChange={(event) => setIndexNumber(event.target.value.toUpperCase())}
                className="h-12 w-full border border-[#bdcbc4] bg-white px-3 text-base outline-none focus:border-[#245c4b] focus:ring-2 focus:ring-[#245c4b]/20"
              />
              <p className="mt-1 text-xs text-[#718078]">Used only to confirm course attendance and prevent duplicate evaluations.</p>
            </div>

            {criteria.map(([key, label]) => (
              <fieldset key={key}>
                <legend className="mb-2 text-sm font-semibold">{label}</legend>
                <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
                  {[1, 2, 3, 4, 5].map((score) => (
                    <button
                      key={score}
                      type="button"
                      aria-label={`${label}: ${score} out of 5`}
                      aria-pressed={scores[key] === score}
                      onClick={() => setScores((current) => ({ ...current, [key]: score }))}
                      className={`size-11 border text-sm font-semibold transition ${scores[key] === score ? "border-[#064e3b] bg-[#064e3b] text-white" : "border-[#bdcbc4] bg-white text-[#41574e] hover:border-[#245c4b]"}`}
                    >
                      {score}
                    </button>
                  ))}
                  <span className="self-center text-xs text-[#718078]">1 = needs improvement · 5 = excellent</span>
                </div>
              </fieldset>
            ))}

            <div>
              <label htmlFor="evaluation-comment" className="mb-2 block text-sm font-semibold">Optional comment</label>
              <textarea
                id="evaluation-comment"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                maxLength={500}
                rows={4}
                placeholder="Share constructive feedback. Please avoid including personal details."
                className="w-full border border-[#bdcbc4] bg-white p-3 text-sm outline-none focus:border-[#245c4b] focus:ring-2 focus:ring-[#245c4b]/20"
              />
              <p className="mt-1 text-right text-xs text-[#718078]">{comment.length}/500</p>
            </div>

            {error && <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error}</p>}
            <button type="submit" disabled={submitting} className="flex h-12 w-full items-center justify-center bg-[#064e3b] px-4 text-sm font-semibold text-white hover:bg-[#053f30] disabled:cursor-wait disabled:opacity-60">
              {submitting ? "Submitting anonymously..." : "Submit anonymous evaluation"}
            </button>
          </form>
        ) : (
          <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">{error || "Evaluation details are unavailable."}</p>
        )}
        <footer className="mt-8 border-t border-[#edf1ee] pt-4 text-center text-xs text-[#89978f]">Powered by KeySinc Solutions</footer>
      </section>
    </main>
  );
}
