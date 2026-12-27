/**
 * Claude tools for fulfilment, PR 4 (plan docs/fulfillment-redesign/mcp-tools, Owner 2026-12-15) — the reads of the orders
 * this business ships itself. Each tool asks the service behind the page and counts nothing itself:
 *
 *   outbound-today   the day and the stages; shipments by tab; tracking uploads, failed and missing; pickups
 *   pick-batches     pick batches, one batch (what to pick, per order), the people a batch can be given to
 *   mcf-shipments    own orders Amazon ships from FBA stock (Multi-Channel Fulfilment)
 *
 * Buyers: none of these tools returns a buyer field (no name, e-mail, address, city or phone): an order is its number. The
 * masked buyer stays with order-detail, shipping-queue and shipment-detail, under their rights. A pickup's contact name,
 * phone and notes are left out too. What Amazon answered about an MCF request can quote the address, so `lastError` needs
 * orders.view, as in order-detail. Read only: nothing is written or queued, and no channel or carrier is called.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { PICK_BATCH_STATUSES } from '@nexus/shared/pick-batch'
import prisma from '../../../db.js'
import { likeEscaped } from '../../../lib/like-pattern.js'
import { DEFAULT_PAGE_SIZE, InvalidCursorError, MAX_CURSOR_LENGTH, MAX_PAGE_SIZE, pageSize } from '../../../lib/pagination/cursor.js'
import { listMCFShipments, MCF_DONE_STATUSES, mcfStatusCounts } from '../../amazon-mcf.service.js'
import { outboundPipeline, outboundToday } from '../../fulfillment/outbound-overview.service.js'
import { getPickBatch, listPickBatches, listPickers, PickBatchRefusal, type PickBatchView } from '../../fulfillment/pick-batch.service.js'
import { storedPickups } from '../../fulfillment/pickup.service.js'
import { romeKeyStart } from '../../fulfillment/ship-by-urgency.js'
import { EXCEPTION_REASONS, SHIPMENT_STAGES, shipmentsTab } from '../../fulfillment/shipment-read.service.js'
import { listMissingTrackingUploads, listTrackingUploads, TRACKING_UPLOAD_STATUSES } from '../../fulfillment/tracking-upload-read.service.js'
import { TRACKING_UPLOAD_CHANNELS } from '../../fulfillment/tracking-upload.service.js'
import type { AgentTool, ToolContext, ToolResult } from '../tool-types.js'
import { forClaude } from './fba-answer.js'
import { pager } from './supply-stock-read.tools.js'

const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value)
const word = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase().replace(/-/g, '_') : value)
const idArg = z.string().trim().min(1).max(64)
const day = z.string().trim().refine((value) => romeKeyStart(value) !== null, 'a date, e.g. 2026-12-16')
const limitArg = (what: string) => z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional().describe(`${what} per page (default ${DEFAULT_PAGE_SIZE}, max ${MAX_PAGE_SIZE})`)
const cursorArg = z.string().min(1).max(MAX_CURSOR_LENGTH).optional().describe('nextCursor from the previous page, with the same filters; omit it for the first page')
const NESTED_CAP = 100
/** The first rows, and how many are not shown. */
const some = <T>(rows: readonly T[], cap = NESTED_CAP) => ({ shown: rows.slice(0, cap), ...(rows.length > cap ? { moreNotShown: rows.length - cap } : {}) })

class Wrong extends Error {}

async function pageRead(ctx: ToolContext, work: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return { ok: true, data: await forClaude(await work(), ctx) }
  } catch (error) {
    if (error instanceof InvalidCursorError) return { ok: false, error: `The cursor is wrong: ${error.message}` }
    if (error instanceof PickBatchRefusal || error instanceof Wrong) return { ok: false, error: error.message }
    throw error
  }
}

const read = { category: 'fulfillment', riskTier: 'low', readOnly: true, openWorld: false } as const satisfies Partial<AgentTool>

