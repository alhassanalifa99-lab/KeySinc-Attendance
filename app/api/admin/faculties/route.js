import { getAuthSession, requireAdmin } from "../../../../lib/adminAuth";
import { hashPin } from "../../../../lib/courseRepAuth";
import { query } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CAMPUSES = new Set(["City Campus", "Dungu Campus", "Nyankpala Campus"]);

function validGeofence(latitude, longitude, radius) {
  const bothUnset = latitude === null && longitude === null;
  const bothValid = Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
  return (bothUnset || bothValid) && Number.isInteger(radius) && radius >= 80 && radius <= 150;
}

export async function GET(request) {
  const auth = await getAuthSession(request);
  if (!auth) return Response.json({ error: "Unauthorized." }, { status: 401 });
  if (auth.role === "department_admin") {
    return Response.json({ role: auth.role, departmentId: auth.departmentId });
  }
  if (auth.role === "course_rep") {
    return Response.json({ role: auth.role, cohortId: auth.cohortId });
  }
  if (auth.role === "faculty_admin") {
    const result = await query(
      `SELECT id, name, code, campus, geofence_latitude, geofence_longitude,
              geofence_radius_meters, login_username, is_active
         FROM faculties WHERE id = $1 AND is_active = TRUE`,
      [auth.facultyId],
    );
    if (!result.rowCount) return Response.json({ error: "Faculty account is inactive." }, { status: 403 });
    return Response.json({ role: auth.role, faculty: result.rows[0] });
  }

  const result = await query(
    `SELECT f.id, f.name, f.code, f.campus, f.geofence_latitude,
            f.geofence_longitude, f.geofence_radius_meters,
            f.login_username, f.is_active,
            (SELECT COUNT(*)::int FROM departments d WHERE d.faculty_id = f.id) AS department_count,
            (SELECT COUNT(*)::int
               FROM students s
               JOIN cohorts c ON c.id = s.cohort_id
               JOIN departments d ON d.id = c.department_id
              WHERE d.faculty_id = f.id) AS student_count
       FROM faculties f
      ORDER BY CASE f.campus
        WHEN 'City Campus' THEN 1 WHEN 'Dungu Campus' THEN 2 WHEN 'Nyankpala Campus' THEN 3 ELSE 4 END,
        f.name`,
  );
  return Response.json({ role: auth.role, faculties: result.rows });
}

export async function POST(request) {
  if (!(await requireAdmin(request))) {
    return Response.json({ error: "This action is not available for your account." }, { status: 403 });
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const name = String(body?.name ?? "").trim();
  const code = String(body?.code ?? "").trim().toUpperCase();
  const campus = String(body?.campus ?? "City Campus").trim();
  const geofenceLatitude = body?.geofenceLatitude == null || body.geofenceLatitude === "" ? null : Number(body.geofenceLatitude);
  const geofenceLongitude = body?.geofenceLongitude == null || body.geofenceLongitude === "" ? null : Number(body.geofenceLongitude);
  const geofenceRadiusMeters = Number(body?.geofenceRadiusMeters ?? 120);
  const loginUsername = String(body?.loginUsername ?? "").trim().toLowerCase();
  const password = body?.password;
  if (
    !name || name.length > 120 || !/^[A-Z0-9]{2,12}$/.test(code) ||
    !CAMPUSES.has(campus) ||
    !validGeofence(geofenceLatitude, geofenceLongitude, geofenceRadiusMeters) ||
    !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(loginUsername) ||
    typeof password !== "string" || password.length < 12 || password.length > 256
  ) {
    return Response.json({ error: "Enter a faculty name, code, campus, username, and password (at least 12 characters)." }, { status: 400 });
  }

  try {
    const result = await query(
      `INSERT INTO faculties (
         name, code, campus, geofence_latitude, geofence_longitude,
         geofence_radius_meters, login_username, password_hash
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, name, code, campus, geofence_latitude, geofence_longitude,
                 geofence_radius_meters, login_username, is_active`,
      [name, code, campus, geofenceLatitude, geofenceLongitude, geofenceRadiusMeters, loginUsername, await hashPin(password)],
    );
    return Response.json({ faculty: result.rows[0] }, { status: 201 });
  } catch (error) {
    if (error?.code === "23505") {
      return Response.json({ error: "That faculty code or username is already in use." }, { status: 409 });
    }
    throw error;
  }
}

export async function PATCH(request) {
  if (!(await requireAdmin(request))) {
    return Response.json({ error: "This action is not available for your account." }, { status: 403 });
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const id = Number(body?.id);
  const name = String(body?.name ?? "").trim();
  const code = String(body?.code ?? "").trim().toUpperCase();
  const campus = String(body?.campus ?? "").trim();
  const geofenceLatitude = body?.geofenceLatitude == null || body.geofenceLatitude === "" ? null : Number(body.geofenceLatitude);
  const geofenceLongitude = body?.geofenceLongitude == null || body.geofenceLongitude === "" ? null : Number(body.geofenceLongitude);
  const geofenceRadiusMeters = Number(body?.geofenceRadiusMeters ?? 120);
  const loginUsername = String(body?.loginUsername ?? "").trim().toLowerCase();
  const password = body?.password;
  const isActive = body?.isActive;
  if (
    !Number.isInteger(id) || id < 1 || !name || name.length > 120 ||
    !/^[A-Z0-9]{2,12}$/.test(code) || !CAMPUSES.has(campus) ||
    !validGeofence(geofenceLatitude, geofenceLongitude, geofenceRadiusMeters) ||
    !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(loginUsername) ||
    typeof isActive !== "boolean" ||
    (password !== undefined && (typeof password !== "string" || password.length < 12 || password.length > 256))
  ) {
    return Response.json({ error: "Enter valid faculty details and credentials." }, { status: 400 });
  }
  try {
    const result = await query(
      `UPDATE faculties
          SET name = $2, code = $3, campus = $4, login_username = $5,
              geofence_latitude = $6, geofence_longitude = $7,
              geofence_radius_meters = $8,
              password_hash = CASE WHEN $9::text IS NULL THEN password_hash ELSE $9 END,
              is_active = $10
        WHERE id = $1
        RETURNING id, name, code, campus, geofence_latitude, geofence_longitude,
                  geofence_radius_meters, login_username, is_active`,
      [
        id, name, code, campus, loginUsername, geofenceLatitude, geofenceLongitude,
        geofenceRadiusMeters, password === undefined ? null : await hashPin(password), isActive,
      ],
    );
    if (!result.rowCount) return Response.json({ error: "Faculty not found." }, { status: 404 });
    return Response.json({ faculty: result.rows[0] });
  } catch (error) {
    if (error?.code === "23505") {
      return Response.json({ error: "That faculty code or username is already in use." }, { status: 409 });
    }
    throw error;
  }
}
