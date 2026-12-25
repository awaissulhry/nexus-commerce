import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'
import type { Phrase } from '../deliveries/model'

/**
 * Which garment is it? Several of one size wait at one place, and it matters which of them leaves: Quality says it of the one in the hand, by its
 * number, or by when and with what it came. The windows "Move" and "Write off" ask it. One that waits alone: nobody is asked.
 */
const waitsSchema = z.object({
  asks: z.boolean(),
  pieces: z.number(),
  garments: z.array(z.object({ moveId: z.string(), atMost: z.number(), number: z.string().nullable(), since: z.string(), came: z.enum(['RETURN', 'PARCEL', 'HAND']), paper: z.string().nullable() })),
})
export type Waits = z.infer<typeof waitsSchema>
export type WaitingGarment = Waits['garments'][number]
export const readWhich = (api: ApiClient, at: { readonly siteId: string; readonly itemId: string; readonly locationId: string }): Promise<Waits> => api.get('/inventory/now/which', { query: { ...at }, schema: waitsSchema })

/** All that lie there; or how many of each, by the move that brought it. 0: it is ticked, and how many is not said yet. */
export type WhichPicks = 'ALL' | Readonly<Record<string, number>>
export interface Which {
  readonly moveId: string
  readonly quantity: number
}

export const NOBODY_ASKS: Waits = { asks: false, pieces: 0, garments: [] }
export const pickedPieces = (picks: WhichPicks, waits: Pick<Waits, 'pieces'>): number => (picks === 'ALL' ? waits.pieces : Object.values(picks).reduce((sum, count) => sum + count, 0))
export const countOf = (picks: WhichPicks, garment: Pick<WaitingGarment, 'moveId' | 'atMost'>): number | undefined => (picks === 'ALL' ? garment.atMost : picks[garment.moveId])
/** `count` null: not this one. After "all of them" the first tick taken away leaves the others ticked. */
export function pick(picks: WhichPicks, garment: Pick<WaitingGarment, 'moveId'>, count: number | null, waits: Pick<Waits, 'garments'>): WhichPicks {
  const { [garment.moveId]: _before, ...others } = picks === 'ALL' ? Object.fromEntries(waits.garments.map((entry) => [entry.moveId, entry.atMost])) : picks
  return count === null ? others : { ...others, [garment.moveId]: count }
}
/** After the list was read again: only what still lies there stays chosen. "All" was said of the list of before: it is asked once more. */
export function stillThere(picks: WhichPicks, waits: Waits): WhichPicks {
  if (picks === 'ALL') return {}
  return Object.fromEntries(waits.garments.flatMap((garment) => (picks[garment.moveId] === undefined ? [] : [[garment.moveId, Math.min(garment.atMost, picks[garment.moveId]!)]])))
}
/** All of them leave: nobody has to say which. */
export const whichBody = (picks: WhichPicks): Which[] | undefined => (picks === 'ALL' || Object.keys(picks).length === 0 ? undefined : Object.entries(picks).map(([moveId, quantity]) => ({ moveId, quantity })))
/** Why the press waits; null: it is said, or nobody asks. */
export function whichHeld(waits: Waits, picks: WhichPicks): Phrase | null {
  if (!waits.asks || picks === 'ALL') return null
  const chosen = waits.garments.filter((garment) => picks[garment.moveId] !== undefined)
  if (chosen.length === 0) return { key: 'which.held' }
  if (chosen.some((garment) => picks[garment.moveId] === 0)) return { key: 'move.held.amount' }
  const over = chosen.find((garment) => picks[garment.moveId]! > garment.atMost)
  if (over) return { key: 'which.tooMany', params: { count: over.atMost } }
  return pickedPieces(picks, waits) > waits.pieces ? { key: 'which.tooMany', params: { count: waits.pieces } } : null
}
