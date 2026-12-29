/**
 * MCP full control 07 O8 — shipments and labels: `create-shipments`, `update-shipment`, `buy-shipping-label` (a return
 * label too), `void-shipping-label`.
 *
 * They write through services/fulfillment/shipment.service.ts and services/returns/return-label.service.ts — the code
 * the Outbound and Returns pages run — in the caller's business only. An order Amazon ships (FBA, Multi-Channel
 * Fulfilment; the fail-closed test of amazon-fulfilled-order.ts) never gets a shipment or a label. A label costs money:
 * every label preview gives its estimated price from the carriers' own rate read and says per carrier whether the
 * purchase is live or a dry run (NEXUS_ENABLE_SENDCLOUD_REAL, NEXUS_ENABLE_AMAZON_BUY_SHIPPING). Inside a business's
 * limits (labels per call, € per label, € in total) a label may be confirmed in Claude; above them a person approves
 * it in Nexus. A run whose approval no longer describes the shipments is refused (stale-preview.ts). An order that a person must look at first
 * is left out, or taken along by name (ask-first.ts).
 */

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { amazonFulfilledRefusal } from '../../fulfillment/amazon-fulfilled-order.js'
import { waitRefusal, WAIT_SELECT } from '../../fulfillment/order-wait.js'
import { chosenServiceRate, pendingOrdersWhere, shipmentRates } from '../../fulfillment/shipment-read.service.js'
import {
  bulkCreateShipments,
  cancelUnlabelledShipment,
  confirmVoidChecked,
  holdShipment,
  holdsUnrecordedLabel,
  markShipmentShipped,
  printShipmentLabel,
  releaseShipment,
  restoreShipmentService,
  setManualTrackingNumber,
  UNLABELLED_STATUSES,
  voidShipmentLabel,
} from '../../fulfillment/shipment.service.js'
import { joinRefusal, joinShipment, packShipment, splitShipment } from '../../fulfillment/parcel-change.service.js'
import { planPartShipment, shipWhatWeHave, WAITING_FOR_STOCK, type PartPlan } from '../../fulfillment/part-shipment.service.js'
import { loadShipReadiness } from '../../fulfillment/ship-readiness.js'
import { openPayments } from '../../orders/unpaid.js'
import { BEFORE_LABEL_WHERE } from '../../fulfillment/shipment-state.js'
import { shipsWithoutLabel, takesStockAtShip } from '../../fulfillment/ship-shipment.service.js'
import { unclearLabelPurchases } from '../../fulfillment/label-unclear.js'
import { money as priceWords, sameService, type PickedRate } from '../../fulfillment/picked-rate.js'
import { voidUnconfirmedIds } from '../../fulfillment/void-unconfirmed.js'
import { generateReturnLabel, quoteReturnLabels } from '../../returns/return-label.service.js'
import { cancelPickup, checkSendcloudPickup, normalisePhone, schedulePickup } from '../../fulfillment/pickup.service.js'
import { TRACKING_UPLOAD_CHANNELS, trackingUploadMode } from '../../fulfillment/tracking-upload.service.js'
import { RouteAnswer } from '../../../lib/route-answer.js'
import { personLocked, personLockOf } from '../person-locks.js'
import { ASK_FIRST_WORDS, readAsks, strayTakeAlong, takeAlongArg, type Asks } from './ask-first.js'
import { staleRefusal } from './stale-preview.js'
import type { AgentTool, ToolContext, ToolResult, ToolUndo } from '../tool-types.js'

const CARRIERS = ['SENDCLOUD', 'AMAZON_BUY_SHIPPING', 'MANUAL'] as const
const LABEL_STATUSES = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED'] as const
const MAX_ORDERS = 200
const MAX_LABELS = 50
const MAX_RETURN_LABELS = 20
const toolLog = { warn: (...args: unknown[]) => logger.warn('[shipping tools]', { detail: String(args[1] ?? args[0]) }), error: (...args: unknown[]) => logger.error('[shipping tools]', { detail: String(args[1] ?? args[0]) }) }
const ids = (what: string, max: number) => z.array(z.string().trim().min(1).max(64)).min(1).max(max).describe(what)
const unique = (list: string[]) => new Set(list).size === list.length

/** The carriers' modes, from the switches the label purchase itself reads. */
export function carrierModes() {
  return {
    sendcloud: process.env.NEXUS_ENABLE_SENDCLOUD_REAL === 'true' ? 'live: a label is bought and charged' : 'dry run: no label is bought',
    amazonBuyShipping: process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING ? 'live: a label is bought and charged' : 'off: no Buy Shipping label is bought',
  }
}

async function freshOrStale(preview: () => Promise<ToolResult>, ctx: ToolContext, fields: string[], what: string) {
  const fresh = await preview()
  if (!fresh.ok) return { refusal: fresh }
  const stale = staleRefusal(ctx.approvedPreview, fresh.preview, fields, what)
  return stale ? { refusal: { ok: false, error: stale } as ToolResult } : { fresh }
}

// ── create-shipments ────────────────────────────────────────────────────────────────────────────────

const MAX_PART = 20
const createInput = z.object({
  action: z.enum(['create', 'part']).default('create').describe(`create (the whole order) or part (only for orders that wait for stock: ship what is here now and hold the rest; at most ${MAX_PART} orders; a person always decides)`),
  orderIds: ids(`Nexus order ids to make a shipment for (at most ${MAX_ORDERS})`, MAX_ORDERS),
  warehouseId: z.string().trim().min(1).max(64).optional().describe('ship from this warehouse; omit to let the routing rules choose'),
  carrierCode: z.enum(CARRIERS).optional().describe('the carrier; omit to let the shipping rules choose'),
  takeAlong: takeAlongArg('orderIds', MAX_ORDERS),
})
type CreateArgs = z.infer<typeof createInput>

export const CREATE_SHIPMENTS_LIMITS = z.object({
  maxOrders: z.number().int().min(1).max(MAX_ORDERS).default(20).describe('the most shipments made in one change without a person'),
})

const nothingToMake = (skipped: ReadonlyArray<{ orderId: string; reason: string }>, asks: Asks) =>
  [`No shipment to make${skipped.length ? `: ${skipped.map((s) => `${s.orderId} (${s.reason})`).join('; ')}` : ''}.`, asks.refusal()].filter(Boolean).join(' ')

/** create-shipments' dry run: which orders get a shipment, which are skipped and why. */
async function previewCreate(a: CreateArgs): Promise<ToolResult> {
  if (!unique(a.orderIds)) return { ok: false, error: 'An order is named twice. Nothing was queued.' }
  const stray = strayTakeAlong(a.takeAlong, a.orderIds, 'orderIds')
  if (stray) return { ok: false, error: `${stray} Nothing was queued.` }
  const orders = await prisma.order.findMany({
    where: { id: { in: a.orderIds }, deletedAt: null },
    select: { id: true, channel: true, channelOrderId: true, status: true, fulfillmentMethod: true, ...WAIT_SELECT, shipments: { where: { status: { not: 'CANCELLED' }, deletedAt: null }, select: { id: true } } },
  })
  if (!orders.length) return { ok: false, error: 'Order not found' }
  const asks = await readAsks(orders)
  const create: Array<{ orderId: string; channel: string; channelOrderId: string; status: string }> = []
  const skipped: Array<{ orderId: string; reason: string }> = []
  for (const id of a.orderIds) {
    const order = orders.find((o) => o.id === id)
    if (!order) { skipped.push({ orderId: id, reason: 'order not found' }); continue }
    if (order.shipments.length) { skipped.push({ orderId: id, reason: 'it already has a shipment' }); continue }
    const amazon = await amazonFulfilledRefusal(prisma, order)
    if (amazon) { skipped.push({ orderId: id, reason: amazon.error }); continue }
    if (!['PENDING', 'PROCESSING', 'ON_HOLD', 'PARTIALLY_SHIPPED'].includes(order.status)) { skipped.push({ orderId: id, reason: `it is ${order.status}` }); continue }
    const waits = waitRefusal(order)
    if (waits) { skipped.push({ orderId: id, reason: waits.body.error }); continue }
    if (asks.staysOut(order, !!a.takeAlong?.includes(id))) continue
    create.push({ orderId: id, channel: order.channel, channelOrderId: order.channelOrderId, status: order.status })
  }
  if (!create.length) return { ok: false, error: `${nothingToMake(skipped, asks)} Nothing was queued.` }
  return {
    ok: true,
    preview: {
      action: 'create-shipments',
      create,
      skipped,
      ...asks.fields(),
      warehouse: a.warehouseId ?? 'by your routing rules',
      carrier: a.carrierCode ?? 'by your shipping rules (Sendcloud when none applies)',
      note: 'Makes draft shipments in Nexus; no label is bought and nothing reaches a carrier or a channel.',
    },
  }
}

type PartOrder = { orderId: string; channel: string; channelOrderId: string; status: string; now: PartPlan['now']; later: PartPlan['rest'] }

/** create-shipments, part: what each order ships now and what waits, from the Ship queue's own stock read. */
async function previewPart(a: CreateArgs, ctx: ToolContext): Promise<ToolResult> {
  const no = (error: string) => ({ ok: false as const, error: `${error} Nothing was queued.` })
  if (!ctx.can(F.ordersFulfill)) return no('You may not ship a part of an order: it needs the permission to fulfil orders.')
  if (!unique(a.orderIds)) return no('An order is named twice.')
  const stray = strayTakeAlong(a.takeAlong, a.orderIds, 'orderIds')
  if (stray) return no(stray)
  if (a.orderIds.length > MAX_PART) return no(`At most ${MAX_PART} orders in one request with action part.`)
  if (a.warehouseId || a.carrierCode) return no('warehouseId and carrierCode are not for action part: the routing rules choose.')
  const orders = await prisma.order.findMany({
    where: { id: { in: a.orderIds }, deletedAt: null },
    select: { id: true, channel: true, channelOrderId: true, status: true, ...WAIT_SELECT, shipments: { where: { status: { not: 'CANCELLED' }, deletedAt: null }, select: { id: true } }, items: { select: { id: true, productId: true, sku: true, quantity: true }, orderBy: { id: 'asc' } } },
  })
  if (!orders.length) return { ok: false, error: 'Order not found' }
  const asks = await readAsks(orders)
  const { readiness } = await loadShipReadiness(pendingOrdersWhere({}).where, pendingOrdersWhere({}, { shipments: 'onHold' }).where, new Date())
  const create: PartOrder[] = []
  const skipped: Array<{ orderId: string; reason: string }> = []
  for (const id of a.orderIds) {
    const order = orders.find((o) => o.id === id)
    const skip = (reason: string) => skipped.push({ orderId: id, reason })
    if (!order) { skip('order not found'); continue }
    if (order.shipments.length) { skip('it already has a shipment'); continue }
    const waits = waitRefusal(order)
    if (waits) { skip(waits.body.error); continue }
    const ready = readiness.get(id)
    if (!ready) { skip('it does not wait for stock in the Ship queue (it is closed, or Amazon ships it)'); continue }
    const plan = planPartShipment(order.items, ready.stockState === 'READY' ? [] : ready.shortLines)
    if (!plan.rest.length) { skip('every line is in stock: use action create'); continue }
    if (!plan.now.length) { skip('nothing of it is in stock yet'); continue }
    if (asks.staysOut(order, !!a.takeAlong?.includes(id))) continue
    create.push({ orderId: id, channel: order.channel, channelOrderId: order.channelOrderId, status: order.status, now: plan.now, later: plan.rest })
  }
  if (!create.length) return no(nothingToMake(skipped, asks))
  return {
    ok: true,
    preview: {
      action: 'ship-part', create, skipped, ...asks.fields(),
      note: `Each order gets two draft shipments: one with what is in stock now, and one on hold ("${WAITING_FOR_STOCK}") with the rest. The buyer gets two parcels, so two labels are paid. No label is bought yet and nothing reaches a carrier or a channel. Claude cannot put it back.`,
    },
  }
}

