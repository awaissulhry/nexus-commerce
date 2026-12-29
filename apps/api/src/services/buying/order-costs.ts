/**
 * Buying — what one piece of an order really costs, and what that changes.
 *
 *   real cost of a piece = its price in euro + its part of the costs on top (shipping, customs, duty, insurance)
 *
 * The costs on top belong to the delivery (Inbound writes them too) and are split over its lines by value, pieces or weight.
 * A price in another currency needs the rate of the day: the delivery's own, else the stored one. Without a rate the real
 * cost is "not known": never 1:1. The same for a line without a price that nobody marked "Free of charge": never 0.
 *
 * The costs on top are for the whole order: they are divided by every piece that is ordered and not closed short, also while a
 * part is still on its way. (Until 2026-12-25 only by the pieces that were here: with 10 of 40 here, a piece got four times its
 * part, and "Use the new cost" wrote that into the product.)
 *
 * "Use the new cost" gives it to the stock of this order (its cost layers: from then on a sold piece costs the real cost, and
 * the price floor reads the newest layer), to the product (Product.costPrice) and to Replenishment (lastLandedCostCents).
 * No price changes by itself, and pieces that were sold before keep the cost they had.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { storedFxRate } from '../fx-rate.service.js'
import { recomputeWacInTx } from '../cost-layers.service.js'
import { publishPoEvent } from '../po-events.service.js'
import { normalizeWeightToGrams } from '../container-pack.service.js'
import { InboundEditError } from '../supply/inbound-edit.js'
import { earlierCosts, earlierGoods, settleLayerCosts, withSetLater } from '../supply/goods-cost.js'
import { setInboundCosts } from '../supply/inbound-shipment.service.js'
import { BuyingError } from './buying-error.js'
import { dayIn } from './edit-draft.js'
import { unpriced } from './line-price.js'
import { familyRows } from './order-lines.js'
import { earningsOf, type Earnings } from './one-sale.js'

export const SPLITS = ['value', 'pieces', 'weight'] as const
export type CostSplit = (typeof SPLITS)[number]
const EXTRAS = ['shipping', 'customs', 'duties', 'insurance'] as const
type Extra = (typeof EXTRAS)[number]
const EXTRA_WORD: Record<Extra, string> = { shipping: 'Shipping', customs: 'Customs', duties: 'Duty', insurance: 'Insurance' }
const COLUMN = { shipping: 'shippingCostCents', customs: 'customsCostCents', duties: 'dutiesCostCents', insurance: 'insuranceCostCents' } as const

export interface CostLine { productId: string | null; sku: string; pieces: number; unitCostCents: number; grams: number | null; /** Of the pieces: how many are here. */ here?: number; free?: boolean }
export interface PieceCost { sku: string; productId: string | null; pieces: number; here: number; free: boolean; goods: number; extras: Record<Extra, number>; total: number }

/** Pure, in euro cents (not rounded). `perEuro`: how many units of the order's currency one euro buys. */
export function pieceCosts(lines: readonly CostLine[], extrasEuroCents: Record<Extra, number>, perEuro: number, split: CostSplit): PieceCost[] {
  const weightOf = (l: CostLine) => split === 'pieces' ? l.pieces : split === 'weight' ? l.pieces * (l.grams ?? 0) : l.pieces * l.unitCostCents
  let all = lines.reduce((sum, l) => sum + weightOf(l), 0)
  // Nothing to split by (every price is 0): by pieces, so that the costs do not get lost.
  const by = all > 0 ? weightOf : (l: CostLine) => l.pieces
  if (all <= 0) all = lines.reduce((sum, l) => sum + l.pieces, 0)
  return lines.map((l) => {
    const share = all > 0 && l.pieces > 0 ? by(l) / all / l.pieces : 0
    const extras = Object.fromEntries(EXTRAS.map((e) => [e, extrasEuroCents[e] * share])) as Record<Extra, number>
    const goods = l.unitCostCents / perEuro
    return { sku: l.sku, productId: l.productId, pieces: l.pieces, here: l.here ?? 0, free: l.free === true, goods, extras, total: goods + EXTRAS.reduce((sum, e) => sum + extras[e], 0) }
  })
}

