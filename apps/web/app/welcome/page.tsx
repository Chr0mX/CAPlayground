"use client"

import { useEffect, useState } from "react"
import Image from "next/image"
import { useTheme } from "next-themes"
import { Moon, Send, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AuthDialog } from "@/components/auth/auth-dialog"

/**
 * Signed-out entry screen. The middleware serves this at "/" (and "/?preview_auth=1" on localhost)
 * instead of the app, so no navigation, wallpapers, stats or any other app data is rendered here.
 */
export default function WelcomePage() {
  const { theme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<"signin" | "getStarted">("getStarted")

  useEffect(() => setMounted(true), [])

  const show = (v: "signin" | "getStarted") => {
    setView(v)
    setOpen(true)
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4 relative">
      <div className="absolute right-4 top-4">
        <Button variant="ghost" size="icon" aria-label="Toggle theme" className="rounded-full h-9 w-9 p-0" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
          {mounted && theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </Button>
      </div>

      <div className="flex flex-col items-center text-center gap-6 max-w-md">
        <Image src="/icon-light.png" alt="CAPlayground icon" width={72} height={72} className="rounded-2xl block dark:hidden" priority />
        <Image src="/icon-dark.png" alt="CAPlayground icon" width={72} height={72} className="rounded-2xl hidden dark:block" priority />
        <h1 className="font-heading text-4xl sm:text-5xl font-bold tracking-tight">CAPlayground</h1>
        <p className="text-lg text-muted-foreground font-medium">Sign in to open your wallpaper studio.</p>
        <div className="flex flex-col sm:flex-row items-center gap-3 pt-2 w-full sm:w-auto">
          <Button size="lg" className="w-full sm:w-auto h-12 px-8 text-base min-w-[180px] bg-accent hover:bg-accent/90 text-white font-semibold shadow-lg shadow-accent/20" onClick={() => show("getStarted")}>
            Get Started <Send className="ml-2 h-5 w-5" />
          </Button>
          <Button size="lg" variant="outline" className="w-full sm:w-auto h-12 px-8 text-base min-w-[140px]" onClick={() => show("signin")}>
            Log In
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          First time here? <strong className="font-semibold text-foreground">Get Started</strong> explains how access works. Already have an account?{" "}
          <strong className="font-semibold text-foreground">Log In</strong>.
        </p>
      </div>

      <AuthDialog open={open} onOpenChange={setOpen} initialView={view} />
    </main>
  )
}
