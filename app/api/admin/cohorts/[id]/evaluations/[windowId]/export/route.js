import { getAuthSession } from "../../../../../../../../lib/adminAuth";
import { authorizeCohort } from "../../../../../../../../lib/cohortAuth";
import { query } from "../../../../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[\s=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function GET(request, { params }) {
  const { id, windowId } = await params;
  if (!/^\d+$/.test(id) || !UUID_RE.test(windowId)) {
    return Response.json({ error: "Invalid evaluation window." }, { status: 400 });
  }
  const auth = await getAuthSession(request);
  if (!auth) return Response.json({ error: "Unauthorized." }, { status: 401 });
  if (auth.role === "course_rep") return Response.json({ error: "Course Rep accounts can manage evaluation links but cannot export responses." }, { status: 403 });
  const access = await authorizeCohort(request, id);
  if (!access.authorized) return Response.json({ error: "You cannot export this evaluation." }, { status: 403 });

  const count = await query(
    `SELECT COUNT(e.id)::int AS response_count
       FROM evaluation_windows w
       LEFT JOIN lecturer_evaluations e ON e.window_id = w.id
      WHERE w.id = $1 AND w.cohort_id = $2
      GROUP BY w.id`,
    [windowId, id],
  );
  if (!count.rowCount) return Response.json({ error: "Evaluation window not found." }, { status: 404 });
  if (count.rows[0].response_count < 5) {
    return Response.json({ error: "Results are hidden until at least 5 evaluations have been submitted." }, { status: 403 });
  }

  const result = await query(
    `SELECT clarity_score, punctuality_score, materials_score,
            engagement_score, fairness_score, comment
       FROM lecturer_evaluations
      WHERE window_id = $1
        AND EXISTS (SELECT 1 FROM evaluation_windows WHERE id = $1 AND cohort_id = $2)
      `,
    [windowId, id],
  );
  if (!result.rowCount) {
    const exists = await query("SELECT 1 FROM evaluation_windows WHERE id = $1 AND cohort_id = $2", [windowId, id]);
    if (!exists.rowCount) return Response.json({ error: "Evaluation window not found." }, { status: 404 });
  }

  const rows = [
    ["Clarity", "Punctuality", "Materials", "Engagement", "Grading fairness", "Anonymous comment"],
    ...result.rows.map((row) => [
      row.clarity_score, row.punctuality_score, row.materials_score,
      row.engagement_score, row.fairness_score, row.comment,
    ]),
  ];
  return new Response(rows.map((row) => row.map(csvCell).join(",")).join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="anonymous-evaluations-${Number(id)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
