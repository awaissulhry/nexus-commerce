/**
 * Quality check › "Claim to supplier" for many pieces (POST /api/fulfillment/inbound/qc-claim).
 *
 * One press makes ONE claim for each delivery (a delivery has one supplier): a Quality problem with all the chosen pieces of it, a row
 * for each line (InboundClaimLine). It shows in Problems like any other; a later scrap of these pieces claims nothing again
 * (inbound-claims.ts). Nothing is sent to the supplier: a person writes to them from the problem.
 *
 * Each delivery is its own transaction. The lines are locked in one order; the count the screen saw must still stand and the pieces must
 * be free, else nothing is written for that delivery and the answer says why. The key of the press makes a second press find the first claim.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { healQcCounts, NotFoundError } from '../inbound.service.js'
import { publishInboundEvent } from '../inbound-events.service.js'
import { freeIn, lineStandings, lyingOf, saveStandings, type Place, type Standing } from './inbound-claims.js'

export const CLAIM_MAX_LINES = 200
export interface ClaimAsk { shipmentId: string; itemId: string; from: 'HELD' | 'FAILED'; quantity: number; expectedQuantity: number }
export interface ClaimMade { shipmentId: string; discrepancyId: string; supplier: string; shipment: string; lines: number; units: number; costImpactCents: number | null; currencyCode: string; unpriced: number; repeated: boolean }
export type ClaimRefusalCode = 'NOT_FOUND' | 'IN_BIN' | 'CANCELLED' | 'NO_SUPPLIER' | 'COUNT_MOVED' | 'ALREADY_CLAIMED'
export interface ClaimRefused { shipmentId: string; code: ClaimRefusalCode; error: string; items: string[] }
/** What the door refuses before anything is read (400). */
export class ClaimInputError extends Error {}

class Refused extends Error { constructor(readonly code: ClaimRefusalCode, message: string, readonly items: string[] = []) { super(message) } }
const WORD = { HELD: 'on hold', FAILED: 'failed' } as const
const PLACE = { HELD: 'held', FAILED: 'failed' } as const satisfies Record<string, Place>

export function claimAsksOf(raw: unknown): ClaimAsk[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > CLAIM_MAX_LINES) throw new ClaimInputError(`Choose 1 to ${CLAIM_MAX_LINES} lines.`)
  const seen = new Set<string>()
  return raw.map((x) => {
    const r = (x ?? {}) as Record<string, unknown>
    const whole = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v > 0
    if (typeof r.shipmentId !== 'string' || !r.shipmentId || typeof r.itemId !== 'string' || !r.itemId || (r.from !== 'HELD' && r.from !== 'FAILED') || !whole(r.quantity) || !whole(r.expectedQuantity)) {
      throw new ClaimInputError('Every line needs shipmentId, itemId, from (HELD or FAILED), quantity and expectedQuantity.')
    }
    if (seen.has(r.itemId)) throw new ClaimInputError('A line stands there twice.')
    seen.add(r.itemId)
    return { shipmentId: r.shipmentId, itemId: r.itemId, from: r.from, quantity: r.quantity as number, expectedQuantity: r.expectedQuantity as number }
  })
}

export async function claimMany(args: { lines: readonly ClaimAsk[]; reason: string; key: string; actor: string | null }): Promise<{ claims: ClaimMade[]; refused: ClaimRefused[] }> {
  const byShipment = new Map<string, ClaimAsk[]>()
  for (const l of args.lines) byShipment.set(l.shipmentId, [...(byShipment.get(l.shipmentId) ?? []), l])
  const claims: ClaimMade[] = [], refused: ClaimRefused[] = []
  for (const [shipmentId, asks] of byShipment) {
    try {
      const made = await prisma.$transaction((tx) => claimDelivery(tx, shipmentId, [...asks].sort((a, b) => a.itemId.localeCompare(b.itemId)), args))
      claims.push(made)
      if (!made.repeated) publishInboundEvent({ type: 'inbound.discrepancy', shipmentId, ts: Date.now() })
    } catch (error) {
      if (error instanceof Refused) refused.push({ shipmentId, code: error.code, error: error.message, items: error.items })
      else if (error instanceof NotFoundError) refused.push({ shipmentId, code: 'NOT_FOUND', error: 'This delivery is not there any more.', items: [] })
      else throw error
    }
  }
  return { claims, refused }
}

