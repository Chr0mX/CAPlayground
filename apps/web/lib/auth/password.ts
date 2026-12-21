import { randomBytes, scrypt, timingSafeEqual } from "node:crypto"
import { getAuthConfig } from "./config"

/**
 * scrypt, N=2^17 r=8 p=1 (OWASP's minimum recommended scrypt configuration, ~128 MiB per hash).
 * Stored as  scrypt$<log2N>$<r>$<p>$<salt b64>$<hash b64>  so the cost can be raised later:
 * verifyPassword() reads the parameters from the stored string.
 */
const LOG_N = 17
const R = 8
const P = 1
const KEYLEN = 64
const SALT_LEN = 16
const MAX_PASSWORD_LENGTH = 256
const MAX_ACCEPTED_LOG_N = 20

function derive(password: string, salt: Buffer, logN: number, r: number, p: number, keylen: number): Promise<Buffer> {
  const N = 2 ** logN
  return new Promise((resolve, reject) => {
    scrypt(
      password.normalize("NFKC"),
      salt,
      keylen,
      { N, r, p, maxmem: 128 * N * r + 128 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    )
  })
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LEN)
  const key = await derive(password, salt, LOG_N, R, P, KEYLEN)
  return ["scrypt", LOG_N, R, P, salt.toString("base64"), key.toString("base64")].join("$")
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false
  if (password.length > MAX_PASSWORD_LENGTH) return false
  const parts = stored.split("$")
  if (parts.length !== 6 || parts[0] !== "scrypt") return false
  const logN = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  if (![logN, r, p].every(Number.isInteger) || logN < 12 || logN > MAX_ACCEPTED_LOG_N || r < 1 || r > 16 || p < 1 || p > 4) {
    return false
  }
  const salt = Buffer.from(parts[4], "base64")
  const expected = Buffer.from(parts[5], "base64")
  if (!salt.length || !expected.length) return false
  const actual = await derive(password, salt, logN, r, p, expected.length)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

let dummyHash: Promise<string> | null = null

/** Burn the same CPU as a real check when the username does not exist, so timing does not reveal accounts. */
export async function verifyAgainstDummy(password: string): Promise<void> {
  dummyHash ??= hashPassword(randomBytes(16).toString("hex"))
  await verifyPassword(password, await dummyHash)
}

export function validateNewPassword(password: unknown): string | null {
  const min = getAuthConfig().passwordMinLength
  if (typeof password !== "string") return "Password is required."
  if (password.length < min) return `Password must be at least ${min} characters.`
  if (password.length > MAX_PASSWORD_LENGTH) return `Password must be at most ${MAX_PASSWORD_LENGTH} characters.`
  return null
}

const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._@-]{2,63}$/

export function validateUsername(username: unknown): string | null {
  if (typeof username !== "string" || !USERNAME_RE.test(username.trim())) {
    return "Username must be 3-64 characters: letters, numbers and . _ @ - (starting with a letter or number)."
  }
  return null
}

export function usernameKey(username: string): string {
  return username.trim().toLowerCase()
}
