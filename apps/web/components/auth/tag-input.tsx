"use client"

import { useId, useState } from "react"
import { X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"

/** Free-text tag chips with a datalist of known tags. Tags are normalised server-side (trimmed, lower-case). */
export function TagInput({ value, onChange, suggestions = [], placeholder = "Add a tag and press Enter" }: { value: string[]; onChange: (v: string[]) => void; suggestions?: string[]; placeholder?: string }) {
  const [text, setText] = useState("")
  const listId = useId()
  const add = (raw: string) => {
    const t = raw.trim().toLowerCase()
    if (t && !value.includes(t)) onChange([...value, t])
    setText("")
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {value.length === 0 && <span className="text-xs text-muted-foreground">No tags</span>}
        {value.map((t) => (
          <Badge key={t} variant="secondary" className="gap-1">
            {t}
            <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}>
              <X className="h-3 w-3" />
            </button>
          </Badge>
        ))}
      </div>
      <Input
        list={listId}
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault()
            add(text)
          }
        }}
        onBlur={() => text.trim() && add(text)}
      />
      <datalist id={listId}>
        {suggestions.filter((s) => !value.includes(s)).slice(0, 300).map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </div>
  )
}
