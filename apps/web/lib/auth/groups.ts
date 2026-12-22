import { AuthError, db, isUniqueViolation, unwrap } from "./db"
import { normalizeTags } from "./permissions"

export interface GroupSummary {
  id: string
  name: string
  description: string
  tags: string[]
  memberIds: string[]
}

const nameKey = (n: string) => n.trim().toLowerCase()

function validName(name: unknown): string {
  if (typeof name !== "string" || name.trim().length < 1 || name.trim().length > 64) {
    throw new AuthError(400, "Group name must be 1-64 characters.")
  }
  return name.trim()
}

export async function listGroups(): Promise<GroupSummary[]> {
  const [g, t, m] = await Promise.all([
    db().from("auth_groups").select("id, name, description").order("name", { ascending: true }),
    db().from("auth_group_tags").select("group_id, tag"),
    db().from("auth_group_members").select("group_id, user_id"),
  ])
  const groups = unwrap(g, "list groups") as { id: string; name: string; description: string }[]
  const tags = unwrap(t, "list group tags") as { group_id: string; tag: string }[]
  const members = unwrap(m, "list group members") as { group_id: string; user_id: string }[]
  return groups.map((x) => ({
    ...x,
    tags: tags.filter((r) => r.group_id === x.id).map((r) => r.tag).sort(),
    memberIds: members.filter((r) => r.group_id === x.id).map((r) => r.user_id),
  }))
}

async function replaceTags(groupId: string, tags: string[]) {
  const have = (unwrap(await db().from("auth_group_tags").select("tag").eq("group_id", groupId), "group tags") as { tag: string }[]).map((r) => r.tag)
  const add = tags.filter((t) => !have.includes(t))
  const remove = have.filter((t) => !tags.includes(t))
  if (add.length) {
    const { error } = await db().from("auth_group_tags").insert(add.map((tag) => ({ group_id: groupId, tag })))
    if (error) throw new AuthError(500, "Database error.")
  }
  if (remove.length) {
    const { error } = await db().from("auth_group_tags").delete().eq("group_id", groupId).in("tag", remove)
    if (error) throw new AuthError(500, "Database error.")
  }
}

async function replaceMembers(groupId: string, userIds: string[]) {
  const have = (unwrap(await db().from("auth_group_members").select("user_id").eq("group_id", groupId), "group members") as { user_id: string }[]).map((r) => r.user_id)
  const add = userIds.filter((u) => !have.includes(u))
  const remove = have.filter((u) => !userIds.includes(u))
  if (add.length) {
    const { error } = await db().from("auth_group_members").insert(add.map((user_id) => ({ group_id: groupId, user_id })))
    if (error) throw new AuthError(error.code === "23503" ? 400 : 500, error.code === "23503" ? "Unknown user." : "Database error.")
  }
  if (remove.length) {
    const { error } = await db().from("auth_group_members").delete().eq("group_id", groupId).in("user_id", remove)
    if (error) throw new AuthError(500, "Database error.")
  }
}

export async function createGroup(input: { name: unknown; description?: unknown; tags?: unknown; memberIds?: unknown }): Promise<string> {
  const name = validName(input.name)
  const description = typeof input.description === "string" ? input.description.slice(0, 300) : ""
  const res = await db().from("auth_groups").insert({ name, name_key: nameKey(name), description }).select("id").single()
  if (isUniqueViolation(res.error)) throw new AuthError(409, "A group with that name already exists.")
  const { id } = unwrap(res, "create group") as { id: string }
  await replaceTags(id, normalizeTags(input.tags))
  if (Array.isArray(input.memberIds)) await replaceMembers(id, input.memberIds.filter((x): x is string => typeof x === "string"))
  return id
}

export async function updateGroup(id: string, input: { name?: unknown; description?: unknown; tags?: unknown; memberIds?: unknown }) {
  const patch: Record<string, unknown> = {}
  if (input.name !== undefined) {
    const name = validName(input.name)
    patch.name = name
    patch.name_key = nameKey(name)
  }
  if (input.description !== undefined) patch.description = typeof input.description === "string" ? input.description.slice(0, 300) : ""
  const exists = unwrap(await db().from("auth_groups").select("id").eq("id", id).maybeSingle(), "group exists")
  if (!exists) throw new AuthError(404, "Group not found.")
  if (Object.keys(patch).length) {
    const { error } = await db().from("auth_groups").update(patch).eq("id", id)
    if (isUniqueViolation(error)) throw new AuthError(409, "A group with that name already exists.")
    if (error) throw new AuthError(500, "Database error.")
  }
  if (input.tags !== undefined) await replaceTags(id, normalizeTags(input.tags))
  if (input.memberIds !== undefined) {
    await replaceMembers(id, Array.isArray(input.memberIds) ? input.memberIds.filter((x): x is string => typeof x === "string") : [])
  }
}

export async function deleteGroup(id: string): Promise<string> {
  const row = unwrap(await db().from("auth_groups").select("name").eq("id", id).maybeSingle(), "group name") as { name: string } | null
  if (!row) throw new AuthError(404, "Group not found.")
  const { error } = await db().from("auth_groups").delete().eq("id", id)
  if (error) throw new AuthError(500, "Database error.")
  return row.name
}

/** Union of allowed tags over all of a user's groups. Empty set = nothing downloadable. */
export async function getAllowedTags(userId: string): Promise<Set<string>> {
  const members = unwrap(await db().from("auth_group_members").select("group_id").eq("user_id", userId), "membership") as { group_id: string }[]
  if (!members.length) return new Set()
  const tags = unwrap(
    await db().from("auth_group_tags").select("tag").in("group_id", members.map((m) => m.group_id)),
    "allowed tags",
  ) as { tag: string }[]
  return new Set(tags.map((t) => t.tag))
}

export async function getItemTagMap(): Promise<Map<string, string[]>> {
  const rows = unwrap(await db().from("auth_item_tags").select("item_id, tag"), "item tags") as { item_id: string; tag: string }[]
  const map = new Map<string, string[]>()
  for (const r of rows) map.set(r.item_id, [...(map.get(r.item_id) || []), r.tag])
  return map
}

export async function setItemTags(itemId: string, tags: string[]) {
  const have = (unwrap(await db().from("auth_item_tags").select("tag").eq("item_id", itemId), "item tags") as { tag: string }[]).map((r) => r.tag)
  const add = tags.filter((t) => !have.includes(t))
  const remove = have.filter((t) => !tags.includes(t))
  if (add.length) {
    const { error } = await db().from("auth_item_tags").insert(add.map((tag) => ({ item_id: itemId, tag })))
    if (error) throw new AuthError(500, "Database error.")
  }
  if (remove.length) {
    const { error } = await db().from("auth_item_tags").delete().eq("item_id", itemId).in("tag", remove)
    if (error) throw new AuthError(500, "Database error.")
  }
}