const SHIPMENT = { id: true, reference: true, status: true, version: true, expectedAt: true, arrivedAt: true, trackingNumber: true, trackingUrl: true, carrierCode: true, currencyCode: true, exchangeRate: true, exchangeRateOf: true, shippingCostCents: true, customsCostCents: true, dutiesCostCents: true, insuranceCostCents: true, createdAt: true, items: { select: { sku: true, productId: true, quantityExpected: true, quantityReceived: true, unitCostCents: true } } } satisfies Prisma.InboundShipmentSelect
type Shipment = Prisma.InboundShipmentGetPayload<{ select: typeof SHIPMENT }>

/** Units of a currency for one euro: from the delivery (it stores the other way round), else the stored rate. `at`: the day of a stored one, also when it stands on the delivery (supply/goods-cost.ts put it there). */
async function perEuroOf(shipments: readonly Shipment[], code: string): Promise<{ perEuro: number | null; source: 'delivery' | 'stored' | null; at: Date | null }> {
  if (code === 'EUR') return { perEuro: 1, source: null, at: null }
  const own = shipments.find((s) => (s.currencyCode ?? 'EUR').toUpperCase() === code && s.exchangeRate != null && Number(s.exchangeRate) > 0)
  if (own) return { perEuro: Math.round((1 / Number(own.exchangeRate)) * 10_000) / 10_000, source: 'delivery', at: own.exchangeRateOf }
  const stored = await storedFxRate(prisma as never, 'EUR', code)
  const row = stored ? await prisma.fxRate.findFirst({ where: { fromCurrency: 'EUR', toCurrency: code }, orderBy: { asOf: 'desc' }, select: { asOf: true } }) : null
  return { perEuro: stored, source: stored ? 'stored' : null, at: row?.asOf ?? null }
}

