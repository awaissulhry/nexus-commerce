/**
 * Why a product under Deleted cannot be deleted for good: its stock still counts, or it is the proof of something. Asked by every door
 * that deletes a product for good (the products page, the bin page, the nightly job, the old catalogue routes).
 *
 *   - a transfer between warehouses: the stock history needs the line, and its key refuses the delete;
 *   - a lot that was called back: the lot, the recall and the orders that had it would go with the product;
 *   - pieces on our own shelf, or at Amazon;
 *   - open cost layers: they are part of the stock value at the end of the year, and would go without a word.
 *
 * One reason for each product, the one that cannot be changed first. The shelf comes before the layers: pieces nearly always have
 * layers too, and they go together when the count goes to 0.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

type Db = Prisma.TransactionClient | typeof prisma
/** `way`: the page where a person can do something about it, or see what holds it. */
export interface Stay { reason: string; way?: { label: string; href: string } }

const pieces = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'piece is' : 'pieces are'}`
const MOVED = new Set(['IN_TRANSIT', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED'])

async function onTransfers(ids: string[], db: Db): Promise<Map<string, Stay>> {
  const lines = await db.stockTransferLine.findMany({ where: { productId: { in: ids } }, select: { productId: true, transfer: { select: { number: true, status: true } } } })
  // Out of a draft a person can take the product, out of the history not.
  const rank = (status: string) => (MOVED.has(status) ? 0 : status === 'DRAFT' ? 2 : 1)
  const way = { label: 'Open the transfers', href: '/fulfillment/stock/transfers' }, stay = new Map<string, Stay>()
  for (const { productId, transfer } of [...lines].sort((a, b) => rank(a.transfer.status) - rank(b.transfer.status))) {
    if (stay.has(productId)) continue
    stay.set(productId, { way, reason: MOVED.has(transfer.status) ? `It was moved between warehouses (${transfer.number}). Your stock history needs it, so it stays under Deleted.`
      : transfer.status === 'DRAFT' ? `It stands on the transfer ${transfer.number}, which is still a draft. Take it out of the transfer first.`
        : `It stands on the transfer ${transfer.number}. Your stock history needs it, so it stays under Deleted.` })
  }
  return stay
}

async function calledBack(ids: string[], db: Db): Promise<Map<string, Stay>> {
  const recalls = await db.lotRecall.findMany({ where: { lot: { productId: { in: ids } } }, select: { lot: { select: { productId: true, lotNumber: true } } }, orderBy: { openedAt: 'desc' } })
  return new Map(recalls.map(({ lot }) => [lot.productId, {
    reason: `The lot ${lot.lotNumber} was called back. The recall and its orders are kept with the product, so it stays under Deleted.`,
    way: { label: 'Open the recalls', href: '/fulfillment/stock/lots?view=recalls&status=all' },
  }]))
}

async function stillThere(ids: string[], db: Db): Promise<Map<string, Stay>> {
  // A Shopify location is the channel's own number, no shelf of ours.
  const levels = await db.stockLevel.findMany({
    where: { productId: { in: ids }, quantity: { gt: 0 }, location: { type: { in: ['WAREHOUSE', 'AMAZON_FBA'] } } },
    select: { productId: true, quantity: true, location: { select: { type: true, code: true } } }, orderBy: { location: { code: 'asc' } },
  })
  const home = new Map<string, { n: number; codes: string[] }>(), amazon = new Map<string, number>()
  for (const { productId, quantity, location } of levels) {
    if (location.type === 'AMAZON_FBA') { amazon.set(productId, (amazon.get(productId) ?? 0) + quantity); continue }
    const had = home.get(productId) ?? { n: 0, codes: [] }
    home.set(productId, { n: had.n + quantity, codes: had.codes.includes(location.code) ? had.codes : [...had.codes, location.code] })
  }
  const stay = new Map<string, Stay>()
  for (const [id, n] of amazon) stay.set(id, { reason: `${pieces(n)} still at Amazon. They must be sold or taken back by Amazon first.` })
  // The stock pages do not show a product under Deleted: it has to come back before somebody can count it.
  for (const [id, { n, codes }] of home) stay.set(id, { reason: `${pieces(n)} still on the shelf (${codes.join(', ')}). Restore it first, then set its count to 0.` })
  return stay
}

async function inLayers(ids: string[], db: Db): Promise<Map<string, Stay>> {
  const open = await db.stockCostLayer.groupBy({ by: ['productId'], where: { productId: { in: ids }, unitsRemaining: { gt: 0 } }, _sum: { unitsRemaining: true } })
  return new Map(open.map((l) => [l.productId, {
    reason: `${pieces(l._sum.unitsRemaining ?? 0)} still in the cost layers: ${l._sum.unitsRemaining === 1 ? 'it belongs' : 'they belong'} to your stock value. Somebody who may see costs puts that right in Stock › Valuation.`,
    way: { label: 'Open Valuation', href: '/fulfillment/stock/valuation' },
  }]))
}

/** The products of `ids` that stay, each with its reason. The others may go, as far as stock is concerned. */
export async function whatStays(ids: readonly string[], db: Db = prisma): Promise<Map<string, Stay>> {
  const list = [...new Set(ids)]
  if (list.length === 0) return new Map()
  // One after the other: inside a transaction they share one connection. The last one wins, so the strongest reason comes last.
  const stay = await inLayers(list, db)
  for (const read of [stillThere, calledBack, onTransfers]) for (const [id, why] of await read(list, db)) stay.set(id, why)
  return stay
}
