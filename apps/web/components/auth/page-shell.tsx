"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Navigation } from "@/components/navigation"
import { Footer } from "@/components/footer"
import { Button } from "@/components/ui/button"

const ADMIN_TABS = [
  { href: "/admin/users", label: "Users" },
  { href: "/admin/groups", label: "Groups" },
  { href: "/admin/auth-log", label: "Auth Log" },
]

/** Same page frame as the app's other pages (Navigation, container, heading, Footer). */
export function PageShell({ title, description, admin = false, children }: { title: string; description?: string; admin?: boolean; children: ReactNode }) {
  const path = usePathname()
  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />
      <main className="flex-1">
        <section className="container mx-auto px-3 min-[600px]:px-4 lg:px-6 pt-20 md:pt-28 pb-12 md:pb-20">
          <header className="mb-8 space-y-2">
            <h1 className="font-heading text-4xl md:text-5xl font-bold">{title}</h1>
            {description && <p className="text-muted-foreground">{description}</p>}
            {admin && (
              <div className="flex flex-wrap gap-2 pt-4">
                {ADMIN_TABS.map((t) => (
                  <Link key={t.href} href={t.href}>
                    <Button variant={path === t.href ? "default" : "outline"}>{t.label}</Button>
                  </Link>
                ))}
              </div>
            )}
          </header>
          {children}
        </section>
      </main>
      <Footer />
    </div>
  )
}
