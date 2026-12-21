"use client"

import { useEffect, useState } from "react"
import { startAuthentication, browserSupportsWebAuthn } from "@simplewebauthn/browser"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Fingerprint, Lock, User as UserIcon, KeyRound } from "lucide-react"
import { api, resetCsrf } from "@/lib/auth-client"
import { PasskeyManager } from "./passkey-manager"

interface Status {
  storageConfigured: boolean
  needsSetup: boolean
  setupTokenRequired: boolean
  passwordMinLength: number
}

type Step = "signin" | "setup" | "passkey"

const goToApp = () => window.location.assign("/")

/** Sign-in / first-run setup, shown from the signed-out entry page. Public self-signup does not exist. */
export function AuthDialog({ open, onOpenChange, initialView }: { open: boolean; onOpenChange: (o: boolean) => void; initialView: "signin" | "getStarted" }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [step, setStep] = useState<Step>("signin")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [setupToken, setSetupToken] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [passkeys, setPasskeys] = useState(true)

  useEffect(() => {
    setPasskeys(browserSupportsWebAuthn())
  }, [])

  useEffect(() => {
    if (!open) return
    setError("")
    fetch("/api/auth/status", { cache: "no-store" })
      .then((r) => r.json() as Promise<Status>)
      .then((s) => {
        setStatus(s)
        setStep(s.needsSetup ? "setup" : "signin")
      })
      .catch(() => setError("Could not reach the server."))
  }, [open, initialView])

  const signIn = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError("")
    try {
      await api("/api/auth/login", { method: "POST", body: { username, password } })
      goToApp()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const signInWithPasskey = async () => {
    setBusy(true)
    setError("")
    try {
      const { options, challengeId } = await api<{ options: any; challengeId: string }>("/api/auth/passkey/login/options", { method: "POST", body: {} })
      const response = await startAuthentication({ optionsJSON: options })
      await api("/api/auth/passkey/login/verify", { method: "POST", body: { challengeId, response } })
      goToApp()
    } catch (err) {
      const e = err as Error
      setError(e.name === "NotAllowedError" ? "Passkey sign-in was cancelled or timed out." : e.message)
      setBusy(false)
    }
  }

  const setup = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (password !== confirm) return setError("Passwords do not match.")
    setBusy(true)
    setError("")
    try {
      const res = await api<{ csrfToken: string }>("/api/auth/setup", { method: "POST", body: { username, password, setupToken } })
      resetCsrf(res.csrfToken)
      setStep("passkey")
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const title = step === "setup" ? "Create the first admin" : step === "passkey" ? "Add a passkey" : "Welcome Back"
  const description =
    step === "setup"
      ? "No admin account exists yet. Create the owner account to finish setup."
      : step === "passkey"
        ? "Optional: sign in next time with Touch ID, Windows Hello or a security key."
        : "Sign in to continue."

  return (
    <Dialog open={open} onOpenChange={(o) => (step === "passkey" ? undefined : onOpenChange(o))}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => step === "passkey" && e.preventDefault()}>
        <DialogHeader className="text-center sm:text-center">
          <DialogTitle className="text-2xl font-bold">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {status && !status.storageConfigured && (
          <p className="text-sm text-red-500">
            Authentication storage is not configured on this server. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, then apply the auth migration.
          </p>
        )}

        {step === "signin" && status?.storageConfigured && (
          <form className="space-y-5" onSubmit={signIn}>
            <div className="space-y-2">
              <Label htmlFor="auth-username">Username</Label>
              <div className="relative">
                <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input id="auth-username" autoComplete="username webauthn" className="pl-9" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Your username" />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="auth-password">Password</Label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input id="auth-password" type="password" autoComplete="current-password" className="pl-9" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" />
              </div>
            </div>
            {error && <p className="text-sm text-red-500">{error}</p>}
            <Button type="submit" disabled={busy || !username || !password} className="w-full bg-accent hover:bg-accent/90 text-accent-foreground font-semibold">
              {busy ? "Signing In..." : "Sign In"}
            </Button>
            {passkeys && (
              <>
                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-border" />
                  <span className="text-xs text-muted-foreground">or</span>
                  <div className="h-px flex-1 bg-border" />
                </div>
                <Button type="button" variant="outline" className="w-full flex items-center justify-center gap-2" onClick={signInWithPasskey} disabled={busy}>
                  <Fingerprint className="h-4 w-4" /> Sign in with Passkey
                </Button>
              </>
            )}
            <p className="text-center text-xs text-muted-foreground">Accounts are created by an administrator.</p>
          </form>
        )}

        {step === "setup" && status?.storageConfigured && (
          <form className="space-y-4" onSubmit={setup}>
            <div className="space-y-2">
              <Label htmlFor="setup-username">Admin username</Label>
              <Input id="setup-username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="setup-password">Password</Label>
              <Input id="setup-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={`At least ${status.passwordMinLength} characters`} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="setup-confirm">Confirm password</Label>
              <Input id="setup-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
            {status.setupTokenRequired && (
              <div className="space-y-2">
                <Label htmlFor="setup-token">Setup token</Label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input id="setup-token" type="password" className="pl-9" value={setupToken} onChange={(e) => setSetupToken(e.target.value)} placeholder="AUTH_SETUP_TOKEN" />
                </div>
              </div>
            )}
            {error && <p className="text-sm text-red-500">{error}</p>}
            <Button type="submit" disabled={busy || !username || !password} className="w-full bg-accent hover:bg-accent/90 text-accent-foreground font-semibold">
              {busy ? "Creating..." : "Create admin account"}
            </Button>
          </form>
        )}

        {step === "passkey" && (
          <div className="space-y-4">
            <PasskeyManager compact onRegistered={goToApp} />
            <Button variant="outline" className="w-full" onClick={goToApp}>
              Skip for now
            </Button>
          </div>
        )}

        {!status && !error && <p className="text-center text-sm text-muted-foreground">Loading...</p>}
        {!status && error && <p className="text-sm text-red-500">{error}</p>}
      </DialogContent>
    </Dialog>
  )
}
