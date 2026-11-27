import { promisify } from "node:util";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;

export async function hashPin(pin) {
  const salt = randomBytes(16);
  const derivedKey = await scryptAsync(pin, salt, KEY_LENGTH, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${salt.toString("base64url")}$${derivedKey.toString("base64url")}`;
}

export async function verifyPin(pin, storedHash) {
  const [algorithm, saltValue, keyValue, extra] = String(storedHash ?? "").split("$");
  if (algorithm !== "scrypt" || !saltValue || !keyValue || extra !== undefined) return false;

  try {
    const salt = Buffer.from(saltValue, "base64url");
    const expected = Buffer.from(keyValue, "base64url");
    if (salt.length !== 16 || expected.length !== KEY_LENGTH) return false;
    const actual = await scryptAsync(pin, salt, KEY_LENGTH, {
      N: 16384,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function generatePin() {
  return String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, "0");
}
