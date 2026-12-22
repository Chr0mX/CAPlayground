import type { ReactNode } from "react"
import { redirect } from "next/navigation"
import { cloudAccountsEnabled } from "@/lib/cloud"

// These pages belong to the optional cloud accounts (Supabase). Without them, send people to the local account page.
export const dynamic = "force-dynamic"

export default function CloudOnlyLayout({ children }: { children: ReactNode }) {
  if (!cloudAccountsEnabled()) redirect("/security")
  return children
}
