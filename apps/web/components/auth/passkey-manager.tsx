"use client"

import { useCallback, useEffect, useState } from "react"
import { startRegistration, browserSupportsWebAuthn } from "@simplewebauthn/browser"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Fingerprint, Trash2 } from "lucide-react"
import { api } from "@/lib/auth-client"

interface Passkey {
  id: string
  label: string
  created_at: string
  last_used_at: string | null
  backed_up: boolean
}

/** Register (with a custom label) and remove the signed-in user's own passkeys. */
export function PasskeyManager({ compact = false, onRegistered }: { compact?: boolean; onRegistered?: () => void }) {
  const [list, setList] = useState<Passkey[]>([])
  const [label, setLabel] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [note, setNote] = useState("")
  const [supported, setSupported] = useState(true)

  const load = useCallback(async () => {
    try {
      setList((await api<{ passkeys: Passkey[] }>("/api/auth/passkeys")).passkeys)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    setSupported(browserSupportsWebAuthn())
    void load()
  }, [load])

  const add = async () => {
    setBusy(true)
    setError("")
    setNote("")
    try {
      const { options, challengeId } = await api<{ options: any; challengeId: string }>("/api/auth/passkey/register/options", { method: "POST", body: {} })
      const response = await startRegistration({ optionsJSON: options })
      await api("/api/auth/passkey/register/verify", { method: "POST", body: { challengeId, response, label: label.trim() || "Passkey" } })
      setLabel("")
      setNote("Passkey added.")
      await load()
      onRegistered?.()
    } catch (e) {
      const err = e as Error
      setError(err.name === "NotAllowedError" ? "Passkey creation was cancelled or timed out." : err.message)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (p: Passkey) => {
    if (!window.confirm(`Remove passkey "${p.label}"? You will no longer be able to sign in with it.`)) return
    setError("")
    setNote("")
    try {
      await api(`/api/auth/passkeys/${p.id}`, { method: "DELETE" })
      setNote("Passkey removed.")
      await load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="space-y-4">
      {!compact && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {list.length === 0 && <li className="p-3 text-sm text-muted-foreground">No passkeys registered yet.</li>}
          {list.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Fingerprint className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium">{p.label}</span>
                  {p.backed_up && <Badge variant="outline">Synced</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">
                  Added {new Date(p.created_at).toLocaleDateString()} · {p.last_used_at ? `last used ${new Date(p.last_used_at).toLocaleString()}` : "never used"}
                </p>
              </div>
              <Button variant="ghost" size="icon" aria-label={`Remove ${p.label}`} onClick={() => remove(p)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {supported ? (
        <div className="space-y-2">
          <Label htmlFor="passkey-label">Passkey name</Label>
          <div className="flex gap-2">
            <Input id="passkey-label" placeholder='e.g. "MacBook Touch ID"' value={label} maxLength={64} onChange={(e) => setLabel(e.target.value)} />
            <Button onClick={add} disabled={busy} className="bg-accent hover:bg-accent/90 text-accent-foreground font-semibold shrink-0">
              {busy ? "Waiting..." : "Add passkey"}
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">This browser does not support passkeys.</p>
      )}
      {error && <p className="text-sm text-red-500">{error}</p>}
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
    </div>
  )
}