/** The tab "Arrivals and costs". `prior`: the cost each product has now. */
export async function readOrderCosts(orderId: string) {
  const po = await prisma.purchaseOrder.findUnique({ where: { id: orderId }, select: { id: true, currencyCode: true, supplierId: true, costSplit: true, costUsedAt: true, status: true, items: { orderBy: { lineOrder: 'asc' }, select: { productId: true, sku: true, quantityOrdered: true, quantityReceived: true, quantityCancelled: true, unitCostCents: true, freeOfCharge: true } }, inboundShipments: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'asc' }, select: SHIPMENT } } })
  if (!po) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
  const code = po.currencyCode.toUpperCase()
  const rate = await perEuroOf(po.inboundShipments, code)
  const ids = [...new Set(po.items.flatMap((i) => (i.productId ? [i.productId] : [])))]
  const products = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, costPrice: true, weightValue: true, weightUnit: true } })
  const byId = new Map(products.map((p) => [p.id, p]))
  // All is here (or closed short): what came counts. Until then every piece that comes carries its part.
  const finished = po.status === 'RECEIVED' || (po.items.some((i) => i.quantityReceived > 0) && po.items.every((i) => i.quantityReceived >= i.quantityOrdered - i.quantityCancelled))
  const lines: CostLine[] = po.items.map((i) => ({ productId: i.productId, sku: i.sku, unitCostCents: i.unitCostCents, free: i.freeOfCharge, here: i.quantityReceived, pieces: finished ? i.quantityReceived : Math.max(i.quantityReceived, i.quantityOrdered - i.quantityCancelled), grams: gramsOf(byId.get(i.productId ?? '')) }))
  const noWeight = lines.filter((l) => l.pieces > 0 && !l.grams).map((l) => l.sku)
  const split = ((SPLITS as readonly string[]).includes(po.costSplit ?? '') ? po.costSplit : 'value') as CostSplit
  // Each delivery in its own currency, turned into euro.
  const extras = { shipping: 0, customs: 0, duties: 0, insurance: 0 } as Record<Extra, number>
  const missing = new Set<string>()
  for (const s of po.inboundShipments) {
    const own = await perEuroOf([s], (s.currencyCode ?? 'EUR').toUpperCase())
    for (const e of EXTRAS) { const cents = s[COLUMN[e]] ?? 0; if (!cents) continue; if (own.perEuro) extras[e] += cents / own.perEuro; else missing.add(s.currencyCode ?? 'EUR') }
  }
  if (!rate.perEuro) missing.add(code)
  const noPrice = unpriced(po.items.map((i) => ({ sku: i.sku, quantityOrdered: i.quantityOrdered, unitCostCents: i.unitCostCents, freeOfCharge: i.freeOfCharge }))).map((l) => l.sku)
  const known = !missing.size && !noPrice.length && !(split === 'weight' && noWeight.length)
  const pieces = lines.reduce((n, l) => n + l.pieces, 0)
  const layers = await layersOf(prisma, po.inboundShipments.map((s) => s.id))
  const unsure = layers.filter((l) => l.unitsReceived > 0 && (l.costUnsure === 'NO_RATE' || l.costUnsure === 'NO_PRICE'))
  const costs = known && pieces > 0 ? pieceCosts(lines, extras, rate.perEuro!, split) : null
  const mean = (pick: (c: PieceCost) => number) => (costs ? Math.round(costs.reduce((sum, c) => sum + pick(c) * c.pieces, 0) / pieces) : null)
  const families = await familyRows(ids)
  const earnings = await earningsOf(ids)
  const changes = families.map((f) => {
    // A piece that was free of charge says nothing about what the product costs.
    const mine = (costs ?? []).filter((c) => !c.free && f.sizes.some((s) => s.productId === c.productId))
    const n = mine.reduce((sum, c) => sum + c.pieces, 0)
    const next = n > 0 ? Math.round(mine.reduce((sum, c) => sum + c.total * c.pieces, 0) / n) : null
    const olds = f.sizes.flatMap((s) => { const c = byId.get(s.productId)?.costPrice; return c == null ? [] : [Math.round(Number(c) * 100)] })
    const now = olds.length ? Math.round(olds.reduce((a, b) => a + b, 0) / olds.length) : null
    return { key: f.key, name: f.name, colour: f.colour, photoUrl: f.photoUrl, pieces: n, nowCents: now, newCents: next, differenceCents: now != null && next != null ? next - now : null, ...afterCost(f.sizes.map((s) => earnings.get(s.productId)).find(Boolean), now, next) }
  })
  return {
    currency: code, split, noWeight, noPrice, rate: { ...rate, missing: [...missing] }, extrasEuroCents: Object.fromEntries(EXTRAS.map((e) => [e, Math.round(extras[e])])) as Record<Extra, number>, pieces, piecesHere: lines.reduce((n, l) => n + (l.here ?? 0), 0), counted: finished ? ('received' as const) : ('ordered' as const),
    piece: costs ? { goods: mean((c) => c.goods)!, shipping: mean((c) => c.extras.shipping)!, customs: mean((c) => c.extras.customs)!, duties: mean((c) => c.extras.duties)!, insurance: mean((c) => c.extras.insurance)!, total: mean((c) => c.total)! } : null,
    changes, usedAt: po.costUsedAt,
    /** Pieces of this order that are here and count at another cost than this one: "Use the new cost" has work to do. */
    piecesAtOldCost: costs ? layers.filter((l) => { const c = costs.find((x) => x.productId === l.productId); return !!c && Math.abs(layerCents(l) - c.total) >= 1 }).reduce((n, l) => n + l.unitsRemaining, 0) : 0,
    /** Pieces that came in while the rate or the price was not known: they count at the product's old cost until it is typed. */
    /** Goods that came in without a rate or a price before Nexus could say so, one part for each reason. Nothing changes them but the press "Set their cost" (or "Use the new cost"). */
    earlier: await earlierCosts(orderId),
    piecesNotSure: unsure.reduce((n, l) => n + l.unitsReceived, 0), notSure: [...new Set(unsure.map((l) => l.costUnsure!))],
    arrivals: po.inboundShipments.map((s) => ({ id: s.id, reference: s.reference, status: s.status, version: s.version, expectedAt: s.expectedAt, arrivedAt: s.arrivedAt, carrier: s.carrierCode, tracking: s.trackingNumber, trackingUrl: s.trackingUrl, expected: s.items.reduce((n, i) => n + i.quantityExpected, 0), received: s.items.reduce((n, i) => n + i.quantityReceived, 0) })),
    pieceCosts: costs,
  }
}
/** The cost layers that the pieces of these deliveries made: through their stock movement (a receive writes no delivery on them). */
async function layersOf(db: Pick<Prisma.TransactionClient, 'stockMovement' | 'stockCostLayer'>, shipmentIds: string[]) {
  if (!shipmentIds.length) return []
  const moves = await db.stockMovement.findMany({ where: { referenceType: 'InboundShipment', referenceId: { in: shipmentIds }, change: { gt: 0 } }, select: { id: true } })
  return db.stockCostLayer.findMany({ where: { OR: [{ stockMovementId: { in: moves.map((m) => m.id) } }, { inboundShipmentId: { in: shipmentIds } }] }, select: { id: true, productId: true, unitsReceived: true, unitsRemaining: true, unitCost: true, freightCents: true, dutyCents: true, insuranceCents: true, brokerCents: true, costUnsure: true, notes: true } })
}
const layerCents = (l: { unitCost: unknown; freightCents: number | null; dutyCents: number | null; insuranceCents: number | null; brokerCents: number | null }) => Number(l.unitCost) * 100 + (l.freightCents ?? 0) + (l.dutyCents ?? 0) + (l.insuranceCents ?? 0) + (l.brokerCents ?? 0)
const gramsOf = (p: { weightValue: unknown; weightUnit: string | null } | undefined) => (p?.weightValue == null ? null : normalizeWeightToGrams({ value: Number(p.weightValue), unit: p.weightUnit }))
const afterCost = (e: Earnings | undefined, now: number | null, next: number | null) => ({ priceCents: e?.priceCents ?? null, profitNowCents: e && e.beforeCostCents != null && now != null ? e.beforeCostCents - now : null, profitNewCents: e && e.beforeCostCents != null && next != null ? e.beforeCostCents - next : null })

