/**
 * Edit ship-to address (PR B) — PUT / DELETE /api/orders/:id/ship-to.
 *
 * The operator's address lives in `Order.shippingAddressOverride`, a Nexus-only column no channel sync writes, so it
 * survives every re-sync; the channel's own address stays untouched in `shippingAddress` (invoices and FatturaPA keep
 * it). Nothing is written to the channel. Every shipping reader takes the effective address from `shipToOf`.
 *
 * Refused (409) when:
 *   - the order is an Amazon order: Amazon orders ship to the address on the Amazon order (Owner, 2026-12-10);
 *   - Amazon ships it (FBA / MCF), or the order is closed;
 *   - any live shipment has a label (labelUrl / sendcloudParcelId / carrierShipmentId, or a status past the label)
 *     or a label purchase in flight (labelAttemptId): "Void the label first".
 * Race with print-label: inside one transaction the order row and its shipments are locked (FOR UPDATE), then the
 * live shipments' `version` is bumped. print-label claims its shipment against the version it read with the address
 * (label-attempt.ts), so a purchase that read the old address is refused; a claim that won first makes this edit
 * refuse (labelAttemptId set).
 * The window writes the whole address, so it says which one it was opened with (`seen`, the same fields). When the order ships to
 * another one by now (a colleague corrected it, the buyer gave the shop a new one), nothing is saved: 409 ADDRESS_CHANGED. Until
 * 27 December 2026 a window that stood open put the old street back without a word.
 * A save that changes nothing writes nothing: until that day it kept the address of the channel as our own copy, and a later correction
 * of the buyer reached no label.
 * History: one AuditLog row (entityType 'Order', 'ship-to-edit' | 'ship-to-revert') that never holds the street —
 * only which fields changed and the country before and after.
 * When the country changes, the shipping rules (carrier, service, hold) and, before picking, the warehouse routing
 * run again for the unlabelled shipments; the service picked for the old country is cleared.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { publishEvent } from '../../lib/events/publish.js'
import { logger } from '../../utils/logger.js'
import { validateAddress, type ValidationIssue } from '../address-validation/index.js'
import { amazonFulfilledRefusal } from '../fulfillment/amazon-fulfilled-order.js'
import { lockOrderAndParcels } from '../fulfillment/order-lock.js'
import { UNLABELLED_STATUSES } from '../fulfillment/shipment-state.js'
import { extrasOfRule } from '../fulfillment/label-extras.js'
import { hasShipToOverride, shipToAddressInput, shipToOf, type ShipTo, type ShipToOverride } from './ship-to.js'

export const SHIP_TO_AUDIT_ACTIONS = ['ship-to-edit', 'ship-to-revert'] as const

export const AMAZON_ADDRESS_REFUSAL = 'Amazon orders ship to the address on the Amazon order. The buyer changes it on Amazon.'
export const ADDRESS_CHANGED_REFUSAL = 'Somebody changed this address after you opened it. Nothing was saved. Close this window, open it again and look.'
export const LABEL_EXISTS_REFUSAL = 'Void the label first: this order has a label, or a label is being bought right now.'

const CLOSED_ORDER_STATUSES = ['CANCELLED', 'SHIPPED', 'DELIVERED', 'REFUNDED', 'RETURNED']
const FIELDS = ['name', 'company', 'addressLine1', 'addressLine2', 'city', 'stateOrProvince', 'postalCode', 'countryCode', 'phone'] as const
const MAX_LEN = 200

export type ShipToEditCode =
  | 'ORDER_NOT_FOUND' | 'AMAZON_ORDER' | 'AMAZON_FULFILLED' | 'ORDER_CLOSED' | 'LABEL_EXISTS' | 'ADDRESS_INVALID' | 'ADDRESS_CHANGED' | 'NO_OVERRIDE'

export interface ShipToEditAnswer {
  status: number
  body: {
    error?: string
    code?: ShipToEditCode
    issues?: ValidationIssue[]
    shipTo?: ShipTo
    warnings?: ValidationIssue[]
    rerouted?: boolean
  }
  /** What this call wrote, or (`look`) would write: which parts, never their values. Absent when nothing changes. Not part of the route's answer. */
  wrote?: { changed: ShipToPart[]; /** The history row of this change; null for a look. */ mark: string | null }
}

export interface ShipToEditOptions {
  /** Every check, and nothing is written: what a save would do now. */
  look?: boolean
  /** Back to the channel's address: the address it was asked for. Somebody changed it since: refused, as `seen` of a new one. */
  seen?: unknown
}

type Db = any

const clean = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().slice(0, MAX_LEN)
  return trimmed ? trimmed : null
}

/** The operator's input, trimmed and capped; empty optional fields left out. */
export function normaliseShipToInput(body: unknown): ShipToOverride {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const out: Record<string, string> = {}
  for (const key of FIELDS) {
    const value = clean(b[key])
    if (value) out[key] = key === 'countryCode' ? value.toUpperCase() : value
  }
  return out as unknown as ShipToOverride
}

