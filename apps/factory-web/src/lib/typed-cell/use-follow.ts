import { useRef } from 'react'
import { rebased, type SameField } from './form'

/**
 * A page's own draft over what it reads (./form.ts, `rebased`): `follow(fresh, keep)` gives the next draft. `keep`: read again under what a person typed (a save
 * that was not taken); else the draft starts from what was read.
 */
export function useFollow<T extends object>(same?: SameField<T>): (fresh: T, keep: boolean) => (typed: T | null) => T {
  const shown = useRef<T | null>(null)
  return useRef((fresh: T, keep: boolean) => {
    const before = shown.current
    shown.current = fresh
    return (typed: T | null) => (keep && before && typed ? rebased(before, typed, fresh, same) : fresh)
  }).current
}
