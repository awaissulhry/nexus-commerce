import { useRef, useState } from 'react'
import { bothChanged, byField, rebased, type Answers } from './form'

export interface Follow<T> {
  /** The next draft from what was read. `keep`: read again under what a person typed (a save that was not taken); else the draft starts from what was read. */
  readonly follow: (fresh: T, keep: boolean) => (typed: T | null) => T
  /** What the server says now, where somebody else changed the same answer as the person did (`parts` names them); null: nothing of the kind. */
  readonly theirs: (typed: T | null) => { readonly parts: readonly string[]; readonly now: T } | null
}

/** A page's own draft over what it reads (./form.ts, `rebased`). `answers`: what belongs together in it. */
export function useFollow<T extends object>(answers: Answers<T> = byField<T>()): Follow<T> {
  const shown = useRef<T | null>(null)
  const [read, setRead] = useState<{ readonly before: T; readonly fresh: T } | null>(null)
  const follow = useRef((fresh: T, keep: boolean) => {
    const before = shown.current
    shown.current = fresh
    setRead(keep && before ? { before, fresh } : null)
    return (typed: T | null) => (keep && before && typed ? rebased(before, typed, fresh, answers) : fresh)
  }).current
  return {
    follow,
    theirs: (typed) => {
      const parts = read && typed ? bothChanged(read.before, typed, read.fresh, answers) : []
      return read && parts.length > 0 ? { parts, now: read.fresh } : null
    },
  }
}