const createShipments: AgentTool = {
  name: 'create-shipments',
  title: 'Create shipments',
  input: createInput,
  requires: [F.outboundManage],
  category: 'fulfillment',
  riskTier: 'medium',
  readOnly: false,
  requiresApprovalDefault: true,
  openWorld: false,
  // Shipping a part of an order is not put back; the whole-order shipments are (cancelled while they have no label).
  reversibility: 'partial',
  consequencesFor: (args) => (personLocked('create-shipments', args) ? null : { reversibility: 'full' }),
  alwaysPersonFor: personLockOf('create-shipments'),
  trustCeilingFor: (args) => (personLocked('create-shipments', args) ? { level: 'ask', why: 'shipping a part of an order cannot be put back, so a person decides each one in Nexus' } : null),
  maxClaudeTrust: 'auto',
  limits: CREATE_SHIPMENTS_LIMITS,
  withinLimits(preview, limits) {
    const count = ((preview as { create?: unknown[] } | null)?.create ?? null)?.length
    if (count == null) return 'there is no preview of the change to judge'
    return count > Number(limits.maxOrders) ? `it makes ${count} shipments, more than the ${limits.maxOrders} allowed without a person` : null
  },
  undo: {
    async current(change) {
      const after = (change.after ?? {}) as { shipmentIds?: string[] }
      const rows = await prisma.shipment.findMany({
        where: { id: { in: after.shipmentIds ?? [] }, deletedAt: null, status: { in: [...UNLABELLED_STATUSES] }, labelUrl: null, sendcloudParcelId: null },
        select: { id: true },
      })
      return { shipmentIds: (after.shipmentIds ?? []).filter((id) => rows.some((row) => row.id === id)) }
    },
    request(change) {
      const after = (change.after ?? {}) as { shipmentIds?: string[] }
      if ((change.before as { action?: string } | null)?.action === 'part') return { refusal: 'An order shipped in two parts is not put back by Claude: cancel its two shipments in Nexus while they have no label.' }
      if (!after.shipmentIds?.length) return { refusal: 'This change made no shipment.' }
      return { tool: 'update-shipment', args: { shipments: after.shipmentIds.map((shipmentId) => ({ shipmentId, action: 'cancel' })) } }
    },
  },
  description:
    'Make draft shipments for orders this business ships (never for an order Amazon ships), by the routing and shipping '
    + 'rules unless a warehouse or carrier is named. No label is bought. Waits for a person to approve it in Nexus unless '
    + 'the business lets it run inside its limits. Undo cancels the shipments it made while they have no label; '
    + 'that undo is a cancel, which a person approves in Nexus each time. With action '
    + 'part, an order that waits for stock ships what is here now and the rest waits on hold: a person approves each such '
    + `request in Nexus, and it is not put back. ${ASK_FIRST_WORDS}`,
  handler: (args, ctx) => ((args as CreateArgs).action === 'part' ? previewPart(args as CreateArgs, ctx) : previewCreate(args as CreateArgs)),
  async execute(args, ctx) {
    const a = args as CreateArgs
    if (a.action === 'part') return runPart(a, ctx)
    const checked = await freshOrStale(() => previewCreate(a), ctx, ['create'], 'an order')
    if ('refusal' in checked) return checked.refusal
    const create = (checked.fresh.preview as { create: Array<{ orderId: string }> }).create.map((c) => c.orderId)
    const answer = await bulkCreateShipments({ orderIds: create, warehouseId: a.warehouseId, carrierCode: a.carrierCode }, toolLog)
    if (!answer.ok) return { ok: false, error: answer.body?.error ?? `could not create (${answer.status})` }
    const made = await prisma.shipment.findMany({ where: { orderId: { in: create }, status: { not: 'CANCELLED' }, deletedAt: null }, select: { id: true, orderId: true, status: true } })
    return {
      ok: true,
      data: { created: answer.body.created, errors: answer.body.errors, shipments: made },
      change: { before: { orderIds: create }, after: { shipmentIds: made.map((m) => m.id).sort() } },
    }
  },
}

async function runPart(a: CreateArgs, ctx: ToolContext): Promise<ToolResult> {
  const checked = await freshOrStale(() => previewPart(a, ctx), ctx, ['create'], 'an order or its stock')
  if ('refusal' in checked) return checked.refusal
  const orders = (checked.fresh.preview as { create: PartOrder[] }).create
  const made: Array<{ orderId: string; shipmentId: string; heldShipmentId: string }> = []
  const errors: Array<{ orderId: string; error: string }> = []
  for (const order of orders) {
    // The split a person approved, or nothing: the service refuses another one.
    const out = await shipWhatWeHave(order.orderId, ctx.userId ?? null, { now: order.now, rest: order.later })
    if (out.status !== 200) { errors.push({ orderId: order.orderId, error: String(out.body.error) }); continue }
    const body = out.body as { shipment: { id: string }; held: { id: string } }
    made.push({ orderId: order.orderId, shipmentId: body.shipment.id, heldShipmentId: body.held.id })
  }
  if (!made.length) return { ok: false, error: `Nothing changed: ${errors.map((e) => `${e.orderId} (${e.error})`).join('; ')}` }
  return {
    ok: true,
    data: { created: made.length, errors, shipments: made },
    change: { before: { action: 'part', orderIds: made.map((m) => m.orderId) }, after: { shipmentIds: made.flatMap((m) => [m.shipmentId, m.heldShipmentId]).sort() } },
  }
}

// ── update-shipment ─────────────────────────────────────────────────────────────────────────────────

const ACTIONS = ['hold', 'release', 'cancel', 'service', 'packed', 'split', 'join'] as const
/** A number as Claude sends it (7 or "7"); null and an empty text are refused, never read as 0. */
const size = (max: number) => z.preprocess((v) => (typeof v === 'string' && v.trim() ? Number(v) : v), z.number().positive().max(max))
const updateInput = z.object({
  shipments: z.array(z.object({
    shipmentId: z.string().trim().min(1).max(64).describe('Nexus shipment id'),
    action: z.enum(ACTIONS).describe('hold (pause it; only a draft nobody works on), release (from hold), cancel (no label yet; a person always decides), service (change carrier/service), packed (it is packed: weight and size; a person always decides), split (move units to a new parcel) or join (put the units of a split-off parcel back)'),
    reason: z.string().trim().min(1).max(300).optional().describe('hold: why it is held'),
    carrierCode: z.enum(CARRIERS).optional().describe('service: the carrier'),
    serviceCode: z.string().trim().min(1).max(100).nullable().optional().describe('service: the carrier service id (from shipping-rates); null for none'),
    serviceName: z.string().trim().min(1).max(200).nullable().optional().describe('service: its name'),
    weightKg: size(1_000).optional().describe('packed: the weight in kg'),
    lengthCm: size(1_000).optional().describe('packed: the length in cm'),
    widthCm: size(1_000).optional().describe('packed: the width in cm'),
    heightCm: size(1_000).optional().describe('packed: the height in cm'),
    items: z.array(z.object({
      sku: z.string().trim().min(1).max(200).describe('the SKU on the shipment'),
      quantity: z.preprocess((v) => (typeof v === 'string' && v.trim() ? Number(v) : v), z.number().int().min(1).max(100_000)).describe('units to move'),
      orderItemId: z.string().trim().min(1).max(64).optional().describe('only when the SKU is on two lines: the order line'),
    })).min(1).max(100).optional().describe('split: what moves to the new parcel'),
    intoShipmentId: z.string().trim().min(1).max(64).optional().describe('join: the shipment that gets the units back'),
  })).min(1).max(MAX_LABELS).describe(`the shipments and what to do with each (at most ${MAX_LABELS})`),
  takeAlong: takeAlongArg('the shipmentIds of shipments (release, packed)', MAX_LABELS),
})
type UpdateArgs = z.infer<typeof updateInput>
type ParcelLine = { orderItemId: string | null; sku: string; quantity: number }
type Measures = { weightGrams: number | null; lengthCm: number | null; widthCm: number | null; heightCm: number | null }
type ShipmentState = {
  shipmentId: string; status: string; heldReason: string | null; carrierCode: string; serviceCode: string | null; serviceName: string | null
  /** packed */
  measures?: Measures
  /** split, join: what is in the parcel */
  lines?: ParcelLine[]
  /** split: the parcel it makes */
  newParcel?: { shipmentId: string | null; status: string; lines: ParcelLine[] }
  /** join: the parcel that gets the units */
  into?: { shipmentId: string; lines: ParcelLine[] }
}
type UpdateStep = { action: string; from: ShipmentState; to: ShipmentState; moves?: Array<{ shipmentItemId: string; quantity: number }> }

const stateSelect = { id: true, status: true, heldReason: true, carrierCode: true, serviceCode: true, serviceName: true, labelUrl: true, sendcloudParcelId: true, labelAttemptId: true, order: { select: { id: true, channelOrderId: true } },
  orderId: true, warehouseId: true, splitFromShipmentId: true, pickBatchId: true, deletedAt: true, weightGrams: true, lengthCm: true, widthCm: true, heightCm: true,
  items: { select: { id: true, orderItemId: true, productId: true, sku: true, quantity: true } },
} as const
const centimetres = (value: unknown) => (value == null ? null : Number(value))
const measuresOf = (row: { weightGrams: number | null; lengthCm: unknown; widthCm: unknown; heightCm: unknown }): Measures =>
  ({ weightGrams: row.weightGrams, lengthCm: centimetres(row.lengthCm), widthCm: centimetres(row.widthCm), heightCm: centimetres(row.heightCm) })
/** The lines of a parcel, one per order line and SKU, always in the same order. */
function linesOf(items: readonly ParcelLine[]): ParcelLine[] {
  const sum = new Map<string, ParcelLine>()
  for (const { orderItemId, sku, quantity } of items) {
    const key = JSON.stringify([sku, orderItemId])
    sum.set(key, { orderItemId, sku, quantity: (sum.get(key)?.quantity ?? 0) + quantity })
  }
  return [...sum.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, line]) => line).filter((line) => line.quantity > 0)
}
const stateOf = (row: { id: string; status: string; heldReason: string | null; carrierCode: string; serviceCode: string | null; serviceName: string | null }): ShipmentState =>
  ({ shipmentId: row.id, status: row.status, heldReason: row.heldReason, carrierCode: row.carrierCode, serviceCode: row.serviceCode, serviceName: row.serviceName })

/** Why a carrier change or a cancel waits, and what to do; the same words before and under the write. */
const LABEL_RUNNING = 'a label is being bought for it right now, so its carrier and service cannot change and it cannot be cancelled. '
  + 'Wait until the purchase ends (up to a few minutes), then look again: if it has a label, void the label first'

