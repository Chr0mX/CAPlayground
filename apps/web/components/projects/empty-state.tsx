"use client"

import Link from "next/link"
import { BookOpen, FilePlus2, Images, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"

/** First-run guidance on an empty project list: three ways to start, plus the few ideas a new user needs. */
export function ProjectsEmptyState({ onNew, onImport }: { onNew: () => void; onImport: () => void }) {
  return (
    <div className="rounded-xl border border-border bg-card/50 p-6 md:p-10">
      <div className="mx-auto max-w-2xl text-center space-y-2">
        <h3 className="font-heading text-2xl font-bold">Start your first wallpaper</h3>
        <p className="text-muted-foreground">Pick a way in. You can always come back to this list.</p>
      </div>

      <div className="mx-auto mt-6 grid max-w-3xl gap-3 sm:grid-cols-3">
        <button onClick={onNew} className="rounded-lg border border-border bg-background p-4 text-left transition-colors hover:border-accent">
          <FilePlus2 className="mb-2 h-5 w-5 text-accent" aria-hidden />
          <p className="font-semibold">New project</p>
          <p className="text-sm text-muted-foreground">Start from a blank canvas sized for your device.</p>
        </button>
        <button onClick={onImport} className="rounded-lg border border-border bg-background p-4 text-left transition-colors hover:border-accent">
          <Upload className="mb-2 h-5 w-5 text-accent" aria-hidden />
          <p className="font-semibold">Import a file</p>
          <p className="text-sm text-muted-foreground">Open a <code>.tendies</code>, <code>.ca</code> or <code>.zip</code> you already have.</p>
        </button>
        <Link href="/wallpapers" className="rounded-lg border border-border bg-background p-4 text-left transition-colors hover:border-accent">
          <Images className="mb-2 h-5 w-5 text-accent" aria-hidden />
          <p className="font-semibold">Edit a gallery wallpaper</p>
          <p className="text-sm text-muted-foreground">Pick one in the gallery and choose Open in Editor.</p>
        </Link>
      </div>

      <div className="mx-auto mt-8 max-w-3xl rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">
        <p className="mb-2 flex items-center gap-2 font-semibold text-foreground">
          <BookOpen className="h-4 w-4" aria-hidden /> Good to know
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>A wallpaper has <strong className="text-foreground">states</strong> (Locked, Unlock, Sleep). Switch between them in the States panel to design how it looks when the phone is locked, unlocked or asleep.</li>
          <li>Layers can be shapes, text, images, video, gradients, particle emitters or replicators; <strong className="text-foreground">Gyro</strong> projects add parallax that follows device motion.</li>
          <li>Finish with <strong className="text-foreground">Export</strong> in the editor: a <code>.tendies</code> file for Nugget / Pocket Poster, or a <code>.ca</code> bundle.</li>
        </ul>
        <p className="mt-3">
          More in the <Link href="/docs#editor" className="text-accent hover:underline">documentation</Link>.
        </p>
      </div>
    </div>
  )
}
