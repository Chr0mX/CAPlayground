import { getAllowedTags } from "@/lib/auth/groups"
import { handle, noStoreJson } from "@/lib/auth/guard"
import { localLibraryItems } from "@/lib/auth/library"
import { canDownloadItem } from "@/lib/auth/permissions"
import { listLocalWallpapers, LOCAL_EXTENSIONS } from "@/lib/server/local-wallpapers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** The gallery's Local tab: the files of the imports folder, and which of them this user may download. */
export const GET = handle({ auth: "user" }, async ({ auth }) => {
  const admin = auth!.user.role === "admin" || auth!.bypass
  let listing: Awaited<ReturnType<typeof listLocalWallpapers>>
  try {
    listing = await listLocalWallpapers()
  } catch (e) {
    console.warn(`[local] cannot read the imports folder: ${(e as Error).message}`)
    return noStoreJson({ folder: null, extensions: LOCAL_EXTENSIONS, unpackedFolders: 0, items: [], error: "The local wallpapers folder cannot be read. The server terminal says why." })
  }
  const library = await localLibraryItems(listing.items)
  const allowed = admin ? new Set<string>() : await getAllowedTags(auth!.user.id)
  return noStoreJson({
    // Only an administrator can put files there, so only they are told where it is on the server's disk.
    folder: listing.dir === null ? null : admin ? listing.dir : "the imports folder on the server",
    extensions: LOCAL_EXTENSIONS,
    unpackedFolders: listing.unpackedFolders,
    items: listing.items.map(({ thumbnailVersion, mtimeMs, ...wallpaper }, i) => ({
      ...wallpaper,
      source: "local",
      mtime: new Date(mtimeMs).toISOString(),
      thumbnail: thumbnailVersion ? `/api/wallpapers/local/thumbnail?id=${wallpaper.id}&v=${thumbnailVersion}` : null,
      allowed: canDownloadItem(auth!.user.role, library[i].tags, allowed),
    })),
  })
})