async function previewUpdate(a: UpdateArgs): Promise<ToolResult> {
  const named = a.shipments.map((s) => s.shipmentId)
  const all = [...named, ...a.shipments.flatMap((s) => (s.intoShipmentId ? [s.intoShipmentId] : []))]
  if (!unique(all)) return { ok: false, error: 'A shipment is named twice. Nothing was queued.' }
  const rows = await prisma.shipment.findMany({ where: { id: { in: all }, deletedAt: null }, select: stateSelect })
  const missing = all.filter((id) => !rows.some((row) => row.id === id))
  if (missing.length) return { ok: false, error: `Shipment not found: ${missing.join(', ')}. Nothing was queued.` }
  const strange = strayTakeAlong(a.takeAlong, named, 'shipments')
  if (strange) return { ok: false, error: `${strange} Nothing was queued.` }
  const asks = await readAsks(rows.map((row) => row.order))
  const steps: UpdateStep[] = []
  for (const item of a.shipments) {
    const row = rows.find((r) => r.id === item.shipmentId)!
    const labelled = !(UNLABELLED_STATUSES as readonly string[]).includes(row.status) || !!row.labelUrl || !!row.sendcloudParcelId
    const refuse = (why: string) => ({ ok: false as const, error: `Shipment ${row.id}${row.order ? ` (order ${row.order.channelOrderId})` : ''}: ${why}. Nothing was queued.` })
    let from = stateOf(row)
    let to: ShipmentState
    let moves: UpdateStep['moves']
    const only = (action: string, ...keys: Array<keyof typeof item>) => (item.action !== action && keys.some((key) => item[key] !== undefined) ? keys.filter((key) => item[key] !== undefined).join(', ') : null)
    const stray = only('packed', 'weightKg', 'lengthCm', 'widthCm', 'heightCm') ?? only('split', 'items') ?? only('join', 'intoShipmentId')
    if (stray) return refuse(`${stray}: not for ${item.action}`)
    if (item.action === 'packed' || item.action === 'split') {
      if (labelled) return refuse(`a ${row.status} shipment or one with a label cannot change; void its label first`)
      if (row.status === 'ON_HOLD') return refuse('it is on hold; release it first')
      if (row.labelAttemptId) return refuse(LABEL_RUNNING)
    }
    if (item.action === 'packed') {
      const was = measuresOf(row)
      from = { ...from, measures: was }
      to = {
        ...from, status: 'PACKED',
        measures: { weightGrams: item.weightKg === undefined ? was.weightGrams : Math.max(1, Math.round(item.weightKg * 1000)), lengthCm: item.lengthCm ?? was.lengthCm, widthCm: item.widthCm ?? was.widthCm, heightCm: item.heightCm ?? was.heightCm },
      }
      if (row.status === 'PACKED' && JSON.stringify(to.measures) === JSON.stringify(was)) return refuse('it is packed already, with these measures')
    } else if (item.action === 'split') {
      if (!item.items) return refuse('split needs items: the SKUs and units that move to the new parcel')
      if (!row.orderId) return refuse('it has no order, so it cannot be split')
      moves = []
      for (const ask of item.items) {
        const lines = row.items.filter((it) => it.sku === ask.sku && (!ask.orderItemId || it.orderItemId === ask.orderItemId))
        if (!lines.length) return refuse(`${ask.sku} is not in it${ask.orderItemId ? ' on that order line' : ''}`)
        if (lines.length > 1) return refuse(`${ask.sku} is on ${lines.length} lines: name the orderItemId (${lines.map((l) => `${l.orderItemId ?? 'none'}: ${l.quantity}`).join(', ')})`)
        if (moves.some((m) => m.shipmentItemId === lines[0].id)) return refuse(`${ask.sku} is named twice`)
        if (ask.quantity > lines[0].quantity) return refuse(`it has ${lines[0].quantity} of ${ask.sku}, not ${ask.quantity}`)
        moves.push({ shipmentItemId: lines[0].id, quantity: ask.quantity })
      }
      const moved = (it: { id: string }) => moves!.find((m) => m.shipmentItemId === it.id)?.quantity ?? 0
      const left = linesOf(row.items.map((it) => ({ ...it, quantity: it.quantity - moved(it) })))
      if (!left.length) return refuse('a split must leave at least one unit in it')
      from = { ...from, lines: linesOf(row.items) }
      to = { ...from, lines: left, newParcel: { shipmentId: null, status: 'DRAFT', lines: linesOf(row.items.map((it) => ({ ...it, quantity: moved(it) }))) } }
    } else if (item.action === 'join') {
      if (!item.intoShipmentId) return refuse('join needs intoShipmentId: the shipment that gets the units back')
      const into = rows.find((r) => r.id === item.intoShipmentId)!
      const why = joinRefusal(row, into)
      if (why) return refuse(`it cannot go back into ${into.id}: ${why}`)
      from = { ...from, lines: linesOf(row.items), into: { shipmentId: into.id, lines: linesOf(into.items) } }
      to = { ...from, status: 'CANCELLED', into: { shipmentId: into.id, lines: linesOf([...into.items, ...row.items]) } }
    } else if (item.action === 'hold') {
      if (labelled || row.status === 'ON_HOLD') return refuse(row.status === 'ON_HOLD' ? 'it is already on hold' : `a ${row.status} shipment cannot be held; void its label first`)
      if (row.status !== 'DRAFT' || row.pickBatchId) {
        return refuse(`work on it has started (${row.pickBatchId ? 'it is in a pick batch' : row.status}). A hold takes it out of that, and a release brings it back only as a new draft. Use hold-orders with action hold-started, which a person always decides`)
      }
      to = { ...from, status: 'ON_HOLD', heldReason: item.reason ?? 'Manually held by operator' }
    } else if (item.action === 'release') {
      if (row.status !== 'ON_HOLD') return refuse(`it is not on hold (${row.status})`)
      if (holdsUnrecordedLabel(row.heldReason)) return refuse('a label was paid for it but is not in Nexus. A person checks it at the carrier first and releases it in Nexus, or a second label could be bought')
      to = { ...from, status: 'DRAFT', heldReason: null }
    } else if (item.action === 'cancel') {
      if (labelled) return refuse(`a ${row.status} shipment or one with a label cannot be cancelled; void its label first`)
      if (row.labelAttemptId) return refuse(LABEL_RUNNING)
      to = { ...from, status: 'CANCELLED' }
    } else {
      if (labelled) return refuse('its service cannot change after the label; void it first')
      if (row.labelAttemptId) return refuse(LABEL_RUNNING)
      if (!item.carrierCode && item.serviceCode === undefined) return refuse('name a carrierCode or a serviceCode')
      to = {
        ...from,
        carrierCode: item.carrierCode ?? from.carrierCode,
        serviceCode: item.serviceCode !== undefined ? item.serviceCode : from.serviceCode,
        serviceName: item.serviceName !== undefined ? item.serviceName : from.serviceName,
      }
    }
    // A release and "packed" bring the parcel nearer to the door; the other actions stop it or change only the parcel.
    if (row.order && (item.action === 'release' || item.action === 'packed')) { if (asks.staysOut(row.order, !!a.takeAlong?.includes(row.id))) continue } else if (row.order) asks.about(row.order)
    steps.push({ action: item.action, from, to, ...(moves ? { moves } : {}) })
  }
  if (!steps.length) return { ok: false, error: `${asks.refusal()} Nothing was queued.` }
  return {
    ok: true,
    preview: { action: 'update-shipment', shipments: steps, ...asks.fields(), note: 'Changes shipments in Nexus only; no carrier is called and no label is bought or voided.' },
  }
}

const updateShipment: AgentTool = {
  name: 'update-shipment',
  title: 'Update shipments',
  input: updateInput,
  requires: [F.outboundManage],
  category: 'fulfillment',
  riskTier: 'medium',
  readOnly: false,
  // Round 36 — after Claude read words of a buyer a person decides (outside-words.ts): a parcel goes on, or costs more (another service, two parcels). To hold one, or to join two, does not wait.
  afterOutsideWords: (args) => !Array.isArray(args.shipments) || !args.shipments.length || args.shipments.some((one) => one?.action !== 'hold' && one?.action !== 'join'),
  requiresApprovalDefault: true,
  openWorld: false,
  reversibility: 'partial',
  alwaysPersonFor: personLockOf('update-shipment'),
  maxClaudeTrust: 'confirm',
  undo: {
    async current(change) {
      const after = (change.after ?? {}) as { shipments?: ShipmentState[] }
      const list = after.shipments ?? []
      const rows = await prisma.shipment.findMany({ where: { id: { in: list.flatMap((s) => [s.shipmentId, s.newParcel?.shipmentId, s.into?.shipmentId].filter((id): id is string => !!id)) } }, select: stateSelect })
      return {
        shipments: list.map((s) => {
          const row = rows.find((r) => r.id === s.shipmentId)
          if (!row) return { shipmentId: s.shipmentId, status: 'gone' }
          const made = rows.find((r) => r.id === s.newParcel?.shipmentId)
          return {
            ...stateOf(row),
            ...(s.measures ? { measures: measuresOf(row) } : {}),
            ...(s.lines ? { lines: linesOf(row.items) } : {}),
            ...(s.newParcel ? { newParcel: { shipmentId: s.newParcel.shipmentId, status: made?.status ?? 'gone', lines: linesOf(made?.items ?? []) } } : {}),
            ...(s.into ? { into: { shipmentId: s.into.shipmentId, lines: linesOf(rows.find((r) => r.id === s.into!.shipmentId)?.items ?? []) } } : {}),
          }
        }),
      }
    },
    request(change) {
      const before = (change.before ?? {}) as { shipments?: Array<ShipmentState & { action: string }> }
      const steps = before.shipments ?? []
      if (steps.some((s) => s.action === 'cancel')) return { refusal: 'A cancelled shipment is not brought back: make a new one with create-shipments.' }
      if (steps.some((s) => s.action === 'packed')) return { refusal: 'A packed shipment is not made unpacked by Claude: send packed again with the right weight and size, or change it in Nexus.' }
      const made = new Map(((change.after ?? {}) as { shipments?: ShipmentState[] }).shipments?.map((s) => [s.shipmentId, s.newParcel?.shipmentId]) ?? [])
      const shipments = steps.map((s) =>
        s.action === 'split' ? { shipmentId: made.get(s.shipmentId)!, action: 'join', intoShipmentId: s.shipmentId }
          : s.action === 'join' ? { shipmentId: s.into!.shipmentId, action: 'split', items: s.lines!.map((l) => ({ sku: l.sku, quantity: l.quantity, ...(l.orderItemId ? { orderItemId: l.orderItemId } : {}) })) }
          : s.action === 'hold' ? { shipmentId: s.shipmentId, action: 'release' }
          : s.action === 'release' ? { shipmentId: s.shipmentId, action: 'hold', ...(s.heldReason ? { reason: s.heldReason } : {}) }
            : { shipmentId: s.shipmentId, action: 'service', carrierCode: s.carrierCode, serviceCode: s.serviceCode, serviceName: s.serviceName })
      return shipments.length ? { tool: 'update-shipment', args: { shipments } } : { refusal: 'This change named no shipment.' }
    },
  },
  description:
    'Change shipments of this business before their label: hold (with a reason; a picked, packed or batched one only with hold-orders hold-started), release from hold, cancel, or set the '
    + 'carrier and service (from shipping-rates); write down that it is packed, with weight and size (only when the person '
    + 'told you it is); split units off into a new parcel, or join a split-off parcel back. A carrier change, a cancel, '
    + 'packed and a split are refused while a label is being bought. No carrier is called. Waits for a person: approved in Nexus, or '
    + 'confirmed in Claude where the business allows it (packed and cancel: always a person). Undo releases, holds, sets the service '
    + `back, joins a split or splits again; a cancelled shipment is not brought back, and packed is not put back. For release and packed: ${ASK_FIRST_WORDS}`,
  handler: (args) => previewUpdate(args as UpdateArgs),
  async execute(args, ctx) {
    const checked = await freshOrStale(() => previewUpdate(args as UpdateArgs), ctx, ['shipments'], 'a shipment')
    if ('refusal' in checked) return checked.refusal
    const steps = (checked.fresh.preview as { shipments: UpdateStep[] }).shipments
    if (steps.some((s) => s.action === 'packed') && !ctx.userId) return { ok: false, error: 'Packed is written down with the name of a signed-in person, and there is none. Nothing changed.' }
    const noLabel = { where: { ...BEFORE_LABEL_WHERE } }
    const done: typeof steps = []
    const failed: Array<{ id: string; error: string }> = []
    for (const step of steps) {
      const id = step.from.shipmentId
      const m = step.to.measures
      const answer = step.action === 'packed' ? plain(await packShipment(id, { weightGrams: m?.weightGrams ?? undefined, lengthCm: m?.lengthCm ?? undefined, widthCm: m?.widthCm ?? undefined, heightCm: m?.heightCm ?? undefined }, ctx.userId!, noLabel))
        : step.action === 'split' ? plain(await splitShipment(id, { items: step.moves }, noLabel))
        : step.action === 'join' ? plain(await joinShipment(id, step.to.into!.shipmentId, ctx.userId ?? null))
        : step.action === 'hold' ? await holdShipment(id, { reason: step.to.heldReason ?? undefined }, toolLog, { where: { pickBatchId: null } })
        : step.action === 'release' ? await releaseShipment(id, toolLog)
          : step.action === 'cancel' ? await cancelUnlabelledShipment(id)
            : await restoreShipmentService(id, { carrierCode: step.to.carrierCode, serviceCode: step.to.serviceCode, serviceName: step.to.serviceName })
      if (!answer.ok) { failed.push({ id, error: answer.body?.code === 'LABEL_IN_PROGRESS' ? LABEL_RUNNING : answer.body?.error ?? String(answer.status) }); continue }
      done.push(step.action === 'split' ? { ...step, to: { ...step.to, newParcel: { ...step.to.newParcel!, shipmentId: answer.body.created.id } } } : step)
    }
    // What ran is recorded (and can be undone); what failed is said.
    if (!done.length) return { ok: false, error: `Nothing changed: ${failed.map((f) => `${f.id} (${f.error})`).join('; ')}` }
    const newParcels = done.flatMap((s) => (s.to.newParcel ? [{ from: s.from.shipmentId, shipmentId: s.to.newParcel.shipmentId }] : []))
    return { ok: true, data: { updated: done.length, failed, ...(newParcels.length ? { newParcels } : {}) }, change: changeOf(done) }
  },
}

