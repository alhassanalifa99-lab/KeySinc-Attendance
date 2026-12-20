"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { use } from "react";
import BrandLogo from "../../../BrandLogo";
import EvaluationTools from "../../EvaluationTools";
import DepartmentTools from "../../DepartmentTools";
import RotatingAttendanceQr from "../../RotatingAttendanceQr";
import AssessmentTools from "../../AssessmentTools";

async function readJsonResponse(response, fallbackError) {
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
    throw new Error(`${body?.error ?? fallbackError}${suffix}`);
  }
  if (body === null) {
    throw new Error(fallbackError);
  }
  return body;
}

async function loadSessionData(cohortId) {
  const suffix = `?cohortId=${encodeURIComponent(cohortId)}`;
  const response = await fetch(`/api/admin/session${suffix}`, { cache: "no-store" });
  return readJsonResponse(response, `Could not load session data (${response.status}).`);
}

function formatTime(value) {
  return String(value).slice(0, 5);
}

function formatDateTime(value) {
  if (!value) return "Not scheduled";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Accra",
  }).format(new Date(value));
}

const weekdays = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export default function CohortWorkspacePage({ params }) {
  const { cohortId } = use(params);
  const router = useRouter();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("sessions");
  const [workingCourse, setWorkingCourse] = useState(null);
  const [workingAction, setWorkingAction] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [absentNotes, setAbsentNotes] = useState({});
  const actionInProgress = useRef(false);
  const courses = data?.courses ?? [];
  const hasActiveSession = courses.some((course) => course.activeSession);
  const selectedCohort = data?.cohorts?.find((cohort) => String(cohort.id) === String(cohortId));
  const cohortIsActive = selectedCohort?.is_active !== false;

  useEffect(() => {
    let cancelled = false;
    loadSessionData(cohortId)
      .then((result) => {
        if (!cancelled) {
          setData(result);
        }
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
  }, [cohortId]);

  useEffect(() => {
    if (!hasActiveSession) return;

    let cancelled = false;
    const interval = window.setInterval(() => {
      if (document.hidden || actionInProgress.current) return;
      loadSessionData(cohortId)
        .then((result) => {
          if (!cancelled) setData(result);
        })
        .catch((pollError) => {
          if (!cancelled) setError(pollError.message);
        });
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [hasActiveSession, cohortId]);

  async function refresh() {
    const result = await loadSessionData(cohortId);
    setData(result);
  }

  async function changeSession(action, course) {
    if (
      action === "close" &&
      !window.confirm(`Close ${course.courseCode}? The attendance PDF will be emailed after a 24-hour offline sync buffer.`)
    ) {
      return;
    }

    actionInProgress.current = true;
    setWorkingCourse(course.id);
    setWorkingAction(action);
    setError("");
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/session/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "open"
            ? { courseId: String(course.id), cohortId: String(cohortId) }
            : { sessionId: course.activeSession.id },
        ),
      });
      const result = await readJsonResponse(response, "Session update failed.");
      await refresh().catch((refreshError) => {
        setError(`Session updated, but dashboard refresh failed: ${refreshError.message}`);
      });
      if (action === "close") {
        setNotice({
          type: "success",
          text: result.queued
            ? "Session closed. The lecturer attendance email will be sent after the 24-hour offline sync buffer."
            : result.message,
        });
      }
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      actionInProgress.current = false;
      setWorkingCourse(null);
      setWorkingAction("");
    }
  }

  async function changeLecturerStatus(action, course, note = "") {
    const session = course.activeSession;
    if (action === "absent" && !window.confirm(`Mark the lecturer absent for ${course.courseCode}? Student sign-in will remain closed.`)) {
      return;
    }

    actionInProgress.current = true;
    setWorkingCourse(course.id);
    setWorkingAction(action);
    setError("");
    setNotice(null);
    try {
      const response = await fetch(`/api/attendance/session/${session.id}/lecturer-status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note }),
      });
      const result = await readJsonResponse(response, "Lecturer status update failed.");
      await refresh().catch((refreshError) => {
        setError(`Lecturer status updated, but dashboard refresh failed: ${refreshError.message}`);
      });
      setNotice({
        type: "success",
        text: action === "absent"
          ? "Lecturer marked absent. Student sign-in is disabled."
          : `Lecturer clocked in as ${result.lecturer_status}. The QR code is now active.`,
      });
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      actionInProgress.current = false;
      setWorkingCourse(null);
      setWorkingAction("");
    }
  }

  async function resendReport(session) {
    actionInProgress.current = true;
    setWorkingCourse(`resend-${session.id}`);
    setWorkingAction("resend");
    setError("");
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/sessions/${session.id}/resend`, { method: "POST" });
      const result = await readJsonResponse(response, "Email resend failed.");
      await refresh().catch((refreshError) => {
        setError(`Report resent, but dashboard refresh failed: ${refreshError.message}`);
      });
      setNotice({
        type: result.emailed ? "success" : "warning",
        text: result.emailed || result.queued ? result.message : `Email was not sent: ${result.message}`,
      });
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      actionInProgress.current = false;
      setWorkingCourse(null);
      setWorkingAction("");
    }
  }

  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST" });
    router.replace("/admin/login");
  }

  const todayCourses = courses.filter((course) => course.isToday);
  const otherCourses = courses.filter((course) => !course.isToday);

  function renderCourse(course) {
    const session = course.activeSession;
    const isWorking = workingCourse === course.id;

    return (
      <article key={course.id} className="border-b border-[#e3e9e5] bg-white p-5 last:border-0 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#55766a]">{course.courseCode}</span>
              {session ? (
                <span className="bg-[#e5f2eb] px-2 py-1 text-xs font-medium text-[#23724f]">
                  {session.lecturerStatus === "PENDING" ? "Waiting for lecturer clock-in" : "Session open"}
                </span>
              ) : (
                <span className="bg-[#eff2f0] px-2 py-1 text-xs font-medium text-[#718078]">No active session</span>
              )}
            </div>
            <h3 className="text-lg font-semibold">
              {data?.auth?.role === "course_rep" ? (
                course.courseName
              ) : (
                <Link
                  href={`/admin/cohorts/${encodeURIComponent(cohortId)}/courses/${encodeURIComponent(course.id)}/ca`}
                  className="text-[#245c4b] underline-offset-4 hover:underline"
                >
                  {course.courseName}
                </Link>
              )}
            </h3>
            <p className="mt-1 text-sm text-[#65756e]">
              {course.venue} <span className="px-1 text-[#a1ada6]">/</span> {weekdays[course.dayOfWeek]} <span className="px-1 text-[#a1ada6]">/</span> {formatTime(course.startTime)}-{formatTime(course.endTime)}
            </p>
          </div>

          {session ? (
            <button
              type="button"
              disabled={Boolean(workingCourse)}
              onClick={() => changeSession("close", course)}
              className="min-h-10 shrink-0 bg-[#a53f35] px-4 text-sm font-semibold text-white transition hover:bg-[#87332b] disabled:opacity-60"
            >
              {isWorking && workingAction === "close" ? "Closing session..." : "Close session"}
            </button>
          ) : (
            <button
              type="button"
              disabled={Boolean(workingCourse) || loading || !cohortIsActive}
              onClick={() => changeSession("open", course)}
              className="min-h-10 shrink-0 bg-[#245c4b] px-4 text-sm font-semibold text-white transition hover:bg-[#194938] disabled:opacity-60"
            >
              {isWorking && workingAction === "open" ? "Opening..." : "Open session"}
            </button>
          )}
        </div>

        {session && (
          <div className="mt-5 grid gap-5 border-t border-[#edf1ee] pt-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="space-y-2">
              <p className="text-sm text-[#41574e]">
                Course: {course.courseCode} · Cohort: {selectedCohort?.name ?? "Department class"}
              </p>
              <p className="text-sm text-[#41574e]">Venue: {course.venue}</p>
              <p className="text-sm text-[#41574e]">Scheduled start: {formatDateTime(session.scheduledStartTime)}</p>
              {session.lecturerArrivedAt && (
                <p className="text-sm font-medium text-[#245c4b]">
                  Lecturer {session.lecturerStatus === "LATE" ? "arrived late" : "arrived"} at {formatDateTime(session.lecturerArrivedAt)}
                </p>
              )}
              {session.lecturerStatus === "PENDING" ? (
                <div className="space-y-3 pt-2">
                  <p className="text-sm text-[#718078]">Clock the lecturer in before student attendance opens.</p>
                  <label className="block max-w-lg text-sm font-medium">
                    Lecturer absence note (optional)
                    <textarea
                      rows={2}
                      maxLength={500}
                      value={absentNotes[session.id] ?? ""}
                      onChange={(event) => setAbsentNotes((current) => ({
                        ...current,
                        [session.id]: event.target.value,
                      }))}
                      className="mt-1 block w-full border border-[#bdcbc4] px-3 py-2"
                    />
                  </label>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={Boolean(workingCourse)}
                      onClick={() => changeLecturerStatus("clock_in", course)}
                      className="min-h-10 bg-[#245c4b] px-4 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      {isWorking && workingAction === "clock_in" ? "Clocking in..." : "Clock Lecturer In"}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(workingCourse)}
                      onClick={() => changeLecturerStatus("absent", course, absentNotes[session.id] ?? "")}
                      className="min-h-10 bg-[#a53f35] px-4 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      {isWorking && workingAction === "absent" ? "Updating..." : "Mark Lecturer Absent"}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-sm text-[#41574e]">
                    {session.attendanceCount} {session.attendanceCount === 1 ? "student" : "students"} signed in
                  </p>
                  <p className="mt-1 text-sm text-[#718078]">Students must scan the rotating code to sign in.</p>
                </>
              )}
            </div>
            {(session.lecturerStatus === "PRESENT" || session.lecturerStatus === "LATE") && (
              <RotatingAttendanceQr sessionId={session.id} courseCode={course.courseCode} />
            )}
          </div>
        )}
      </article>
    );
  }

  return (
    <main className="min-h-screen bg-[#f3f5f4] text-[#172b27]">
      <header className="border-b border-[#dce4df] bg-white">
        <div className="mx-auto flex min-h-[72px] max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
          <div className="flex items-center gap-3">
            <BrandLogo className="h-10 w-auto max-w-[55vw]" />
          </div>
          <button
            type="button"
            onClick={signOut}
            className="min-h-10 border border-[#cbd6d0] px-4 text-sm font-medium transition hover:bg-[#f4f7f5]"
          >
            Sign out
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-11">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            {data?.auth?.role !== "course_rep" && (
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.15em] text-[#55766a]">
                <a href={`/admin/departments/${selectedCohort?.department_id ?? ""}`} className="underline underline-offset-4">
                  ← Department levels
                </a>
              </p>
            )}
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{selectedCohort?.name ?? "Level workspace"}</h1>
            <p className="mt-2 text-sm text-[#64756e]">
              {data?.auth?.role === "course_rep"
                ? "Course Rep"
                : data?.auth?.role === "department_admin"
                  ? "Department / HOD"
                  : data?.auth?.role === "faculty_admin"
                    ? "Faculty / Dean"
                    : "Faculty / Dean"}
              {" · "}Timetable and session times use Africa/Accra.
            </p>
          </div>
        </div>

        {error && (
          <p role="alert" className="mb-5 border-l-2 border-[#b63f36] bg-[#fff5f3] px-4 py-3 text-sm text-[#8f3029]">
            {error}
          </p>
        )}
        {notice && (
          <p
            role="status"
            className={`mb-5 border-l-2 px-4 py-3 text-sm ${
              notice.type === "success"
                ? "border-[#25815d] bg-[#eef7f1] text-[#23724f]"
                : "border-[#c28a20] bg-[#fff8e8] text-[#77520e]"
            }`}
          >
            {notice.text}
          </p>
        )}

        <nav aria-label="Level workspace sections" className="mb-6 flex flex-wrap gap-2 border-b border-[#d6dfda] pb-3">
          {[
            ["sessions", "Live Sessions"],
            ["courses", "Courses"],
            ["roster", "Student Roster"],
            ...(data?.auth?.role === "course_rep" ? [] : [["reps", "Course Reps"]]),
            ...(data?.auth?.role === "course_rep" ? [] : [["assessments", "Continuous Assessment"]]),
            ["evaluations", "Evaluations"],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              aria-current={activeTab === id ? "page" : undefined}
              className={`min-h-10 px-4 text-sm font-medium ${activeTab === id ? "bg-[#245c4b] text-white" : "border border-[#cbd6d0] text-[#41574e]"}`}
            >
              {label}
            </button>
          ))}
        </nav>

        {activeTab === "sessions" && <section className="mb-9">
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">Today&apos;s classes</h2>
              <p className="mt-1 text-sm text-[#718078]">
                {data?.todayDayOfWeek ? weekdays[data.todayDayOfWeek] : ""} in Ghana time
              </p>
            </div>
            <span className="text-sm text-[#718078]">{todayCourses.length} courses</span>
          </div>
          <div className="overflow-hidden border border-[#d6dfda]">
            {loading ? (
              <p className="bg-white px-5 py-6 text-sm text-[#6b7a74]">Loading timetable...</p>
            ) : todayCourses.length ? (
              todayCourses.map(renderCourse)
            ) : (
              <p className="bg-white px-5 py-6 text-sm text-[#6b7a74]">No classes are scheduled today.</p>
            )}
          </div>
        </section>}

        {activeTab === "sessions" && <section>
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">Other courses</h2>
              <p className="mt-1 text-sm text-[#718078]">Open a session manually for any course.</p>
            </div>
            <span className="text-sm text-[#718078]">{otherCourses.length} courses</span>
          </div>
          <div className="overflow-hidden border border-[#d6dfda]">
            {loading ? (
              <p className="bg-white px-5 py-6 text-sm text-[#6b7a74]">Loading courses...</p>
            ) : otherCourses.length ? (
              otherCourses.map(renderCourse)
            ) : (
              <p className="bg-white px-5 py-6 text-sm text-[#6b7a74]">All courses are on today&apos;s timetable.</p>
            )}
          </div>
        </section>}

        {activeTab === "sessions" && <section className="mt-9">
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">Past sessions</h2>
              <p className="mt-1 text-sm text-[#718078]">Lecturer emails are held for 24 hours after close to capture offline sign-ins.</p>
            </div>
            <span className="text-sm text-[#718078]">Last 50</span>
          </div>
          <div className="overflow-hidden border border-[#d6dfda] bg-white">
            {loading ? (
              <p className="px-5 py-6 text-sm text-[#6b7a74]">Loading past sessions...</p>
            ) : data?.pastSessions?.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="border-b border-[#e3e9e5] bg-[#f8faf8] text-xs uppercase tracking-wide text-[#718078]">
                    <tr>
                      <th className="px-5 py-3 font-medium">Course</th>
                      <th className="px-5 py-3 font-medium">Closed</th>
                      <th className="px-5 py-3 font-medium">Attendance</th>
                      <th className="px-5 py-3 font-medium">Report</th>
                      <th className="px-5 py-3 font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pastSessions.map((session) => (
                      <tr key={session.id} className="border-b border-[#edf1ee] last:border-0">
                        <td className="px-5 py-4">
                          <span className="font-semibold">{session.courseCode}</span>
                          <span className="ml-2 text-[#65756e]">{session.courseName}</span>
                        </td>
                        <td className="whitespace-nowrap px-5 py-4 text-[#65756e]">
                          {new Intl.DateTimeFormat(undefined, {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: "Africa/Accra",
                          }).format(new Date(session.closedAt))}
                        </td>
                        <td className="px-5 py-4">{session.attendanceCount}</td>
                        <td className="px-5 py-4">
                          {session.lecturerStatus === "ABSENT" ? (
                            <span className="text-[#718078]">Lecturer absent</span>
                          ) : session.pdfEmailedAt ? (
                            <span className="font-medium text-[#23724f]">Emailed</span>
                          ) : (
                            <span className="text-[#a36b12]">Held for offline sync</span>
                          )}
                        </td>
                        <td className="px-5 py-4">
                          <a
                            href={`/api/admin/attendance/export?cohortId=${encodeURIComponent(cohortId)}&sessionId=${encodeURIComponent(session.id)}`}
                            className="mr-3 font-medium text-[#245c4b] underline underline-offset-4"
                          >
                            Export CSV
                          </a>
                          {!session.pdfEmailedAt && session.lecturerStatus !== "ABSENT" && (
                            <button
                              type="button"
                              disabled={Boolean(workingCourse)}
                              onClick={() => resendReport(session)}
                              className="min-h-9 border border-[#bdcbc4] px-3 text-sm font-medium text-[#245c4b] transition hover:bg-[#f4f7f5] disabled:opacity-60"
                            >
                              {workingCourse === `resend-${session.id}` ? "Sending..." : "Send when ready"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-5 py-6 text-sm text-[#6b7a74]">No past sessions yet.</p>
            )}
          </div>
        </section>}

        {activeTab === "evaluations" && data && (
          <EvaluationTools auth={data.auth} cohortId={cohortId} courses={courses} cohortIsActive={cohortIsActive} />
        )}

        {activeTab === "assessments" && data && (
          <AssessmentTools cohortId={cohortId} courses={courses} />
        )}

        {activeTab !== "sessions" && activeTab !== "evaluations" && activeTab !== "assessments" && (
          <DepartmentTools
            key={`${cohortId}:${activeTab}:${selectedCohort?.program_code ?? ""}:${selectedCohort?.entry_year ?? ""}`}
            auth={data?.auth}
            cohorts={data?.cohorts ?? []}
            selectedCohortId={String(cohortId)}
            courses={courses}
            activeTab={activeTab}
            onRefresh={refresh}
          />
        )}
      </div>
    </main>
  );
}