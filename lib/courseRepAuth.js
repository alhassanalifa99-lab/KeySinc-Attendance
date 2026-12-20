import { promisify } from "node:util";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const SCRYPT_PARAMS = {
  N: 16384,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024,
};

function normalizeSecret(value) {
  return String(value ?? "").trim();
}

export async function hashPin(pin) {
  const normalized = normalizeSecret(pin);
  if (!normalized) {
    throw new Error("PIN is required");
  }

  const salt = randomBytes(SALT_LENGTH);
  const derivedKey = await scryptAsync(normalized, salt, KEY_LENGTH, SCRYPT_PARAMS);
  return `scrypt$${salt.toString("base64url")}$${derivedKey.toString("base64url")}`;
}

export async function verifyPin(pin, storedHash) {
  const normalized = normalizeSecret(pin);
  if (!normalized || !storedHash) return false;

  const [algorithm, saltValue, keyValue, extra] = String(storedHash).trim().split("$");
  if (algorithm !== "scrypt" || !saltValue || !keyValue || extra !== undefined) {
    return false;
  }

  try {
    const salt = Buffer.from(saltValue, "base64url");
    const expected = Buffer.from(keyValue, "base64url");
    if (salt.length !== SALT_LENGTH || expected.length !== KEY_LENGTH) {
      return false;
    }

    const actual = await scryptAsync(normalized, salt, KEY_LENGTH, SCRYPT_PARAMS);
    if (actual.length !== expected.length) return false;

    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function generatePin() {
  const maxUnbiased = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  let value = 0;

  do {
    value = randomBytes(4).readUInt32BE(0);
  } while (value >= maxUnbiased);

  return String(value % 1_000_000).padStart(6, "0");
}