const plain = (answer: { status: number; body: any }) => ({ ok: answer.status === 200, ...answer })

function changeOf(steps: UpdateStep[]) {
  return {
    before: { shipments: steps.map((s) => ({ ...s.from, action: s.action })) },
    after: { shipments: steps.map((s) => s.to) },
  }
}

// ── buy-shipping-label ──────────────────────────────────────────────────────────────────────────────

const buyInput = z.object({
  shipmentIds: ids(`shipments to buy a label for (at most ${MAX_LABELS}); each with no label yet`, MAX_LABELS).optional(),
  returnIds: ids(`returns to buy a prepaid return label for, via Sendcloud (at most ${MAX_RETURN_LABELS})`, MAX_RETURN_LABELS).optional(),
  picked: z.array(z.object({
    shipmentId: z.string().trim().min(1).max(64).describe('one of shipmentIds'),
    source: z.enum(['SENDCLOUD', 'AMAZON_BUY_SHIPPING']).describe('source of the rate'),
    carrier: z.string().trim().max(80).default('').describe('carrier of the rate'),
    serviceName: z.string().trim().min(1).max(200).describe('serviceName of the rate'),
    priceEur: z.number().positive().max(10_000).describe('priceEur of the rate: the price the person saw'),
    currencyCode: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default('EUR').describe('currencyCode of the rate'),
  }).strict()).min(1).max(MAX_LABELS).optional().describe('the rate the person picked per shipment, exactly as shipping-rates gave it; refused when its price is another one now. A shipment not named here gets the service set on it, else the one your rules give, else the cheapest: the preview names it'),
  takeAlong: takeAlongArg('shipmentIds', MAX_LABELS),
})
type BuyArgs = z.infer<typeof buyInput>
type PickedLabel = NonNullable<BuyArgs['picked']>[number]

export const BUY_LABEL_LIMITS = z.object({
  maxLabels: z.number().int().min(1).max(MAX_LABELS).default(10).describe('the most labels in one change confirmed in Claude'),
  maxEurPerLabel: z.number().positive().max(500).default(15).describe('the most one label may cost, in EUR'),
  maxEurTotal: z.number().positive().max(5000).default(150).describe('the most all labels of one change may cost, in EUR'),
})

/** `estimatedEur`: the price in EUR, null when it is not known or in another currency. `rate`: what the run may buy, and nothing else. */
type LabelLine = { shipmentId: string; orderNumber: string | null; carrier: string; service: string | null; destination: string; weightKg: number; estimatedEur: number | null; rate: PickedRate | null; weightNote?: string; notPaid?: string }

/**
 * The one rate that is bought for a shipment: the one the person picked, else the service set on it, else the one the
 * service map gives (Sendcloud), else the cheapest of its carrier. The run buys this service at this price or nothing
 * (picked-rate.ts), so a shipment without a price now gets no label. MANUAL buys nothing.
 */
async function quoteLabel(
  shipment: { id: string; carrierCode: string; serviceCode: string | null; serviceName: string | null; warehouseId: string | null; order: { channel: string; marketplace: string | null } },
  picked: PickedLabel | undefined,
): Promise<{ error: string } | { rate: PickedRate | null; destination: string; weightKg: number }> {
  if (shipment.carrierCode === 'MANUAL') return picked ? { error: 'a MANUAL shipment has no rates' } : { rate: null, destination: '', weightKg: 0 }
  if (picked && picked.source !== shipment.carrierCode) return { error: `the picked rate is a ${picked.source} rate, but the shipment is set to ${shipment.carrierCode}: set its carrier with update-shipment (action service) first` }
  const answer = await shipmentRates(shipment.id, () => undefined)
  if (answer.status !== 200) return { error: answer.body.error }
  const source = shipment.carrierCode === 'AMAZON_BUY_SHIPPING' ? 'AMAZON_BUY_SHIPPING' : 'SENDCLOUD'
  const own = answer.body.rates.filter((r) => r.source === source && Number.isFinite(r.priceEur) && r.priceEur > 0)
  if (!own.length) return { error: 'its carrier gives no price for it now, so there is no price to approve' }
  const cents = (rate: { priceEur: number }) => Math.round(rate.priceEur * 100)
  let rate: (typeof own)[number] | undefined
  if (picked) {
    rate = own.find((r) => sameService(picked, r))
    if (!rate) return { error: `${picked.serviceName} is not offered for it now: read shipping-rates again` }
    if (rate.currencyCode !== picked.currencyCode || cents(rate) !== cents(picked)) {
      return { error: `${picked.serviceName} costs ${priceWords(cents(rate), rate.currencyCode)} now, not ${priceWords(cents(picked), picked.currencyCode)}: show the person the new price` }
    }
  } else if (shipment.serviceCode || shipment.serviceName) {
    rate = chosenServiceRate(own, { carrierCode: source, trackingCarrier: null, serviceCode: shipment.serviceCode, serviceName: shipment.serviceName }) ?? undefined
    if (!rate) return { error: `the service set on it (${shipment.serviceName ?? shipment.serviceCode}) is not offered now: read shipping-rates and name a rate in picked` }
  } else {
    const mapped = source === 'SENDCLOUD'
      ? await (await import('../../sendcloud/index.js')).resolveServiceMap(shipment.order.channel, shipment.order.marketplace, shipment.warehouseId, answer.body.destinationCountry)
      : null
    rate = own.find((r) => r.serviceCode === String(mapped)) ?? own[0]
  }
  return {
    // The purchase compares the source with the shipment's own carrier code.
    rate: { source: shipment.carrierCode, carrier: rate.carrier, serviceName: rate.serviceName, priceCents: cents(rate), currencyCode: rate.currencyCode },
    destination: answer.body.destinationCountry, weightKg: answer.body.weightKg,
  }
}

const WEIGHT_NOTE = `No weight is written down for this parcel, so the price is for 1.5 kg. When the carrier asks another price for it, nothing is bought: write the weight down first (update-shipment, action packed).`

