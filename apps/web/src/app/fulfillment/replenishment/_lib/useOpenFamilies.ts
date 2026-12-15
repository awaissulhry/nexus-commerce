'use client'

/** Families start open; the page keeps the ones a person closed (`open` and `onToggle` for `useChildRows`). */
import { useCallback, useMemo, useState } from 'react'

export function useOpenFamilies<T extends { id: string; kind: string }>(rows: readonly T[]): { open: ReadonlySet<string>; onToggle: (row: T, nextOpen: boolean) => void } {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const open = useMemo(() => new Set(rows.filter(r => r.kind === 'family' && !closed.has(r.id)).map(r => r.id)), [rows, closed])
  const onToggle = useCallback((row: T, nextOpen: boolean) => setClosed(c => {
    const next = new Set(c)
    if (nextOpen) next.delete(row.id)
    else next.add(row.id)
    return next
  }), [])
  return { open, onToggle }
}
