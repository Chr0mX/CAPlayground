import { handle, noStoreJson } from "@/lib/auth/guard"
import { libraryTagVocabulary, loadLibrary } from "@/lib/auth/library"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Library items with their effective tags, plus the tag vocabulary for the group editor. */
export const GET = handle({ auth: "admin" }, async () => {
  const lib = await loadLibrary()
  const items = [...lib.values()].map((i) => ({ id: i.id, name: i.name, tags: i.tags }))
  return noStoreJson({ items, vocabulary: libraryTagVocabulary(lib.values()) })
})