async function previewBuy(a: BuyArgs, ctx: ToolContext): Promise<ToolResult> {
  const shipmentIds = a.shipmentIds ?? []
  const returnIds = a.returnIds ?? []
  if (!shipmentIds.length && !returnIds.length) return { ok: false, error: 'Name the shipments (shipmentIds) or returns (returnIds) to buy labels for. Nothing was queued.' }
  if (!unique(shipmentIds) || !unique(returnIds)) return { ok: false, error: 'A shipment or return is named twice. Nothing was queued.' }
  const picked = a.picked ?? []
  if (!unique(picked.map((p) => p.shipmentId)) || picked.some((p) => !shipmentIds.includes(p.shipmentId))) return { ok: false, error: 'picked names one rate per shipment, and only shipments of shipmentIds. Nothing was queued.' }
  const stray = strayTakeAlong(a.takeAlong, shipmentIds, 'shipmentIds')
  if (stray) return { ok: false, error: `${stray} Nothing was queued.` }
  if (returnIds.length && !ctx.can(F.returnsProcess)) return { ok: false, error: 'A return label needs returns.process, which you do not hold in this business.' }
  const rows = shipmentIds.length
    ? await prisma.shipment.findMany({
        where: { id: { in: shipmentIds }, deletedAt: null },
        select: {
          id: true, status: true, carrierCode: true, serviceCode: true, serviceName: true, labelUrl: true, labelAttemptId: true, warehouseId: true, weightGrams: true,
          order: { select: { id: true, channel: true, channelOrderId: true, fulfillmentMethod: true, marketplace: true, ...WAIT_SELECT } },
        },
      })
    : []
  const [unclear, payments, asks] = await Promise.all([unclearLabelPurchases(shipmentIds), openPayments(), readAsks(rows.map((row) => row.order))])
  const missing = shipmentIds.filter((id) => !rows.some((r) => r.id === id))
  if (missing.length) return { ok: false, error: `Shipment not found: ${missing.join(', ')}. Nothing was queued.` }
  const labels: LabelLine[] = []
  for (const id of shipmentIds) {
    const row = rows.find((r) => r.id === id)!
    if (!row.order) return { ok: false, error: `Shipment ${id} has no order. Nothing was queued.` }
    if (await amazonFulfilledRefusal(prisma, row.order)) return { ok: false, error: `Shipment ${id}: Amazon ships this order (FBA or Multi-Channel Fulfilment): Nexus buys no label for it. Nothing was queued.` }
    const waits = waitRefusal(row.order)
    if (waits) return { ok: false, error: `Shipment ${id} (order ${row.order.channelOrderId}): ${waits.body.error} Nothing was queued.` }
    if (!(LABEL_STATUSES as readonly string[]).includes(row.status) || row.labelUrl) return { ok: false, error: `Shipment ${id} (order ${row.order.channelOrderId}) is ${row.status}${row.labelUrl ? ' with a label' : ''}: no label is bought for it. Nothing was queued.` }
    if (row.labelAttemptId || unclear.has(id)) {
      return { ok: false, error: `Shipment ${id} (order ${row.order.channelOrderId}): an earlier label purchase has no clear answer from the carrier, so a label may be paid already. Nexus checks Sendcloud by itself within 25 minutes. For Amazon Buy Shipping a person looks in Seller Central, then buys the label in Nexus. Nothing was queued.` }
    }
    if (asks.staysOut(row.order, !!a.takeAlong?.includes(id))) continue
    const quote = await quoteLabel({ ...row, order: row.order }, picked.find((p) => p.shipmentId === id))
    if ('error' in quote) return { ok: false, error: `Shipment ${id} (order ${row.order.channelOrderId}): ${quote.error}. Nothing was queued.` }
    const { rate } = quote
    labels.push({
      shipmentId: id, orderNumber: row.order.channelOrderId, carrier: row.carrierCode, service: rate?.serviceName ?? null, destination: quote.destination, weightKg: quote.weightKg,
      estimatedEur: !rate ? 0 : rate.currencyCode === 'EUR' ? rate.priceCents / 100 : null, rate,
      ...(rate && !row.weightGrams ? { weightNote: WEIGHT_NOTE } : {}),
      ...(payments.get(row.order.id) === 'NOT_PAID' ? { notPaid: 'The channel says that this order is not paid yet. Buy its label only when it is paid on delivery, or when the money came.' } : {}),
    })
  }
  const returns = returnIds.length
    ? await prisma.return.findMany({ where: { id: { in: returnIds } }, select: { id: true, rmaNumber: true, returnLabelUrl: true, isFbaReturn: true, orderId: true } })
    : []
  const missingReturns = returnIds.filter((id) => !returns.some((r) => r.id === id))
  if (missingReturns.length) return { ok: false, error: `Return not found: ${missingReturns.join(', ')}. Nothing was queued.` }
  const returnLabels = [], quotes = returnIds.length ? await quoteReturnLabels(returnIds) : null
  for (const id of returnIds) {
    const ret = returns.find((r) => r.id === id)!
    if (ret.returnLabelUrl) return { ok: false, error: `Return ${ret.rmaNumber ?? id} already has a label. Nothing was queued.` }
    if (ret.isFbaReturn) return { ok: false, error: `Return ${ret.rmaNumber ?? id} goes back to Amazon (FBA): Nexus buys no label for it. Nothing was queued.` }
    if (!ret.orderId) return { ok: false, error: `Return ${ret.rmaNumber ?? id} has no order. Nothing was queued.` }
    // The carrier's price now. The purchase asks again, and buys nothing when it became dearer (returns/label-lock.ts).
    const quote = quotes!.get(id)!
    if (quote.no) return { ok: false, error: `Return ${ret.rmaNumber ?? id}: ${quote.no} Nothing was queued.` }
    returnLabels.push({ returnId: id, rmaNumber: ret.rmaNumber, carrier: 'SENDCLOUD', estimatedEur: quote.cents === null ? null : quote.cents / 100 })
  }
  if (!labels.length && !returnLabels.length) return { ok: false, error: `No label to buy. ${asks.refusal()} Nothing was queued.` }
  const known = [...labels, ...returnLabels].map((l) => l.estimatedEur).filter((v): v is number => v != null)
  return {
    ok: true,
    preview: {
      action: 'buy-shipping-label',
      labels,
      returnLabels,
      ...asks.fields(),
      count: labels.length + returnLabels.length,
      totalEur: Math.round(known.reduce((a, b) => a + b, 0) * 100) / 100,
      unknownPrices: labels.length + returnLabels.length - known.length,
      modes: carrierModes(),
      note: 'Buys carrier labels: in live mode money leaves your carrier account, and a label can only be voided while the carrier allows it. Each shipment gets the service in its rate at that price, or no label.',
    },
  }
}

export function buyLabelWithinLimits(preview: unknown, limits: Record<string, unknown>): string | null {
  const p = preview as { labels?: LabelLine[]; returnLabels?: unknown[]; count?: number; totalEur?: number; unknownPrices?: number } | null
  if (!p?.labels) return 'there is no preview of the change to judge'
  if (p.labels.some((l) => l.notPaid)) return 'an order in it is not paid yet'
  if (Number(p.count) > Number(limits.maxLabels)) return `it buys ${p.count} labels, more than the ${limits.maxLabels} allowed without a person in Nexus`
  if (Number(p.unknownPrices) > 0) return `${p.unknownPrices} label price${Number(p.unknownPrices) > 1 ? 's are' : ' is'} not known before buying`
  const dear = [...p.labels, ...((p.returnLabels ?? []) as { estimatedEur?: number | null }[])].find((l) => (l.estimatedEur ?? 0) > Number(limits.maxEurPerLabel))
  if (dear) return `a label costs about €${dear.estimatedEur}, more than the €${limits.maxEurPerLabel} allowed per label without a person in Nexus`
  if (Number(p.totalEur) > Number(limits.maxEurTotal)) return `the labels cost about €${p.totalEur}, more than the €${limits.maxEurTotal} allowed in total without a person in Nexus`
  return null
}

type Bought = { shipmentId: string; status: string; carrier: string; trackingNumber: string | null; parcel: string | null }
/**
 * ov2/api-label-not-recorded — print-label answered 409 LABEL_BOUGHT_STATE_CHANGED: the label was PAID at the carrier but
 * is not on its shipment (held: the shipment was put on hold). Never a "failed" buy: money moved. Nexus cannot void it.
 */
type PaidNotRecorded = { shipmentId: string; carrier: string; carrierShipmentId: string | null; trackingNumber: string | null; held: boolean; error: string }

const unrecordedIds = (u: PaidNotRecorded[]) =>
  u.map((l) => `${l.shipmentId} (${[l.carrier, l.carrierShipmentId, l.trackingNumber && `tracking ${l.trackingNumber}`].filter(Boolean).join(', ')})`).join('; ')

/** The words for labels paid but not recorded: they must be voided at the carrier. */
export function paidNotRecordedWarning(u: PaidNotRecorded[]): string {
  return `${u.length} label${u.length > 1 ? 's were' : ' was'} PAID at the carrier but not recorded on ${u.length > 1 ? 'their shipments' : 'its shipment'}: `
    + `${unrecordedIds(u)}. Nexus cannot void ${u.length > 1 ? 'them' : 'it'}: void ${u.length > 1 ? 'them' : 'it'} at the carrier (or record ${u.length > 1 ? 'them' : 'it'}) before buying again.`
    + (u.some((l) => !l.held) ? ' At least one shipment could NOT be put on hold, so another label could still be bought for it.' : '')
}

/** A purchase without a clear answer: the label may be paid. Never "failed", and never bought again before it is checked. */
type Unclear = { id: string; error: string }
const unclearWarning = (u: Unclear[]) =>
  `${u.length} label purchase${u.length > 1 ? 's have' : ' has'} no clear answer, so the label may be PAID: ${u.map((l) => `${l.id} (${l.error})`).join('; ')}. Check with the carrier first. Do not buy again before that.`

const buyShippingLabel: AgentTool = {
  name: 'buy-shipping-label',
  title: 'Buy shipping labels',
  input: buyInput,
  requires: [F.outboundManage, F.ordersFulfill],
  category: 'fulfillment',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  alwaysPerson: true,
  openWorld: true,
  reversibility: 'partial',
  maxClaudeTrust: 'confirm',
  limits: BUY_LABEL_LIMITS,
  withinLimits: buyLabelWithinLimits,
  undo: {
    async current(change) {
      const after = (change.after ?? {}) as { shipments?: Bought[] }
      const rows = await prisma.shipment.findMany({ where: { id: { in: (after.shipments ?? []).map((s) => s.shipmentId) } }, select: { id: true, status: true, carrierCode: true, trackingNumber: true, sendcloudParcelId: true } })
      return {
        shipments: (after.shipments ?? []).map((s) => { const r = rows.find((row) => row.id === s.shipmentId); return r ? { shipmentId: r.id, status: r.status, carrier: r.carrierCode, trackingNumber: r.trackingNumber, parcel: r.sendcloudParcelId } : { shipmentId: s.shipmentId, status: 'gone' } }),
        returns: (change.after as { returns?: unknown[] } | null)?.returns ?? [],
        // Paid but not recorded: nothing in Nexus to compare; carried as written so the undo names them.
        ...((change.after as { unrecorded?: unknown[] } | null)?.unrecorded ? { unrecorded: (change.after as { unrecorded: unknown[] }).unrecorded } : {}),
        ...((change.after as { unclear?: unknown[] } | null)?.unclear ? { unclear: (change.after as { unclear: unknown[] }).unclear } : {}),
      }
    },
    request(change) {
      const after = (change.after ?? {}) as { shipments?: Bought[]; returns?: unknown[]; unrecorded?: PaidNotRecorded[]; unclear?: Unclear[] }
      const voidable = (after.shipments ?? []).filter((s) => s.parcel)
      // A paid label that is not on its shipment is never left out silently: the undo refuses and names it.
      if (after.unrecorded?.length || after.unclear?.length) {
        return {
          refusal: `This buy cannot be undone from Nexus: ${[after.unrecorded?.length && paidNotRecordedWarning(after.unrecorded), after.unclear?.length && unclearWarning(after.unclear)].filter(Boolean).join(' ')}`
            + (voidable.length ? ` The recorded Sendcloud labels can be voided with void-shipping-label: ${voidable.map((s) => s.shipmentId).join(', ')}.` : ''),
        }
      }
      if (!voidable.length) return { refusal: 'None of these labels can be voided from Nexus (only Sendcloud parcels can; Amazon Buy Shipping and return labels cannot).' }
      return { tool: 'void-shipping-label', args: { shipmentIds: voidable.map((s) => s.shipmentId) } }
    },
  },
  description:
    'Buy carrier labels for shipments of this business that have none yet (Sendcloud, Amazon Buy Shipping; MANUAL makes '
    + 'none), or a prepaid Sendcloud return label for a return. Costs money in live mode: the preview gives each label\'s '
    + 'service and price, the total and whether each carrier is live or a dry run. picked: the rate the person chose from '
    + 'shipping-rates. A label is bought with that service at that price, or not at all; a return label too: at the price of the preview or below. '
    + `Refused while an earlier purchase for the shipment has no clear answer. Never for an order Amazon ships. ${ASK_FIRST_WORDS} Always `
    + 'waits for a person: approved in Nexus, or confirmed in Claude inside the business\'s limits. Undo voids the '
    + 'Sendcloud labels while the carrier allows it.',
  handler: (args, ctx) => previewBuy(args as BuyArgs, ctx),
  async execute(args, ctx) {
    const a = args as BuyArgs
    const checked = await freshOrStale(() => previewBuy(a, ctx), ctx, ['labels', 'returnLabels', 'modes'], 'a shipment, a price or a carrier mode')
    if ('refusal' in checked) return checked.refusal
    const bought: Bought[] = []
    const before: Array<{ shipmentId: string; status: string }> = []
    const failed: Array<{ id: string; error: string }> = []
    const unrecorded: PaidNotRecorded[] = []
    const returns: Array<{ returnId: string; trackingNumber: string | null; testLabel?: true }> = []
    const unclear: Unclear[] = []
    // A throw can come after the carrier was asked: then nobody knows, and the labels bought before it must still be told.
    const asked = async (work: Promise<RouteAnswer>) => work.catch((error: unknown) => new RouteAnswer(500, { error: error instanceof Error ? error.message : String(error) }))
    // `notPaid` stood in the preview: the person who said yes has read it.
    for (const { shipmentId: id, rate, weightNote, notPaid } of (checked.fresh.preview as { labels: LabelLine[] }).labels) {
      const prior = await prisma.shipment.findFirst({ where: { id }, select: { status: true } })
      const answer = await asked(printShipmentLabel(id, toolLog, { ...(rate ? { ...rate, exactPrice: true } : {}), ...(notPaid ? { notPaidOk: true } : {}) }))
      if (!answer.ok && answer.body?.code === 'LABEL_BOUGHT_STATE_CHANGED') {
        unrecorded.push({
          shipmentId: id, carrier: answer.body.carrier, carrierShipmentId: answer.body.carrierShipmentId ?? null,
          trackingNumber: answer.body.trackingNumber ?? null, held: answer.body.held === true, error: answer.body.error,
        })
        continue
      }
      if (answer.status === 500 || (answer.status === 502 && answer.body?.code === 'LABEL_STATE_UNKNOWN')) { unclear.push({ id, error: answer.body.error }); continue }
      if (!answer.ok) { failed.push({ id, error: `${answer.body?.error ?? answer.status}${answer.body?.code === 'PRICE_CHANGED' && weightNote ? ` ${weightNote}` : ''}` }); continue }
      before.push({ shipmentId: id, status: prior?.status ?? 'DRAFT' })
      bought.push({ shipmentId: id, status: answer.body.status, carrier: answer.body.carrierCode, trackingNumber: answer.body.trackingNumber ?? null, parcel: answer.body.sendcloudParcelId ?? null })
    }
    // At the price that was approved, or not at all.
    for (const { returnId: id, estimatedEur } of (checked.fresh.preview as { returnLabels: Array<{ returnId: string; estimatedEur: number | null }> }).returnLabels) {
      const answer = await asked(generateReturnLabel(id, toolLog, undefined, { cents: estimatedEur === null ? null : Math.round(estimatedEur * 100) }))
      // No answer, or a 5xx of Sendcloud: the return parcel may be made. Only its 4xx is a clear no.
      if (!answer.ok && !(answer.status >= 400 && answer.status < 500)) { unclear.push({ id, error: answer.body?.error ?? String(answer.status) }); continue }
      if (!answer.ok) { failed.push({ id, error: answer.body?.error ?? String(answer.status) }); continue }
      returns.push({ returnId: id, trackingNumber: answer.body?.return?.returnTrackingNumber ?? null, ...(answer.body?.dryRun ? { testLabel: true } : {}) })
    }
    // What was bought is recorded (money left; it can be voided where the carrier allows); what failed is said.
    // A label paid but not recorded is money that left: never "No label bought", never under `failed`.
    if (!bought.length && !returns.length && !unrecorded.length && !unclear.length) return { ok: false, error: `No label bought: ${failed.map((f) => `${f.id} (${f.error})`).join('; ')}` }
    return {
      ok: true,
      data: {
        bought: bought.length, returnLabels: returns.length, failed, modes: carrierModes(), labels: bought,
        ...(unrecorded.length ? { paidNotRecorded: unrecorded } : {}), ...(unclear.length ? { unclear } : {}),
        ...(unrecorded.length || unclear.length ? { warning: [unrecorded.length && paidNotRecordedWarning(unrecorded), unclear.length && unclearWarning(unclear)].filter(Boolean).join(' ') } : {}),
      },
      change: { before: { shipments: before }, after: { shipments: bought, returns, ...(unrecorded.length ? { unrecorded } : {}), ...(unclear.length ? { unclear } : {}) } },
    }
  },
}