export interface SaveCosts {
  /** The delivery the costs belong to. Left out: the amounts are those of the whole order; what the other deliveries carry stays there, and the newest one gets the rest. */
  shipmentId?: string
  /** In euro cents. null clears one. */
  shipping?: number | null
  customs?: number | null
  duties?: number | null
  insurance?: number | null
  /** One euro in the order's currency ("1.16"). */
  perEuro?: number | null
  split?: CostSplit
  /** Give the real cost to Profit, Pricing and Replenishment. */
  use?: boolean
  /**
   * A person's press for the goods that came in earlier. NO_RATE: they get their cost with the rate of the day they came (or the
   * typed one). NO_PRICE: with the price that was typed since. FREE: they were free of charge, 0.00 is right.
   */
  earlier?: 'NO_RATE' | 'NO_PRICE' | 'FREE'
}

export async function saveOrderCosts(orderId: string, input: SaveCosts, actor: string | null) {
  const po = await prisma.purchaseOrder.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, currencyCode: true, deletedAt: true, inboundShipments: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'desc' }, select: SHIPMENT } } })
  if (!po || po.deletedAt) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
  if (input.split !== undefined && !SPLITS.includes(input.split)) throw new BuyingError('BAD_INPUT', 'Split by value, by pieces or by weight.', 400)
  for (const e of EXTRAS) { const v = input[e]; if (v != null && !(Number.isInteger(v) && v >= 0 && v <= 1_000_000_000)) throw new BuyingError('BAD_INPUT', 'A cost is not an amount.', 400) }
  if (input.perEuro != null && !(Number.isFinite(input.perEuro) && input.perEuro > 0)) throw new BuyingError('BAD_INPUT', 'The rate is not a number above 0.', 400)
  const code = po.currencyCode.toUpperCase()
  const extras = EXTRAS.filter((e) => input[e] !== undefined)
  if (extras.length || input.perEuro !== undefined) {
    const shipment = input.shipmentId ? po.inboundShipments.find((s) => s.id === input.shipmentId) : po.inboundShipments[0]
    if (!shipment) throw new BuyingError('NO_DELIVERY', `${po.poNumber} has no delivery yet. Send the order first: then its costs have a place.`)
    const theirs = (shipment.currencyCode ?? code).toUpperCase()
    const typedRate = theirs === code && input.perEuro ? input.perEuro : null
    const known = theirs === 'EUR' ? { perEuro: 1, at: null } : typedRate ? { perEuro: typedRate, at: null } : await perEuroOf([shipment], theirs)
    // Which day a stored rate is of stays beside it; a typed rate has none.
    const { perEuro, at: storedDay } = known
    if (!perEuro) throw new BuyingError('NO_RATE', `No rate is known for ${theirs}. Type the rate of the day first.`)
    // The page shows the sum of all deliveries, and the person typed over that sum. (Until 2026-12-25 the newest delivery got all of
    // it, and what stood on the others counted twice.)
    const others = input.shipmentId ? [] : po.inboundShipments.filter((s) => s.id !== shipment.id)
    const already = async (e: Extra) => {
      let sum = 0
      for (const s of others) {
        const cents = s[COLUMN[e]] ?? 0
        if (!cents) continue
        const rate = (await perEuroOf([s], (s.currencyCode ?? 'EUR').toUpperCase())).perEuro
        if (!rate) throw new BuyingError('NO_RATE', `Another delivery of this order has costs in ${s.currencyCode}, and no rate is known. Type its rate in Inbound first.`)
        sum += cents / rate
      }
      return Math.round(sum)
    }
    const mine = new Map<Extra, number | null>()
    for (const e of extras) {
      const elsewhere = await already(e)
      const rest = (input[e] ?? 0) - elsewhere
      if (rest < 0) throw new BuyingError('OTHER_DELIVERIES', `${EXTRA_WORD[e]}: the other deliveries of this order already carry more than this. Type the sum of all deliveries, or change the other delivery in Inbound.`, 409, { cost: e, elsewhereCents: elsewhere })
      mine.set(e, input[e] == null && !elsewhere ? null : rest)
    }
    try {
      // Inbound keeps the costs in the currency of the delivery, with the rate beside them.
      await setInboundCosts(shipment.id, {
        ...(theirs !== 'EUR' ? { exchangeRate: Math.round((1 / perEuro) * 1_000_000) / 1_000_000 } : {}),
        ...Object.fromEntries(extras.map((e) => [COLUMN[e], mine.get(e) == null ? null : Math.round(mine.get(e)! * perEuro)])),
      }, { actor, source: 'page', rateOf: storedDay })
    } catch (error) {
      if (error instanceof InboundEditError) throw new BuyingError(error.code, error.message)
      throw error
    }
  }
  if (input.split) await prisma.purchaseOrder.update({ where: { id: orderId }, data: { costSplit: input.split, version: { increment: 1 } } })
  if (input.earlier) await setEarlier(orderId, input, po, code, actor)
  const used = input.use ? await useCosts(orderId, actor) : null
  publishPoEvent({ type: 'po.updated', poId: orderId, reason: used ? 'costs-used' : 'costs', ts: Date.now() })
  return { costs: await readOrderCosts(orderId), used }
}

