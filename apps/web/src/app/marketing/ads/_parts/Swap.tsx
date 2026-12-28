import { useRef, type ReactNode } from 'react'

/**
 * The words of a button that change while it works ("Save", then "Saving…"). The button is as wide as the longest of them
 * from the start, so nothing beside it moves. `all`: every other thing it can say. `icon`: stands before the words.
 * What it said just before keeps its room too, so a short "Stopping…" does not make a long button small.
 */
export function Swap({ now, all, icon, start }: { now: ReactNode; all: readonly ReactNode[]; icon?: ReactNode; /** The words stand at the left, not in the middle. */ start?: boolean }) {
  const said = useRef({ now, before: now }); if (said.current.now !== now) said.current = { now, before: said.current.now }
  const { before } = said.current, rest = typeof before === 'string' && before !== now && !all.includes(before) ? [...all, before] : all
  return <span className="ads-swap" data-start={start || undefined}><span>{icon}{now}</span>{rest.map((x, i) => <span key={i} data-off aria-hidden>{icon}{x}</span>)}</span>
}
