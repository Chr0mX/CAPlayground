"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageShell } from "@/components/auth/page-shell"
import { PasskeyManager } from "@/components/auth/passkey-manager"
import { api, signOut, useMe } from "@/lib/auth-client"
import { describeAgent } from "@/lib/user-agent"

interface SessionRow {
  id: string
  created_at: string
  last_seen_at: string
  ip: string | null
  user_agent: string | null
  current: boolean
}

function SessionsCard() {
  const [rows, setRows] = useState<SessionRow[] | null>(null)
  const [error, setError] = useState("")
  const [note, setNote] = useState("")

  const load = async () => {
    try {
      setRows((await api<{ sessions: SessionRow[] }>("/api/auth/sessions")).sessions)
      setError("")
    } catch (e) {
      setError((e as Error).message)
    }
  }
  useEffect(() => {
    void load()
  }, [])

  const revoke = async (id: string) => {
    setNote("")
    try {
      await api(`/api/auth/sessions/${id}`, { method: "DELETE" })
      setNote("Signed out that device.")
      await load()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const revokeOthers = async () => {
    setNote("")
    try {
      await api("/api/auth/sessions", { method: "DELETE" })
      setNote("Signed out everywhere else.")
      await load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <Card className="border-border/80 shadow-none">
      <CardHeader>
        <CardTitle>Signed-in devices</CardTitle>
        <CardDescription>Everywhere you are currently signed in. Sign out a device you no longer use or do not recognise.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!rows && !error && <p className="text-sm text-muted-foreground">Loading...</p>}
        <ul className="divide-y divide-border rounded-md border border-border">
          {rows?.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {describeAgent(s.user_agent)}
                  {s.current && <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">This device</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {s.ip || "unknown IP"} · active {new Date(s.last_seen_at).toLocaleString()} · signed in {new Date(s.created_at).toLocaleDateString()}
                </p>
              </div>
              {!s.current && (
                <Button variant="outline" size="sm" onClick={() => revoke(s.id)}>
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
        {rows && rows.length > 1 && (
          <Button variant="outline" onClick={revokeOthers}>
            Sign out everywhere else
          </Button>
        )}
        {error && <p className="text-sm text-red-500">{error}</p>}
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </CardContent>
    </Card>
  )
}

export default function SecurityPage() {
  const { me, loading } = useMe()
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [note, setNote] = useState("")

  useEffect(() => {
    document.title = "CAPlayground - Account & Security"
  }, [])

  const change = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setNote("")
    if (next !== confirm) return setError("New passwords do not match.")
    setBusy(true)
    try {
      await api("/api/auth/password", { method: "POST", body: { currentPassword: current, newPassword: next } })
      setCurrent("")
      setNext("")
      setConfirm("")
      setNote("Password changed. Your other sessions were signed out.")
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <PageShell title="Account & Security" description={me ? `Signed in as ${me.user.username} (${me.user.role}).` : undefined}>
      {!loading && me?.bypass && (
        <Card className="border-border/80 shadow-none max-w-2xl">
          <CardContent className="pt-6 text-sm text-muted-foreground">
            <p>This is the local administrator session. On the PC that runs the server you are signed in automatically, so there is no password, no passkey and no sign-out here.</p>
            <p className="mt-2">To use a named account on this PC, open <code>https://localhost:3443/?preview_auth=1</code> and log in. To turn the automatic sign-in off, set <code>AUTH_BYPASS_LOCALHOST=false</code> in <code>caplayground.env</code>. Opening the server by its network address (for example <code>https://192.168.x.x:3443</code>) always asks for a login.</p>
          </CardContent>
        </Card>
      )}
      {me && !me.bypass && (
        <div className="grid gap-6 max-w-2xl">
          <Card className="border-border/80 shadow-none">
            <CardHeader>
              <CardTitle>Change password</CardTitle>
              <CardDescription>Your other signed-in sessions are revoked when you change it.</CardDescription>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={change}>
                <div className="space-y-2">
                  <Label htmlFor="cur">Current password</Label>
                  <Input id="cur" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="new">New password</Label>
                  <Input id="new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="conf">Confirm new password</Label>
                  <Input id="conf" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                </div>
                {error && <p className="text-sm text-red-500">{error}</p>}
                {note && <p className="text-sm text-muted-foreground">{note}</p>}
                <Button type="submit" disabled={busy || !next} className="bg-accent hover:bg-accent/90 text-accent-foreground font-semibold">
                  {busy ? "Saving..." : "Change password"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="border-border/80 shadow-none">
            <CardHeader>
              <CardTitle>Passkeys</CardTitle>
              <CardDescription>Register several passkeys with your own labels and remove the ones you no longer use.</CardDescription>
            </CardHeader>
            <CardContent>
              <PasskeyManager />
            </CardContent>
          </Card>

          <SessionsCard />

          <div className="flex flex-wrap gap-2">
            {me.user.role === "admin" && (
              <>
                <Link href="/admin/users"><Button variant="outline">Users</Button></Link>
                <Link href="/admin/groups"><Button variant="outline">Groups</Button></Link>
                <Link href="/admin/auth-log"><Button variant="outline">Auth Log</Button></Link>
              </>
            )}
            <Button variant="outline" onClick={signOut}>
              Sign out
            </Button>
          </div>
        </div>
      )}
    </PageShell>
  )
}
