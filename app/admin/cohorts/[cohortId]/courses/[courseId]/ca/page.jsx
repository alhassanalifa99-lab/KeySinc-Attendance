"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import AttendanceCaTools from "../../../../../AttendanceCaTools";

async function loadCourseContext(cohortId) {
  const response = await fetch(
    `/api/admin/session?cohortId=${encodeURIComponent(cohortId)}`,
    { cache: "no-store" },
  );
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Could not load cohort data.");
  return result;
}

export default function CourseAttendanceCaPage({ params }) {
  const { cohortId, courseId } = use(params);
  const [context, setContext] = useState(null);
  const [error, setError] = useState(null);
  const requestKey = `${cohortId}:${courseId}`;
  const currentContext = context?.key === requestKey ? context : null;
  const currentError = error?.key === requestKey ? error.message : "";

  useEffect(() => {
    let cancelled = false;
    loadCourseContext(cohortId)
      .then((result) => {
        if (cancelled) return;
        if (result.auth?.role === "course_rep") {
          setError({ key: requestKey, message: "Course Rep accounts cannot access CA reports." });
          return;
        }
        const selectedCourse = result.courses.find(
          (item) => String(item.id) === String(courseId),
        );
        if (!selectedCourse) {
          setError({ key: requestKey, message: "Course not found in this cohort." });
          return;
        }
        setError(null);
        setContext({ key: requestKey, auth: result.auth, course: selectedCourse });
      })
      .catch((loadError) => {
        if (!cancelled) setError({ key: requestKey, message: loadError.message });
      });

    return () => {
      cancelled = true;
    };
  }, [cohortId, courseId, requestKey]);

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <Link
        href={`/admin/cohorts/${encodeURIComponent(cohortId)}`}
        className="mb-6 inline-flex min-h-10 items-center text-sm font-medium text-[#245c4b] underline underline-offset-4"
      >
        Back to cohort
      </Link>
      {currentError ? (
        <p role="alert" className="border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">
          {currentError}
        </p>
      ) : currentContext ? (
        <AttendanceCaTools
          key={`${cohortId}:${courseId}`}
          cohortId={cohortId}
          course={currentContext.course}
          auth={currentContext.auth}
        />
      ) : (
        <p role="status" className="text-sm text-[#718078]">Loading course attendance CA...</p>
      )}
    </main>
  );
}
