import type { TagMatchMode } from "./config"
import { getAuthConfig } from "./config"
import type { Role } from "./sessions"

/**
 * Download permission rules. This file is the single place that defines them.
 *
 *  - admin                         -> may download everything
 *  - user                          -> allowed tags = UNION of tags over all of the user's groups
 *  - no groups / no allowed tags   -> nothing (fail closed)
 *  - item without any tag          -> not downloadable by non-admins (fail closed)
 *  - matching (DOWNLOAD_TAG_MATCH):
 *      any (default)  item is allowed if AT LEAST ONE of its tags is allowed
 *      all            item is allowed only if EVERY one of its tags is allowed
 */

export function normalizeTag(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim().replace(/\s+/g, " ").toLowerCase()
  return t.length >= 1 && t.length <= 64 ? t : null
}

export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out = new Set<string>()
  for (const r of raw) {
    const t = normalizeTag(r)
    if (t) out.add(t)
  }
  return [...out]
}

export function matchTags(itemTags: readonly string[], allowed: ReadonlySet<string>, mode: TagMatchMode): boolean {
  if (allowed.size === 0 || itemTags.length === 0) return false
  return mode === "all" ? itemTags.every((t) => allowed.has(t)) : itemTags.some((t) => allowed.has(t))
}

export function canDownloadItem(role: Role, itemTags: readonly string[], allowed: ReadonlySet<string>, mode: TagMatchMode = getAuthConfig().tagMatch): boolean {
  if (role === "admin") return true
  return matchTags(itemTags, allowed, mode)
}
