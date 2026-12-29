/**
 * What a piece that comes in costs: the ONE rule for a cost layer of goods from a delivery (agreed with Stock, 25 December 2026;
 * written down in the contract of Buying). The receive, the QC release and the correction later all read it here.
 *
 *   price     the delivery line's own price, else the price of its order line
 *   currency  euro as it stands. Another currency: the rate on the delivery, else the stored rate of the day (or the last one
 *             before it), which is then written on the delivery with its day (`exchangeRateOf`). One delivery, one rate
 *   not sure  no rate, or a price of 0 that nobody marked "Free of charge": the goods come in all the same, at the product's
 *             own cost, and the layer says why it is an estimate (`costUnsure`). settleLayerCosts sets it right when the rate
 *             or the price comes, with a line in the history of the delivery. Pieces that were sold keep the cost they left with
 *   earlier   goods that came in without a rate or a price before layers could say so: they stand in the same list, and nothing
 *             changes them by itself. Only a person's press on the order sets their cost (settleLayerCosts with `earlier`)
 *
 * (Until 2026-12-25 only a rate that a person typed counted: goods of a dollar order came in at the product's old cost or at
 * 0.00, although the rate of the day was stored, and a price of 0 made goods that cost nothing.)
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { recomputeWacInTx } from '../cost-layers.service.js'
import { lockProductStock } from '../stock-lock.js'

type Tx = Prisma.TransactionClient
/** Why the cost of a layer is an estimate. NO_COST belongs to Stock (pieces that came back or were counted up). */
export type CostUnsure = 'NO_RATE' | 'NO_PRICE'

export const costEstimateNote = (currency: string) => `Cost estimated: no ${currency} rate to EUR, used the product cost price`
export const costCurrencyMixNote = (poCurrency: string, shipCurrency: string) => `Cost estimated: PO in ${poCurrency}, shipment in ${shipCurrency}, used the product cost price`
export const costPriceNote = 'Cost estimated: the order has no price for this line, used the product cost price'
/** Stands on a layer whose cost was set after its goods came in: it is sure now. */
export const SET_LATER = 'cost set later'
export const withSetLater = (notes: string | null) => (notes?.includes(SET_LATER) ? notes : [notes, SET_LATER].filter(Boolean).join(' · '))

const upper = (code: string | null | undefined) => (code ?? 'EUR').toUpperCase()
const above0 = (value: unknown): number | null => { const n = value == null ? NaN : Number(value); return Number.isFinite(n) && n > 0 ? n : null }

/** Euro for one unit of a currency, from the stored rates: a person's rate first, else the last one up to today; and its day. */
export async function storedToEuro(db: Pick<Tx, 'fxRate'>, code: string, now = new Date()): Promise<{ toEuro: number; perEuro: number; of: Date } | null> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const row = await db.fxRate.findFirst({ where: { fromCurrency: 'EUR', toCurrency: upper(code), asOf: { lte: day } }, orderBy: [{ asOf: 'desc' }, { source: 'desc' }], select: { rate: true, asOf: true } })
  const perEuro = above0(row?.rate)
  return row && perEuro ? { toEuro: 1 / perEuro, perEuro, of: row.asOf } : null
}

/**
 * Before goods of a delivery are booked: its rate stands on it. In its own small step BEFORE the lines are locked: two people who
 * count at once would else wait for each other for ever. A rate that is there already stays, whoever wrote it.
 */
export async function ensureDeliveryRate(shipmentId: string, now = new Date()): Promise<void> {
  const ship = await prisma.inboundShipment.findUnique({ where: { id: shipmentId }, select: { currencyCode: true, exchangeRate: true, type: true } })
  if (!ship || ship.type !== 'SUPPLIER' || upper(ship.currencyCode) === 'EUR' || above0(ship.exchangeRate)) return
  const stored = await storedToEuro(prisma, upper(ship.currencyCode), now)
  if (!stored) return
  const exchangeRate = Math.round(stored.toEuro * 1_000_000) / 1_000_000
  if (exchangeRate <= 0) return
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.inboundShipment.updateMany({ where: { id: shipmentId, OR: [{ exchangeRate: null }, { exchangeRate: { lte: 0 } }] }, data: { exchangeRate, exchangeRateOf: stored.of } })
    if (count) await tx.auditLog.create({ data: { entityType: 'InboundShipment', entityId: shipmentId, action: 'costs', before: { exchangeRate: null }, after: { exchangeRate }, metadata: { source: 'stored-rate', rateOf: stored.of.toISOString().slice(0, 10) } } })
  })
}

