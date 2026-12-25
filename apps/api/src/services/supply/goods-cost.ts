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
  // Read again here, under the caller's lock: a rate written by another count at the same moment counts for this one too.
  const live = await tx.inboundShipment.findUniqueOrThrow({ where: { id: shipment.id }, select: { currencyCode: true, exchangeRate: true } })
  const own = upper(live.currencyCode)
  const po = await poLineCost(tx, line.purchaseOrderItemId)
  const doubt = (unsure: CostUnsure, note: string): LayerCost => { logger.warn('[inbound] cost not sure, cost layer at Product.costPrice', { shipmentId: shipment.id, itemId: line.id, unsure }); return { estimated: true, unsure, note } }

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
  const rate = (currency === own ? above0(live.exchangeRate) : null) ?? (await storedToEuro(tx, currency))?.toEuro ?? null
  if (rate == null) return doubt('NO_RATE', currency === own ? costEstimateNote(currency) : costCurrencyMixNote(currency, own))
  return { unitCostCents: Math.round(cents * rate), estimated: false }
}

/** Orders with pieces in Nexus whose cost is not sure (no rate or no price when they came in), and how many pieces. */
export async function ordersWithUnsureCost(): Promise<Map<string, number>> {
  const layers = await prisma.stockCostLayer.findMany({ where: { costUnsure: { in: ['NO_RATE', 'NO_PRICE'] }, unitsReceived: { gt: 0 }, stockMovementId: { not: null } }, select: { stockMovementId: true, unitsReceived: true } })
  const out = new Map<string, number>()
  if (!layers.length) return out
  const moves = await prisma.stockMovement.findMany({ where: { id: { in: layers.map((l) => l.stockMovementId!) }, referenceType: 'InboundShipment' }, select: { id: true, referenceId: true } })
  const orderOf = new Map((await prisma.inboundShipment.findMany({ where: { id: { in: [...new Set(moves.flatMap((m) => (m.referenceId ? [m.referenceId] : [])))] } }, select: { id: true, purchaseOrderId: true } })).map((s) => [s.id, s.purchaseOrderId]))
  const shipmentOf = new Map(moves.map((m) => [m.id, m.referenceId]))
  for (const l of layers) { const order = orderOf.get(shipmentOf.get(l.stockMovementId!) ?? ''); if (order) out.set(order, (out.get(order) ?? 0) + l.unitsReceived) }
  return out
}

export interface Settled { layers: number; pieces: number; open: number }
/**
 * Sets the layers right whose cost was not sure: a rate came (typed on the delivery, or stored for the day), or a price. Only
 * layers that say NO_RATE or NO_PRICE; one that says NO_COST belongs to Stock. A receipt that was undone whole leaves a layer of
 * 0 pieces: nothing to set right. Safe to call again and again.
 */
export async function settleLayerCosts(filter: { shipmentIds?: readonly string[] } = {}, by: { actor?: string | null; source?: string } = {}): Promise<Settled> {
  const done: Settled = { layers: 0, pieces: 0, open: 0 }
  const theirs = filter.shipmentIds ? (await prisma.stockMovement.findMany({ where: { referenceType: 'InboundShipment', referenceId: { in: [...filter.shipmentIds] } }, select: { id: true } })).map((m) => m.id) : null
  const waiting = await prisma.stockCostLayer.findMany({ where: { costUnsure: { in: ['NO_RATE', 'NO_PRICE'] }, unitsReceived: { gt: 0 }, stockMovementId: theirs ? { in: theirs } : { not: null } }, orderBy: { receivedAt: 'asc' }, take: 2000, select: { id: true, productId: true, stockMovementId: true } })
  if (!waiting.length) return done
  const moves = new Map((await prisma.stockMovement.findMany({ where: { id: { in: waiting.map((l) => l.stockMovementId!) }, referenceType: 'InboundShipment' }, select: { id: true, referenceId: true } })).map((m) => [m.id, m.referenceId]))
  const receipts = await prisma.inboundReceipt.findMany({ where: { stockMovementId: { in: [...moves.keys()] } }, select: { stockMovementId: true, inboundShipmentItemId: true } })
  const released = await prisma.inboundQcAction.findMany({ where: { stockMovementId: { in: [...moves.keys()] } }, select: { stockMovementId: true, inboundShipmentItemId: true } })
  const lineOf = new Map([...receipts, ...released].map((r) => [r.stockMovementId!, r.inboundShipmentItemId]))
  for (const shipmentId of new Set(moves.values())) if (shipmentId) await ensureDeliveryRate(shipmentId)
  for (const w of waiting) {
    const shipmentId = moves.get(w.stockMovementId!)
    const itemId = lineOf.get(w.stockMovementId!)
    if (!shipmentId || !itemId) continue
    const set = await prisma.$transaction(async (tx) => {
      await lockProductStock(tx, [w.productId])
      const layer = await tx.stockCostLayer.findUnique({ where: { id: w.id } })
      const line = await tx.inboundShipmentItem.findUnique({ where: { id: itemId }, select: { id: true, sku: true, unitCostCents: true, purchaseOrderItemId: true } })
      if (!layer?.costUnsure || !line) return null
      const cost = await lineLayerCostInTx(tx, { id: shipmentId }, line)
      if (cost.unitCostCents === undefined) return null
      const from = Math.round(Number(layer.unitCost) * 100)
      await tx.stockCostLayer.update({ where: { id: layer.id }, data: { unitCost: (cost.unitCostCents / 100).toFixed(4), costUnsure: null, notes: `${layer.notes ? `${layer.notes} · ` : ''}cost set later` } })
      await recomputeWacInTx(tx, layer.productId)
      await tx.auditLog.create({ data: { userId: by.actor ?? null, entityType: 'InboundShipment', entityId: shipmentId, action: 'cost-set', before: { sku: line.sku, unitCostCents: from }, after: { sku: line.sku, unitCostCents: cost.unitCostCents, units: layer.unitsReceived, unitsLeft: layer.unitsRemaining }, metadata: { source: by.source ?? 'rate-or-price-came', why: layer.costUnsure, layerId: layer.id } } })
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
