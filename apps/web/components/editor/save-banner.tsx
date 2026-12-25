"use client"

import { useEffect, useState } from "react"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AuthDialog } from "@/components/auth/auth-dialog"
import { useEditor } from "./editor-context"

/**
 * Shown while the last save failed. Edits stay in the open tab; the banner says why they are not stored and offers
 * the matching action: sign in again in place (session ended) or retry. Saving retries on its own for network errors.
 */
export function SaveBanner() {
  const { savingStatus, saveError, retrySave } = useEditor()
  const [login, setLogin] = useState(false)
  const [retrying, setRetrying] = useState(false)

  // Re-open nothing by itself, but close the dialog once saving works again.
  useEffect(() => {
    if (savingStatus === "saved") setLogin(false)
  }, [savingStatus])

  if (savingStatus !== "error" || !saveError) return null
  const needsLogin = saveError.status === 401

  return (
    <>
      <div role="alert" className="flex flex-wrap items-center gap-3 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-sm">
        <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden />
        <span className="min-w-0 flex-1 text-red-800 dark:text-red-300">
          <strong className="font-semibold">Not saved.</strong> {saveError.message}
        </span>
        {needsLogin && (
          <Button size="sm" className="bg-accent hover:bg-accent/90 text-accent-foreground font-semibold" onClick={() => setLogin(true)}>
            Sign in again
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={retrying}
          onClick={async () => {
            if (saveError.reload) return window.location.reload()
            setRetrying(true)
            try {
              await retrySave()
            } finally {
              setRetrying(false)
            }
          }}
        >
          {saveError.reload ? "Reload" : retrying ? "Retrying..." : "Retry now"}
        </Button>
      </div>
      <AuthDialog
        open={login}
        onOpenChange={setLogin}
        initialView="signin"
        notice="Your edits are still open in this tab. Sign in and they are saved right away."
        onSignedIn={async () => {
          setLogin(false)
          await retrySave()
        }}
      />
    </>
  )
}