export interface LayerCost { unitCostCents?: number; estimated: boolean; unsure?: CostUnsure; note?: string }
interface CostLine { id: string; unitCostCents: number | null; purchaseOrderItemId: string | null }

/** The PO line's cost and the PO's currency (a PO has its own currencyCode). */
export async function poLineCost(tx: Tx, poItemId: string | null): Promise<{ cents: number; free: boolean; currency: string } | null> {
  if (!poItemId) return null
  const line = await tx.purchaseOrderItem.findUnique({ where: { id: poItemId }, select: { unitCostCents: true, freeOfCharge: true, purchaseOrder: { select: { currencyCode: true } } } })
  return line ? { cents: line.unitCostCents, free: line.freeOfCharge, currency: upper(line.purchaseOrder?.currencyCode) } : null
}

/** Euro cents for one piece of this delivery line, or why it is not sure (then the caller books the product's own cost and marks the layer). */
export async function lineLayerCostInTx(tx: Tx, shipment: { id: string }, line: CostLine): Promise<LayerCost> {
  const cost = await costOfLine(tx, shipment, line)
  if (cost.unsure) logger.warn('[inbound] cost not sure, cost layer at Product.costPrice', { shipmentId: shipment.id, itemId: line.id, unsure: cost.unsure })
  return cost
}
/** `on`: the day the goods came, for a rate that does not stand on the delivery. */
async function costOfLine(tx: Tx, shipment: { id: string }, line: CostLine, on = new Date()): Promise<LayerCost> {
  // Read again here, under the caller's lock: a rate written by another count at the same moment counts for this one too.
  const live = await tx.inboundShipment.findUniqueOrThrow({ where: { id: shipment.id }, select: { currencyCode: true, exchangeRate: true } })
  const own = upper(live.currencyCode)
  const po = await poLineCost(tx, line.purchaseOrderItemId)
  const doubt = (unsure: CostUnsure, note: string): LayerCost => ({ estimated: true, unsure, note })

  let cents = line.unitCostCents
  let currency = own
  if (po && !(cents != null && cents > 0)) {
    if (po.free) return { unitCostCents: 0, estimated: false }
    if (po.cents <= 0) return doubt('NO_PRICE', costPriceNote)
    cents = po.cents; currency = po.currency
  }
  // A line of no order: 0 is what a person typed in Inbound; no cost at all: the product's own, as ever.
  if (cents == null) return { estimated: false }
  if (currency === 'EUR') return { unitCostCents: cents, estimated: false }
  const rate = (currency === own ? above0(live.exchangeRate) : null) ?? (await storedToEuro(tx, currency, on))?.toEuro ?? null
  if (rate == null) return doubt('NO_RATE', currency === own ? costEstimateNote(currency) : costCurrencyMixNote(currency, own))
  return { unitCostCents: Math.round(cents * rate), estimated: false }
}

/** The delivery line each stock movement of a delivery belongs to: a receive, or a release after the check. */
async function linesOfMoves(moveIds: string[]) {
  const where = { stockMovementId: { in: moveIds } }
  const [receipts, released] = await Promise.all([
    prisma.inboundReceipt.findMany({ where, select: { stockMovementId: true, inboundShipmentItemId: true } }),
    prisma.inboundQcAction.findMany({ where, select: { stockMovementId: true, inboundShipmentItemId: true } }),
  ])
  return new Map([...receipts, ...released].map((r) => [r.stockMovementId!, r.inboundShipmentItemId]))
}

export interface EarlierGoods { why: CostUnsure; layerId: string; productId: string; sku: string; shipmentId: string; orderId: string; itemId: string; orderLineId: string | null; units: number; left: number; cents: number; cameAt: Date; /** A rate stands on the delivery by now. */ rated: boolean }
const LAYER = { id: true, productId: true, stockMovementId: true, unitsReceived: true, unitsRemaining: true, unitCost: true, receivedAt: true } as const
/**
 * Goods of orders that came in without a rate or a price before a layer could say so (until 25 December 2026).
 *   NO_RATE   they count at the cost the product had that day. Two traces tell them: the note the receive wrote on the stock
 *             movement, or a delivery in another currency that had no rate yet when they came (none to this day, or the history
 *             says when the first one was written)
 *   NO_PRICE  they count at 0.00, and nobody marked their order line "Free of charge"
 * Only goods whose cost still counts: a part is here, or it is the newest layer of the product (the price floor reads that one).
 * Only read here.
 */
