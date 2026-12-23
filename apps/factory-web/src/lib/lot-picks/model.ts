/**
 * Which baskets a final inspection looks at, as a person picks them when they open one: on the inspector's page and in the office. Every inspection names its
 * baskets, and only those go on and are released (API quality/final/lot-baskets.ts). The lot is what is picked: nobody types it.
 */

/** One choice of the start: a basket that waits at Quality, or the garments that went past it with no inspection (PAST). */
export const PAST = 'past'
export interface LotPick {
  readonly id: string
  /** The basket's code; null: the garments that went on before. */
  readonly code: string | null
  readonly garments: number
  /** An open inspection looks at it already. */
  readonly open?: boolean
  /** The garments that went on before: the baskets they are in. */
  readonly ids?: readonly string[]
}

/** What the inspector can look at now. Empty: nothing is known of baskets (an older office, or none waits), so the lot is a number as before. */
export function lotPicksOf(row: { readonly waiting?: { readonly baskets: readonly { readonly bundleId: string; readonly code: string; readonly garments: number; readonly open?: boolean | undefined }[]; readonly past: number; readonly pastIds?: readonly string[] | undefined } | undefined }): LotPick[] {
  if (!row.waiting) return []
  return [...row.waiting.baskets.map((basket) => ({ id: basket.bundleId, code: basket.code, garments: basket.garments, open: basket.open ?? false })), ...(row.waiting.past > 0 ? [{ id: PAST, code: null, garments: row.waiting.past, ids: row.waiting.pastIds ?? [] }] : [])]
}

/**
 * What stands picked when an inspection starts: all that waits, but never what another open inspection looks at: nobody opens a second one of the same
 * garments (the server refuses it). Nothing picked though baskets are there: another inspection looks at all of them.
 */
export const firstPicked = (picks: readonly LotPick[]): ReadonlySet<string> => new Set(picks.filter((pick) => !pick.open).map((pick) => pick.id))

/** Baskets are there, and another inspection looks at every one of them. */
export const allTaken = (picks: readonly LotPick[]): boolean => picks.length > 0 && picks.every((pick) => pick.open)

/** The lot of the picked ones, and the baskets the opening names. */
export function lotOfPicks(picks: readonly LotPick[], picked: ReadonlySet<string>): { readonly lotSize: number; readonly basketIds: readonly string[] } {
  const chosen = picks.filter((pick) => picked.has(pick.id))
  return { lotSize: chosen.reduce((sum, pick) => sum + pick.garments, 0), basketIds: chosen.flatMap((pick) => (pick.id === PAST ? (pick.ids ?? []) : [pick.id])) }
}

/** A pick tapped: in or out; the last one stays (an inspection looks at something). */
export function pickTapped(picked: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(picked)
  if (!next.delete(id)) next.add(id)
  return next.size === 0 ? picked : next
}
