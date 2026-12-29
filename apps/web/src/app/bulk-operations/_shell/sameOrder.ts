import { useMemo, useRef } from 'react'

/** The rows in the order they had: known ones keep their place, new ones stand first. */
export function sameOrder<T extends { id: string }>(rows: readonly T[], before: readonly string[]): T[] {
  const place = new Map(before.map((id, i) => [id, i]))
  return [...rows].sort((a, b) => (place.get(a.id) ?? -1) - (place.get(b.id) ?? -1))
}

/**
 * A line keeps its place while the page is open. The server puts what is on, or what runs next, first: a line that was just switched
 * went away under the pointer, and another one stood there.
 */
export function useSameOrder<T extends { id: string }>(rows: T[] | null): T[] | null {
  const order = useRef<string[]>([])
  const kept = useMemo(() => rows && sameOrder(rows, order.current), [rows])
  if (kept) order.current = kept.map((r) => r.id)
  return kept
}
