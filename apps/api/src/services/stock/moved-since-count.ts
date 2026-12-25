/**
 * What moved at a location since a line of a count was counted.
 *
 * A counted number is true at the moment somebody counted. A sale after that moment took a real piece, so Apply sets on hand
 * to counted + the pieces that came or left since (cycle-count.service.ts reconcileItem, the count page, Claude's preview: all
 * three read it here, so what the page says is what Apply books).
 *
 * A correction of the books moved no piece and is left out: another count of the same product, a channel's number taken over.
 * With it, two counts of one shelf that both find 2 missing would book 4. An Undo follows the step it takes back.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

type Client = Prisma.TransactionClient | typeof prisma

/** These reasons write a number over the books; nobody carried a piece. */
const BOOKS_ONLY: ReadonlySet<string> = new Set([
  'INVENTORY_COUNT', 'CHANNEL_STOCK_RECONCILIATION', 'SYNC_RECONCILIATION', 'STOCKLEVEL_BACKFILL', 'PARENT_PRODUCT_CLEANUP',
])

export interface MovementSince {
  id: string
  change: number
  reason: string
  notes?: string | null
  referenceType?: string | null
  referenceId?: string | null
}

/** The net pieces that really moved in these movements (oldest first). `undone`: the reasons of steps taken back that are not among them. */
export function piecesMoved(rows: readonly MovementSince[], undone: ReadonlyMap<string, string> = new Map()): number {
  let net = 0
  const steps: Array<{ change: number; real: boolean; open: boolean }> = []
  for (const row of rows) {
    if (row.change === 0) continue
    let real = !BOOKS_ONLY.has(row.reason)
    if (row.referenceType === 'Undo' && row.referenceId) {
      // Undo in Change history names its step.
      const of = rows.find((r) => r.id === row.referenceId)?.reason ?? undone.get(row.referenceId)
      if (of) real = !BOOKS_ONLY.has(of)
    } else if (row.notes === '[UNDO]') {
      // The stock page's Undo writes the number before back: it belongs to the last open step of the same size.
      const of = [...steps].reverse().find((s) => s.open && s.change === -row.change)
      real = of ? of.real : true
      if (of) of.open = false
    }
    steps.push({ change: row.change, real, open: row.notes !== '[UNDO]' })
    if (real) net += row.change
  }
  return net
}

export interface CountedLine { id: string; productId: string; variationId: string | null; countedAt: Date | null }

/** Per line id: the net pieces that came (+) or left (−) at this location since the line was counted; 0 when it was not. */
export async function movedSinceCounted(client: Client, locationId: string, lines: readonly CountedLine[]): Promise<Map<string, number>> {
  const counted = lines.filter((l): l is CountedLine & { countedAt: Date } => l.countedAt != null)
  const out = new Map<string, number>(lines.map((l) => [l.id, 0]))
  if (counted.length === 0) return out
  const first = new Date(Math.min(...counted.map((l) => l.countedAt.getTime())))
  const rows = await client.stockMovement.findMany({
    where: { locationId, productId: { in: [...new Set(counted.map((l) => l.productId))] }, createdAt: { gt: first }, change: { not: 0 } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, productId: true, variationId: true, change: true, reason: true, notes: true, referenceType: true, referenceId: true, createdAt: true },
  })
  const here = new Set(rows.map((r) => r.id))
  const outside = [...new Set(rows.filter((r) => r.referenceType === 'Undo' && r.referenceId && !here.has(r.referenceId)).map((r) => r.referenceId!))]
  const undone = new Map(outside.length === 0 ? [] : (await client.stockMovement.findMany({ where: { id: { in: outside } }, select: { id: true, reason: true } }))
    .map((r) => [r.id, r.reason as string] as const))
  const byLevel = new Map<string, typeof rows>()
  const key = (r: { productId: string; variationId: string | null }) => `${r.productId}:${r.variationId ?? ''}`
  for (const r of rows) byLevel.set(key(r), [...(byLevel.get(key(r)) ?? []), r])
  for (const l of counted) out.set(l.id, piecesMoved((byLevel.get(key(l)) ?? []).filter((r) => r.createdAt > l.countedAt), undone))
  return out
}

/** On hand after Apply: the counted number and what moved since; never under 0. */
export const shelfAfterCount = (counted: number, moved: number): number => Math.max(0, counted + moved)
