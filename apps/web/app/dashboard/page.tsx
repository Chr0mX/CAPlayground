import { redirect } from "next/navigation"

// The cloud dashboard (Supabase account + Google Drive sync) was removed in the local build.
export default function DashboardPage() {
  redirect("/projects")
}
