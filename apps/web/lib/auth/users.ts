import { AuthError, db, isUniqueViolation, unwrap } from "./db"
import { hashPassword, usernameKey, validateNewPassword, validateUsername } from "./password"
import { clearSessionCache, revokeUserSessions, type Role } from "./sessions"

export interface DbUser {
  id: string
  username: string
  username_key: string
  password_hash: string | null
  role: Role
  disabled: boolean
  created_at: string
  updated_at: string
  last_login_at: string | null
  last_login_ip: string | null
}

export interface UserSummary {
  id: string
  username: string
  role: Role
  disabled: boolean
  created_at: string
  last_login_at: string | null
  last_login_ip: string | null
  passkeyCount: number
  hasPassword: boolean
  groups: { id: string; name: string }[]
}

export async function findUserByName(name: string): Promise<DbUser | null> {
  const res = await db().from("auth_users").select("*").eq("username_key", usernameKey(name)).maybeSingle()
  return unwrap(res, "find user") as DbUser | null
}

export async function getUser(id: string): Promise<DbUser | null> {
  const res = await db().from("auth_users").select("*").eq("id", id).maybeSingle()
  return unwrap(res, "get user") as DbUser | null
}

export async function countAdmins(): Promise<number> {
  const { count, error } = await db().from("auth_users").select("id", { count: "exact", head: true }).eq("role", "admin")
  if (error) throw new AuthError(500, "Database error.")
  return count ?? 0
}

async function enabledAdminsExcluding(userId: string): Promise<number> {
  const { count, error } = await db()
    .from("auth_users")
    .select("id", { count: "exact", head: true })
    .eq("role", "admin")
    .eq("disabled", false)
    .neq("id", userId)
  if (error) throw new AuthError(500, "Database error.")
  return count ?? 0
}

export async function createUser(input: { username: string; password?: string | null; role: Role; groupIds?: string[] }): Promise<DbUser> {
  const uErr = validateUsername(input.username)
  if (uErr) throw new AuthError(400, uErr)
  if (input.role !== "admin" && input.role !== "user") throw new AuthError(400, "Role must be admin or user.")
  let password_hash: string | null = null
  if (input.password !== undefined && input.password !== null && input.password !== "") {
    const pErr = validateNewPassword(input.password)
    if (pErr) throw new AuthError(400, pErr)
    password_hash = await hashPassword(input.password)
  }
  const username = input.username.trim()
  const res = await db()
    .from("auth_users")
    .insert({ username, username_key: usernameKey(username), password_hash, role: input.role })
    .select("*")
    .single()
  if (isUniqueViolation(res.error)) throw new AuthError(409, "That username is already taken.")
  const user = unwrap(res, "create user") as DbUser
  if (input.groupIds?.length) await setUserGroups(user.id, input.groupIds)
  return user
}

export async function listUsers(): Promise<UserSummary[]> {
  const [users, members, groups, keys] = await Promise.all([
    db().from("auth_users").select("*").order("created_at", { ascending: true }),
    db().from("auth_group_members").select("group_id, user_id"),
    db().from("auth_groups").select("id, name"),
    db().from("auth_passkeys").select("user_id"),
  ])
  const u = unwrap(users, "list users") as DbUser[]
  const m = unwrap(members, "list members") as { group_id: string; user_id: string }[]
  const g = new Map((unwrap(groups, "list groups") as { id: string; name: string }[]).map((x) => [x.id, x.name]))
  const k = unwrap(keys, "list passkeys") as { user_id: string }[]
  return u.map((x) => ({
    id: x.id,
    username: x.username,
    role: x.role,
    disabled: x.disabled,
    created_at: x.created_at,
    last_login_at: x.last_login_at,
    last_login_ip: x.last_login_ip,
    passkeyCount: k.filter((p) => p.user_id === x.id).length,
    hasPassword: !!x.password_hash,
    groups: m.filter((r) => r.user_id === x.id && g.has(r.group_id)).map((r) => ({ id: r.group_id, name: g.get(r.group_id)! })),
  }))
}

