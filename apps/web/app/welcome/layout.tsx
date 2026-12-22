import type { ReactNode } from "react"

// Never cache or prerender the signed-out entry page: "/" resolves to it or to the app per request.
export const dynamic = "force-dynamic"

export default function WelcomeLayout({ children }: { children: ReactNode }) {
  return children
}
