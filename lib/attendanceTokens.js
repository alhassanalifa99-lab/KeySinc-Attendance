import { createHmac, timingSafeEqual } from "node:crypto";

export const QR_TOKEN_LIFETIME_MS = 45_000;
export const SCAN_GRANT_LIFETIME_MS = 3 * 60_000;
export const OFFLINE_SYNC_GRACE_MS = 24 * 60 * 60_000;

function getSecret() {
  const secret = process.env.ATTENDANCE_TOKEN_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("ATTENDANCE_TOKEN_SECRET must contain at least 32 characters.");
  }
  return secret;
}

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function signature(payload) {
  return createHmac("sha256", getSecret()).update(payload).digest();
}

export function signAttendanceToken(claims) {
  const payload = encode(claims);
  return `${payload}.${signature(payload).toString("base64url")}`;
}

export function verifyAttendanceToken(token, type) {
  if (typeof token !== "string" || token.length > 4096) return null;
  const [payload, encodedSignature, extra] = token.split(".");
  if (!payload || !encodedSignature || extra !== undefined) return null;

  try {
    const suppliedSignature = Buffer.from(encodedSignature, "base64url");
    const expectedSignature = signature(payload);
    if (
      suppliedSignature.length !== expectedSignature.length ||
      !timingSafeEqual(suppliedSignature, expectedSignature)
    ) {
      return null;
    }

    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (
      claims?.type !== type ||
      typeof claims.sessionId !== "string" ||
      !Number.isFinite(claims.issuedAt) ||
      !Number.isFinite(claims.expiresAt)
    ) {
      return null;
    }
    return claims;
  } catch (error) {
    if (error?.message?.includes("ATTENDANCE_TOKEN_SECRET")) throw error;
    return null;
  }
}