export async function earlierGoods(orderId?: string): Promise<EarlierGoods[]> {
  const deliveries = await prisma.inboundShipment.findMany({ where: { type: 'SUPPLIER', purchaseOrderId: orderId ?? { not: null } }, select: { id: true, purchaseOrderId: true, currencyCode: true, exchangeRate: true, purchaseOrder: { select: { currencyCode: true } } } })
  if (!deliveries.length) return []
  const ship = new Map(deliveries.map((s) => [s.id, s]))
  // Only euro: no rate was ever needed.
  const foreign = deliveries.filter((s) => upper(s.currencyCode) !== 'EUR' || upper(s.purchaseOrder?.currencyCode) !== 'EUR').map((s) => s.id)
  const unmarked = { costUnsure: null, unitsReceived: { gt: 0 }, OR: [{ notes: null }, { notes: { not: { contains: SET_LATER } } }] }
  const cameIn = { referenceType: 'InboundShipment', change: { gt: 0 } }
  const MOVE = { id: true, referenceId: true, notes: true } as const
  const [abroad, zero] = await Promise.all([
    foreign.length ? prisma.stockMovement.findMany({ where: { ...cameIn, referenceId: { in: foreign } }, select: MOVE }) : [],
    prisma.stockCostLayer.findMany({ where: { ...unmarked, unitCost: 0, stockMovementId: { not: null } }, select: LAYER }),
  ])
  const free = zero.length ? await prisma.stockMovement.findMany({ where: { ...cameIn, id: { in: zero.map((l) => l.stockMovementId!) }, ...(orderId ? { referenceId: { in: [...ship.keys()] } } : {}) }, select: MOVE }) : []
  const moves = new Map([...abroad, ...free].filter((m) => ship.has(m.referenceId ?? '')).map((m) => [m.id, m]))
  if (!moves.size) return []
  const ofAbroad = abroad.length ? await prisma.stockCostLayer.findMany({ where: { ...unmarked, stockMovementId: { in: abroad.map((m) => m.id) } }, select: LAYER }) : []
  const layers = [...new Map([...ofAbroad, ...zero].filter((l) => moves.has(l.stockMovementId!)).map((l) => [l.id, l])).values()].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
  if (!layers.length) return []
  const rated = deliveries.filter((s) => above0(s.exchangeRate)).map((s) => s.id)
  const [lineOf, newest, firstRates] = await Promise.all([
    linesOfMoves(layers.map((l) => l.stockMovementId!)),
    prisma.stockCostLayer.groupBy({ by: ['productId'], where: { productId: { in: [...new Set(layers.map((l) => l.productId))] } }, _max: { receivedAt: true } }),
    rated.length ? prisma.auditLog.findMany({ where: { entityType: 'InboundShipment', entityId: { in: rated }, action: 'costs' }, orderBy: { createdAt: 'asc' }, select: { entityId: true, before: true, after: true, createdAt: true } }) : [],
  ])
  const ratedSince = new Map<string, Date>()
  for (const row of firstRates) {
    const [was, is] = [row.before, row.after].map((x) => (x as { exchangeRate?: unknown } | null)?.exchangeRate)
    if (!above0(was) && above0(is) && !ratedSince.has(row.entityId)) ratedSince.set(row.entityId, row.createdAt)
  }
  const last = new Map(newest.map((x) => [x.productId, x._max.receivedAt?.getTime()]))
  const line = new Map((await prisma.inboundShipmentItem.findMany({ where: { id: { in: [...new Set(lineOf.values())] } }, select: { id: true, sku: true, unitCostCents: true, purchaseOrderItem: { select: { id: true, unitCostCents: true, freeOfCharge: true } } } })).map((i) => [i.id, i]))
  return layers.flatMap((l) => {
    const move = moves.get(l.stockMovementId!)!
    const s = ship.get(move.referenceId!)!
    const item = line.get(lineOf.get(l.stockMovementId!) ?? '')
    if (!item || item.purchaseOrderItem?.freeOfCharge || !(l.unitsRemaining > 0 || last.get(l.productId) === l.receivedAt.getTime())) return []
    const own = upper(s.currencyCode)
    // A dollar delivery of a line whose price is in euro needs no rate: its cost is right.
    const inOwn = own !== 'EUR' && (item.unitCostCents != null || upper(s.purchaseOrder?.currencyCode) === own)
    const noRateYet = !above0(s.exchangeRate) || l.receivedAt < (ratedSince.get(s.id) ?? new Date(0))
    const withoutRate = !!move.notes?.includes('Cost estimated: ') || (inOwn && noRateYet)
    // On a line of no order 0 is what a person typed in Inbound. A price that came since does not make the 0.00 right.
    const atZero = Number(l.unitCost) === 0 && !!item.purchaseOrderItem
    const withoutPrice = !!item.purchaseOrderItem && !above0(item.unitCostCents) && !above0(item.purchaseOrderItem.unitCostCents)
    const why: CostUnsure | null = withoutPrice && (atZero || withoutRate) ? 'NO_PRICE' : withoutRate ? 'NO_RATE' : atZero ? 'NO_PRICE' : null
    if (!why) return []
    return [{ why, layerId: l.id, productId: l.productId, sku: item.sku, shipmentId: s.id, orderId: s.purchaseOrderId!, itemId: item.id, orderLineId: item.purchaseOrderItem?.id ?? null, units: l.unitsReceived, left: l.unitsRemaining, cents: Math.round(Number(l.unitCost) * 100), cameAt: l.receivedAt, rated: above0(s.exchangeRate) != null }]
  })
}
/** The same goods of one order, for its window, one part for each reason: what a piece counts at now, and what it would cost (null: the rate of the day it came, or the price, is still missing). */
export async function earlierCosts(orderId: string) {
  const all = await earlierGoods(orderId)
  if (!all.length) return []
  const lines = new Map((await prisma.inboundShipmentItem.findMany({ where: { id: { in: [...new Set(all.map((g) => g.itemId))] } }, select: { id: true, unitCostCents: true, purchaseOrderItemId: true } })).map((i) => [i.id, i]))
  return Promise.all((['NO_RATE', 'NO_PRICE'] as const).filter((why) => all.some((g) => g.why === why)).map(async (why) => {
    const goods = all.filter((g) => g.why === why)
    const next = await Promise.all(goods.map(async (g) => (await costOfLine(prisma, { id: g.shipmentId }, lines.get(g.itemId)!, g.cameAt)).unitCostCents ?? null))
    const pieces = goods.reduce((n, g) => n + g.units, 0)
    const mean = (cents: readonly number[]) => Math.round(cents.reduce((sum, c, i) => sum + c * goods[i].units, 0) / pieces)
    return { why, skus: [...new Set(goods.map((g) => g.sku))], pieces, left: goods.reduce((n, g) => n + g.left, 0), cameAt: goods[0].cameAt, rated: goods.every((g) => g.rated), nowCents: mean(goods.map((g) => g.cents)), newCents: next.every((c): c is number => c != null) ? mean(next) : null }
  }))
}