// ── void-shipping-label ─────────────────────────────────────────────────────────────────────────────

const voidInput = z.object({
  action: z.enum(['void', 'checked']).default('void').describe('void (ask Sendcloud to cancel the label) or checked (after a void with no clear answer: say what a person saw at the carrier)'),
  shipmentIds: ids(`void: shipments whose Sendcloud label to void (at most ${MAX_LABELS}); checked: the one shipment that was looked up`, MAX_LABELS),
  found: z.enum(['voided', 'not-voided']).optional().describe('checked only: voided (the label is gone at the carrier) or not-voided (it still stands). Only what a person saw there, never a guess'),
})
type VoidArgs = z.infer<typeof voidInput>

async function previewVoid(a: VoidArgs): Promise<ToolResult> {
  if (!unique(a.shipmentIds)) return { ok: false, error: 'A shipment is named twice. Nothing was queued.' }
  const rows = await prisma.shipment.findMany({
    where: { id: { in: a.shipmentIds }, deletedAt: null },
    select: { id: true, status: true, carrierCode: true, trackingNumber: true, sendcloudParcelId: true, carrierShipmentId: true, order: { select: { channelOrderId: true } } },
  })
  const missing = a.shipmentIds.filter((id) => !rows.some((r) => r.id === id))
  if (missing.length) return { ok: false, error: `Shipment not found: ${missing.join(', ')}. Nothing was queued.` }
  const checking = a.action === 'checked'
  if (checking && a.shipmentIds.length > 1) return { ok: false, error: 'checked takes one shipment at a time: each label is looked up on its own. Nothing was queued.' }
  if (checking !== (a.found !== undefined)) return { ok: false, error: `${checking ? 'checked needs found: what did the person see at the carrier, voided or not-voided?' : 'found is only for action checked.'} Nothing was queued.` }
  const open = await voidUnconfirmedIds(prisma, rows)
  for (const row of rows) {
    const which = `Shipment ${row.id}${row.order ? ` (order ${row.order.channelOrderId})` : ''}`
    if (row.status !== 'LABEL_PRINTED') return { ok: false, error: `${which} is ${row.status}: only a printed label that has not left can be voided. Nothing was queued.` }
    if (checking) {
      if (!open.has(row.id)) return { ok: false, error: `${which} has no void that waits for a check. Nothing was queued.` }
      continue
    }
    if (open.has(row.id)) return { ok: false, error: `${which}: an earlier void has no clear answer. A person looks at the carrier first, then use action checked with what they found. Nothing was queued.` }
    if (!row.sendcloudParcelId) return { ok: false, error: `${which} has no Sendcloud parcel: its label (${row.carrierCode}) cannot be voided from Nexus. Nothing was queued.` }
  }
  return {
    ok: true,
    preview: {
      action: checking ? 'void-label-checked' : 'void-shipping-label',
      ...(checking ? { found: a.found } : {}),
      labels: a.shipmentIds.map((id) => { const r = rows.find((row) => row.id === id)!; return { shipmentId: id, orderNumber: r.order?.channelOrderId ?? null, carrier: r.carrierCode, trackingNumber: r.trackingNumber, parcel: r.sendcloudParcelId } }),
      modes: carrierModes(),
      note: !checking
        ? 'Asks Sendcloud to cancel each parcel; it refuses once the carrier has it. The shipment goes back to packed (or draft) for a new label.'
        : a.found === 'voided'
          ? 'Nexus writes down that the label is gone at the carrier: the shipment goes back to packed (or draft) and a new label can be bought for it. No carrier is asked. When this is wrong, two labels are paid.'
          : 'Nexus writes down that the label still stands: the parcel can be shipped with it, or voided again. No carrier is asked.',
    },
  }
}

const voidShippingLabel: AgentTool = {
  name: 'void-shipping-label',
  title: 'Void shipping labels',
  input: voidInput,
  requires: [F.outboundManage, F.ordersFulfill],
  category: 'fulfillment',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  alwaysPerson: true,
  openWorld: true,
  reversibility: 'partial',
  maxClaudeTrust: 'confirm',
  undo: {
    async current(change) {
      const after = (change.after ?? {}) as { shipments?: Array<{ shipmentId: string; status: string }> }
      const rows = await prisma.shipment.findMany({ where: { id: { in: (after.shipments ?? []).map((s) => s.shipmentId) } }, select: { id: true, status: true } })
      return { shipments: (after.shipments ?? []).map((s) => ({ shipmentId: s.shipmentId, status: rows.find((r) => r.id === s.shipmentId)?.status ?? 'gone' })) }
    },
    request(change) {
      const after = (change.after ?? {}) as { shipments?: Array<{ shipmentId: string }> }
      if ((change.before as { found?: unknown } | null)?.found) return { refusal: 'This wrote down what a person saw at the carrier. It is not taken back from Claude: correct it in Nexus.' }
      if (!after.shipments?.length) return { refusal: 'This change voided no label.' }
      return { tool: 'buy-shipping-label', args: { shipmentIds: after.shipments.map((s) => s.shipmentId) } }
    },
  },
  description:
    'Void Sendcloud labels of this business that have not left yet: the parcel is cancelled at Sendcloud (refused once '
    + 'the carrier has it) and the shipment goes back for a new label. When the carrier gave no clear answer, a person looks '
    + 'there, and action checked writes down what they found (no undo). Always waits for a person: approved in Nexus or '
    + 'confirmed in Claude. Undo buys new labels (a new cost, approved again).',
  handler: (args) => previewVoid(args as VoidArgs),
  async execute(args, ctx) {
    const a = args as VoidArgs
    const checked = await freshOrStale(() => previewVoid(a), ctx, ['action', 'found', 'labels', 'modes'], 'a label')
    if ('refusal' in checked) return checked.refusal
    if (a.action === 'checked') {
      const [shipmentId] = a.shipmentIds
      const answer = await confirmVoidChecked(shipmentId, { found: a.found }, toolLog, { userId: ctx.userId })
      if (!answer.ok) return { ok: false, error: answer.body?.error ?? String(answer.status) }
      const shipments = [{ shipmentId, status: answer.body.status as string }]
      return { ok: true, data: { found: a.found, shipments }, change: { before: { found: a.found, shipments: [{ shipmentId, status: 'LABEL_PRINTED' }] }, after: { shipments } } }
    }
    const voided: Array<{ shipmentId: string; status: string }> = []
    const unclear: Unclear[] = []
    const before: Array<Record<string, unknown>> = []
    const failed: Array<{ id: string; error: string }> = []
    for (const label of (checked.fresh.preview as { labels: Array<{ shipmentId: string; trackingNumber: string | null; parcel: string | null }> }).labels) {
      const answer = await voidShipmentLabel(label.shipmentId, toolLog, { userId: ctx.userId })
      if (answer.body?.code === 'VOID_STATE_UNKNOWN') { unclear.push({ id: label.shipmentId, error: answer.body.error }); continue }
      if (!answer.ok) { failed.push({ id: label.shipmentId, error: answer.body?.error ?? String(answer.status) }); continue }
      before.push({ shipmentId: label.shipmentId, status: 'LABEL_PRINTED', trackingNumber: label.trackingNumber, parcel: label.parcel })
      voided.push({ shipmentId: label.shipmentId, status: answer.body.status })
    }
    const warning = unclear.length ? `Not sure that ${unclear.length > 1 ? 'these labels are' : 'this label is'} voided: ${unclear.map((u) => `${u.id} (${u.error})`).join('; ')}. A person looks at the carrier, then use action checked with what they found.` : null
    if (!voided.length) return { ok: false, error: [warning, failed.length && `No label voided: ${failed.map((f) => `${f.id} (${f.error})`).join('; ')}`].filter(Boolean).join(' ') }
    return { ok: true, data: { voided: voided.length, failed, ...(warning ? { unclear, warning } : {}), modes: carrierModes() }, change: { before: { shipments: before }, after: { shipments: voided } } }
  },
}

