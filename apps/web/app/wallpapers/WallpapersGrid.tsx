"use client"

import { useEffect, useMemo, useState, useCallback, useRef } from "react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import Link from "next/link"
import { AspectRatio } from "@/components/ui/aspect-ratio"
import { useSearchParams, useRouter } from "next/navigation"
import { Upload, Edit, Download, X, Copy, Check, Youtube, FileArchive } from "lucide-react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SubmitWallpaperDialog } from "./SubmitWallpaperDialog"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import { AUTH_ENABLED, getSupabaseBrowserClient } from "@/lib/supabase"
import type { AnyLayer, CAAsset, CAProjectBundle } from "@/lib/ca/types"
import { ensureUniqueProjectName, createProject, listProjects, putBlobFile, putTextFile } from "@/lib/storage"
import { PACKAGE_FILE } from "@/lib/ca/tendies-package";
import { useToast } from "@/hooks/use-toast"

interface WallpaperItem {
  id: string | number
  name: string
  creator: string
  description: string
  file: string
  preview: string
  date: number
  from: string
  /** Set for files of the server's imports folder (the Local tab); absent for community wallpapers. */
  local?: { format: "tendies" | "ca"; size: number; allowed: boolean }
}

/** What /api/wallpapers/local answers. */
interface LocalListing {
  folder: string | null
  extensions: string[]
  unpackedFolders: number
  error?: string
  items: Array<{ id: string; name: string; fileName: string; format: "tendies" | "ca"; size: number; mtime: string; thumbnail: string | null; allowed: boolean }>
}

interface WallpapersResponse {
  base_url: string
  wallpapers: WallpaperItem[]
}

// Authorised download endpoint: checks the user's groups, then streams the file (Range supported).
const fileRoute = (id: string | number) => `/api/wallpapers/file?id=${encodeURIComponent(String(id))}`
const downloadRoute = (item: WallpaperItem) => (item.local ? `/api/wallpapers/local/file?id=${encodeURIComponent(String(item.id))}` : fileRoute(item.id))

const formatSize = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

function isVideo(src: string) {
  const lower = src.toLowerCase()
  return lower.endsWith(".mp4") || lower.endsWith(".mov") || lower.includes("/video/")
}

/**
 * A card's preview video. It gets its address only once it comes near the screen, so that opening the gallery does not
 * download every preview at once (images do the same with loading="lazy"). It then keeps the address.
 */
function PreviewVideo({ src, label }: { src: string; label: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [near, setNear] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || near) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true)
      },
      { rootMargin: "200px" },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [near])

  return (
    <video
      ref={ref}
      src={near ? src : undefined}
      className="w-full h-full object-contain"
      preload="none"
      autoPlay
      muted
      loop
      playsInline
      aria-label={label}
    />
  )
}

/** A Local card's picture, or a placeholder when the file has none that can be shown. */
function LocalPreview({ src, label, format }: { src: string; label: string; format: string }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-muted-foreground" role="img" aria-label={label}>
        <FileArchive className="h-10 w-10" />
        <span className="text-sm">.{format}</span>
      </div>
    )
  }
  return <img loading="lazy" decoding="async" src={src} alt={label} onError={() => setFailed(true)} className="w-full h-full object-contain" />
}

/** A .ca file, in the shape unpackTendies returns, so both formats are imported by the same code. */
async function unpackCaFile(blob: Blob) {
  const { unpackCaArchive } = await import('@/lib/ca/ca-archive')
  const { dual, single } = await unpackCaArchive(blob)
  if (dual) return { project: dual.project, floating: dual.floating, background: dual.background, wallpaper: undefined, keptPackage: undefined }
  const bundle = single!
  const gyro = bundle.root.children?.some((c) => c.name === 'BACKGROUND' || c.name === 'FLOATING')
  return { project: bundle.project, floating: gyro ? undefined : bundle, background: undefined, wallpaper: gyro ? bundle : undefined, keptPackage: undefined }
}

