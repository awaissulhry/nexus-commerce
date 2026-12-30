/**
 * Round 37 — what a discount code does to the prices of this shop: some real products (price → with the code, also on top of a sale that runs),
 * and how many would then stand under their floor or cost more than they bring. From what Nexus knows (Pricing › Prices); the store is not asked.
 *
 * The buyer's cart is the smallest one that the code allows: one piece, or the smallest sum or number of pieces. An amount once in an order is
 * shared over the cart by value, as Shopify does it. A code comes off the price that stands in the store, so off the sale price.
 */
import { keepOf } from '@nexus/shared/price-keep'
import prisma from '../../db.js'
import { losesMoney, readPriceTable, type PriceCell } from '../pricing/prices/prices-read.js'
import { shopNumber } from './shop-door.js'
import type { CodeSettings } from './discounts.service.js'

export type PriceAsk = Pick<CodeSettings, 'percent' | 'amountOff' | 'onEachPiece' | 'freeShipping' | 'minimumSum' | 'minimumPieces' | 'lastDay'>
/** The price of one piece with the code, in cents; 0 or less = a buyer gets it for nothing. */
export function withCode(priceCents: number, s: PriceAsk): number {
  if (s.freeShipping) return priceCents
  if (s.percent !== null) return Math.round(priceCents * (1 - s.percent / 100))
  const off = Math.round((s.amountOff ?? 0) * 100)
  if (s.onEachPiece) return priceCents - off
  const cart = Math.max(priceCents * Math.max(1, s.minimumPieces ?? 1), Math.round((s.minimumSum ?? 0) * 100))
  return priceCents - Math.round((off * priceCents) / cart)
}

export interface Example { product: string; sku: string; priceCents: number; /** A sale that runs, or that starts before the code ends. */ sale: { priceCents: number; from: string | null; until: string | null; runs: boolean } | null; withCodeCents: number }
export interface CodePrices {
  /** Products of Nexus with a price in this store that the code is on. */
  products: number
  examples: Example[]
  /** With the code these would cost a buyer nothing. */
  free: Array<{ product: string; priceCents: number }>
  underFloor: Array<{ product: string; withCodeCents: number; floorCents: number; /** It stands under its floor today already. */ already: boolean }>
  atALoss: number
  withoutCost: number
}

/** `gids`: the Shopify products the code is on; null = every one. */
export async function codeOnPrices(accountId: string, gids: readonly string[] | null, s: PriceAsk, currency: string, now = new Date()): Promise<CodePrices> {
  const rows = await prisma.channelListing.findMany({ where: { channel: 'SHOPIFY', channelConnectionId: accountId, product: { deletedAt: null } }, select: { id: true, productId: true, externalListingId: true, product: { select: { parentId: true } } } })
  const wanted = gids && new Set(gids.map(shopNumber))
  const inStore = (row: { externalListingId: string | null }) => /^(gid:\/\/shopify\/Product\/)?\d+$/.test(row.externalListingId ?? '')
  const on = (row: { externalListingId: string | null }) => inStore(row) && (!wanted || wanted.has(shopNumber(row.externalListingId)))
  // A size without a number of its own stands under the one of its family.
  const families = new Set(rows.filter(on).map((r) => r.productId))
  const ids = rows.filter((r) => on(r) || (!inStore(r) && !!r.product.parentId && families.has(r.product.parentId))).map((r) => r.id)
  const out: CodePrices = { products: 0, examples: [], free: [], underFloor: [], atALoss: 0, withoutCost: 0 }
  if (!ids.length) return out
  const table = await readPriceTable(now, { only: ids })
  const ours = new Set(table.columns.filter((c) => c.currency === currency).map((c) => c.key))
  const lines = table.rows.flatMap((row) => {
    const product = row.colour ? `${row.name}, ${row.colour}` : row.name
    const sizes = row.sizes.flatMap((size) => Object.entries(size.cells).flatMap(([key, cell]) => {
      // Not in the store, or in money the code does not speak of.
      if (cell.priceCents === null || cell.off === 'DRAFT' || cell.off === 'ENDED' || !ours.has(key.split('#')[0])) return []
      const next = cell.next && (!s.lastDay || cell.next.from <= s.lastDay.slice(0, 10)) ? cell.next : null
      // The lowest price that the code can meet while it works.
      const lowest = Math.min(cell.priceCents, next?.priceCents ?? Infinity)
      return [{ cell, sku: size.sku, cost: size.costCents, lowest, after: withCode(lowest, s), sale: saleOf(cell, next) }]
    }))
    return sizes.length ? [{ product, sizes }] : []
  })
  out.products = lines.length
  for (const { product, sizes } of lines) {
    const cheapest = sizes.reduce((a, b) => (b.lowest < a.lowest ? b : a))
    const free = sizes.find((x) => x.after <= 0)
    if (free) out.free.push({ product, priceCents: free.lowest })
    if (s.freeShipping) continue
    const under = sizes.filter((x) => x.cell.floorCents !== null && x.after < x.cell.floorCents).sort((a, b) => a.after - a.cell.floorCents! - (b.after - b.cell.floorCents!))[0]
    if (under) out.underFloor.push({ product, withCodeCents: under.after, floorCents: under.cell.floorCents!, already: under.lowest < under.cell.floorCents! })
    if (sizes.some((x) => x.cell.parts !== null && losesMoney(keepOf(x.after, table.parts[x.cell.parts])))) out.atALoss++
    if (cheapest.cost === null) out.withoutCost++
  }
  // The best sellers, what stands in a sale, and the cheapest one.
  const cheap = [...lines].sort((a, b) => Math.min(...a.sizes.map((x) => x.lowest)) - Math.min(...b.sizes.map((x) => x.lowest))).slice(0, 1)
  for (const { product, sizes } of [...new Set([...lines.slice(0, 3), ...lines.filter((l) => l.sizes.some((x) => x.sale)).slice(0, 2), ...cheap])]) {
    const x = sizes.find((one) => one.sale) ?? sizes[0]
    out.examples.push({ product, sku: x.sku, priceCents: x.cell.normalCents ?? x.cell.priceCents!, sale: x.sale, withCodeCents: x.after })
  }
  return out
}

function saleOf(cell: PriceCell, next: PriceCell['next'] | null): Example['sale'] {
  if (next && next.priceCents < cell.priceCents!) return { priceCents: next.priceCents, from: next.from, until: next.until, runs: false }
  return cell.sale ? { priceCents: cell.sale.priceCents, from: cell.sale.from, until: cell.sale.until, runs: true } : null
}