const PARTS = ['name', 'company', 'line1', 'line2', 'city', 'state', 'postalCode', 'countryCode', 'phone'] as const
export type ShipToPart = (typeof PARTS)[number]
/** Which ShipTo fields differ (names only — the values stay out of the audit row). */
function changedFields(before: ShipTo, after: ShipTo): ShipToPart[] {
  return PARTS.filter((k) => (before[k] ?? null) !== (after[k] ?? null))
}

/** An address as the window sends it (and as `seen` names the one that was looked at). */
export const shipToForm = (to: ShipTo): Partial<ShipToOverride> => ({
  ...(to.name ? { name: to.name } : {}), company: to.company, ...(to.line1 ? { addressLine1: to.line1 } : {}), addressLine2: to.line2, ...(to.city ? { city: to.city } : {}), stateOrProvince: to.state,
  ...(to.postalCode ? { postalCode: to.postalCode } : {}), ...(to.countryCode ? { countryCode: to.countryCode } : {}), phone: to.phone,
})

/** The history row of the last change of this order's address made in Nexus; null = never. It says who changed it last without the address. */
export async function lastShipToMark(orderId: string): Promise<string | null> {
  const row = await prisma.auditLog.findFirst({ where: { entityType: 'Order', entityId: orderId, action: { in: [...SHIP_TO_AUDIT_ACTIONS] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } })
  return row?.id ?? null
}

/** The order ships to this address now. Both sides are read the way the form is stored: trimmed and capped. */
function isThis(now: ShipTo, form: ShipToOverride): boolean {
  const capped = Object.fromEntries(Object.entries(now).map(([k, v]) => [k, typeof v === 'string' ? clean(v) : v])) as unknown as ShipTo
  return changedFields(capped, shipToOf({ shippingAddressOverride: form })).length === 0
}

/** True when a shipment has a label or a purchase running: the address can no longer change under it. */
export function shipmentBlocksAddressEdit(s: {
  status: string; labelUrl?: string | null; sendcloudParcelId?: string | null; labelAttemptId?: string | null; carrierShipmentId?: string | null
}): boolean {
  if (s.labelUrl || s.sendcloudParcelId || s.labelAttemptId || s.carrierShipmentId) return true
  return !(UNLABELLED_STATUSES as readonly string[]).includes(s.status)
}

const refusal = (status: number, code: ShipToEditCode, error: string): ShipToEditAnswer => ({ status, body: { error, code } })

/**
 * PUT (override = the new address) or DELETE (override = null: back to the channel's address). One transaction:
 * locks, refusals, write, version bump, audit row, `order.updated` event. The country re-run follows the commit.
 */
export async function setShipToOverride(orderId: string, input: unknown | null, userId: string | null, options: ShipToEditOptions = {}): Promise<ShipToEditAnswer> {
  const revert = input === null
  const override = revert ? null : normaliseShipToInput(input)
  const opened = revert ? options.seen : (input as { seen?: unknown } | null)?.seen
  const seen = opened && typeof opened === 'object' ? normaliseShipToInput(opened) : null

  let warnings: ValidationIssue[] = []
  if (override) {
    const validation = validateAddress(shipToAddressInput(shipToOf({ shippingAddressOverride: override })))
    const errors = validation.issues.filter((i) => i.severity === 'error')
    if (errors.length > 0) return { status: 400, body: { error: 'Address check failed', code: 'ADDRESS_INVALID', issues: validation.issues } }
    warnings = validation.issues.filter((i) => i.severity === 'warning')
  }

  const result = await prisma.$transaction(async (tx: Db) => {
    // A look writes nothing, so it stops nobody.
    if (!options.look) await lockOrderAndParcels(tx, orderId)

    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: {
        id: true, channel: true, marketplace: true, status: true, fulfillmentMethod: true, customerName: true,
        shippingAddress: true, shippingAddressOverride: true,
      },
    })
    if (!order) return { answer: refusal(404, 'ORDER_NOT_FOUND', 'Order not found') }
    if (!revert && order.channel === 'AMAZON') return { answer: refusal(409, 'AMAZON_ORDER', AMAZON_ADDRESS_REFUSAL) }
    if (revert && !hasShipToOverride(order)) {
      return { answer: { status: 200, body: { shipTo: shipToOf(order), warnings: [], rerouted: false } } }
    }
    const amazonShips = await amazonFulfilledRefusal(tx, order)
    if (amazonShips) return { answer: refusal(409, 'AMAZON_FULFILLED', amazonShips.error) }
    if (CLOSED_ORDER_STATUSES.includes(order.status)) {
      return { answer: refusal(409, 'ORDER_CLOSED', `This order is ${order.status}: its ship-to address can no longer change.`) }
    }

    const shipments = await tx.shipment.findMany({
      where: { orderId, deletedAt: null, status: { not: 'CANCELLED' } },
      select: { id: true, status: true, labelUrl: true, sendcloudParcelId: true, labelAttemptId: true, carrierShipmentId: true },
    })
    if (shipments.some(shipmentBlocksAddressEdit)) return { answer: refusal(409, 'LABEL_EXISTS', LABEL_EXISTS_REFUSAL) }

    const before = shipToOf(order)
    // The second press after a lost answer finds its own address: that is no change of somebody else.
    if (seen && !isThis(before, seen) && !(override && isThis(before, override))) return { answer: refusal(409, 'ADDRESS_CHANGED', ADDRESS_CHANGED_REFUSAL) }
    if (override && isThis(before, override)) return { answer: { status: 200, body: { shipTo: before, warnings, rerouted: false } } }
    const nextOrder = { ...order, shippingAddressOverride: override }
    const after = shipToOf(nextOrder)
    const changed = changedFields(before, after)
    if (options.look) return { answer: { status: 200, body: { shipTo: after, warnings }, wrote: { changed, mark: null } } as ShipToEditAnswer }

    await tx.order.update({ where: { id: orderId }, data: { shippingAddressOverride: override ? (override as unknown as Prisma.InputJsonValue) : Prisma.DbNull } })
    if (shipments.length > 0) {
      await tx.shipment.updateMany({ where: { id: { in: shipments.map((s) => s.id) } }, data: { version: { increment: 1 } } })
    }
    const history = await tx.auditLog.create({
      data: {
        entityType: 'Order',
        entityId: orderId,
        action: revert ? 'ship-to-revert' : 'ship-to-edit',
        userId,
        // Never the street, postal code, phone or name: only which fields changed and the country.
        metadata: { changedFields: changed, countryBefore: before.countryCode, countryAfter: after.countryCode } as never,
      },
    })
    await publishEvent(tx, 'order.updated', { orderId, channel: order.channel, status: order.status, marketplace: order.marketplace ?? null })
    return {
      answer: { status: 200, body: { shipTo: after, warnings }, wrote: { changed, mark: history?.id ?? null } } as ShipToEditAnswer,
      countryChanged: before.countryCode !== after.countryCode,
      shipmentIds: shipments.map((s) => s.id),
    }
  })

  const answer = result.answer
  if (answer.status === 200 && 'countryChanged' in result) {
    answer.body.rerouted = result.countryChanged && result.shipmentIds.length > 0
    if (answer.body.rerouted) await rerunRulesAndRouting(orderId)
  }
  return answer
}

