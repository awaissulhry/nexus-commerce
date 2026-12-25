import type { ReactNode } from 'react'

/**
 * The words of a button that change while it works ("Save", then "Saving…"). The button is as wide as the longest of them
 * from the start, so nothing beside it moves. `all`: every other thing it can say. `icon`: stands before the words.
 */
export function Swap({ now, all, icon }: { now: ReactNode; all: readonly ReactNode[]; icon?: ReactNode }) {
  return <span className="ads-swap"><span>{icon}{now}</span>{all.map((x, i) => <span key={i} data-off aria-hidden>{icon}{x}</span>)}</span>
}
