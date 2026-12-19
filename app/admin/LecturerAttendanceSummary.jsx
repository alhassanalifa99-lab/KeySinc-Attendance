"use client";

import { useState } from "react";

export default function LecturerAttendanceSummary({ facultyId }) {
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadSummary(event) {
    event.preventDefault();
    setLoading(true);
    setError("");

    try {
      const params = new URLSearchParams({ startDate, endDate });
      if (facultyId) params.set("facultyId", String(facultyId));
      const response = await fetch(`/api/admin/lecturers/summary?${params}`, {
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not load lecturer attendance.");
      setSummary(result);
    } catch (loadError) {
      setError(loadError.message);
      setSummary(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-label="Lecturer Attendance Summary" className="mb-9 border border-[#d6dfda] bg-white p-5 sm:p-6">
      <div className="mb-4">
        <h2 className="text-xl font-semibold">Lecturer Attendance Summary</h2>
        <p className="mt-1 text-sm text-[#718078]">Select the trimester start and end dates to view scheduled sessions.</p>
      </div>

      <form onSubmit={loadSummary} className="mb-5 flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">
          Start date
          <input
            type="date"
            required
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
            className="mt-1 block h-10 border border-[#bdcbc4] bg-white px-3"
          />
        </label>
        <label className="text-sm font-medium">
          End date
          <input
            type="date"
            required
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
            className="mt-1 block h-10 border border-[#bdcbc4] bg-white px-3"
          />
        </label>
        <button
          type="submit"
          disabled={loading}
          className="min-h-10 bg-[#245c4b] px-4 text-sm font-semibold text-white disabled:opacity-60"
        >
          {loading ? "Loading..." : "View summary"}
        </button>
      </form>

      {error && <p role="alert" className="mb-4 text-sm text-[#8f3029]">{error}</p>}
      {summary && (
        <div className="overflow-x-auto border border-[#edf1ee]">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-[#f8faf8] text-xs uppercase tracking-wide text-[#718078]">
              <tr>
                <th className="px-4 py-3 font-medium">Lecturer</th>
                <th className="px-4 py-3 font-medium">Present</th>
                <th className="px-4 py-3 font-medium">Late</th>
                <th className="px-4 py-3 font-medium">Absent</th>
                <th className="px-4 py-3 font-medium">Total Scheduled</th>
              </tr>
            </thead>
            <tbody>
              {summary.lecturers.length ? summary.lecturers.map((lecturer) => (
                <tr key={lecturer.lecturerKey} className="border-t border-[#edf1ee]">
                  <td className="px-4 py-3 font-medium">{lecturer.lecturer}</td>
                  <td className="px-4 py-3">{lecturer.present}</td>
                  <td className="px-4 py-3">{lecturer.late}</td>
                  <td className="px-4 py-3">{lecturer.absent}</td>
                  <td className="px-4 py-3">{lecturer.totalScheduled}</td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-[#718078]">
                    No sessions are scheduled in the selected date range.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