/**
 * After a country change: the unlabelled shipments get the shipping rules again (carrier, service, hold) and, while
 * still DRAFT or ON_HOLD (nothing picked yet), the warehouse routing again. The service picked for the old country is
 * cleared unless a rule names one. Each write is conditional on no label and no running purchase. Never throws.
 */
export async function rerunRulesAndRouting(orderId: string): Promise<void> {
  try {
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } })
    if (!order) return
    const shipments = await prisma.shipment.findMany({
      where: { orderId, deletedAt: null, status: { in: [...UNLABELLED_STATUSES] as never }, labelUrl: null, sendcloudParcelId: null, labelAttemptId: null },
      select: { id: true, status: true, warehouseId: true, splitFromShipmentId: true },
    })
    if (shipments.length === 0) return

    const { applyShippingRules } = await import('../shipping-rules/applier.js')
    const { loadRuleContext } = await import('../shipping-rules/order-facts.js')
    const applied = await applyShippingRules(await loadRuleContext(prisma, order))

    const { recordRoutingDecision } = await import('../order-routing.service.js')
    const { resolveShipmentWarehouse } = await import('../fulfillment/shipment.service.js')
    const needsRouting = shipments.some((s) => !s.splitFromShipmentId && (s.status === 'DRAFT' || s.status === 'ON_HOLD'))
    const routing = needsRouting ? await resolveShipmentWarehouse(prisma, order, null) : null

    for (const s of shipments) {
      const data: Record<string, unknown> = {
        serviceCode: applied?.actions.preferServiceCode ?? null,
        serviceName: null,
        labelExtras: extrasOfRule(applied) ?? Prisma.DbNull,
        version: { increment: 1 },
      }
      if (applied?.actions.preferCarrierCode) data.carrierCode = applied.actions.preferCarrierCode
      if (applied?.actions.holdForReview && s.status === 'DRAFT') {
        data.status = 'ON_HOLD'
        data.heldAt = new Date()
        data.heldReason = `Auto-held by rule "${applied.ruleName}"`
      }
      const reroute = routing && !s.splitFromShipmentId && (s.status === 'DRAFT' || s.status === 'ON_HOLD') && routing.warehouseId && routing.warehouseId !== s.warehouseId
      if (reroute) data.warehouseId = routing!.warehouseId
      await prisma.shipment.updateMany({
        where: { id: s.id, status: s.status as never, labelUrl: null, sendcloudParcelId: null, labelAttemptId: null },
        data: data as never,
      })
      if (reroute) await recordRoutingDecision(orderId, routing!)
    }
  } catch (error) {
    // Ids only: never the address.
    logger.warn('[ship-to] rules/routing re-run after a country change failed', { orderId, error: error instanceof Error ? error.message : String(error) })
  }
}
