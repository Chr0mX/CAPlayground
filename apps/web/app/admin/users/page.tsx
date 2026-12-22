"use client"

import { useEffect, useState } from "react"
import { Fingerprint, MoreHorizontal, Plus, ShieldCheck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ConfirmDialog } from "@/components/auth/confirm-dialog"
import { PageShell } from "@/components/auth/page-shell"
import { api, useAsync, useMe } from "@/lib/auth-client"

interface UserRow {
  id: string
  username: string
  role: "admin" | "user"
  disabled: boolean
  last_login_at: string | null
  last_login_ip: string | null
  passkeyCount: number
  hasPassword: boolean
  groups: { id: string; name: string }[]
}
interface Payload {
  users: UserRow[]
  groups: { id: string; name: string }[]
}

function GroupPicker({ groups, value, onChange }: { groups: Payload["groups"]; value: string[]; onChange: (v: string[]) => void }) {
  if (!groups.length) return <p className="text-sm text-muted-foreground">No groups yet. Create them on the Groups page.</p>
  return (
    <div className="grid grid-cols-2 gap-2">
      {groups.map((g) => (
        <label key={g.id} className="flex items-center gap-2 text-sm">
          <Checkbox checked={value.includes(g.id)} onCheckedChange={(c) => onChange(c ? [...value, g.id] : value.filter((x) => x !== g.id))} />
          {g.name}
        </label>
      ))}
    </div>
  )
}

