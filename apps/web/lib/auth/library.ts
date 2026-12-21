import { AuthError, isAuthStorageConfigured } from "./db"
import { getItemTagMap } from "./groups"
import { normalizeTag, normalizeTags } from "./permissions"

const WALLPAPERS_JSON_URL = "https://raw.githubusercontent.com/CAPlayground/wallpapers/refs/heads/main/wallpapers.json"
const ALLOWED_FILE_HOSTS = new Set([new URL(WALLPAPERS_JSON_URL).hostname])

export interface LibraryItem {
  id: string
  name: string
  fileUrl: string
  tags: string[]
}

interface RawItem {
  id?: string | number
  name?: string
  creator?: string
  file?: string
  from?: string
  tags?: unknown
}

/**
 * The library is the upstream wallpapers.json. A wallpaper's effective tags are the union of:
 *   - `tags` in the JSON, if upstream ever adds it (today it has none)
 *   - derived `source:<from>` and `creator:<creator>` tags, so tag permissions work out of the box
 *   - admin-assigned tags stored in auth_item_tags
 */
export async function loadLibrary(): Promise<Map<string, LibraryItem>> {
  const res = await fetch(WALLPAPERS_JSON_URL, { next: { revalidate: 1800 }, headers: { Accept: "application/json" } })
  if (!res.ok) throw new AuthError(502, "Could not load the wallpaper library.")
  const data = (await res.json()) as { base_url?: string; wallpapers?: RawItem[] }
  if (!data || typeof data.base_url !== "string" || !Array.isArray(data.wallpapers)) throw new AuthError(502, "Unexpected library format.")
  // Without auth storage (e.g. local dev on the bypass) there are no admin-assigned tags; admins can still download.
  const dbTags = isAuthStorageConfigured() ? await getItemTagMap() : new Map<string, string[]>()
  const out = new Map<string, LibraryItem>()
  for (const w of data.wallpapers) {
    if (w.id === undefined || typeof w.file !== "string") continue
    const id = String(w.id)
    const tags = new Set<string>(normalizeTags(w.tags))
    const src = normalizeTag(w.from)
    if (src) tags.add(`source:${src}`)
    const creator = normalizeTag(w.creator)
    if (creator) tags.add(`creator:${creator}`)
    for (const t of dbTags.get(id) || []) tags.add(t)
    let fileUrl: string
    try {
      const u = new URL(w.file, data.base_url)
      if (u.protocol !== "https:" || !ALLOWED_FILE_HOSTS.has(u.hostname)) continue
      fileUrl = u.toString()
    } catch {
      continue
    }
    out.set(id, { id, name: String(w.name ?? id), fileUrl, tags: [...tags] })
  }
  return out
}

export function libraryTagVocabulary(items: Iterable<LibraryItem>): string[] {
  const set = new Set<string>()
  for (const i of items) for (const t of i.tags) set.add(t)
  return [...set].sort()
}
