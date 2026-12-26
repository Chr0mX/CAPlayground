"use client"

import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageShell } from "@/components/auth/page-shell"
import { api } from "@/lib/auth-client"

const EVENTS = [
  "login_success", "login_failure", "passkey_success", "passkey_failure", "passkey_registered", "passkey_deleted",
  "logout", "localhost_bypass", "user_created", "user_updated", "user_deleted", "group_changed", "download_denied",
]

interface Row {
  id: number
  at: string
  event: string
  username: string | null
  attempted_username: string | null
  ip: string | null
  user_agent: string | null
  detail: string | null
}

const NO_FILTERS = { event: "all", username: "", ip: "", from: "", to: "" }

const utc = (iso: string) => new Date(iso).toISOString().replace("T", " ").slice(0, 19) + " UTC"
const bad = (e: string) => e.endsWith("_failure") || e === "download_denied"

export default function AuthLogPage() {
  const [f, setF] = useState(NO_FILTERS) // what is in the form
  const [applied, setApplied] = useState(NO_FILTERS) // what the table shows, and Previous / Next page through
  const [page, setPage] = useState(1)
  const [rows, setRows] = useState<Row[]>([])
  const [total, setTotal] = useState(0)
  const [pageSize] = useState(50)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)

  const load = useCallback(
    async (p: number, filters: typeof NO_FILTERS) => {
      setApplied(filters)
      setLoading(true)
      setError("")
      const q = new URLSearchParams({ page: String(p), pageSize: String(pageSize) })
      if (filters.event !== "all") q.set("event", filters.event)
      if (filters.username) q.set("username", filters.username)
      if (filters.ip) q.set("ip", filters.ip)
      if (filters.from) q.set("from", new Date(filters.from).toISOString())
      if (filters.to) q.set("to", new Date(filters.to).toISOString())
      try {
        const r = await api<{ rows: Row[]; total: number }>(`/api/admin/auth-log?${q}`)
        setRows(r.rows)
        setTotal(r.total)
        setPage(p)
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setLoading(false)
      }
    },
    [pageSize],
  )

  useEffect(() => {
    document.title = "CAPlayground - Auth Log"
    void load(1, NO_FILTERS)
  }, [load])

  const pages = Math.max(1, Math.ceil(total / pageSize))

  return (
    <PageShell title="Auth Log" description="Sign-ins, security changes and denied downloads, with full client IPs. Times are UTC." admin>
      <Card className="border-border/80 shadow-none mb-4">
        <CardContent className="pt-6">
          <form
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 items-end"
            onSubmit={(e) => {
              e.preventDefault()
              void load(1, f)
            }}
          >
            <div className="space-y-1.5">
              <Label>Event</Label>
              <Select value={f.event} onValueChange={(event) => setF({ ...f, event })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All events</SelectItem>
                  {EVENTS.map((e) => (
                    <SelectItem key={e} value={e}>{e}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lf-user">Username</Label>
              <Input id="lf-user" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lf-ip">IP address</Label>
              <Input id="lf-ip" value={f.ip} onChange={(e) => setF({ ...f, ip: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lf-from">From</Label>
              <Input id="lf-from" type="datetime-local" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lf-to">To</Label>
              <Input id="lf-to" type="datetime-local" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
            </div>
            <div className="flex gap-2">
              <Button type="submit" className="bg-accent hover:bg-accent/90 text-accent-foreground font-semibold">Filter</Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setF(NO_FILTERS)
                  void load(1, NO_FILTERS)
                }}
              >
                Reset
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {error && <p className="mb-3 text-sm text-red-500">{error}</p>}
      <Card className="border-border/80 shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Event</TableHead>
                <TableHead>User</TableHead>
                <TableHead>IP</TableHead>
                <TableHead>Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-muted-foreground">{loading ? "Loading..." : "No matching events."}</TableCell>
                </TableRow>
              )}
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-xs">{utc(r.at)}</TableCell>
                  <TableCell>
                    <Badge variant={bad(r.event) ? "destructive" : "secondary"}>{r.event}</Badge>
                  </TableCell>
                  <TableCell className="text-sm">
                    {r.username || r.attempted_username || <span className="text-muted-foreground">-</span>}
                    {!r.username && r.attempted_username && <span className="text-xs text-muted-foreground"> (attempted)</span>}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{r.ip}</TableCell>
                  <TableCell className="max-w-[420px] text-xs text-muted-foreground">
                    <div className="truncate" title={r.detail || ""}>{r.detail}</div>
                    <div className="truncate" title={r.user_agent || ""}>{r.user_agent}</div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
        <span>{total.toLocaleString()} events</span>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => load(page - 1, applied)}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages || loading} onClick={() => load(page + 1, applied)}>Next</Button>
        </div>
      </div>
    </PageShell>
  )
}
