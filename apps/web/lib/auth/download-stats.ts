import { db, isUniqueViolation, unwrap } from "./db"

/**
 * Download counters kept in the account database (SQLite or Supabase), used when the upstream Supabase
 * `wallpaper_stats` project is not configured. A person downloading the same item again within 30 minutes
 * is not counted twice.
 */
const WINDOW_MS = 30 * 60_000
const g = globalThis as unknown as { __capDownloadSeen?: Map<string, number> }
const seen = (g.__capDownloadSeen ??= new Map<string, number>())

export async function countDownload(who: string, itemId: string): Promise<boolean> {
  const key = `${who}|${itemId}`
  const now = Date.now()
  const last = seen.get(key)
  if (last !== undefined && now - last < WINDOW_MS) return false
  seen.set(key, now)
  if (seen.size > 2000) for (const [k, t] of seen) if (now - t >= WINDOW_MS) seen.delete(k)

  await addOne(itemId)
  return true
}

/**
 * Read, then write only if the count is still what was read (a first row: only if nobody else made it meanwhile), so
 * that downloads arriving together are each counted on SQLite and on Supabase alike.
 */
async function addOne(itemId: string) {
  const table = () => db().from("auth_download_stats")
  for (let attempt = 0; attempt < 20; attempt++) {
    const row = unwrap(await table().select("downloads").eq("item_id", itemId).maybeSingle(), "read download count") as { downloads: number } | null
    if (!row) {
      const created = await table().insert({ item_id: itemId, downloads: 1 }).select("item_id")
      if (isUniqueViolation(created.error)) continue
      unwrap(created, "insert download count")
      return
    }
    const updated = await table()
      .update({ downloads: row.downloads + 1, updated_at: new Date().toISOString() })
      .eq("item_id", itemId)
      .eq("downloads", row.downloads)
      .select("item_id")
    if ((unwrap(updated, "update download count") as unknown[]).length) return
  }
}

export async function allDownloadStats(): Promise<{ id: string; downloads: number }[]> {
  const rows = unwrap(await db().from("auth_download_stats").select("item_id, downloads"), "read download stats") as { item_id: string; downloads: number }[]
  return rows.map((r) => ({ id: r.item_id, downloads: r.downloads }))
}
