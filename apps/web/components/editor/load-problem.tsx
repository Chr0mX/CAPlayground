"use client"

import { useState } from "react"
import Link from "next/link"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AuthDialog } from "@/components/auth/auth-dialog"

export type LoadProblem = { kind: "missing" | "error"; message: string; status?: number }

/** Full-page notice when a project cannot be opened: says why, instead of silently sending you to the project list. */
export function LoadProblemScreen({ problem, onRetry }: { problem: LoadProblem; onRetry: () => void }) {
  const [login, setLogin] = useState(false)
  const needsLogin = problem.status === 401
  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-md space-y-5 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-500" aria-hidden />
        <h1 className="font-heading text-2xl font-bold">{problem.kind === "missing" ? "Project not found" : "Could not open this project"}</h1>
        <p className="text-sm text-muted-foreground">{problem.message}</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
          {needsLogin && (
            <Button className="bg-accent hover:bg-accent/90 text-accent-foreground font-semibold" onClick={() => setLogin(true)}>
              Sign in again
            </Button>
          )}
          <Button variant={needsLogin ? "outline" : "default"} className={needsLogin ? "" : "bg-accent hover:bg-accent/90 text-accent-foreground font-semibold"} onClick={onRetry}>
            Try again
          </Button>
          <Link href="/projects">
            <Button variant="outline" className="w-full sm:w-auto">Back to projects</Button>
          </Link>
        </div>
      </div>
      <AuthDialog open={login} onOpenChange={setLogin} initialView="signin" onSignedIn={() => { setLogin(false); onRetry() }} />
    </div>
  )
}