// ── outbound-today ────────────────────────────────────────────────────────────────────────────────────

const VIEWS = ['today', 'shipments', 'tracking', 'tracking_missing', 'pickups'] as const
/** The Shipments screen's tabs; the bin is not shown to Claude (as in shipment-detail). */
const TABS = ['label_to_buy', 'label_printed', 'in_transit', 'delivered', 'exceptions'] as const
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

const outboundInput = z.object({
  view: z.preprocess(word, z.enum(VIEWS)).optional()
    .describe('today (default: the day and the count per stage), shipments (one tab), tracking (uploads of tracking numbers to the channels), tracking_missing (left, but no upload was made), pickups (carrier pickups)'),
  tab: z.preprocess(word, z.enum(TABS)).optional().describe('shipments: the tab (default exceptions)'),
  stages: z.array(z.preprocess(word, z.enum(SHIPMENT_STAGES))).min(1).max(SHIPMENT_STAGES.length).optional().describe('shipments, tab label_to_buy: only these stages'),
  reasons: z.array(z.preprocess(upper, z.enum(EXCEPTION_REASONS as unknown as [string, ...string[]]))).min(1).max(EXCEPTION_REASONS.length).optional().describe('shipments, tab exceptions: only these reasons'),
  statuses: z.array(z.preprocess(upper, z.enum(TRACKING_UPLOAD_STATUSES))).min(1).max(TRACKING_UPLOAD_STATUSES.length).optional()
    .describe('tracking: only these upload statuses (default FAILED and DEAD_LETTER = given up)'),
  channel: z.preprocess(upper, z.enum(['AMAZON', 'EBAY', 'SHOPIFY', 'WOOCOMMERCE', 'ETSY', 'MANUAL'])).optional().describe('shipments and tracking: only this channel'),
  dateFrom: day.optional().describe('from this day, Rome time: the shipment or upload was made (tracking_missing: the parcel left; default the last 30 days)'),
  dateTo: day.optional().describe('to this day, included'),
  search: z.string().trim().min(1).max(100).optional().describe('shipments and tracking: an order number, a tracking number or a SKU'),
  limit: limitArg('rows'),
  cursor: cursorArg,
})
type OutboundArgs = z.infer<typeof outboundInput>

/** Which view each filter belongs to: a filter that would do nothing is refused, not ignored. */
const FILTER_VIEWS: Partial<Record<keyof OutboundArgs, readonly (typeof VIEWS)[number][]>> = {
  tab: ['shipments'], stages: ['shipments'], reasons: ['shipments'], statuses: ['tracking'],
  channel: ['shipments', 'tracking', 'tracking_missing'], dateFrom: ['shipments', 'tracking', 'tracking_missing'], dateTo: ['shipments', 'tracking', 'tracking_missing'],
  search: ['shipments', 'tracking', 'tracking_missing'], limit: ['shipments', 'tracking', 'tracking_missing'], cursor: ['shipments', 'tracking', 'tracking_missing'],
}

const lineOf = (it: { sku: string; quantity: number; title: string | null; variant: string | null }) => ({ sku: it.sku, quantity: it.quantity, title: it.title, variant: it.variant })