/** Orders with pieces in Nexus whose cost is not sure (no rate or no price when they came in): how many pieces, and how many of them came in earlier, before a layer could say so. */
export async function ordersWithUnsureCost(): Promise<Map<string, { pieces: number; earlier: number }>> {
  const layers = await prisma.stockCostLayer.findMany({ where: { costUnsure: { in: ['NO_RATE', 'NO_PRICE'] }, unitsReceived: { gt: 0 }, stockMovementId: { not: null } }, select: { stockMovementId: true, unitsReceived: true } })
  const out = new Map<string, { pieces: number; earlier: number }>()
  const add = (order: string, pieces: number, earlier: number) => { const x = out.get(order); out.set(order, { pieces: (x?.pieces ?? 0) + pieces, earlier: (x?.earlier ?? 0) + earlier }) }
  for (const g of await earlierGoods()) add(g.orderId, g.units, g.units)
  if (!layers.length) return out
  const moves = await prisma.stockMovement.findMany({ where: { id: { in: layers.map((l) => l.stockMovementId!) }, referenceType: 'InboundShipment' }, select: { id: true, referenceId: true } })
  const orderOf = new Map((await prisma.inboundShipment.findMany({ where: { id: { in: [...new Set(moves.flatMap((m) => (m.referenceId ? [m.referenceId] : [])))] } }, select: { id: true, purchaseOrderId: true } })).map((s) => [s.id, s.purchaseOrderId]))
  const shipmentOf = new Map(moves.map((m) => [m.id, m.referenceId]))
  for (const l of layers) { const order = orderOf.get(shipmentOf.get(l.stockMovementId!) ?? ''); if (order) add(order, l.unitsReceived, 0) }
  return out
}

export interface Settled { layers: number; pieces: number; open: number }
/**
 * Sets the layers right whose cost was not sure: a rate came (typed on the delivery, or stored for the day), or a price. Only
 * layers that say NO_RATE or NO_PRICE; one that says NO_COST belongs to Stock. A receipt that was undone whole leaves a layer of
 * 0 pieces: nothing to set right. Safe to call again and again.
 * `earlierOf`: an order whose earlier goods (of one reason) get their cost too. Only a person's press says it: no job, no save of something else.
 */
