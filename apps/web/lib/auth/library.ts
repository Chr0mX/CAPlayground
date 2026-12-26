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

/** Carried by every file of the imports folder, so a group can be allowed to download them all. */
export const LOCAL_SOURCE_TAG = "source:local"

// Without auth storage (e.g. local dev on the bypass) there are no admin-assigned tags; admins can still download.
const assignedTags = async () => (isAuthStorageConfigured() ? await getItemTagMap() : new Map<string, string[]>())

/** Files of the imports folder as library items, so groups and admin-assigned tags apply to them as to gallery items. */
export async function localLibraryItems(files: ReadonlyArray<{ id: string; name: string }>): Promise<LibraryItem[]> {
  const dbTags = await assignedTags()
  return files.map(({ id, name }) => ({ id, name, fileUrl: "", tags: [...new Set([LOCAL_SOURCE_TAG, ...(dbTags.get(id) || [])])] }))
}

/**
 * The library is the upstream wallpapers.json. A wallpaper's effective tags are the union of:
 *   - `tags` in the JSON, if upstream ever adds it (today it has none)
 *   - derived `source:<from>` and `creator:<creator>` tags, so tag permissions work out of the box
 *   - admin-assigned tags stored in auth_item_tags
 */
export async function loadLibrary(): Promise<Map<string, LibraryItem>> {
  let data: { base_url?: string; wallpapers?: RawItem[] }
  try {
    const res = await fetch(WALLPAPERS_JSON_URL, { next: { revalidate: 1800 }, headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    data = await res.json()
  } catch {
    throw new AuthError(502, "Could not load the wallpaper library.")
  }
  if (!data || typeof data.base_url !== "string" || !Array.isArray(data.wallpapers)) throw new AuthError(502, "Unexpected library format.")
  const dbTags = await assignedTags()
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
