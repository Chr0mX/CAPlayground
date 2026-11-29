import type React from "react"
import { AuthGate } from "@/components/auth-gate"

export default function GatedLayout({ children }: { children: React.ReactNode }) {
  return <AuthGate>{children}</AuthGate>
}