// ── confirm-shipment ────────────────────────────────────────────────────────────────────────────────

const confirmInput = z.object({
  shipments: z.array(z.object({
    shipmentId: z.string().trim().min(1).max(64).describe('Nexus shipment id'),
    trackingNumber: z.string().trim().min(1).max(100).optional().describe("a MANUAL-carrier shipment's tracking number (a carrier label has its own)"),
    trackingUrl: z.string().trim().url().max(500).optional().describe('its tracking page, if the carrier has one'),
    carrierName: z.string().trim().min(1).max(100).optional().describe('which carrier a MANUAL shipment travels with'),
  })).min(1).max(MAX_LABELS).describe(`the shipments that left (at most ${MAX_LABELS})`),
  takeAlong: takeAlongArg('the shipmentIds of shipments', MAX_LABELS),
})
type ConfirmArgs = z.infer<typeof confirmInput>

/** How a shipment's tracking reaches its channel once it is marked shipped. */
function uploadPlan(carrier: string, channel: string, tracking: string | null): string {
  if (carrier === 'SENDCLOUD') return "the carrier's first scan sends it (Sendcloud), not this change"
  if (carrier === 'AMAZON_BUY_SHIPPING') return 'Amazon has it already (Buy Shipping)'
  if (!(TRACKING_UPLOAD_CHANNELS as readonly string[]).includes(channel)) return trackingUploadMode(channel)
  return tracking ? `uploaded to ${channel}: ${trackingUploadMode(channel)}` : 'no tracking number: nothing is uploaded'
}

async function previewConfirm(a: ConfirmArgs): Promise<ToolResult> {
  const named = a.shipments.map((s) => s.shipmentId)
  if (!unique(named)) return { ok: false, error: 'A shipment is named twice. Nothing was queued.' }
  const rows = await prisma.shipment.findMany({
    where: { id: { in: named }, deletedAt: null },
    select: { id: true, status: true, carrierCode: true, trackingNumber: true, labelUrl: true, sendcloudParcelId: true, carrierShipmentId: true, order: { select: { id: true, channel: true, channelOrderId: true, fulfillmentMethod: true, ...WAIT_SELECT } } },
  })
  const missing = named.filter((id) => !rows.some((r) => r.id === id))
  if (missing.length) return { ok: false, error: `Shipment not found: ${missing.join(', ')}. Nothing was queued.` }
  const stray = strayTakeAlong(a.takeAlong, named, 'shipments')
  if (stray) return { ok: false, error: `${stray} Nothing was queued.` }
  const asks = await readAsks(rows.map((row) => row.order))
  const shipments = []
  for (const item of a.shipments) {
    const row = rows.find((r) => r.id === item.shipmentId)!
    const which = `Shipment ${row.id}${row.order ? ` (order ${row.order.channelOrderId})` : ''}`
    if (!row.order) return { ok: false, error: `${which} has no order. Nothing was queued.` }
    if (await amazonFulfilledRefusal(prisma, row.order)) return { ok: false, error: `${which}: Amazon ships this order (FBA or Multi-Channel Fulfilment); Nexus confirms nothing for it. Nothing was queued.` }
    const waits = waitRefusal(row.order)
    if (waits) return { ok: false, error: `${which}: ${waits.body.error} Nothing was queued.` }
    // K5 — as the one writer ships (ship-shipment.service.ts): a labelled shipment, or one with no paid label that is
    // MANUAL or has a tracking number (DRAFT…PACKED).
    if (row.status !== 'LABEL_PRINTED' && !shipsWithoutLabel({ ...row, trackingNumber: item.trackingNumber ?? row.trackingNumber })) {
      return { ok: false, error: `${which} is ${row.status}: only a labelled shipment, or a MANUAL one before its label, is marked shipped. Nothing was queued.` }
    }
    if (item.trackingNumber && row.carrierCode !== 'MANUAL') return { ok: false, error: `${which}: a ${row.carrierCode} label carries its own tracking number. Nothing was queued.` }
    if (asks.staysOut(row.order, !!a.takeAlong?.includes(row.id))) continue
    const tracking = item.trackingNumber ?? row.trackingNumber
    shipments.push({ shipmentId: row.id, orderNumber: row.order.channelOrderId, channel: row.order.channel, carrier: row.carrierCode, status: row.status, trackingNumber: tracking, upload: uploadPlan(row.carrierCode, row.order.channel, tracking) })
  }
  if (!shipments.length) return { ok: false, error: `Nothing to confirm. ${asks.refusal()} Nothing was queued.` }
  return {
    ok: true,
    preview: {
      action: 'confirm-shipment',
      shipments,
      ...asks.fields(),
      note: 'Marks the shipments shipped and sends each MANUAL tracking number to its channel (the channel tells the buyer). Cannot be undone.',
      stock: shipments.every((s) => takesStockAtShip(s.channel))
        ? 'The stock each order holds for these shipments leaves now.'
        : shipments.some((s) => takesStockAtShip(s.channel))
          ? 'The stock of the own orders leaves now. For the others it leaves when the channel reports the order shipped.'
          : 'No stock moves now: it leaves when the channel reports the order shipped.',
    },
  }
}

const confirmShipment: AgentTool = {
  name: 'confirm-shipment',
  title: 'Confirm shipments',
  input: confirmInput,
  requires: [F.outboundManage, F.ordersFulfill],
  category: 'fulfillment',
  riskTier: 'high',
  readOnly: false,
  // Round 36 — after Claude read words of a buyer a person decides (outside-words.ts): the channel and the buyer are told that it left, and there is no way back.
  afterOutsideWords: 'person',
  alwaysAsk: true,
  openWorld: true,
  reversibility: 'none',
  maxClaudeTrust: 'ask',
  description:
    'Mark shipments of this business shipped, with the tracking number of a MANUAL-carrier shipment: its tracking is '
    + 'uploaded to the channel (live or a dry run, as the preview says per channel; a Sendcloud parcel\'s goes with the '
    + `carrier's first scan). Never for an order Amazon ships. ${ASK_FIRST_WORDS} Always waits for a person to approve it in Nexus; it `
    + 'cannot be undone (the channel and the buyer are told).',
  handler: (args) => previewConfirm(args as ConfirmArgs),
  async execute(args, ctx) {
    const a = args as ConfirmArgs
    const fresh = await previewConfirm(a)
    if (!fresh.ok) return fresh
    const stale = staleRefusal(ctx.approvedPreview, fresh.preview, ['shipments', 'stock'], 'a shipment')
    if (stale) return { ok: false, error: stale }
    const done: Array<{ shipmentId: string; uploaded: boolean }> = []
    const failed: Array<{ id: string; error: string }> = []
    const going = new Set((fresh.preview as { shipments: Array<{ shipmentId: string }> }).shipments.map((one) => one.shipmentId))
    for (const item of a.shipments.filter((one) => going.has(one.shipmentId))) {
      if (item.trackingNumber) {
        const set = await setManualTrackingNumber(item.shipmentId, item)
        if (!set.ok) { failed.push({ id: item.shipmentId, error: set.body?.error ?? String(set.status) }); continue }
      }
      const shipped = await markShipmentShipped(item.shipmentId, toolLog, 'agent')
      if (!shipped.ok) { failed.push({ id: item.shipmentId, error: shipped.body?.error ?? String(shipped.status) }); continue }
      const uploads = await prisma.trackingMessageLog.count({ where: { shipmentId: item.shipmentId } })
      done.push({ shipmentId: item.shipmentId, uploaded: uploads > 0 })
    }
    if (!done.length) return { ok: false, error: `Nothing was confirmed: ${failed.map((f) => `${f.id} (${f.error})`).join('; ')}` }
    return { ok: true, data: { confirmed: done, failed }, change: { before: { shipments: (fresh.preview as { shipments: unknown[] }).shipments }, after: { shipments: done } } }
  },
}

// ── schedule-pickup (07 O17) ────────────────────────────────────────────────────────────────────────

