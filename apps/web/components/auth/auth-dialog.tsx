"use client"

import { useEffect, useState } from "react"
import { startAuthentication, browserSupportsWebAuthn } from "@simplewebauthn/browser"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ArrowRight, Fingerprint, KeyRound, Lock, LogIn, ShieldCheck, User as UserIcon, UserPlus } from "lucide-react"
import { api, resetCsrf } from "@/lib/auth-client"
import { PasskeyManager } from "./passkey-manager"

interface Status {
  storageConfigured: boolean
  reason?: string
  needsSetup: boolean
  setupTokenRequired: boolean
  passwordMinLength: number
}

/**
 * signin      Log In: username + password, or a passkey
 * onboarding  Get Started (accounts exist): how access works, three steps, then on to Log In
 * setup       Get Started (no admin yet): create the owner account, step 1 of 2
 * passkey     Get Started (no admin yet): optional passkey, step 2 of 2
 */
type View = "signin" | "onboarding" | "setup" | "passkey"

const goToApp = () => window.location.assign("/")

function Step({ n, icon: Icon, title, children }: { n: number; icon: typeof UserPlus; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="font-semibold leading-tight">
          <span className="text-muted-foreground">{n}.</span> {title}
        </p>
        <p className="text-sm text-muted-foreground">{children}</p>
      </div>
    </li>
  )
}

/** Entry dialog of the signed-out page. Get Started and Log In open different things; public self-signup does not exist. */
export function AuthDialog({
  open,
  onOpenChange,
  initialView,
  onSignedIn,
  notice,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  initialView: "signin" | "getStarted"
  /** Re-login mode: stay on the page (an editor with unsaved work) instead of going to "/". */
  onSignedIn?: () => void
  notice?: string
}) {
  const [status, setStatus] = useState<Status | null>(null)
  const [view, setView] = useState<View>("signin")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [setupToken, setSetupToken] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [passkeys, setPasskeys] = useState(true)
  const finish = () => (onSignedIn ? onSignedIn() : goToApp())

  useEffect(() => {
    setPasskeys(browserSupportsWebAuthn())
  }, [])

  useEffect(() => {
    if (!open) return
    setError("")
    setStatus(null)
    fetch("/api/auth/status", { cache: "no-store" })
      .then((r) => r.json() as Promise<Status>)
      .then((s) => {
        setStatus(s)
        setView(initialView === "signin" ? "signin" : s.needsSetup ? "setup" : "onboarding")
      })
      .catch(() => setError("Could not reach the server."))
  }, [open, initialView])

  const show = (v: View) => {
    setError("")
    setView(v)
  }

  const signIn = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError("")
    try {
      const res = await api<{ csrfToken?: string }>("/api/auth/login", { method: "POST", body: { username, password } })
      resetCsrf(res.csrfToken ?? null)
      setBusy(false)
      finish()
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
      const res = await api<{ csrfToken?: string }>("/api/auth/passkey/login/verify", { method: "POST", body: { challengeId, response } })
      resetCsrf(res.csrfToken ?? null)
      setBusy(false)
      finish()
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
      setView("passkey")
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const needsSetup = !!status?.needsSetup
  const ready = !!status?.storageConfigured

  const heading: Record<View, { title: string; description: string }> = {
    signin: needsSetup
      ? { title: "No accounts yet", description: "This server has not been set up." }
      : { title: "Log in", description: "Use your username and password, or a passkey." },
    onboarding: { title: "Get started", description: "Here is how access to this server works." },
    setup: { title: "Set up your server", description: "Step 1 of 2: create the owner account. It will be the administrator." },
    passkey: { title: "Add a passkey", description: "Step 2 of 2 (optional): sign in next time with Touch ID, Windows Hello or a security key." },
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (view === "passkey" ? undefined : onOpenChange(o))}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => view === "passkey" && e.preventDefault()}>
        <DialogHeader className="text-center sm:text-center">
          <DialogTitle className="text-2xl font-bold">{heading[view].title}</DialogTitle>
          <DialogDescription>{heading[view].description}</DialogDescription>
        </DialogHeader>

        {status && !ready && (
          <p className="text-sm text-red-500">
            {status.reason || "Account storage is not available on this server."} Check the server terminal window, or the Settings section of the documentation.
          </p>
        )}

        {notice && view === "signin" && <p className="rounded-md border border-border bg-muted/50 p-3 text-sm text-muted-foreground">{notice}</p>}

        {/* ---- Log In ---- */}
        {view === "signin" && ready && needsSetup && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">There is nothing to log in to until the owner account exists. It takes a minute.</p>
            <Button className="w-full bg-accent hover:bg-accent/90 text-accent-foreground font-semibold" onClick={() => show("setup")}>
              Set up this server <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </div>
        )}

        {view === "signin" && ready && !needsSetup && (
          <form className="space-y-5" onSubmit={signIn}>
            <div className="space-y-2">
              <Label htmlFor="auth-username">Username</Label>
              <div className="relative">
                <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input id="auth-username" autoComplete="username webauthn" autoFocus className="pl-9" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Your username" />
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
              {busy ? "Logging in..." : "Log in"}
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
            <p className="text-center text-xs text-muted-foreground">Forgot your password? Accounts have no email, so ask an administrator to reset it on the Users page.</p>
            <p className="text-center text-sm text-muted-foreground">
              No account yet?{" "}
              <button type="button" className="text-accent hover:underline font-medium" onClick={() => show("onboarding")}>
                See how to get started
              </button>
            </p>
          </form>
        )}

        {/* ---- Get Started, accounts exist ---- */}
        {view === "onboarding" && ready && (
          <div className="space-y-6">
            <ol className="space-y-5">
              <Step n={1} icon={UserPlus} title="Get an account">
                An administrator creates accounts, so ask yours for a username and password. Running this server yourself? Open it on this PC and you
                are the admin already, or log in as <code>admin</code>.
              </Step>
              <Step n={2} icon={LogIn} title="Log in">
                Sign in with your username and password.
              </Step>
              <Step n={3} icon={ShieldCheck} title="Add a passkey (optional)">
                Under Account &amp; Security, add a passkey and next time just use your fingerprint, face or security key.
              </Step>
            </ol>
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <Button className="w-full sm:flex-1 bg-accent hover:bg-accent/90 text-accent-foreground font-semibold" onClick={() => show("signin")}>
                Continue to log in <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
              <Button variant="ghost" className="w-full sm:w-auto" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </div>
          </div>
        )}

        {/* ---- Get Started, first run ---- */}
        {view === "setup" && ready && (
          <form className="space-y-4" onSubmit={setup}>
            <div className="space-y-2">
              <Label htmlFor="setup-username">Admin username</Label>
              <Input id="setup-username" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="setup-password">Password</Label>
              <Input id="setup-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={`At least ${status?.passwordMinLength ?? 10} characters`} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="setup-confirm">Confirm password</Label>
              <Input id="setup-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
            {status?.setupTokenRequired && (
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

        {view === "passkey" && (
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
