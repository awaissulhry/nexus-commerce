import { AT_RISK_QUEUE } from '@nexus/factory-domain/shipping/queue/risk'
import type { QueueRow } from './queue'

/** Ship today's cards and tiles, counted from the rows they stand for (pure; `queue.ts` reads the rows). */

export type DueRow = Pick<QueueRow, 'carrierKey' | 'transportBy' | 'carrierCode' | 'carrierName' | 'cutOff' | 'status' | 'parcels' | 'labelled' | 'garments' | 'risk' | 'willMiss' | 'held'>

/** One card per carrier, the next cut-off first. A card of more than one site (picked in the bar) shows its earliest cut-off. */
export function carrierCards(due: readonly DueRow[]) {
  const cards = new Map<string, DueRow[]>()
  for (const row of due) cards.set(row.carrierKey, [...(cards.get(row.carrierKey) ?? []), row])
  return [...cards.entries()]
    .map(([key, list]) => {
      const first = list[0]!
      return {
        key,
        transportBy: first.transportBy,
        carrierCode: first.carrierCode,
        carrierName: first.carrierName,
        cutOff: list.flatMap((row) => (row.cutOff ? [row.cutOff] : [])).sort((a, b) => a.at.localeCompare(b.at))[0] ?? null,
        shipments: list.length,
        packed: list.filter((row) => row.status === 'PACKED').length,
        toPack: list.filter((row) => row.status === 'DRAFT').length,
        labelled: list.filter((row) => row.parcels > 0 && row.labelled === row.parcels).length,
        held: list.filter((row) => row.held).length,
        willMiss: list.filter((row) => row.willMiss).length,
        parcels: list.reduce((sum, row) => sum + row.parcels, 0),
        garments: list.reduce((sum, row) => sum + row.garments, 0),
      }
    })
    .sort((a, b) => (a.cutOff?.at ?? '9').localeCompare(b.cutOff?.at ?? '9') || a.key.localeCompare(b.key))
}

/** The day's tiles. `open`: how many open shipments were read, the ones due later or with no promise known too. */
export const dayTiles = (due: readonly DueRow[], open: number) => ({
  dueToday: due.length,
  toPack: due.filter((row) => row.status === 'DRAFT').length,
  packed: due.filter((row) => row.status === 'PACKED').length,
  held: due.filter((row) => row.held).length,
  atRisk: due.filter((row) => AT_RISK_QUEUE.includes(row.risk)).length,
  willMiss: due.filter((row) => row.willMiss).length,
  late: due.filter((row) => row.risk === 'LATE').length,
  /** Open shipments due later or with no promise known (not in today's queue). */
  notDue: open - due.length,
})