async function setEarlier(orderId: string, input: SaveCosts, po: { inboundShipments: Shipment[] }, code: string, actor: string | null) {
  if (!['NO_RATE', 'NO_PRICE', 'FREE'].includes(input.earlier!)) throw new BuyingError('BAD_INPUT', 'Say which goods: without a rate, without a price, or free of charge.', 400)
  const why = input.earlier === 'NO_RATE' ? 'NO_RATE' as const : 'NO_PRICE' as const
  const goods = (await earlierGoods(orderId)).filter((g) => g.why === why)
  if (!goods.length) return
  // A typed rate is for every delivery that has none and brought such goods, not only the newest one.
  if (input.perEuro && code !== 'EUR') for (const s of po.inboundShipments) {
    if (s.exchangeRate == null && s.id !== po.inboundShipments[0].id && (s.currencyCode ?? code).toUpperCase() === code && goods.some((g) => g.shipmentId === s.id)) await setInboundCosts(s.id, { exchangeRate: Math.round((1 / input.perEuro) * 1_000_000) / 1_000_000 }, { actor, source: 'page' })
  }
  // Only a line without a price can be free: one that has a price by now keeps it.
  if (input.earlier === 'FREE') {
    const { count } = await prisma.purchaseOrderItem.updateMany({ where: { id: { in: goods.flatMap((g) => g.orderLineId ?? []) }, unitCostCents: { lte: 0 } }, data: { freeOfCharge: true } })
    if (!count) throw new BuyingError('HAS_PRICE', 'These lines have a price by now. Press "Set their cost".')
    await prisma.purchaseOrder.update({ where: { id: orderId }, data: { version: { increment: 1 } } })
    await prisma.auditLog.create({ data: { userId: actor, entityType: 'PurchaseOrder', entityId: orderId, action: 'free-of-charge', before: { freeOfCharge: false }, after: { freeOfCharge: true, skus: [...new Set(goods.map((g) => g.sku))] }, metadata: { source: 'earlier-goods' } } })
    return
  }
  const done = await settleLayerCosts({ shipmentIds: po.inboundShipments.map((s) => s.id), earlierOf: { orderId, why } }, { actor, source: 'earlier-goods' })
  if (!done.layers) throw new BuyingError(why, why === 'NO_RATE' ? 'Their cost is still not known: the rate of the day they came, or the price of a line, is missing. Type it first.' : 'Their cost is still not known: the line has no price. Type the cost of the line in Inbound first, or say that they were free of charge.')
}

