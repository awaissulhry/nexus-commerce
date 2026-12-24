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

/** How many of each, by the move that brought it; none of one is not kept. */
export type WhichPicks = Readonly<Record<string, number>>
export interface Which {
  readonly moveId: string
  readonly quantity: number
}

export const NOBODY_ASKS: Waits = { asks: false, pieces: 0, garments: [] }
export const pickedPieces = (picks: WhichPicks): number => Object.values(picks).reduce((sum, count) => sum + count, 0)
export function pick(picks: WhichPicks, garment: Pick<WaitingGarment, 'moveId' | 'atMost'>, count: number): WhichPicks {
  const { [garment.moveId]: _before, ...others } = picks
  const kept = Math.min(garment.atMost, Math.max(0, Math.trunc(Number.isFinite(count) ? count : 0)))
  return kept > 0 ? { ...others, [garment.moveId]: kept } : others
}
/** After the list was read again: only what still lies there stays chosen. */
export function stillThere(picks: WhichPicks, waits: Waits): WhichPicks {
  return waits.garments.reduce<WhichPicks>((kept, garment) => pick(kept, garment, picks[garment.moveId] ?? 0), {})
}
export const whichBody = (picks: WhichPicks): Which[] => Object.entries(picks).map(([moveId, quantity]) => ({ moveId, quantity }))
/** Why the press waits; null: it is said, or nobody asks. */
export function whichHeld(waits: Waits, picks: WhichPicks): Phrase | null {
  if (!waits.asks) return null
  const chosen = pickedPieces(picks)
  if (chosen === 0) return { key: 'which.held' }
  return chosen > waits.pieces ? { key: 'which.tooMany', params: { count: waits.pieces } } : null
}