async function outboundView(a: OutboundArgs, ctx: ToolContext) {
  const view = a.view ?? 'today'
  for (const [name, views] of Object.entries(FILTER_VIEWS)) {
    if (a[name as keyof OutboundArgs] !== undefined && !views.includes(view)) throw new Wrong(`${name} works only with view ${views.join(' or ')}.`)
  }
  if (view === 'today') {
    const [today, pipeline] = await Promise.all([outboundToday(), outboundPipeline()])
    return { today, stages: pipeline }
  }
  if (view === 'pickups') {
    if (!ctx.can(F.carriersManage)) throw new Wrong('Pickups need carriers.manage, which you do not hold in this business.')
    const rows = await storedPickups()
    const warehouses = await prisma.warehouse.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => (r.warehouseId ? [r.warehouseId] : [])))] } }, select: { id: true, code: true } })
    return {
      pickups: some(rows.map((r) => ({
        id: r.id, carrier: r.carrier.code, carrierCode: r.carrierCode, warehouse: warehouses.find((w) => w.id === r.warehouseId)?.code ?? null, status: r.status,
        scheduledFor: r.scheduledFor, everyWeekOn: r.isRecurring ? DAYS.filter((_, i) => ((r.daysOfWeek ?? 0) & (1 << i)) !== 0) : null,
        windowStart: r.windowStart, windowEnd: r.windowEnd, carrierReference: r.externalRef, lastSentAt: r.lastDispatchAt, lastError: r.lastDispatchErr,
      }))),
    }
  }
  const tab = a.tab ?? 'exceptions'
  if (a.stages && tab !== 'label_to_buy') throw new Wrong('stages works only with tab label_to_buy.')
  if (a.reasons && tab !== 'exceptions') throw new Wrong('reasons works only with tab exceptions.')
  const pages = pager('outbound-today', a)
  const at = pages.at ? Number(pages.at) : 1
  // Both days whole, Rome time.
  const from = a.dateFrom ? romeKeyStart(a.dateFrom)!.toISOString() : undefined
  const to = a.dateTo ? new Date(romeKeyStart(a.dateTo, 1)!.getTime() - 1).toISOString() : undefined
  if (from && to && from > to) throw new Wrong('dateFrom is after dateTo.')
  const q = { page: at, pageSize: pageSize(a.limit), channel: a.channel, search: a.search ? likeEscaped(a.search) : undefined }
  const next = (out: { totalPages?: number; total: number; pageSize: number }) => pages.next(at * out.pageSize < out.total ? String(at + 1) : null)

  if (view === 'shipments') {
    const out = await shipmentsTab({ ...q, dateFrom: from, dateTo: to, stage: a.stages?.join(','), reason: a.reasons?.join(',') }, tab)
    const { bin: _bin, ...tabs } = out.counts.tabs
    return {
      tab, total: out.total, tabs, nextCursor: next(out),
      shipments: out.items.map((s) => ({
        shipmentId: s.id, status: s.status, why: s.exceptionReason, ...(s.askFirst ? { askFirst: s.askFirst } : {}),
        order: s.order && { id: s.order.id, channelOrderId: s.order.channelOrderId, channel: s.order.channel, marketplace: s.order.marketplace, isPrime: s.order.isPrime, isBusinessOrder: s.order.isBusinessOrder },
        warehouse: s.warehouse?.code ?? null, carrier: s.carrierCode, service: s.serviceName, trackingNumber: s.trackingNumber,
        createdAt: s.createdAt, pickedAt: s.pickedAt, packedAt: s.packedAt, labelPrintedAt: s.labelPrintedAt, shippedAt: s.shippedAt, deliveredAt: s.deliveredAt,
        lastScan: s.lastTrackingCode ? { code: s.lastTrackingCode, at: s.lastTrackingAt } : null,
        voidNotConfirmed: s.voidUnconfirmed,
        trackingUpload: s.trackingUpload && { status: s.trackingUpload.status, attempts: s.trackingUpload.attemptCount, lastError: s.trackingUpload.lastError, nextAttemptAt: s.trackingUpload.nextAttemptAt },
        lines: s.items.map(lineOf),
      })),
    }
  }
  if (a.channel && !(TRACKING_UPLOAD_CHANNELS as readonly string[]).includes(a.channel)) throw new Wrong(`Nexus sends tracking numbers only to ${TRACKING_UPLOAD_CHANNELS.join(', ')}.`)
  if (view === 'tracking') {
    const out = await listTrackingUploads({ ...q, from, to, status: (a.statuses ?? ['FAILED', 'DEAD_LETTER']).join(',') })
    return {
      total: out.total, counts: out.counts, countsByChannel: out.countsByChannel, sending: out.mode, nextRunAt: out.nextRunAt, nextCursor: next(out),
      uploads: out.items.map((r) => ({
        uploadId: r.id, shipmentId: r.shipmentId, orderId: r.orderId, channelOrderId: r.channelOrderId, channel: r.channel, marketplace: r.marketplace, status: r.status,
        attempts: r.attemptCount, maxAttempts: r.maxAttempts, nextAttemptAt: r.nextAttemptAt, lastAttemptedAt: r.lastAttemptedAt, lastError: r.lastError, lastErrorCode: r.lastErrorCode,
        trackingNumber: r.trackingNumber, carrier: r.trackingCarrier ?? r.carrierCode, service: r.serviceName, shippedAt: r.shippedAt, createdAt: r.createdAt, sentAt: r.sentAt, lines: r.items.map(lineOf),
      })),
    }
  }
  const out = await listMissingTrackingUploads({ ...q, from, to })
  return {
    total: out.total, window: out.window, sending: out.mode, nextCursor: next(out),
    shipments: out.items.map((r) => ({
      shipmentId: r.shipmentId, orderId: r.orderId, channelOrderId: r.channelOrderId, channel: r.channel, marketplace: r.marketplace, status: r.shipmentStatus,
      trackingNumber: r.trackingNumber, carrier: r.trackingCarrier ?? r.carrierCode, service: r.serviceName, shippedAt: r.shippedAt, lines: r.items.map(lineOf),
    })),
  }
}