export function WallpapersGrid({ data }: { data: WallpapersResponse | null }) {
  const supabase = getSupabaseBrowserClient()
  const searchParams = useSearchParams()
  const router = useRouter()
  const { toast } = useToast()
  const [q, setQ] = useState("")
  const [isSubmitDialogOpen, setIsSubmitDialogOpen] = useState(false)
  const [username, setUsername] = useState<string>("")
  const [displayName, setDisplayName] = useState<string>("")
  const [isSignedIn, setIsSignedIn] = useState(false)
  const [importingWallpaper, setImportingWallpaper] = useState<string | null>(null)
  const [downloadStats, setDownloadStats] = useState<Record<string, number>>({})
  const [sortBy, setSortBy] = useState<'default' | 'newest' | 'downloads' | 'least-downloads'>('downloads')
  const [isIOS, setIsIOS] = useState(false)
  // Download permissions (UI hint only; /api/wallpapers/file enforces them). null = not loaded yet -> fail closed.
  const [perm, setPerm] = useState<{ all: boolean; allowedIds: Set<string> } | null>(null)
  const canGet = useCallback(
    (id: string | number) => !!perm && (perm.all || perm.allowedIds.has(String(id))),
    [perm],
  )

  useEffect(() => {
    fetch('/api/wallpapers/permissions', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((p: { all: boolean; allowedIds: string[] } | null) => {
        if (p) setPerm({ all: !!p.all, allowedIds: new Set((p.allowedIds || []).map(String)) })
      })
      .catch(() => {})
  }, [])
  const tabParam = searchParams?.get("tab") === "local" ? "local" : "community"
  const [tab, setTab] = useState<"community" | "local">(tabParam)
  useEffect(() => setTab(tabParam), [tabParam])

  // Loaded separately from the community list, so that either one can fail without hiding the other.
  const [listing, setListing] = useState<LocalListing | null>(null)
  const [listingFailed, setListingFailed] = useState(false)
  // Asked again each time the tab is opened, so that a file added to the folder shows without reloading the page.
  const loadListing = useCallback(() => {
    fetch('/api/wallpapers/local', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((l: LocalListing) => {
        setListing(l)
        setListingFailed(false)
      })
      .catch((err) => {
        console.error('Failed to load local wallpapers:', err)
        setListingFailed(true)
      })
  }, [])
  useEffect(loadListing, [loadListing])
  const localWallpapers = useMemo<WallpaperItem[]>(
    () =>
      (listing?.items ?? []).map((w) => ({
        id: w.id,
        name: w.name,
        creator: "",
        description: w.fileName,
        file: w.fileName,
        preview: w.thumbnail ?? "",
        date: Date.parse(w.mtime),
        from: "local",
        local: { format: w.format, size: w.size, allowed: w.allowed },
      })),
    [listing],
  )
  const previewUrlOf = (item: WallpaperItem) => (item.local ? item.preview : `${data?.base_url}${item.preview}`)
  const allowedToGet = (item: WallpaperItem) => (item.local ? item.local.allowed : canGet(item.id))
  // Download counts exist only for community wallpapers.
  const sort = tab === "local" && (sortBy === "downloads" || sortBy === "least-downloads") ? "newest" : sortBy

  const [expandedWallpaper, setExpandedWallpaper] = useState<WallpaperItem | null>(null)
  const [copiedWallpaperId, setCopiedWallpaperId] = useState<string | number | null>(null)

  const trackDownload = useCallback((wallpaperId: string, wallpaperName: string) => {
    fetch('/api/wallpapers/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wallpaperId, name: wallpaperName }),
    })
      .then(res => {
        return res.json()
      })
      .then(data => {
        if (data.counted === false) {
          console.warn('Download not counted due to rate limit')
        }
      })
      .catch(err => console.error('Failed to track download:', err))
  }, [])

  const handleOpenInEditor = useCallback(async (item: WallpaperItem) => {
    try {
      setImportingWallpaper(String(item.id))
      if (!item.local) trackDownload(String(item.id), item.name)

      const response = await fetch(downloadRoute(item))
      if (response.status === 403) throw new Error('Your groups do not allow downloading this wallpaper')
      if (!response.ok) throw new Error('Failed to download wallpaper')
      const blob = await response.blob()

      const { unpackTendies } = await import('@/lib/ca/ca-file')
      const tendies = item.local?.format === "ca" ? await unpackCaFile(blob) : await unpackTendies(blob).catch((error) => {
        // A .ca package saved under the .tendies ending.
        if (item.local && String(error?.message).startsWith("TENDIES_MISSING_CA_FILES")) return unpackCaFile(blob)
        throw error
      })

      const id = Date.now().toString()
      const name = await ensureUniqueProjectName(item.name || "Imported Wallpaper")
      const width = Math.round(tendies.project.width)
      const height = Math.round(tendies.project.height)
      await createProject({
        id,
        name,
        createdAt: new Date().toISOString(),
        width,
        height,
        gyroEnabled: !!tendies.wallpaper,
      })
      if (tendies.keptPackage) await putBlobFile(id, `${name}.ca/${PACKAGE_FILE}`, tendies.keptPackage);
      const folder = `${name}.ca`
      const indexXml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n  <string>main.caml</string>\n</dict>\n</plist>`
      const assetManifest = `<?xml version="1.0" encoding="UTF-8"?>\n\n<caml xmlns="http://www.apple.com/CoreAnimation/1.0">\n  <MicaAssetManifest>\n    <modules type="NSArray"/>\n  </MicaAssetManifest>\n</caml>`

      const { serializeCAML } = await import('@/lib/ca/serialize/serializeCAML')

      const mkCaml = async (doc: CAProjectBundle, docName: string) => {
        const root = doc.root
        const layers = Array.isArray(root.children) ? root.children : (root ? [root] : [])
        const group: AnyLayer = {
          id: `${id}-${docName}`,
          name: `Root Layer`,
          type: 'basic',
          position: { x: Math.round(width / 2), y: Math.round(height / 2) },
          size: { w: width, h: height },
          backgroundColor: root?.backgroundColor ?? '#e5e7eb',
          geometryFlipped: tendies.project.geometryFlipped,
          children: layers,
        }
        return serializeCAML(
          group,
          { id, name, width, height, background: root?.backgroundColor ?? '#e5e7eb', geometryFlipped: tendies.project.geometryFlipped },
          doc.states,
          doc.stateOverrides,
          doc.stateTransitions,
          doc.wallpaperParallaxGroups
        )
      }

      // "--" would end an XML comment early, and a file name may well contain it.
      const creditComment = item.local
        ? `<!--\n  Imported from the local file: ${item.file.replace(/-{2,}/g, "-")}\n-->\n`
        : `<!--\n  Original wallpaper: ${item.name}\n  Created by: ${item.creator}\n  Imported from CAPlayground Gallery\n-->\n`

      if (tendies.wallpaper) {
        const camlWallpaper = await mkCaml(tendies.wallpaper as CAProjectBundle, 'Wallpaper');
        const camlWithCredit = camlWallpaper.replace('<?xml version="1.0" encoding="UTF-8"?>', `<?xml version="1.0" encoding="UTF-8"?>\n${creditComment}`)

        await putTextFile(id, `${folder}/Wallpaper.ca/main.caml`, camlWithCredit);
        await putTextFile(id, `${folder}/Wallpaper.ca/index.xml`, indexXml);
        await putTextFile(id, `${folder}/Wallpaper.ca/assetManifest.caml`, assetManifest);

        const flAssets = (tendies.wallpaper.assets || {}) as Record<string, CAAsset>;
        for (const [filename, asset] of Object.entries(flAssets)) {
          try {
            const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]);
            await putBlobFile(id, `${folder}/Wallpaper.ca/assets/${filename}`, data);
          } catch { }
        }
      } else {
        const floatingDoc = tendies.floating
        if (floatingDoc) {
          const camlFloating = await mkCaml(floatingDoc as CAProjectBundle, 'Floating')
          const camlWithCredit = camlFloating.replace('<?xml version="1.0" encoding="UTF-8"?>', `<?xml version="1.0" encoding="UTF-8"?>\n${creditComment}`)
          await putTextFile(id, `${folder}/Floating.ca/main.caml`, camlWithCredit)
          await putTextFile(id, `${folder}/Floating.ca/index.xml`, indexXml)
          await putTextFile(id, `${folder}/Floating.ca/assetManifest.caml`, assetManifest)

          const flAssets = (floatingDoc.assets || {}) as Record<string, CAAsset>
          for (const [filename, asset] of Object.entries(flAssets)) {
            try {
              const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer])
              await putBlobFile(id, `${folder}/Floating.ca/assets/${filename}`, data)
            } catch { }
          }
        } else {
          const emptyFloatingCaml = `<?xml version="1.0" encoding="UTF-8"?><caml xmlns="http://www.apple.com/CoreAnimation/1.0"/>`
          await putTextFile(id, `${folder}/Floating.ca/main.caml`, emptyFloatingCaml)
          await putTextFile(id, `${folder}/Floating.ca/index.xml`, indexXml)
          await putTextFile(id, `${folder}/Floating.ca/assetManifest.caml`, assetManifest)
        }

        if (tendies.background) {
          const camlBackground = await mkCaml(tendies.background as CAProjectBundle, 'Background')
          const camlBackgroundWithCredit = camlBackground.replace('<?xml version="1.0" encoding="UTF-8"?>', `<?xml version="1.0" encoding="UTF-8"?>\n${creditComment}`)
          await putTextFile(id, `${folder}/Background.ca/main.caml`, camlBackgroundWithCredit)
          await putTextFile(id, `${folder}/Background.ca/index.xml`, indexXml)
          await putTextFile(id, `${folder}/Background.ca/assetManifest.caml`, assetManifest)

          const bgAssets = (tendies.background.assets || {}) as Record<string, CAAsset>
          for (const [filename, asset] of Object.entries(bgAssets)) {
            try {
              const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer])
              await putBlobFile(id, `${folder}/Background.ca/assets/${filename}`, data)
            } catch { }
          }
        } else {
          const emptyBackgroundCaml = `<?xml version="1.0" encoding="UTF-8"?><caml xmlns="http://www.apple.com/CoreAnimation/1.0"/>`
          await putTextFile(id, `${folder}/Background.ca/main.caml`, emptyBackgroundCaml)
          await putTextFile(id, `${folder}/Background.ca/index.xml`, indexXml)
          await putTextFile(id, `${folder}/Background.ca/assetManifest.caml`, assetManifest)
        }
      }
      router.push(`/editor/${id}`)
    } catch (err) {
      console.error('Failed to open wallpaper in editor', err)
      alert(`Failed to open wallpaper in editor: ${err instanceof Error ? err.message : 'Unknown error'}`)
    } finally {
      setImportingWallpaper(null)
    }
  }, [router, trackDownload])

  const handleCopyLink = useCallback((item: WallpaperItem) => {
    const url = `${window.location.origin}/wallpapers?${item.local ? "tab=local&" : ""}id=${item.id}`
    navigator.clipboard.writeText(url).then(() => {
      setCopiedWallpaperId(item.id)
      toast({
        title: "Link copied!",
        description: "Wallpaper link has been copied to clipboard.",
      })
      setTimeout(() => setCopiedWallpaperId(null), 2000)
    }).catch((err) => {
      console.error('Failed to copy link:', err)
      toast({
        title: "Failed to copy",
        description: "Could not copy link to clipboard.",
        variant: "destructive",
      })
    })
  }, [toast])

  // Only a change of ?q= sets the search box, so that opening a card or switching tabs keeps what was typed.
  const queryParam = (searchParams?.get("q") || "").trim()
  useEffect(() => setQ(queryParam), [queryParam])

  // A shared link to a Local wallpaper opens once the folder's list is here.
  const idParam = searchParams?.get("id")
  useEffect(() => {
    const wallpaper = localWallpapers.find(w => w.id === idParam)
    if (wallpaper) setExpandedWallpaper(wallpaper)
  }, [idParam, localWallpapers])

  useEffect(() => {
    const wallpaperId = searchParams?.get("id")
    const action = searchParams?.get("action")

    if (wallpaperId && data?.wallpapers) {
      const wallpaper = data.wallpapers.find(w => String(w.id) === wallpaperId)
      if (wallpaper) {
        if (action === 'edit') {
          handleOpenInEditor(wallpaper)
          const params = new URLSearchParams(window.location.search)
          params.delete('action')
          const newUrl = params.toString() ? `/wallpapers?${params.toString()}` : '/wallpapers'
          router.replace(newUrl, { scroll: false })
        } else {
          setExpandedWallpaper(wallpaper)
        }
      }
    }
  }, [searchParams, data?.wallpapers, handleOpenInEditor, router])

  useEffect(() => {
    fetch('/api/wallpapers/stats')
      .then(res => res.json())
      .then((stats: Array<{ id: string; downloads: number }> | { error: string }) => {
        if (Array.isArray(stats)) {
          const statsMap = stats.reduce((acc, stat) => {
            acc[stat.id] = stat.downloads
            return acc
          }, {} as Record<string, number>)
          setDownloadStats(statsMap)
        } else {
          console.warn('Stats API returned error:', stats)
        }
      })
      .catch(err => console.error('Failed to fetch download stats:', err))
  }, [])

  useEffect(() => {
    let mounted = true
    async function loadUser() {
      try {
        const { data } = await supabase.auth.getUser()
        const user = data.user
        if (!user) {
          if (mounted) setIsSignedIn(false)
          return
        }

        if (mounted) setIsSignedIn(true)

        const meta: any = user.user_metadata || {}
        const name = meta.full_name || meta.name || meta.username || user.email || ""
        if (mounted) setDisplayName(name as string)

        const { data: profile } = await supabase
          .from("profiles")
          .select("username")
          .eq("id", user.id)
          .maybeSingle()
        if (mounted && profile?.username) setUsername(profile.username as string)
      } catch { }
    }
    loadUser()
    return () => { mounted = false }
  }, [supabase])

  useEffect(() => {
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
    setIsIOS(ios)
  }, [])

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase()
    let result = tab === "local" ? localWallpapers : (data?.wallpapers ?? [])

    if (t) {
      result = result.filter((w) => {
        const name = (w?.name || "").toString().toLowerCase()
        const creator = (w?.creator || "").toString().toLowerCase()
        const desc = (w?.description || "").toString().toLowerCase()
        return name.includes(t) || creator.includes(t) || desc.includes(t)
      })
    }

    if (sort === 'downloads' || sort === 'least-downloads') {
      result = [...result].sort((a, b) => {
        const aDownloads = downloadStats[String(a.id)] || 0
        const bDownloads = downloadStats[String(b.id)] || 0
        return sort === 'downloads'
          ? bDownloads - aDownloads
          : aDownloads - bDownloads
      })
    } else if (sort === 'newest') {
      result = [...result].reverse().sort((a, b) => b.date - a.date)
    } else {
      result = [...result].sort((a, b) => a.date - b.date)
    }

    return result
  }, [q, tab, data?.wallpapers, localWallpapers, sort, downloadStats])

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        setTab(value as "community" | "local")
        if (value === "local") loadListing()
        const params = new URLSearchParams(window.location.search)
        if (value === "local") params.set("tab", "local")
        else params.delete("tab")
        params.delete("id")
        router.replace(params.toString() ? `/wallpapers?${params.toString()}` : "/wallpapers", { scroll: false })
      }}
      className="gap-6"
    >
      <div className="max-w-xl mx-auto w-full space-y-3">
        <div className="flex justify-center">
          <TabsList aria-label="Wallpaper source">
            <TabsTrigger value="community" className="px-4">Community</TabsTrigger>
            <TabsTrigger value="local" className="px-4">Local</TabsTrigger>
          </TabsList>
        </div>
        {AUTH_ENABLED && tab === "community" && (
          <div className="flex justify-center">
            <Button onClick={() => setIsSubmitDialogOpen(true)} className="gap-2">
              <Upload className="h-4 w-4" />
              Submit Wallpaper
            </Button>
          </div>
        )}
        <div className="flex gap-3">
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tab === "local" ? "Search local wallpapers by name or file name..." : "Search wallpapers by name, creator, or description..."}
            className="flex-1"
          />
          <Select
            value={sort}
            onValueChange={(value: 'default' | 'newest' | 'downloads' | 'least-downloads') => setSortBy(value)}
          >
            <SelectTrigger className="w-[180px] bg-background border shadow-sm">
              <SelectValue placeholder="Sort by" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Oldest to Newest</SelectItem>
              <SelectItem value="newest">Newest to Oldest</SelectItem>
              {tab === "community" && <SelectItem value="downloads">Most Downloads</SelectItem>}
              {tab === "community" && <SelectItem value="least-downloads">Least Downloads</SelectItem>}
            </SelectContent>
          </Select>
        </div>
      </div>

      <TabsContent value={tab} className="space-y-6">
      {tab === "community" && !data && (
        <p className="max-w-xl mx-auto text-center text-sm text-muted-foreground">Unable to load wallpapers right now. Please try again later.</p>
      )}
      {tab === "local" && !listing && !listingFailed && <p className="text-center text-sm text-muted-foreground">Loading...</p>}
      {tab === "local" && (listingFailed || listing?.error) && (
        <p className="max-w-xl mx-auto text-center text-sm text-muted-foreground">{listing?.error ?? "Unable to load local wallpapers right now. Please try again later."}</p>
      )}
      {tab === "local" && listing && !listing.error && listing.items.length === 0 && (
        <div className="max-w-xl mx-auto border border-dashed border-border/70 rounded-lg py-6 px-4 text-center text-sm text-muted-foreground">
          {listing.folder === null ? (
            <p>Local wallpapers need server storage, which is off. Set IMPORTS_DIR or CAPLAYGROUND_DIR on the server.</p>
          ) : (
            <>
              <p>No local wallpapers yet.</p>
              <p className="mt-1">Put {listing.extensions.join(" or ")} files in <code className="break-all">{listing.folder}</code>.</p>
            </>
          )}
        </div>
      )}
      {tab === "local" && !!listing?.unpackedFolders && (
        <p className="text-center text-sm text-muted-foreground">Unpacked .ca folders are not shown. Zip the folder's contents into a .ca file.</p>
      )}

      {tab === "local" && !!listing?.items.length && filtered.length === 0 && (
        <p className="text-center text-sm text-muted-foreground">No local wallpapers match your search.</p>
      )}

      <div className="grid gap-6 sm:gap-7 md:gap-8 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((item) => {
          const previewUrl = previewUrlOf(item)
          const fileUrl = downloadRoute(item)
          const allowed = allowedToGet(item)
          return (
            <Card
              key={`${item.name}-${item.file}`}
              className="overflow-hidden cursor-pointer transition-transform hover:scale-[1.02] p-0"
              onClick={() => {
                setExpandedWallpaper(item)
                const params = new URLSearchParams(window.location.search)
                params.set('id', String(item.id))
                router.push(`/wallpapers?${params.toString()}`, { scroll: false })
              }}
            >
              <CardContent className="p-4">
                <div className="mb-3 overflow-hidden rounded-md border bg-background">
                  <AspectRatio ratio={1} className="flex items-center justify-center">
                    {item.local ? (
                      <LocalPreview key={previewUrl} src={previewUrl} label={`${item.name} preview`} format={item.local.format} />
                    ) : isVideo(previewUrl) ? (
                      <PreviewVideo src={previewUrl} label={`${item.name} preview`} />
                    ) : (
                      <img loading="lazy" decoding="async" src={previewUrl} alt={`${item.name} preview`} className="w-full h-full object-contain" />
                    )}
                  </AspectRatio>
                </div>

                <h3 className="font-medium line-clamp-1 mb-1">
                  {item.local ? (
                    // The keyboard's way to the preview: the click reaches the card, which opens it.
                    <button type="button" className="max-w-full truncate text-left rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {item.name}
                    </button>
                  ) : (
                    item.name
                  )}
                </h3>
                <p className="text-xs text-muted-foreground line-clamp-2 mb-2">
                  {item.local
                    ? `.${item.local.format} · ${formatSize(item.local.size)} · ${new Date(item.date).toLocaleDateString()}`
                    : `by ${item.creator} (submitted on ${item.from})`}
                </p>
                {downloadStats[String(item.id)] > 0 && (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-3">
                    <Download className="h-3.5 w-3.5" />
                    <span>{downloadStats[String(item.id)]}</span>
                    <span>{downloadStats[String(item.id)] === 1 ? 'Download' : 'Downloads'}</span>
                  </div>
                )}
                <p className="text-sm text-muted-foreground line-clamp-3 mb-4">{item.description}</p>
                <div className="flex flex-col gap-2">
                  <Button
                    className="w-full"
                    disabled={!allowed}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (!item.local) trackDownload(String(item.id), item.name)
                      window.open(fileUrl, '_blank')
                    }}
                  >
                    <Download className="h-4 w-4 mr-2" />
                    Download .{item.local?.format ?? "tendies"}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleOpenInEditor(item)
                    }}
                    disabled={!allowed || importingWallpaper === String(item.id)}
                    className="w-full"
                  >
                    <Edit className="h-4 w-4 mr-2" />
                    {importingWallpaper === String(item.id) ? 'Opening...' : 'Open in Editor'}
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={(e) => {
                      e.stopPropagation()
                      window.open('https://www.youtube.com/watch?v=nSBQIwAaAEc', '_blank')
                    }}
                  >
                    <Youtube className="h-4 w-4 mr-2" />
                    Watch Tutorial
                  </Button>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>
      </TabsContent>

      <SubmitWallpaperDialog
        open={isSubmitDialogOpen}
        onOpenChange={setIsSubmitDialogOpen}
        username={username || displayName || "Anonymous"}
        isSignedIn={isSignedIn}
      />

      {/* Expanded Wallpaper */}
      <Dialog open={!!expandedWallpaper} onOpenChange={(open) => {
        if (!open) {
          setExpandedWallpaper(null)
          const params = new URLSearchParams(window.location.search)
          params.delete('id')
          const newUrl = params.toString() ? `/wallpapers?${params.toString()}` : '/wallpapers'
          router.push(newUrl, { scroll: false })
        }
      }}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          {expandedWallpaper && (() => {
            const previewUrl = previewUrlOf(expandedWallpaper)
            const fileUrl = downloadRoute(expandedWallpaper)
            const allowed = allowedToGet(expandedWallpaper)
            return (
              <>
                <DialogHeader>
                  <DialogTitle className="text-2xl">{expandedWallpaper.name}</DialogTitle>
                  <DialogDescription className="text-base">
                    {expandedWallpaper.local
                      ? `.${expandedWallpaper.local.format} · ${formatSize(expandedWallpaper.local.size)} · ${new Date(expandedWallpaper.date).toLocaleDateString()}`
                      : `by ${expandedWallpaper.creator} (submitted on ${expandedWallpaper.from})`}
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-6 mt-4">
                  {/* Preview */}
                  <div className="overflow-hidden rounded-lg border bg-background">
                    <AspectRatio ratio={1} className="flex items-center justify-center">
                      {expandedWallpaper.local ? (
                        <LocalPreview key={previewUrl} src={previewUrl} label={`${expandedWallpaper.name} preview`} format={expandedWallpaper.local.format} />
                      ) : isVideo(previewUrl) ? (
                        <video
                          src={previewUrl}
                          className="w-full h-full object-contain"
                          autoPlay
                          muted
                          loop
                          playsInline
                          aria-label={`${expandedWallpaper.name} preview`}
                        />
                      ) : (
                        <img
                          src={previewUrl}
                          alt={`${expandedWallpaper.name} preview`}
                          className="w-full h-full object-contain"
                        />
                      )}
                    </AspectRatio>
                  </div>

                  {/* Description */}
                  <div>
                    <h3 className="font-semibold mb-2">Description</h3>
                    <p className="text-sm text-muted-foreground">{expandedWallpaper.description}</p>
                  </div>

                  {/* Download Stats */}
                  {downloadStats[String(expandedWallpaper.id)] > 0 && (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Download className="h-4 w-4" />
                      <span>{downloadStats[String(expandedWallpaper.id)]}</span>
                      <span>{downloadStats[String(expandedWallpaper.id)] === 1 ? 'Download' : 'Downloads'}</span>
                    </div>
                  )}

                  {/* Action Buttons */}
                  {(expandedWallpaper.local || perm) && !allowed && (
                    <p className="text-sm text-muted-foreground">Your groups do not allow downloading this wallpaper.</p>
                  )}
                  <div className="flex flex-col gap-3">
                    <Button
                      className="w-full"
                      disabled={!allowed}
                      onClick={() => {
                        if (!expandedWallpaper.local) trackDownload(String(expandedWallpaper.id), expandedWallpaper.name)
                        window.open(fileUrl, '_blank')
                      }}
                    >
                      <Download className="h-4 w-4 mr-2" />
                      Download .{expandedWallpaper.local?.format ?? "tendies"}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setExpandedWallpaper(null)
                        handleOpenInEditor(expandedWallpaper)
                      }}
                      disabled={!allowed || importingWallpaper === String(expandedWallpaper.id)}
                      className="w-full"
                    >
                      <Edit className="h-4 w-4 mr-2" />
                      {importingWallpaper === String(expandedWallpaper.id) ? 'Opening...' : 'Open in Editor'}
                    </Button>
                    <Button
                      variant="outline"
                      className="w-full"
                      onClick={() => window.open('https://www.youtube.com/watch?v=nSBQIwAaAEc', '_blank')}
                    >
                      <Youtube className="h-4 w-4 mr-2" />
                      Watch Tutorial
                    </Button>
                    <Button
                      variant="secondary"
                      className="w-full"
                      onClick={() => handleCopyLink(expandedWallpaper)}
                    >
                      {copiedWallpaperId === expandedWallpaper.id ? (
                        <>
                          <Check className="h-4 w-4 mr-2" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4 mr-2" />
                          Copy Link
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </>
            )
          })()}
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