/** Writes the real cost where Profit, Pricing and Replenishment read it. One history row for each product that changed. */
async function useCosts(orderId: string, actor: string | null) {
  const costs = await readOrderCosts(orderId)
  if (costs.noPrice.length) throw new BuyingError('NO_PRICE', `The real cost is not known: there is no price for ${costs.noPrice.slice(0, 5).join(', ')}. Type the price first.`)
  if (!costs.pieceCosts) throw new BuyingError(costs.rate.missing.length ? 'NO_RATE' : 'NO_WEIGHT', costs.rate.missing.length ? `The real cost is not known: there is no rate for ${costs.rate.missing.join(', ')}. Type the rate first.` : `The real cost is not known: these products have no weight: ${costs.noWeight.slice(0, 5).join(', ')}. Split by value instead.`)
  const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, select: { poNumber: true, supplierId: true, currencyCode: true, items: { select: { productId: true, unitCostCents: true } }, inboundShipments: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, select: { id: true } } } })
  const lines = costs.pieceCosts.filter((l): l is PieceCost & { productId: string } => !!l.productId && l.pieces > 0 && (l.free || l.goods > 0))
  const at = new Date()
  return prisma.$transaction(async (tx) => {
    const layers = await layersOf(tx, po.inboundShipments.map((s) => s.id))
    const before = new Map((await tx.product.findMany({ where: { id: { in: lines.map((l) => l.productId) } }, select: { id: true, costPrice: true } })).map((p) => [p.id, p.costPrice == null ? null : Number(p.costPrice)]))
    const changed: Array<{ productId: string; sku: string; fromCents: number | null; toCents: number }> = []
    for (const l of lines) {
      const cents = Math.round(l.total)
      const was = before.get(l.productId)
      const from = was == null ? null : Math.round(was * 100)
      // Free of charge: its pieces in stock cost their transport only, and the product keeps the cost it has: the next ones are paid.
      if (from !== cents && !l.free) {
        await tx.product.update({ where: { id: l.productId }, data: { costPrice: (cents / 100).toFixed(2) } })
        changed.push({ productId: l.productId, sku: l.sku, fromCents: from, toCents: cents })
      }
      if (po.supplierId && !l.free) {
        const offer = await tx.supplierProduct.findFirst({ where: { supplierId: po.supplierId, productId: l.productId }, select: { id: true, costCents: true } })
        const paid = po.items.find((i) => i.productId === l.productId)!.unitCostCents
        const landed = { lastLandedCostCents: cents, lastLandedCostUpdatedAt: at }
        // Their price stays theirs. Where none is kept yet, the price of this order is it: else the next order would take the
        // real cost, with transport in it, for the supplier's price.
        if (offer) await tx.supplierProduct.update({ where: { id: offer.id }, data: { ...landed, ...(offer.costCents == null ? { costCents: paid, currencyCode: po.currencyCode } : {}) } })
        else await tx.supplierProduct.create({ data: { supplierId: po.supplierId, productId: l.productId, costCents: paid, currencyCode: po.currencyCode, ...landed } })
      }
      // The open suggestion too: a new cost alone does not write it again (replenishment/landed-cost.ts reads it next time).
      if (!l.free) await tx.replenishmentRecommendation.updateMany({ where: { productId: l.productId, status: 'ACTIVE', preferredSupplierId: po.supplierId }, data: { landedCostPerUnitCents: cents } })
      const mine = layers.filter((x) => x.productId === l.productId)
      if (mine.length) {
        // The price too: without a rate at the door a layer was booked at the product's old cost, which has transport in it.
        for (const x of mine) await tx.stockCostLayer.update({ where: { id: x.id }, data: { notes: withSetLater(x.notes), unitCost: (l.goods / 100).toFixed(4), costUnsure: null, freightCents: Math.round(l.extras.shipping), dutyCents: Math.round(l.extras.duties), brokerCents: Math.round(l.extras.customs), insuranceCents: Math.round(l.extras.insurance) } })
        await recomputeWacInTx(tx, l.productId)
      }
    }
    if (changed.length) await tx.auditLog.createMany({ data: changed.map((c) => ({ userId: actor, entityType: 'Product', entityId: c.productId, action: 'cost', before: { costCents: c.fromCents }, after: { costCents: c.toCents }, metadata: { source: 'purchase-order', orderId, poNumber: po.poNumber, sku: c.sku } })) })
    await tx.purchaseOrder.update({ where: { id: orderId }, data: { costUsedAt: at } })
    return { products: lines.length, changed: changed.length, at }
  }, { maxWait: 10_000, timeout: 60_000 })
}