const outboundTodayTool: AgentTool = {
  ...read,
  name: 'outbound-today',
  title: 'Outbound today',
  input: outboundInput,
  requires: [F.outboundManage],
  description:
    'The orders this business ships itself, as the Outbound pages count them. today: what was picked, packed, labelled and shipped, what is due, and the count '
    + 'per stage (late ones too). shipments: one tab (label_to_buy, label_printed, in_transit, delivered, exceptions) with why a parcel is an exception, and askFirst: why a person must look at its order first. tracking: '
    + 'tracking numbers a channel did not take, with the error. tracking_missing: parcels that left with no upload. pickups: carrier pickups (needs carriers.manage). '
    + 'No buyer data: see shipment-detail for one shipment. Reads only; no carrier or channel is called.',
  handler: (args, ctx) => pageRead(ctx, () => outboundView(args as OutboundArgs, ctx)),
}

// ── pick-batches ──────────────────────────────────────────────────────────────────────────────────────

const batchView = (b: PickBatchView) => ({
  batchId: b.id, code: b.code, version: b.version, warehouse: b.warehouse.code, status: b.status, mode: b.mode, picker: b.assignedToName,
  shipments: b.shipments, units: b.units, onHold: b.held, notes: b.notes, createdAt: b.createdAt, startedAt: b.startedAt, pickedAt: b.pickedAt, cancelledAt: b.cancelledAt,
})