export default function UsersPage() {
  const { me } = useMe()
  const { data, error, loading, reload } = useAsync(() => api<Payload>("/api/admin/users"))
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")

  const [creating, setCreating] = useState(false)
  const [nu, setNu] = useState({ username: "", password: "", role: "user" as "admin" | "user", groupIds: [] as string[] })
  const [editing, setEditing] = useState<UserRow | null>(null)
  const [edit, setEdit] = useState({ role: "user" as "admin" | "user", disabled: false, groupIds: [] as string[] })
  const [resetting, setResetting] = useState<UserRow | null>(null)
  const [newPw, setNewPw] = useState("")
  const [confirmDelete, setConfirmDelete] = useState<UserRow | null>(null)
  const [confirmRevoke, setConfirmRevoke] = useState<UserRow | null>(null)

  useEffect(() => {
    document.title = "CAPlayground - Users"
  }, [])

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr("")
    setMsg("")
    try {
      await fn()
      setMsg(ok)
      await reload()
      return true
    } catch (e) {
      setErr((e as Error).message)
      return false
    }
  }

  const openEdit = (u: UserRow) => {
    setEditing(u)
    setEdit({ role: u.role, disabled: u.disabled, groupIds: u.groups.map((g) => g.id) })
  }

  return (
    <PageShell title="Users" description="Create accounts, assign groups and manage access. Public sign-up is disabled." admin>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="min-h-5 text-sm">
          {msg && <span className="text-muted-foreground">{msg}</span>}
          {(err || error) && <span className="text-red-500">{err || error}</span>}
        </div>
        <Button onClick={() => setCreating(true)} className="bg-accent hover:bg-accent/90 text-accent-foreground font-semibold">
          <Plus className="h-4 w-4 mr-1" /> New user
        </Button>
      </div>

      <Card className="border-border/80 shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Groups</TableHead>
                <TableHead>Passkeys</TableHead>
                <TableHead>Last login</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !data && (
                <TableRow>
                  <TableCell colSpan={6} className="text-muted-foreground">Loading...</TableCell>
                </TableRow>
              )}
              {data?.users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="font-medium">
                    {u.username}
                    {u.disabled && <Badge variant="destructive" className="ml-2">Disabled</Badge>}
                    {me?.user.id === u.id && <Badge variant="outline" className="ml-2">You</Badge>}
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.role === "admin" ? "default" : "secondary"}>
                      {u.role === "admin" && <ShieldCheck />} {u.role}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {u.groups.length === 0 && <span className="text-xs text-muted-foreground">None</span>}
                      {u.groups.map((g) => (
                        <Badge key={g.id} variant="outline">{g.name}</Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-1 text-sm"><Fingerprint className="h-4 w-4 text-muted-foreground" />{u.passkeyCount}</span>
                  </TableCell>
                  <TableCell className="text-sm">
                    {u.last_login_at ? (
                      <>
                        {new Date(u.last_login_at).toLocaleString()}
                        <div className="text-xs text-muted-foreground">{u.last_login_ip}</div>
                      </>
                    ) : (
                      <span className="text-muted-foreground">Never</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Actions for ${u.username}`}>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => openEdit(u)}>Edit role & groups</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => { setResetting(u); setNewPw("") }}>Reset password</DropdownMenuItem>
                        <DropdownMenuItem disabled={u.passkeyCount === 0} onClick={() => setConfirmRevoke(u)}>Revoke passkeys</DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={me?.user.id === u.id && !u.disabled}
                          onClick={() => run(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", body: { disabled: !u.disabled } }), u.disabled ? "Account enabled." : "Account disabled and its sessions revoked.")}
                        >
                          {u.disabled ? "Enable account" : "Disable account"}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem disabled={me?.user.id === u.id} className="text-red-500 focus:text-red-500" onClick={() => setConfirmDelete(u)}>
                          Delete account
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New user</DialogTitle>
            <DialogDescription>They sign in with this username and initial password, and can add passkeys afterwards.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="nu-name">Username</Label>
              <Input id="nu-name" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="nu-pw">Initial password</Label>
              <Input id="nu-pw" type="password" autoComplete="new-password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={nu.role} onValueChange={(v) => setNu({ ...nu, role: v as "admin" | "user" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="user">User</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Groups</Label>
              <GroupPicker groups={data?.groups || []} value={nu.groupIds} onChange={(groupIds) => setNu({ ...nu, groupIds })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreating(false)}>Cancel</Button>
            <Button
              className="bg-accent hover:bg-accent/90 text-accent-foreground font-semibold"
              onClick={async () => {
                if (await run(() => api("/api/admin/users", { method: "POST", body: nu }), `Created ${nu.username}.`)) {
                  setCreating(false)
                  setNu({ username: "", password: "", role: "user", groupIds: [] })
                }
              }}
            >
              Create user
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit {editing?.username}</DialogTitle>
            <DialogDescription>Disabling an account signs it out everywhere immediately.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={edit.role} onValueChange={(v) => setEdit({ ...edit, role: v as "admin" | "user" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="user">User</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Groups</Label>
              <GroupPicker groups={data?.groups || []} value={edit.groupIds} onChange={(groupIds) => setEdit({ ...edit, groupIds })} />
            </div>
            <label className="flex items-center justify-between text-sm">
              Account disabled
              <Switch checked={edit.disabled} disabled={editing?.id === me?.user.id} onCheckedChange={(disabled) => setEdit({ ...edit, disabled })} />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button
              className="bg-accent hover:bg-accent/90 text-accent-foreground font-semibold"
              onClick={async () => {
                if (!editing) return
                if (await run(() => api(`/api/admin/users/${editing.id}`, { method: "PATCH", body: edit }), `Updated ${editing.username}.`)) setEditing(null)
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!resetting} onOpenChange={(o) => !o && setResetting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password for {resetting?.username}</DialogTitle>
            <DialogDescription>All of their sessions are revoked as soon as you save.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="rp">New password</Label>
            <Input id="rp" type="password" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetting(null)}>Cancel</Button>
            <Button
              className="bg-accent hover:bg-accent/90 text-accent-foreground font-semibold"
              onClick={async () => {
                if (!resetting) return
                if (await run(() => api(`/api/admin/users/${resetting.id}/password`, { method: "POST", body: { password: newPw } }), `Password reset for ${resetting.username}.`)) setResetting(null)
              }}
            >
              Reset password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!confirmDelete}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title={`Delete ${confirmDelete?.username}?`}
        description="The account, its passkeys and all of its sessions are removed immediately. This cannot be undone."
        confirmLabel="Delete account"
        onConfirm={() => confirmDelete && run(() => api(`/api/admin/users/${confirmDelete.id}`, { method: "DELETE" }), `Deleted ${confirmDelete.username}.`)}
      />
      <ConfirmDialog
        open={!!confirmRevoke}
        onOpenChange={(o) => !o && setConfirmRevoke(null)}
        title={`Revoke all passkeys of ${confirmRevoke?.username}?`}
        description="They will have to sign in with their password (or get a new passkey)."
        confirmLabel="Revoke passkeys"
        onConfirm={() => confirmRevoke && run(() => api(`/api/admin/users/${confirmRevoke.id}/passkeys`, { method: "DELETE" }), `Passkeys revoked for ${confirmRevoke.username}.`)}
      />
    </PageShell>
  )
}
