"use client"

import { useEffect, useState } from "react"
import { isSignedIn, onAuthChange } from "@/lib/local-auth"

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<"checking" | "in" | "out">("checking")

  useEffect(() => {
    const apply = (ok: boolean) => {
      if (ok) {
        setState("in")
      } else {
        setState("out")
        const next = window.location.pathname + window.location.search
        window.location.replace(`/signin?next=${encodeURIComponent(next)}`)
      }
    }
    apply(isSignedIn())
    return onAuthChange(apply)
  }, [])

  if (state !== "in") return null
  return <>{children}</>
}