const pickBatches: AgentTool = {
  ...read,
  name: 'pick-batches',
  title: 'Pick batches',
  input: z.object({
    batchId: idArg.optional().describe('one batch, by id: what to pick (one row per SKU, in walking order) and its shipments'),
    pickers: z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean()).optional().describe('true: the people a batch can be given to'),
    statuses: z.array(z.preprocess(upper, z.enum(PICK_BATCH_STATUSES))).min(1).max(PICK_BATCH_STATUSES.length).optional().describe('only these statuses'),
    limit: limitArg('batches'),
    cursor: cursorArg,
  }),
  requires: [F.inventoryView],
  description:
    'Pick batches: shipments picked together. Without batchId: the newest first, with the count per status. With batchId: the pile to pick (SKU, units, shelf and bin, '
    + 'what is there) and its shipments, with those on hold. pickers: the active people of this business. No buyer data. Reads only: update-pick-batch changes one.',
  handler: (args, ctx) => pageRead(ctx, async () => {
    const a = args as { batchId?: string; pickers?: boolean; statuses?: string[]; limit?: number }
    if (a.batchId && (a.pickers || a.statuses)) throw new Wrong('Name one: batchId, pickers or statuses.')
    if (a.pickers) {
      const { pickers, total } = await listPickers()
      return { pickers, total }
    }
    if (a.batchId) {
      const { batch, pile, orders } = await getPickBatch(a.batchId)
      return {
        batch: batchView(batch),
        pile: some(pile.map((p) => ({ productId: p.productId, sku: p.sku, name: p.productName, units: p.quantity, location: p.location, shipments: p.shipmentIds.length }))),
        shipments: some(orders.map((o) => ({
          shipmentId: o.shipmentId, orderId: o.orderId, channelOrderId: o.orderRef, channel: o.orderChannel, marketplace: o.marketplace, status: o.status,
          shipByDate: o.shipByDate, pickedAt: o.pickedAt, onHold: o.held, holdReason: o.heldReason, units: o.totalUnits, lines: o.items.map((it) => ({ sku: it.sku, quantity: it.quantity })),
        }))),
      }
    }
    const pages = pager('pick-batches', args)
    const out = await listPickBatches({ status: a.statuses, cursor: pages.at ?? undefined, limit: pageSize(a.limit) })
    return { batches: out.rows.map(batchView), counts: out.counts, nextCursor: pages.next(out.nextCursor) }
  }),
}

// ── mcf-shipments ─────────────────────────────────────────────────────────────────────────────────────

const mcfShipments: AgentTool = {
  ...read,
  name: 'mcf-shipments',
  title: 'Orders Amazon ships for us',
  input: z.object({
    status: z.preprocess(upper, z.string().regex(/^[A-Z_]{2,40}$/)).optional().describe(`ACTIVE (not ended), ALL (default), or one Amazon status, e.g. PROCESSING, ${MCF_DONE_STATUSES.join(', ')}`),
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional().describe(`rows, the newest first (default ${DEFAULT_PAGE_SIZE}, max ${MAX_PAGE_SIZE})`),
  }),
  requires: [F.inventoryView],
  description:
    'Orders from other channels that Amazon ships from FBA stock (Multi-Channel Fulfilment): the status Nexus last read, carrier and tracking number, the lines, and the '
    + 'count per status. No buyer data. Reads what Nexus stored: Amazon is not asked (lastSyncedAt says how old a row is). No tool makes an MCF order.',
  handler: (args, ctx) => pageRead(ctx, async () => {
    const a = args as { status?: string; limit?: number }
    const status = a.status === undefined || a.status === 'ALL' ? 'all' : a.status === 'ACTIVE' ? 'active' : a.status
    const [rows, counts] = await Promise.all([listMCFShipments({ status, limit: pageSize(a.limit) }), mcfStatusCounts()])
    const total = status === 'all' ? counts.total : status === 'active' ? counts.active : counts.byStatus[status] ?? 0
    return {
      total, counts,
      shipments: rows.map((r) => ({
        mcfShipmentId: r.id, orderId: r.orderId, channelOrderId: r.channelOrderId, channel: r.channel, marketplace: r.order.marketplace, amazonOrderId: r.amazonFulfillmentOrderId,
        status: r.status, carrier: r.carrier, trackingNumber: r.trackingNumber, requestedAt: r.requestedAt, shippedAt: r.shippedAt, deliveredAt: r.deliveredAt, lastSyncedAt: r.lastSyncedAt,
        hasError: !!r.lastError, ...(ctx.can(F.ordersView) ? { lastError: r.lastError } : {}), lines: r.items.map(lineOf),
      })),
      ...(total > rows.length ? { moreNotShown: total - rows.length } : {}),
    }
  }),
}

export const OUTBOUND_READ_TOOLS: AgentTool[] = [outboundTodayTool, pickBatches, mcfShipments]
