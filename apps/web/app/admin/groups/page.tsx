"use client"

import { useEffect, useMemo, useState } from "react"
import { Plus } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ConfirmDialog } from "@/components/auth/confirm-dialog"
import { PageShell } from "@/components/auth/page-shell"
import { TagInput } from "@/components/auth/tag-input"
import { api, useAsync, useMe } from "@/lib/auth-client"

interface Group {
  id: string
  name: string
  description: string
  tags: string[]
  memberIds: string[]
}
interface Payload {
  groups: Group[]
  users: { id: string; username: string; role: string }[]
}
interface Library {
  items: { id: string; name: string; tags: string[] }[]
  vocabulary: string[]
}

const DERIVED = (t: string) => t.startsWith("source:") || t.startsWith("creator:")
const blank: Group = { id: "", name: "", description: "", tags: [], memberIds: [] }

export default function GroupsPage() {
  const { me } = useMe()
  const { data, error, loading, reload } = useAsync(() => api<Payload>("/api/admin/groups"))
  const lib = useAsync(() => api<Library>("/api/admin/library"))
  const [sel, setSel] = useState<Group>(blank)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [q, setQ] = useState("")
  const [limit, setLimit] = useState(25)

  useEffect(() => {
    document.title = "CAPlayground - Groups"
  }, [])

  const isNew = !sel.id

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr("")
    setMsg("")
    try {
      await fn()
      setMsg(ok)
      await reload()
      return true
    } catch (e) {
      setErr((e as Error).message)
      return false
    }
  }

  const save = async () => {
    const body = { name: sel.name, description: sel.description, tags: sel.tags, memberIds: sel.memberIds }
    if (isNew) {
      const ok = await run(async () => {
        const r = await api<{ id: string }>("/api/admin/groups", { method: "POST", body })
        setSel({ ...sel, id: r.id })
      }, `Created ${sel.name}.`)
      return ok
    }
    return run(() => api(`/api/admin/groups/${sel.id}`, { method: "PATCH", body }), `Saved ${sel.name}.`)
  }

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const items = lib.data?.items || []
    return needle ? items.filter((i) => i.name.toLowerCase().includes(needle) || i.id.includes(needle) || i.tags.some((t) => t.includes(needle))) : items
  }, [lib.data, q])

  const setItemTags = async (id: string, tags: string[]) => {
    setErr("")
    setMsg("")
    try {
      const r = await api<{ tags: string[] }>(`/api/admin/library/${encodeURIComponent(id)}/tags`, { method: "PUT", body: { tags } })
      lib.setData((d) =>
        d ? { ...d, items: d.items.map((i) => (i.id === id ? { ...i, tags: [...i.tags.filter(DERIVED), ...r.tags] } : i)), vocabulary: [...new Set([...d.vocabulary, ...r.tags])].sort() } : d,
      )
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  return (
    <PageShell title="Groups" description="Groups decide which library tags their members may download. Admins can download everything; users in no group, or in groups with no tags, can download nothing." admin>
      <div className="mb-4 min-h-5 text-sm">
        {msg && <span className="text-muted-foreground">{msg}</span>}
        {(err || error) && <span className="text-red-500">{err || error}</span>}
      </div>

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <Card className="border-border/80 shadow-none h-fit">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-lg">Groups</CardTitle>
            <Button size="sm" variant="outline" onClick={() => setSel(blank)}>
              <Plus className="h-4 w-4 mr-1" /> New
            </Button>
          </CardHeader>
          <CardContent className="space-y-1">
            {loading && !data && <p className="text-sm text-muted-foreground">Loading...</p>}
            {data?.groups.length === 0 && <p className="text-sm text-muted-foreground">No groups yet.</p>}
            {data?.groups.map((g) => (
              <button
                key={g.id}
                onClick={() => setSel(g)}
                className={`w-full rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-muted ${sel.id === g.id ? "bg-muted font-medium" : ""}`}
              >
                {g.name}
                <span className="block text-xs text-muted-foreground">{g.memberIds.length} members · {g.tags.length} tags</span>
              </button>
            ))}
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-none">
          <CardHeader>
            <CardTitle className="text-lg">{isNew ? "New group" : sel.name}</CardTitle>
            <CardDescription>
              A user may download an item when {me?.tagMatch === "all" ? "every one of" : "at least one of"} its tags is allowed by any of their groups.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="g-name">Name</Label>
                <Input id="g-name" value={sel.name} onChange={(e) => setSel({ ...sel, name: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="g-desc">Description</Label>
                <Input id="g-desc" value={sel.description} onChange={(e) => setSel({ ...sel, description: e.target.value })} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Allowed download tags</Label>
              <TagInput value={sel.tags} onChange={(tags) => setSel({ ...sel, tags })} suggestions={lib.data?.vocabulary} />
            </div>
            <div className="space-y-2">
              <Label>Members</Label>
              <div className="grid gap-2 sm:grid-cols-2">
                {data?.users.map((u) => (
                  <label key={u.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={sel.memberIds.includes(u.id)}
                      onCheckedChange={(c) => setSel({ ...sel, memberIds: c ? [...sel.memberIds, u.id] : sel.memberIds.filter((x) => x !== u.id) })}
                    />
                    {u.username}
                    {u.role === "admin" && <Badge variant="outline">admin</Badge>}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              <Button onClick={save} disabled={!sel.name.trim()} className="bg-accent hover:bg-accent/90 text-accent-foreground font-semibold">
                {isNew ? "Create group" : "Save changes"}
              </Button>
              {!isNew && (
                <Button variant="outline" className="text-red-500" onClick={() => setConfirmDelete(true)}>
                  Delete group
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-border/80 shadow-none mt-6">
        <CardHeader>
          <CardTitle className="text-lg">Library tags</CardTitle>
          <CardDescription>
            The upstream wallpaper list has no tags, so every wallpaper automatically carries <code>source:&lt;origin&gt;</code> and <code>creator:&lt;name&gt;</code> tags. Files in the server's imports folder (the gallery's Local tab) carry <code>source:local</code>. Add your own tags here to build custom download groups.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Input value={q} onChange={(e) => { setQ(e.target.value); setLimit(25) }} placeholder="Search wallpapers by name, id or tag..." />
          {lib.loading && <p className="text-sm text-muted-foreground">Loading library...</p>}
          {lib.error && <p className="text-sm text-red-500">{lib.error}</p>}
          <ul className="divide-y divide-border rounded-md border border-border">
            {filtered.slice(0, limit).map((i) => (
              <li key={i.id} className="grid gap-2 p-3 md:grid-cols-[1fr_1.4fr]">
                <div className="min-w-0">
                  <p className="truncate font-medium">{i.name}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {i.tags.filter(DERIVED).map((t) => (
                      <Badge key={t} variant="outline" className="text-muted-foreground">{t}</Badge>
                    ))}
                  </div>
                </div>
                <TagInput
                  value={i.tags.filter((t) => !DERIVED(t))}
                  onChange={(tags) => setItemTags(i.id, tags)}
                  suggestions={lib.data?.vocabulary.filter((t) => !DERIVED(t))}
                  placeholder="Add custom tag"
                />
              </li>
            ))}
          </ul>
          {filtered.length > limit && (
            <Button variant="outline" onClick={() => setLimit(limit + 25)}>Show more ({filtered.length - limit} left)</Button>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete group ${sel.name}?`}
        description="Its members lose the download access this group gave them. Users and tags themselves are not deleted."
        confirmLabel="Delete group"
        onConfirm={async () => {
          if (await run(() => api(`/api/admin/groups/${sel.id}`, { method: "DELETE" }), `Deleted ${sel.name}.`)) setSel(blank)
        }}
      />
    </PageShell>
  )
}