export async function updateUser(id: string, patch: { role?: Role; disabled?: boolean }): Promise<{ before: DbUser; after: DbUser }> {
  const before = await getUser(id)
  if (!before) throw new AuthError(404, "User not found.")
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.role !== undefined) {
    if (patch.role !== "admin" && patch.role !== "user") throw new AuthError(400, "Role must be admin or user.")
    update.role = patch.role
  }
  if (patch.disabled !== undefined) update.disabled = !!patch.disabled

  const losesAdmin =
    before.role === "admin" && !before.disabled && ((patch.role && patch.role !== "admin") || patch.disabled === true)
  if (losesAdmin && (await enabledAdminsExcluding(id)) === 0) {
    throw new AuthError(409, "You cannot demote or disable the last enabled admin.")
  }

  const res = await db().from("auth_users").update(update).eq("id", id).select("*").single()
  const after = unwrap(res, "update user") as DbUser
  // Disabling or demoting takes effect immediately: kill every session.
  if (after.disabled && !before.disabled) await revokeUserSessions(id)
  else clearSessionCache()
  return { before, after }
}

export async function setUserPassword(id: string, password: string, keepSessionId?: string) {
  const err = validateNewPassword(password)
  if (err) throw new AuthError(400, err)
  const hash = await hashPassword(password)
  const res = await db().from("auth_users").update({ password_hash: hash, updated_at: new Date().toISOString() }).eq("id", id).select("id").maybeSingle()
  if (!unwrap(res, "set password")) throw new AuthError(404, "User not found.")
  await revokeUserSessions(id, keepSessionId)
}

export async function deleteUser(id: string): Promise<DbUser> {
  const user = await getUser(id)
  if (!user) throw new AuthError(404, "User not found.")
  if (user.role === "admin" && !user.disabled && (await enabledAdminsExcluding(id)) === 0) {
    throw new AuthError(409, "You cannot delete the last enabled admin.")
  }
  // Sessions first so a request racing the delete is already rejected; the cascade removes the rest.
  await revokeUserSessions(id)
  const { error } = await db().from("auth_users").delete().eq("id", id)
  if (error) throw new AuthError(500, "Database error.")
  clearSessionCache()
  return user
}

export async function setUserGroups(userId: string, groupIds: string[]) {
  const wanted = [...new Set(groupIds)]
  const existing = unwrap(await db().from("auth_group_members").select("group_id").eq("user_id", userId), "user groups") as { group_id: string }[]
  const have = new Set(existing.map((r) => r.group_id))
  const toAdd = wanted.filter((g) => !have.has(g))
  const toRemove = [...have].filter((g) => !wanted.includes(g))
  if (toAdd.length) {
    const { error } = await db().from("auth_group_members").insert(toAdd.map((group_id) => ({ group_id, user_id: userId })))
    if (error) throw new AuthError(error.code === "23503" ? 400 : 500, error.code === "23503" ? "Unknown group." : "Database error.")
  }
  if (toRemove.length) {
    const { error } = await db().from("auth_group_members").delete().eq("user_id", userId).in("group_id", toRemove)
    if (error) throw new AuthError(500, "Database error.")
  }
}

export async function recordLogin(userId: string, ip: string) {
  await db().from("auth_users").update({ last_login_at: new Date().toISOString(), last_login_ip: ip.slice(0, 64) }).eq("id", userId)
}

const gp = globalThis as unknown as { __capPrimaryAdmin?: { at: number; id: string | null } }

/** The earliest-created enabled admin; the localhost admin shares this account's project folder. Cached 30 s. */
export async function primaryAdminId(): Promise<string | null> {
  const c = gp.__capPrimaryAdmin
  if (c && Date.now() - c.at < 30_000) return c.id
  let id: string | null = null
  try {
    const res = await db().from("auth_users").select("id").eq("role", "admin").eq("disabled", false).order("created_at", { ascending: true }).limit(1)
    id = ((res.data as { id: string }[] | null)?.[0]?.id) ?? null
  } catch {}
  gp.__capPrimaryAdmin = { at: Date.now(), id }
  return id
}
