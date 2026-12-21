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
            This is the local administrator session (localhost bypass). It has no password or passkeys. Sign in with a real account to manage them.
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
