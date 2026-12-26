import { handle, noStoreJson } from "@/lib/auth/guard"
import { libraryTagVocabulary, loadLibrary, localLibraryItems, type LibraryItem } from "@/lib/auth/library"
import { listLocalWallpapers } from "@/lib/server/local-wallpapers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Library items with their effective tags, plus the tag vocabulary for the group editor. */
export const GET = handle({ auth: "admin" }, async () => {
  const local = await localLibraryItems((await listLocalWallpapers().catch(() => ({ items: [] }))).items)
  let community: LibraryItem[] = []
  try {
    community = [...(await loadLibrary()).values()]
  } catch (e) {
    if (!local.length) throw e // with local files there is still something to tag when GitHub is unreachable
  }
  const all = [...local, ...community]
  return noStoreJson({ items: all.map((i) => ({ id: i.id, name: i.name, tags: i.tags })), vocabulary: libraryTagVocabulary(all) })
})
