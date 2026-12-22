import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server"
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server"
import { getRelyingParty } from "./net"
import { AuthError, db, unwrap } from "./db"
import type { DbUser } from "./users"

const CHALLENGE_TTL_MS = 5 * 60_000

export interface PasskeyRow {
  id: string
  user_id: string
  credential_id: string
  public_key: string
  counter: number
  transports: string[] | null
  label: string
  device_type: string | null
  backed_up: boolean
  created_at: string
  last_used_at: string | null
}

const b64u = (u8: Uint8Array) => Buffer.from(u8).toString("base64url")
const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"))

async function storeChallenge(purpose: "register" | "login", challenge: string, userId: string | null): Promise<string> {
  await db().from("auth_challenges").delete().lt("expires_at", new Date().toISOString())
  const res = await db()
    .from("auth_challenges")
    .insert({ purpose, challenge, user_id: userId, expires_at: new Date(Date.now() + CHALLENGE_TTL_MS).toISOString() })
    .select("id")
    .single()
  return (unwrap(res, "store challenge") as { id: string }).id
}

/** Single use: the row is deleted as it is read, so a challenge can never be replayed. */
async function consumeChallenge(id: string, purpose: "register" | "login", userId: string | null): Promise<string> {
  if (typeof id !== "string" || id.length > 64) throw new AuthError(400, "Invalid challenge.")
  const res = await db().from("auth_challenges").delete().eq("id", id).eq("purpose", purpose).select("challenge, user_id, expires_at").maybeSingle()
  if (res.error) {
    // malformed uuid etc.
    throw new AuthError(400, "Invalid challenge.")
  }
  const row = res.data as { challenge: string; user_id: string | null; expires_at: string } | null
  if (!row || new Date(row.expires_at).getTime() < Date.now()) throw new AuthError(400, "Challenge expired. Please try again.")
  if (purpose === "register" && row.user_id !== userId) throw new AuthError(400, "Invalid challenge.")
  return row.challenge
}

export async function listPasskeys(userId: string): Promise<Pick<PasskeyRow, "id" | "label" | "created_at" | "last_used_at" | "device_type" | "backed_up">[]> {
  const res = await db()
    .from("auth_passkeys")
    .select("id, label, created_at, last_used_at, device_type, backed_up")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
  return unwrap(res, "list passkeys") as any[]
}

export async function beginRegistration(user: Pick<DbUser, "id" | "username">, headers: Headers) {
  const rp = getRelyingParty(headers)
  if (!rp.rpId) throw new AuthError(500, "WebAuthn RP ID could not be determined. Set AUTH_RP_ID.")
  const existing = unwrap(await db().from("auth_passkeys").select("credential_id, transports").eq("user_id", user.id), "existing passkeys") as {
    credential_id: string
    transports: string[] | null
  }[]
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpId,
    userName: user.username,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: existing.map((c) => ({ id: c.credential_id, transports: c.transports ?? undefined })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  })
  const challengeId = await storeChallenge("register", options.challenge, user.id)
  return { options, challengeId }
}

export async function finishRegistration(
  user: Pick<DbUser, "id">,
  headers: Headers,
  input: { challengeId: string; response: RegistrationResponseJSON; label: string },
): Promise<string> {
  const rp = getRelyingParty(headers)
  const expectedChallenge = await consumeChallenge(input.challengeId, "register", user.id)
  let verification
  try {
    verification = await verifyRegistrationResponse({
      response: input.response,
      expectedChallenge,
      expectedOrigin: rp.origins,
      expectedRPID: rp.rpId,
      requireUserVerification: true,
    })
  } catch (e) {
    throw new AuthError(400, `Passkey registration failed: ${(e as Error).message}`)
  }
  if (!verification.verified || !verification.registrationInfo) throw new AuthError(400, "Passkey could not be verified.")
  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo
  const label = (input.label || "").replace(/\s+/g, " ").trim().slice(0, 64) || "Passkey"
  const res = await db()
    .from("auth_passkeys")
    .insert({
      user_id: user.id,
      credential_id: credential.id,
      public_key: b64u(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ?? null,
      label,
      device_type: credentialDeviceType,
      backed_up: credentialBackedUp,
    })
    .select("id")
    .single()
  if (res.error?.code === "23505") throw new AuthError(409, "That passkey is already registered.")
  return (unwrap(res, "save passkey") as { id: string }).id
}

export async function beginLogin(headers: Headers) {
  const rp = getRelyingParty(headers)
  if (!rp.rpId) throw new AuthError(500, "WebAuthn RP ID could not be determined. Set AUTH_RP_ID.")
  const options = await generateAuthenticationOptions({ rpID: rp.rpId, userVerification: "required" })
  const challengeId = await storeChallenge("login", options.challenge, null)
  return { options, challengeId }
}

export type PasskeyLoginResult =
  | { ok: true; userId: string; passkeyId: string; label: string }
  | { ok: false; reason: string; userId?: string }

export async function finishLogin(
  headers: Headers,
  input: { challengeId: string; response: AuthenticationResponseJSON },
): Promise<PasskeyLoginResult> {
  const rp = getRelyingParty(headers)
  const expectedChallenge = await consumeChallenge(input.challengeId, "login", null)
  const credId = input.response?.id
  if (typeof credId !== "string" || credId.length > 1024) return { ok: false, reason: "malformed response" }

  const pk = unwrap(await db().from("auth_passkeys").select("*").eq("credential_id", credId).maybeSingle(), "find passkey") as PasskeyRow | null
  if (!pk) return { ok: false, reason: "unknown credential" }

  const user = unwrap(await db().from("auth_users").select("id, disabled").eq("id", pk.user_id).maybeSingle(), "passkey user") as
    | { id: string; disabled: boolean }
    | null
  if (!user) return { ok: false, reason: "unknown credential" }
  if (user.disabled) return { ok: false, reason: "account disabled", userId: user.id }

  const handle = input.response.response?.userHandle
  if (handle && Buffer.from(handle, "base64url").toString("utf8") !== user.id) {
    return { ok: false, reason: "user handle mismatch", userId: user.id }
  }

  let verification
  try {
    verification = await verifyAuthenticationResponse({
      response: input.response,
      expectedChallenge,
      expectedOrigin: rp.origins,
      expectedRPID: rp.rpId,
      requireUserVerification: true,
      credential: {
        id: pk.credential_id,
        publicKey: fromB64u(pk.public_key),
        counter: Number(pk.counter),
        transports: (pk.transports ?? undefined) as any,
      },
    })
  } catch (e) {
    return { ok: false, reason: `verification error: ${(e as Error).message.slice(0, 120)}`, userId: user.id }
  }
  if (!verification.verified) return { ok: false, reason: "signature invalid", userId: user.id }

  await db()
    .from("auth_passkeys")
    .update({ counter: verification.authenticationInfo.newCounter, last_used_at: new Date().toISOString(), backed_up: verification.authenticationInfo.credentialBackedUp })
    .eq("id", pk.id)
  return { ok: true, userId: user.id, passkeyId: pk.id, label: pk.label }
}

export async function deletePasskey(userId: string, passkeyId: string): Promise<string | null> {
  const res = await db().from("auth_passkeys").delete().eq("id", passkeyId).eq("user_id", userId).select("label").maybeSingle()
  if (res.error) throw new AuthError(400, "Invalid passkey id.")
  return (res.data as { label: string } | null)?.label ?? null
}

export async function deleteAllPasskeys(userId: string): Promise<number> {
  const res = await db().from("auth_passkeys").delete().eq("user_id", userId).select("id")
  return (unwrap(res, "revoke passkeys") as unknown[]).length
}