const PICKUP_CARRIERS = ['MANUAL', 'SENDCLOUD'] as const
const pickupInput = z.object({
  action: z.enum(['book', 'cancel']).default('book').describe('book (a new pickup: carrier and date) or cancel (a booked one: only pickupId)'),
  pickupId: z.string().trim().min(1).max(64).optional().describe('cancel: the pickup id from outbound-today, view pickups'),
  carrier: z.enum(PICKUP_CARRIERS).optional().describe('book: MANUAL (recorded in Nexus; you book it with the carrier) or SENDCLOUD (Sendcloud is asked for the pickup)'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('book: the pickup day, YYYY-MM-DD: today up to 30 days ahead'),
  warehouseId: z.string().trim().min(1).max(64).optional().describe("the Nexus id of the warehouse the parcels are collected from; omit for the default one (the preview names the warehouse it chose)"),
  windowStart: z.string().regex(/^\d{2}:\d{2}$/).optional().describe('the earliest time, HH:MM'),
  windowEnd: z.string().regex(/^\d{2}:\d{2}$/).optional().describe('the latest time, HH:MM'),
  notes: z.string().trim().min(1).max(300).optional().describe('a note for the driver (no personal data)'),
  carrierCode: z.string().trim().toLowerCase().min(2).max(40).optional().describe('SENDCLOUD only: the code of the carrier that collects (e.g. brt, gls_it, poste_it, dhl_express, ups, dhl); omit when the account has one pickup carrier, else the dry run lists them as "BRT (brt), DHL Express (dhl_express)"'),
  contractId: z.coerce.number().int().positive().optional().describe('SENDCLOUD only, with carrierCode: the Sendcloud contract, only when the account has several contracts with that carrier (the dry run lists them)'),
})
type PickupArgs = z.infer<typeof pickupInput>
type BookArgs = PickupArgs & { carrier: (typeof PICKUP_CARRIERS)[number]; date: string }

const DAY_MS = 86_400_000
const pickupMode = (carrier: string) => carrier === 'SENDCLOUD'
  ? (process.env.NEXUS_ENABLE_SENDCLOUD_REAL === 'true' ? 'live: Sendcloud books the pickup with the carrier' : 'dry run: Sendcloud is not asked (NEXUS_ENABLE_SENDCLOUD_REAL off); the pickup is recorded with a mock reference')
  : 'recorded in Nexus only: book it with the carrier yourself'

/** A phone for the approval preview: the country prefix and the last 3 digits ("+39 ••• ••• 123"). */
function maskPhone(raw: string | null): string | null {
  if (!raw) return null
  const norm = normalisePhone(raw)
  const phone = 'value' in norm && norm.value ? norm.value : raw.replace(/\s+/g, '')
  return phone.length <= 6 ? '••• ••• •••' : `${phone.slice(0, 3)} ••• ••• ${phone.slice(-3)}`
}

/** A booking Sendcloud did not answer (or Nexus could not save) leaves no pickup row: this audit row keeps the day closed. */
const PICKUP_UNCLEAR = 'pickup-booking-unclear'
const pickupKey = (carrier: string, warehouseId: string | null, date: string) => `${carrier}|${warehouseId ?? ''}|${date}`

type PickupView = { id: string; carrier: string; carrierCode: string | null; date: string | null; warehouse: string | null; carrierReference: string | null; status: string }

/** schedule-pickup, cancel: which pickup, and who is told. */
async function previewCancelPickup(a: PickupArgs): Promise<ToolResult> {
  const no = (error: string): ToolResult => ({ ok: false, error: `${error} Nothing was queued.` })
  const stray = Object.keys(a).filter((key) => !['action', 'pickupId', 'business'].includes(key) && a[key as keyof PickupArgs] !== undefined)
  if (stray.length) return no(`${stray.join(', ')}: not for cancel. It takes only pickupId.`)
  if (!a.pickupId) return no('cancel needs pickupId (outbound-today, view pickups).')
  const row = await prisma.pickupSchedule.findFirst({ where: { id: a.pickupId }, include: { carrier: { select: { code: true } } } })
  if (!row) return no('Pickup not found.')
  if (row.isRecurring) return no('This is a repeating pickup. Stop it on the Carriers page: Claude cancels one-time pickups only.')
  if (row.status !== 'ACTIVE') return no(`This pickup is ${row.status}${row.status === 'CANCELLATION_REQUESTED' ? ': Sendcloud is cancelling it with the carrier already' : ''}.`)
  const warehouse = row.warehouseId ? await prisma.warehouse.findFirst({ where: { id: row.warehouseId }, select: { code: true } }) : null
  const pickup: PickupView = { id: row.id, carrier: row.carrier.code, carrierCode: row.carrierCode, date: row.scheduledFor?.toISOString().slice(0, 10) ?? null, warehouse: warehouse?.code ?? null, carrierReference: row.externalRef, status: row.status }
  const real = !!row.externalRef?.trim() && !row.externalRef.startsWith('MOCK-PU-')
  return {
    ok: true,
    preview: {
      action: 'cancel-pickup', pickup,
      mode: row.carrier.code !== 'SENDCLOUD' ? 'in Nexus only: tell the carrier yourself'
        : !real ? 'in Nexus only: Sendcloud never booked it'
          : process.env.NEXUS_ENABLE_SENDCLOUD_REAL === 'true' ? 'live: Sendcloud is asked to cancel it with the carrier'
            : 'dry run: Sendcloud is not asked (NEXUS_ENABLE_SENDCLOUD_REAL off); the driver can still come',
      note: 'After a cancel nobody collects the parcels that day. To have it again, book a new pickup.',
    },
  }
}

/** schedule-pickup's dry run: the carrier, the day, the warehouse, and what is asked of whom. */
async function previewPickup(args: PickupArgs): Promise<ToolResult> {
  if (args.action === 'cancel') return previewCancelPickup(args)
  if (args.pickupId) return { ok: false, error: 'pickupId is only for action cancel. Nothing was queued.' }
  if (!args.carrier || !args.date) return { ok: false, error: 'book needs carrier (MANUAL or SENDCLOUD) and date. Nothing was queued.' }
  const a = args as BookArgs
  if (a.carrier !== 'SENDCLOUD' && (a.carrierCode || a.contractId)) {
    return { ok: false, error: `carrierCode and contractId choose a Sendcloud carrier; a ${a.carrier} pickup is booked with the carrier yourself, so leave them out. Nothing was queued.` }
  }
  if (a.contractId && !a.carrierCode) return { ok: false, error: 'contractId goes with carrierCode: name the carrier of that contract. Nothing was queued.' }
  const carrier = await prisma.carrier.findFirst({ where: { code: a.carrier }, select: { id: true, isActive: true } })
  if (!carrier || !carrier.isActive) return { ok: false, error: `Carrier ${a.carrier} is not connected in this business. Nothing was queued.` }
  const day = new Date(`${a.date}T12:00:00Z`)
  const today = new Date(new Date().toISOString().slice(0, 10) + 'T12:00:00Z')
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== a.date) return { ok: false, error: `${a.date} is not a date. Nothing was queued.` }
  if (day < today || day.getTime() - today.getTime() > 30 * DAY_MS) return { ok: false, error: `A pickup is booked for today up to 30 days ahead; ${a.date} is not. Nothing was queued.` }
  if (a.windowStart && a.windowEnd && a.windowEnd <= a.windowStart) return { ok: false, error: 'The window ends before it starts. Nothing was queued.' }
  const warehouse = a.warehouseId
    ? await prisma.warehouse.findFirst({ where: { id: a.warehouseId }, select: { id: true, code: true, name: true } })
    : await prisma.warehouse.findFirst({ where: { isDefault: true }, select: { id: true, code: true, name: true } })
  if (a.warehouseId && !warehouse) return { ok: false, error: `Warehouse not found: ${a.warehouseId}. Nothing was queued.` }
  const booked = await prisma.pickupSchedule.findFirst({
    where: { carrierId: carrier.id, isRecurring: false, status: 'ACTIVE', scheduledFor: { gte: new Date(`${a.date}T00:00:00Z`), lt: new Date(`${a.date}T23:59:59.999Z`) }, ...(warehouse ? { warehouseId: warehouse.id } : {}) },
    select: { externalRef: true },
  })
  if (booked) return { ok: false, error: `A ${a.carrier} pickup is booked for ${a.date} already${booked.externalRef ? ` (${booked.externalRef})` : ''}. Nothing was queued.` }
  if (await prisma.auditLog.count({ where: { entityType: 'PickupSchedule', action: PICKUP_UNCLEAR, entityId: pickupKey(a.carrier, warehouse?.id ?? null, a.date) } })) {
    return { ok: false, error: `An earlier booking for ${a.date} has no clear answer, so a driver may come already. A person looks in the Sendcloud panel first and, when there is none, books it on the Carriers page. Nothing was queued.` }
  }
  // Sendcloud: the pickup form's own checks (carrier, province, phone) now, so nobody approves a pickup that cannot run.
  let sendcloud: Record<string, unknown> | undefined
  if (a.carrier === 'SENDCLOUD') {
    const check = await checkSendcloudPickup({ warehouseId: warehouse?.id ?? null, carrierCode: a.carrierCode ?? null, contractId: a.contractId ?? null }, { listCodes: true })
    if ('body' in check) return { ok: false, error: check.body.error }
    const { chosen, warehouse: wh } = check
    sendcloud = {
      carrierCode: chosen.code, carrierName: chosen.name, contractId: chosen.contractId,
      warehouseProvince: wh?.provinceCode ?? null, warehousePhone: maskPhone(wh?.pickupPhone ?? null),
      // The full phone stays out of the preview; this short fingerprint stops the run when it changes after approval.
      warehousePhoneRef: wh?.pickupPhone ? createHash('sha256').update(wh.pickupPhone).digest('hex').slice(0, 8) : null,
    }
  }
  return {
    ok: true,
    preview: {
      action: 'schedule-pickup',
      pickup: { carrier: a.carrier, date: a.date, windowStart: a.windowStart ?? null, windowEnd: a.windowEnd ?? null, notes: a.notes ?? null, warehouse: warehouse ? { id: warehouse.id, code: warehouse.code, name: warehouse.name } : null, ...(sendcloud ? { sendcloud } : {}) },
      mode: pickupMode(a.carrier),
      note: 'A one-time pickup. A cancel is a request of its own, and the carrier can refuse it.',
    },
  }
}

const schedulePickupTool: AgentTool = {
  name: 'schedule-pickup',
  title: 'Book or cancel a carrier pickup',
  input: pickupInput,
  requires: [F.carriersManage],
  category: 'fulfillment',
  riskTier: 'medium',
  readOnly: false,
  alwaysAsk: true,
  alwaysPerson: true,
  openWorld: true,
  reversibility: 'none',
  maxClaudeTrust: 'ask',
  description:
    'Book a one-time carrier pickup for this business: SENDCLOUD (Sendcloud books it with the carrier; live or a dry run, '
    + 'as the preview says) or MANUAL (recorded in Nexus; you book it). Today up to 30 days ahead, from a warehouse; one '
    + 'per carrier, warehouse and day. SENDCLOUD: the dry run picks the carrier (carrierCode when the account has several; '
    + 'it lists them) and checks the warehouse\'s province and phone the carrier needs; those are set on the warehouse in Nexus, '
    + 'not here. cancel: one booked one-time pickup by its pickupId; the carrier can refuse it. Recurring pickups are set '
    + 'and stopped on the Carriers page. Always waits for a person in Nexus; neither is undone: book again or cancel.',
  handler: (args) => previewPickup(args as PickupArgs),
  async execute(args, ctx) {
    const a = args as BookArgs
    const checked = await freshOrStale(() => previewPickup(a), ctx, ['action', 'pickup', 'mode'], 'the pickup')
    if ('refusal' in checked) return checked.refusal
    if (a.action === 'cancel') {
      const before = (checked.fresh.preview as { pickup: PickupView }).pickup
      const answer = await cancelPickup(before.id, {}, toolLog)
      if (answer.status >= 500) return { ok: false, error: `Not sure that the pickup is cancelled: ${answer.body?.error ?? answer.status} Look in the Sendcloud panel before you ask again.` }
      if (!answer.ok) return { ok: false, error: answer.body?.error ?? String(answer.status) }
      const { pickup, message, carrierTold } = answer.body as { pickup: { status: string }; message: string; carrierTold: boolean }
      return { ok: true, data: { pickupId: before.id, status: pickup.status, carrierTold, message }, change: { before: { pickup: before }, after: { pickupId: before.id, status: pickup.status } } }
    }
    const p = checked.fresh.preview as { pickup: { warehouse: { id: string } | null; sendcloud?: { carrierCode: string; contractId: number } } }
    // The carrier the person approved (the preview is unchanged since approval, or freshOrStale refused above).
    const answer = await schedulePickup(a.carrier, {
      scheduledFor: `${a.date}T12:00:00.000Z`, warehouseId: p.pickup.warehouse?.id ?? null,
      windowStart: a.windowStart ?? null, windowEnd: a.windowEnd ?? null, notes: a.notes ?? null,
      ...(p.pickup.sendcloud ? { carrierCode: p.pickup.sendcloud.carrierCode, contractId: p.pickup.sendcloud.contractId } : {}),
    }, toolLog)
    const { pickup, externalRef, warnings } = (answer.body ?? {}) as { pickup?: { id: string; externalRef: string | null } | null; externalRef?: string; warnings?: string[] }
    if (answer.body?.outcomeUnknown || (answer.ok && !pickup)) {
      // Awaited, because it keeps the day closed. When it fails too, the answer below still says what Sendcloud did.
      await prisma.auditLog.create({ data: { userId: ctx.userId ?? null, entityType: 'PickupSchedule', entityId: pickupKey(a.carrier, p.pickup.warehouse?.id ?? null, a.date), action: PICKUP_UNCLEAR, metadata: { externalRef: externalRef ?? null, approvalId: ctx.approvalId ?? null } } })
        .catch((error: unknown) => toolLog.error({ err: error }, '[schedule-pickup] the unclear booking could not be written down'))
    }
    if (!answer.ok) return { ok: false, error: answer.body?.error ?? `not booked (${answer.status})` }
    // Sendcloud booked it, Nexus could not save the row: booked, never "failed".
    if (!pickup) return { ok: true, data: { pickupId: null, carrier: a.carrier, date: a.date, externalRef, warnings }, change: { before: { pickupId: null }, after: { pickupId: null, externalRef } } }
    return {
      ok: true,
      data: { pickupId: pickup.id, carrier: a.carrier, date: a.date, externalRef: pickup.externalRef, ...(warnings?.length ? { warnings } : {}) },
      change: { before: { pickupId: null }, after: { pickupId: pickup.id, externalRef: pickup.externalRef } },
    }
  },
}

export const SHIPPING_TOOLS: AgentTool[] = [createShipments, updateShipment, buyShippingLabel, voidShippingLabel, confirmShipment, schedulePickupTool]