// ── the supplier's invoice ───────────────────────────────────────────────────────────────────────────────────────────
export interface SaveInvoice { number?: string | null; cents?: number | null; date?: string | null; dueAt?: string | null; note?: string | null; /** "The invoice is right", although it differs. */ right?: boolean }

export async function saveInvoice(orderId: string, input: SaveInvoice, actor: string | null) {
  if (input.cents != null && !(Number.isInteger(input.cents) && input.cents >= 0)) throw new BuyingError('BAD_INPUT', 'The amount of the invoice is not an amount.', 400)
  const text = (v: string | null | undefined, max: number) => (v === undefined ? undefined : v?.trim().slice(0, max) || null)
  const now = new Date()
  const moved = await prisma.purchaseOrder.updateMany({
    where: { id: orderId, deletedAt: null },
    data: {
      ...(input.number !== undefined ? { invoiceNumber: text(input.number, 80) } : {}), ...(input.date !== undefined ? { invoiceDate: dayIn(input.date, 'day of the invoice') } : {}), ...(input.dueAt !== undefined ? { invoiceDueAt: dayIn(input.dueAt, 'day to pay') } : {}), ...(input.note !== undefined ? { invoiceNote: text(input.note, 1000) } : {}),
      // Another amount needs another look.
      ...(input.cents !== undefined ? { invoiceCents: input.cents, invoiceSavedAt: input.cents == null ? null : now, invoiceCheckedAt: null, invoiceCheckedBy: null } : {}),
      ...(input.right !== undefined ? { invoiceCheckedAt: input.right ? now : null, invoiceCheckedBy: input.right ? actor : null } : {}), version: { increment: 1 },
    },
  })
  if (!moved.count) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
  publishPoEvent({ type: 'po.updated', poId: orderId, reason: 'invoice', ts: Date.now() })
  return { ok: true as const }
}