export async function settleLayerCosts(filter: { shipmentIds?: readonly string[]; earlierOf?: { orderId: string; why: CostUnsure } } = {}, by: { actor?: string | null; source?: string } = {}): Promise<Settled> {
  const done: Settled = { layers: 0, pieces: 0, open: 0 }
  const theirs = filter.shipmentIds ? (await prisma.stockMovement.findMany({ where: { referenceType: 'InboundShipment', referenceId: { in: [...filter.shipmentIds] } }, select: { id: true } })).map((m) => m.id) : null
  const marked = await prisma.stockCostLayer.findMany({ where: { costUnsure: { in: ['NO_RATE', 'NO_PRICE'] }, unitsReceived: { gt: 0 }, stockMovementId: theirs ? { in: theirs } : { not: null } }, orderBy: { receivedAt: 'asc' }, take: 2000, select: { id: true, productId: true, stockMovementId: true } })
  const earlier = filter.earlierOf ? (await earlierGoods(filter.earlierOf.orderId)).filter((g) => g.why === filter.earlierOf!.why) : []
  if (!marked.length && !earlier.length) return done
  // The rate of the day they came, before a later one is written on the delivery.
  for (const g of earlier) await ensureDeliveryRate(g.shipmentId, g.cameAt)
  const moves = new Map((await prisma.stockMovement.findMany({ where: { id: { in: marked.map((l) => l.stockMovementId!) }, referenceType: 'InboundShipment' }, select: { id: true, referenceId: true } })).map((m) => [m.id, m.referenceId]))
  const lineOf = await linesOfMoves([...moves.keys()])
  for (const shipmentId of new Set(moves.values())) if (shipmentId) await ensureDeliveryRate(shipmentId)
  const waiting = [
    ...earlier.map((g) => ({ id: g.layerId, productId: g.productId, shipmentId: g.shipmentId as string | null | undefined, itemId: g.itemId as string | undefined, cameAt: g.cameAt as Date | null })),
    ...marked.map((l) => ({ id: l.id, productId: l.productId, shipmentId: moves.get(l.stockMovementId!), itemId: lineOf.get(l.stockMovementId!), cameAt: null })),
  ]
  for (const w of waiting) {
    const { shipmentId, itemId, cameAt } = w
    if (!shipmentId || !itemId) continue
    const set = await prisma.$transaction(async (tx) => {
      await lockProductStock(tx, [w.productId])
      const layer = await tx.stockCostLayer.findUnique({ where: { id: w.id } })
      const line = await tx.inboundShipmentItem.findUnique({ where: { id: itemId }, select: { id: true, sku: true, unitCostCents: true, purchaseOrderItemId: true } })
      if (!layer || !line || (cameAt ? layer.costUnsure || layer.notes?.includes(SET_LATER) : !layer.costUnsure)) return null
      const cost = await costOfLine(tx, { id: shipmentId }, line, cameAt ?? undefined)
      if (cost.unitCostCents === undefined) return null
      const from = Math.round(Number(layer.unitCost) * 100)
      await tx.stockCostLayer.update({ where: { id: layer.id }, data: { unitCost: (cost.unitCostCents / 100).toFixed(4), costUnsure: null, notes: withSetLater(layer.notes) } })
      await recomputeWacInTx(tx, layer.productId)
      await tx.auditLog.create({ data: { userId: by.actor ?? null, entityType: 'InboundShipment', entityId: shipmentId, action: 'cost-set', before: { sku: line.sku, unitCostCents: from }, after: { sku: line.sku, unitCostCents: cost.unitCostCents, units: layer.unitsReceived, unitsLeft: layer.unitsRemaining }, metadata: { source: by.source ?? 'rate-or-price-came', why: layer.costUnsure ?? `EARLIER_${filter.earlierOf?.why}`, layerId: layer.id } } })
      return layer.unitsReceived
    }, { maxWait: 10_000, timeout: 20_000 })
    if (set == null) done.open++; else { done.layers++; done.pieces += set }
  }
  return done
}
/** After a rate or a price was saved: never fails the press that saved it. */
export async function settleQuietly(filter: { shipmentIds?: readonly string[] }, by: { actor?: string | null; source?: string } = {}): Promise<void> {
  try { await settleLayerCosts(filter, by) } catch (error) { logger.error('cost layers: setting them right failed, the list "cost not sure" keeps them', { error: error instanceof Error ? error.message : String(error) }) }
}