async function claimDelivery(tx: Prisma.TransactionClient, shipmentId: string, asks: readonly ClaimAsk[], args: { reason: string; key: string; actor: string | null }): Promise<ClaimMade> {
  // A cancel or a delete of the delivery waits for this; the lines are locked one after the other, always in the same order.
  await tx.$queryRaw`SELECT id FROM "InboundShipment" WHERE id = ${shipmentId} FOR SHARE`
  for (const a of asks) await tx.$queryRaw`SELECT id FROM "InboundShipmentItem" WHERE id = ${a.itemId} FOR UPDATE`
  const ship = await tx.inboundShipment.findUnique({
    where: { id: shipmentId },
    select: { reference: true, status: true, deletedAt: true, currencyCode: true, supplier: { select: { name: true } }, purchaseOrder: { select: { poNumber: true, supplier: { select: { name: true } } } } },
  })
  if (!ship) throw new Refused('NOT_FOUND', 'This delivery is not there any more.')
  const name = ship.reference?.trim() || (ship.purchaseOrder ? `Expected from ${ship.purchaseOrder.poNumber}` : `Shipment ${shipmentId.slice(-6)}`)
  const supplier = (ship.purchaseOrder ? ship.purchaseOrder.supplier : ship.supplier)?.name ?? null

  const key = `${args.key}:${shipmentId}`
  const before = await tx.inboundDiscrepancy.findFirst({ where: { idempotencyKey: key }, select: { id: true, quantityImpact: true, costImpactCents: true, claimLines: { select: { costImpactCents: true } } } })
  if (before) {
    return { shipmentId, discrepancyId: before.id, supplier: supplier ?? '', shipment: name, lines: before.claimLines.length, units: before.quantityImpact ?? 0, costImpactCents: before.costImpactCents, currencyCode: ship.currencyCode, unpriced: before.claimLines.filter((l) => l.costImpactCents === null).length, repeated: true }
  }
  if (ship.deletedAt) throw new Refused('IN_BIN', `${name} is in the trash. Restore it first.`)
  if (ship.status === 'CANCELLED') throw new Refused('CANCELLED', `${name} is cancelled.`)
  if (!supplier) throw new Refused('NO_SUPPLIER', `${name} has no supplier, so there is nobody to claim from.`)

  const lines = await tx.inboundShipmentItem.findMany({
    where: { id: { in: asks.map((a) => a.itemId) }, inboundShipmentId: shipmentId },
    select: { id: true, sku: true, unitCostCents: true, photoUrls: true, quantityReceived: true, quantityPassed: true, quantityHeld: true, quantityFailed: true, quantityScrapped: true, qcStatus: true },
  })
  const moved: string[] = [], taken: string[] = [], gone: string[] = []
  const rows: Array<{ itemId: string; standings: Standing[]; units: number; place: 'held' | 'failed'; cost: number | null; photos: string[] }> = []
  for (const a of asks) {
    const line = lines.find((l) => l.id === a.itemId)
    if (!line) { gone.push(a.itemId); continue }
    const lying = lyingOf(healQcCounts(line)), place = PLACE[a.from]
    if (lying[place] !== a.expectedQuantity) { moved.push(`${line.sku} (${lying[place]} ${WORD[a.from]} now)`); continue }
    const standings = await lineStandings(tx, a.itemId, lying), free = freeIn(lying, standings, place)
    if (a.quantity > free) { taken.push(free === 0 ? line.sku : `${line.sku} (${free} of ${lying[place]} are free)`); continue }
    rows.push({ itemId: a.itemId, standings, units: a.quantity, place, cost: line.unitCostCents === null ? null : line.unitCostCents * a.quantity, photos: line.photoUrls })
  }
  if (gone.length) throw new Refused('NOT_FOUND', `${name}: a line is not there any more. Nothing was claimed.`, gone)
  if (moved.length) throw new Refused('COUNT_MOVED', `${name}: the count changed meanwhile: ${moved.join(', ')}. Nothing was claimed.`, moved)
  if (taken.length) throw new Refused('ALREADY_CLAIMED', `${name}: these pieces stand in a claim already: ${taken.join(', ')}. Nothing was claimed again.`, taken)

  for (const r of rows) await saveStandings(tx, r.itemId, r.standings)
  const units = rows.reduce((n, r) => n + r.units, 0), priced = rows.filter((r) => r.cost !== null)
  const costImpactCents = priced.length ? priced.reduce((n, r) => n + r.cost!, 0) : null
  const made = await tx.inboundDiscrepancy.create({
    data: {
      inboundShipmentId: shipmentId, inboundShipmentItemId: rows.length === 1 ? rows[0].itemId : null, reasonCode: 'QUALITY_ISSUE', quantityImpact: units, costImpactCents,
      description: args.reason, photoUrls: [...new Set(rows.flatMap((r) => r.photos))], reportedBy: args.actor, idempotencyKey: key,
      claimLines: { create: rows.map((r) => ({ inboundShipmentItemId: r.itemId, quantity: r.units, [r.place]: r.units, costImpactCents: r.cost })) },
    },
    select: { id: true },
  })
  return { shipmentId, discrepancyId: made.id, supplier, shipment: name, lines: rows.length, units, costImpactCents, currencyCode: ship.currencyCode, unpriced: rows.length - priced.length, repeated: false }
}
