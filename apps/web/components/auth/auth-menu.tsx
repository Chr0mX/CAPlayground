"use client"

import Link from "next/link"
import { KeyRound, LogOut, ScrollText, ShieldCheck, Users, UsersRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { signOut, useMe } from "@/lib/auth-client"

/** Local-account menu: security settings, admin pages, sign out. Renders nothing until the session is known. */
export function AuthMenu() {
  const { me } = useMe()
  if (!me) return null
  const admin = me.user.role === "admin"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Local account" className="rounded-full h-9 w-9 p-0">
          <ShieldCheck className="h-5 w-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel className="truncate">
          {me.user.username}
          <span className="block text-xs font-normal text-muted-foreground">{me.bypass ? "local admin (bypass)" : me.user.role}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/security"><KeyRound className="mr-2 h-4 w-4" /> Account & Security</Link>
        </DropdownMenuItem>
        {admin && (
          <>
            <DropdownMenuItem asChild>
              <Link href="/admin/users"><Users className="mr-2 h-4 w-4" /> Users</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/admin/groups"><UsersRound className="mr-2 h-4 w-4" /> Groups</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/admin/auth-log"><ScrollText className="mr-2 h-4 w-4" /> Auth Log</Link>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        {me.bypass ? (
          <DropdownMenuItem asChild>
            <Link href="/security"><LogOut className="mr-2 h-4 w-4" /> Why am I not signed out?</Link>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={signOut}><LogOut className="mr-2 h-4 w-4" /> Sign out</DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
