import { queryAuthLog } from "@/lib/auth/authlog"
import { handle, noStoreJson } from "@/lib/auth/guard"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = handle({ auth: "admin" }, async ({ req }) => {
  const p = req.nextUrl.searchParams
  const result = await queryAuthLog({
    event: p.get("event") || undefined,
    username: p.get("username") || undefined,
    ip: p.get("ip") || undefined,
    from: p.get("from") || undefined,
    to: p.get("to") || undefined,
    page: Number(p.get("page")) || 1,
    pageSize: Number(p.get("pageSize")) || 50,
  })
  return noStoreJson(result)
})
