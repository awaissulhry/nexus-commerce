/**
 * Outbound T10 — Tracking to channels: what the screen reads and the two things a person may do there.
 *
 *   listTrackingUploads(q)          the TrackingMessageLog rows with their shipment and order, filters, paging, counts
 *   listMissingTrackingUploads(q)   shipments that left with a tracking number but have no upload row for their channel
 *   retryTrackingUploads(ids, by)   FAILED / DEAD_LETTER → PENDING, due now, attempts start again from 0
 *   sendMissingTrackingUploads(...) the missing rows, through the one writer (tracking-upload.service enqueueTrackingUpload)
 *
 * Nothing here calls a channel (hard rule 4). A retry or a send only puts a row back in the queue: the paced job
 * (jobs/tracking-pushback.job.ts, every 2 minutes, a cap per channel account) sends it, so a bulk retry of 200 rows
 * never bursts a channel.
 *
 * Every read and write runs in the caller's business (row-level security).
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { AMAZON_SHIPS_WHERE } from './amazon-fulfilled-order.js'
import { ORDER_FLAG_SELECT, rowDisplay } from './row-display.js'
import { romeTodayStart } from './ship-by-urgency.js'
import { trackingPushbackNextRunAt } from '../../jobs/tracking-pushback-schedule.js'
import { ACTIVE_TRACKING_STATUSES, enqueueTrackingUpload, isOneActiveTrackingViolation, trackingUploadMode, TRACKING_UPLOAD_CHANNELS, type TrackingUploadOutcome } from './tracking-upload.service.js'

export const TRACKING_UPLOAD_STATUSES = ['PENDING', 'IN_FLIGHT', 'FAILED', 'DEAD_LETTER', 'SUCCESS'] as const
type UploadStatus = (typeof TRACKING_UPLOAD_STATUSES)[number]
/** The statuses a person may send again. */
export const RETRYABLE_STATUSES = ['FAILED', 'DEAD_LETTER'] as const
/** The shipment statuses that mean the parcel left (the webhook queues an upload on the same three, T9). */
export const LEFT_STATUSES = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED'] as const
/** The most ids one retry or send call takes. */
export const MAX_IDS_PER_CALL = 200
/** Without a `from`, missing uploads are looked for among the shipments of the last 30 days (the query stays bounded). */
export const MISSING_DEFAULT_DAYS = 30

const COUNT_KEY: Record<UploadStatus, 'pending' | 'inFlight' | 'failed' | 'dead' | 'sent'> = {
  PENDING: 'pending', IN_FLIGHT: 'inFlight', FAILED: 'failed', DEAD_LETTER: 'dead', SUCCESS: 'sent',
}

function list(v: unknown): string[] {
  return v == null ? [] : String(v).split(',').map((s) => s.trim()).filter(Boolean)
}
function int(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}
function date(v: unknown): Date | null {
  if (v == null || v === '') return null
  const d = new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d
}
function paging(q: Record<string, unknown>) {
  const page = int(q.page, 1)
  const pageSize = Math.min(MAX_IDS_PER_CALL, int(q.pageSize, 50))
  return { page, pageSize, skip: (page - 1) * pageSize }
}
const channelsOf = (q: Record<string, unknown>) => list(q.channel).map((c) => c.toUpperCase())

/** 00:00 today in Europe/Rome — moved to ship-by-urgency.ts (Outbound v2 visual pass B1); re-exported for old callers. */
export { romeTodayStart }

/** Outbound v2 — what the search box finds on a shipment: order number, tracking number, a line's SKU, the buyer's name. */
function shipmentSearch(search: string): Prisma.ShipmentWhereInput[] {
  const has = { contains: search, mode: 'insensitive' as const }
  return [
    { trackingNumber: has },
    { order: { channelOrderId: has } },
    { order: { customerName: has } },
    { items: { some: { sku: has } } },
  ]
}

/** One mode line per channel the job serves: live, or why nothing reaches the channel. */
export function trackingUploadModes(): Record<string, string> {
  return Object.fromEntries(TRACKING_UPLOAD_CHANNELS.map((c) => [c, trackingUploadMode(c)]))
}

/** The shipments that left with a tracking number and have no upload row for their own channel. */
function missingWhere(q: Record<string, unknown>, now: Date): { where: Prisma.ShipmentWhereInput; from: Date; to: Date | null } {
  const from = date(q.from) ?? new Date(now.getTime() - MISSING_DEFAULT_DAYS * 86_400_000)
  const to = date(q.to)
  const wanted = channelsOf(q)
  const channels = TRACKING_UPLOAD_CHANNELS.filter((c) => !wanted.length || wanted.includes(c))
  const search = typeof q.search === 'string' ? q.search.trim() : ''
  const where: Prisma.ShipmentWhereInput = {
    deletedAt: null,
    status: { in: [...LEFT_STATUSES] },
    AND: [
      { trackingNumber: { not: null } },
      { NOT: { trackingNumber: '' } },
      // Shipped-at is the parcel's own date; an older row without one counts from its creation.
      { OR: [{ shippedAt: { gte: from, ...(to ? { lte: to } : {}) } }, { shippedAt: null, createdAt: { gte: from, ...(to ? { lte: to } : {}) } }] },
      // An order Amazon ships never gets an upload from Nexus (fail closed, as the writer refuses it).
      { order: { NOT: AMAZON_SHIPS_WHERE as Prisma.OrderWhereInput } },
      // Per channel: the order is on it, and no upload row of that channel exists for the shipment.
      { OR: channels.map((c) => ({ order: { channel: c }, trackingMessageLogs: { none: { channel: c } } })) },
      ...(search ? [{ OR: shipmentSearch(search) }] : []),
    ],
  }
  return { where, from, to }
}

/** The upload rows' filters except the status (the tab counts are read under the same filters). */
function uploadWhere(q: Record<string, unknown>): Prisma.TrackingMessageLogWhereInput {
  const channels = channelsOf(q)
  const from = date(q.from)
  const to = date(q.to)
  const search = typeof q.search === 'string' ? q.search.trim() : ''
  return {
    ...(channels.length ? { channel: { in: channels as Prisma.EnumOrderChannelFilter['in'] } } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    ...(search ? { OR: [...shipmentSearch(search).map((shipment) => ({ shipment })), { id: search }] } : {}),
  }
}

export interface TrackingUploadCounts {
  pending: number; inFlight: number; failed: number; dead: number; sent: number; missing: number; sentToday: number
}

/**
 * The Tracking screen's counts (moved out of `listTrackingUploads`, Outbound v2 visual pass B1, so the pipeline read
 * counts the same way): per status under the list's filters without the status, `missing` (shipments that left with
 * tracking and no upload row), and `sentToday` (SUCCESS since 00:00 Rome, channel and search filters only).
 */
export async function trackingUploadCounts(q: Record<string, unknown>, now: Date = new Date()): Promise<TrackingUploadCounts> {
  const { from: _from, to: _to, ...noDates } = q
  const [grouped, missing, sentToday] = await Promise.all([
    prisma.trackingMessageLog.groupBy({ by: ['status'], where: uploadWhere(q), _count: { _all: true } }),
    prisma.shipment.count({ where: missingWhere(q, now).where }),
    // The row turned SUCCESS in its last write, so updatedAt is when the channel accepted it.
    prisma.trackingMessageLog.count({ where: { ...uploadWhere(noDates), status: 'SUCCESS', updatedAt: { gte: romeTodayStart(now) } } }),
  ])
  const counts: TrackingUploadCounts = { pending: 0, inFlight: 0, failed: 0, dead: 0, sent: 0, missing, sentToday }
  for (const g of grouped) counts[COUNT_KEY[g.status as UploadStatus]] = g._count._all
  return counts
}

export type TrackingChannelCounts = Omit<TrackingUploadCounts, 'sentToday'>

/**
 * Outbound v2 visual pass (B2) — the four channel cards: per channel the job serves, the upload rows per status and the
 * missing uploads, under the list's filters WITHOUT the channel filter (a card stays filled when another channel is
 * chosen) and without the status. One groupBy (channel × status) + one missing count per channel.
 */
export async function trackingUploadCountsByChannel(q: Record<string, unknown>, now: Date = new Date()): Promise<Record<string, TrackingChannelCounts>> {
  const { channel: _channel, ...allChannels } = q
  const [grouped, ...missing] = await Promise.all([
    prisma.trackingMessageLog.groupBy({ by: ['channel', 'status'], where: uploadWhere(allChannels), _count: { _all: true } }),
    ...TRACKING_UPLOAD_CHANNELS.map((c) => prisma.shipment.count({ where: missingWhere({ ...allChannels, channel: c }, now).where })),
  ])
  const out: Record<string, TrackingChannelCounts> = {}
  TRACKING_UPLOAD_CHANNELS.forEach((c, i) => { out[c] = { pending: 0, inFlight: 0, failed: 0, dead: 0, sent: 0, missing: missing[i] } })
  for (const g of grouped) {
    const row = out[g.channel as string]
    if (row) row[COUNT_KEY[g.status as UploadStatus]] = g._count._all
  }
  return out
}

/**
 * GET /fulfillment/outbound/tracking-uploads — `status` (comma list of PENDING, IN_FLIGHT, FAILED, DEAD_LETTER, SUCCESS;
 * none = all), `channel` (comma list), `from` / `to` (created at), `search` (order number, tracking number, SKU, buyer
 * name, row id), `page`, `pageSize` (≤ 200). `counts` are per status under the same filters without the status, plus
 * `missing`, plus `sentToday`: uploads the channel accepted (SUCCESS) since 00:00 Europe/Rome, under the channel and search
 * filters only (the tile does not follow the date fields). `sentFrom` (an instant, or `today` = 00:00 Europe/Rome) narrows
 * the rows to uploads accepted since then (SUCCESS, last written at or after it), so the Sent today tile's press lists
 * exactly the rows its number counts; it leaves the counts alone.
 */
export async function listTrackingUploads(q: Record<string, unknown>) {
  const { page, pageSize, skip } = paging(q)
  const base = uploadWhere(q)
  const statuses = list(q.status).map((s) => s.toUpperCase()).filter((s): s is UploadStatus => (TRACKING_UPLOAD_STATUSES as readonly string[]).includes(s))
  const now = new Date()
  const sentFrom = q.sentFrom === 'today' ? romeTodayStart(now) : date(q.sentFrom)
  const where: Prisma.TrackingMessageLogWhereInput = {
    ...base,
    ...(statuses.length ? { status: { in: statuses } } : {}),
    // The row turned SUCCESS in its last write, so updatedAt is when the channel accepted it (as `sentAt` below).
    ...(sentFrom ? { AND: [{ status: 'SUCCESS' }, { updatedAt: { gte: sentFrom } }] } : {}),
  }
  const [total, rows, counts, countsByChannel] = await Promise.all([
    prisma.trackingMessageLog.count({ where }),
    prisma.trackingMessageLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: pageSize,
      select: {
        id: true, shipmentId: true, channel: true, marketplace: true, status: true, attemptCount: true, maxAttempts: true,
        nextAttemptAt: true, lastAttemptedAt: true, lastError: true, lastErrorCode: true, createdAt: true, updatedAt: true,
        shipment: {
          select: {
            trackingNumber: true, trackingCarrier: true, carrierCode: true, serviceName: true, shippedAt: true,
            order: { select: { id: true, channelOrderId: true, marketplace: true, customerName: true, ...ORDER_FLAG_SELECT } },
            items: { select: { sku: true, quantity: true, productId: true }, orderBy: { id: 'asc' } },
          },
        },
      },
    }),
    trackingUploadCounts(q, now),
    trackingUploadCountsByChannel(q, now),
  ])
  // Outbound v2 — the buyer, the parcel's lines (title · variant · photo) and the order's tags: 3 queries for the page.
  const display = await rowDisplay({
    productIds: rows.flatMap((r) => r.shipment?.items.map((it) => it.productId) ?? []),
    orderIds: rows.map((r) => r.shipment?.order?.id),
  })
  const noFlags = { fulfilment: null, isBusinessOrder: false, isPrime: false }
  return {
    items: rows.map((r) => ({
      id: r.id,
      shipmentId: r.shipmentId,
      orderId: r.shipment?.order?.id ?? null,
      channelOrderId: r.shipment?.order?.channelOrderId ?? null,
      channel: r.channel,
      marketplace: r.marketplace ?? r.shipment?.order?.marketplace ?? null,
      status: r.status,
      attemptCount: r.attemptCount,
      maxAttempts: r.maxAttempts,
      nextAttemptAt: r.nextAttemptAt,
      lastAttemptedAt: r.lastAttemptedAt,
      lastError: r.lastError,
      lastErrorCode: r.lastErrorCode,
      trackingNumber: r.shipment?.trackingNumber ?? null,
      trackingCarrier: r.shipment?.trackingCarrier ?? null,
      carrierCode: r.shipment?.carrierCode ?? null,
      serviceName: r.shipment?.serviceName ?? null,
      shippedAt: r.shipment?.shippedAt ?? null,
      createdAt: r.createdAt,
      // The channel accepted it when the row turned SUCCESS (its last write).
      sentAt: r.status === 'SUCCESS' ? r.updatedAt : null,
      customerName: r.shipment?.order?.customerName ?? null,
      items: (r.shipment?.items ?? []).map((it) => {
        const { title, variant, thumbnailUrl } = display.line(it.productId)
        return { sku: it.sku, quantity: it.quantity, title, variant, thumbnailUrl }
      }),
      ...(r.shipment?.order ? display.flags(r.shipment.order) : noFlags),
    })),
    total,
    page,
    pageSize,
    counts,
    countsByChannel,
    mode: trackingUploadModes(),
    // Outbound v2 visual pass: the channel cards' "next run in …" — the job's own schedule, null when its cron is off.
    nextRunAt: trackingPushbackNextRunAt(now),
  }
}

/**
 * GET /fulfillment/outbound/tracking-uploads/missing — shipments SHIPPED / IN_TRANSIT / DELIVERED with a tracking
 * number, on a channel the job serves, not shipped by Amazon, with no upload row for their channel. `from` / `to`
 * (shipped at; default the last 30 days), `channel`, `search` (order number, tracking number, SKU, buyer name), `page`,
 * `pageSize`. Each row also carries the buyer, its lines (title · variant · photo) and the order tags, like an upload row.
 */
export async function listMissingTrackingUploads(q: Record<string, unknown>) {
  const { page, pageSize, skip } = paging(q)
  const { where, from, to } = missingWhere(q, new Date())
  const [total, rows] = await Promise.all([
    prisma.shipment.count({ where }),
    prisma.shipment.findMany({
      where,
      orderBy: [{ shippedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      skip,
      take: pageSize,
      select: {
        id: true, status: true, trackingNumber: true, trackingCarrier: true, carrierCode: true, serviceName: true,
        shippedAt: true, createdAt: true,
        order: { select: { id: true, marketplace: true, channelOrderId: true, customerName: true, ...ORDER_FLAG_SELECT } },
        items: { select: { sku: true, quantity: true, productId: true }, orderBy: { id: 'asc' } },
      },
    }),
  ])
  // Outbound v2 — the same buyer, lines and tags as an upload row: 3 queries for the page.
  const display = await rowDisplay({ productIds: rows.flatMap((s) => s.items.map((it) => it.productId)), orderIds: rows.map((s) => s.order?.id) })
  const noFlags = { fulfilment: null, isBusinessOrder: false, isPrime: false }
  return {
    items: rows.map((s) => ({
      shipmentId: s.id,
      orderId: s.order?.id ?? null,
      channelOrderId: s.order?.channelOrderId ?? null,
      channel: s.order?.channel ?? null,
      marketplace: s.order?.marketplace ?? null,
      shipmentStatus: s.status,
      trackingNumber: s.trackingNumber,
      trackingCarrier: s.trackingCarrier,
      carrierCode: s.carrierCode,
      serviceName: s.serviceName,
      shippedAt: s.shippedAt,
      createdAt: s.createdAt,
      customerName: s.order?.customerName ?? null,
      items: s.items.map((it) => {
        const { title, variant, thumbnailUrl } = display.line(it.productId)
        return { sku: it.sku, quantity: it.quantity, title, variant, thumbnailUrl }
      }),
      ...(s.order ? display.flags(s.order) : noFlags),
    })),
    total,
    page,
    pageSize,
    window: { from, to },
    mode: trackingUploadModes(),
  }
}

export class TrackingUploadInputError extends Error {
  statusCode = 400
}

/** The ids of a retry or send body: a non-empty list of at most 200 distinct strings. */
export function idsFrom(body: unknown, field: 'ids' | 'shipmentIds'): string[] {
  const raw = (body as Record<string, unknown> | null)?.[field]
  if (!Array.isArray(raw) || raw.length === 0 || raw.some((v) => typeof v !== 'string' || !v.trim())) {
    throw new TrackingUploadInputError(`${field} must be a non-empty list of ids`)
  }
  const ids = [...new Set(raw.map((v: string) => v.trim()))]
  if (ids.length > MAX_IDS_PER_CALL) throw new TrackingUploadInputError(`at most ${MAX_IDS_PER_CALL} ${field} per call`)
  return ids
}

/**
 * POST /fulfillment/outbound/tracking-uploads/retry — each FAILED or DEAD_LETTER row back to PENDING, due now, its
 * attempts counted again from 0 (a full backoff cycle from 5 minutes, as a new row; the old count is kept in the audit).
 * The last error stays on the row until the next attempt replaces it. Every other status is skipped with its reason.
 * The write is conditional per row, so a row the job claimed in between is skipped, never changed under it.
 * T10b: at most one active row (PENDING, IN_FLIGHT, FAILED) per shipment and channel. A FAILED row is already the
 * active one; a DEAD_LETTER row is refused with ALREADY_QUEUED when another active row exists for its shipment and
 * channel (checked first, and held by the partial unique index if one is created in between). Each row is its own
 * transaction (the move and its audit row together), so one refusal never undoes another row's retry.
 */
export async function retryTrackingUploads(ids: string[], actor: string) {
  const rows = await prisma.trackingMessageLog.findMany({
    where: { id: { in: ids } },
    select: { id: true, status: true, attemptCount: true, maxAttempts: true, nextAttemptAt: true, lastErrorCode: true, shipmentId: true, channel: true },
  })
  const byId = new Map(rows.map((r) => [r.id, r]))
  const skipped: Array<{ id: string; reason: string }> = []
  const eligible = []
  for (const id of ids) {
    const row = byId.get(id)
    if (!row) skipped.push({ id, reason: 'NOT_FOUND' })
    else if (!(RETRYABLE_STATUSES as readonly string[]).includes(row.status)) skipped.push({ id, reason: row.status === 'SUCCESS' ? 'ALREADY_SENT' : `NOT_RETRYABLE_${row.status}` })
    else eligible.push(row)
  }
  const now = new Date()
  let requeued = 0
  for (const row of eligible) {
    let reason: string | null
    try {
      reason = await prisma.$transaction(async (tx) => {
        // PR 10 — another upload of this parcel reached the channel: a second one would confirm it twice.
        const sent = await tx.trackingMessageLog.findFirst({ where: { shipmentId: row.shipmentId, channel: row.channel, status: 'SUCCESS' }, select: { id: true } })
        if (sent) return 'ALREADY_SENT'
        if (row.status === 'DEAD_LETTER') {
          const sibling = await tx.trackingMessageLog.findFirst({
            where: { shipmentId: row.shipmentId, channel: row.channel, status: { in: [...ACTIVE_TRACKING_STATUSES] }, id: { not: row.id } },
            select: { id: true },
          })
          if (sibling) return 'ALREADY_QUEUED'
        }
        const res = await tx.trackingMessageLog.updateMany({
          where: { id: row.id, status: { in: [...RETRYABLE_STATUSES] } },
          data: { status: 'PENDING', nextAttemptAt: now, attemptCount: 0 },
        })
        if (res.count !== 1) return 'CHANGED_MEANWHILE'
        await tx.auditLog.create({
          data: {
            userId: actor,
            entityType: 'TrackingMessageLog',
            entityId: row.id,
            action: 'tracking-upload-retry',
            before: { status: row.status, attemptCount: row.attemptCount, nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null },
            after: { status: 'PENDING', attemptCount: 0, nextAttemptAt: now.toISOString() },
            metadata: { shipmentId: row.shipmentId, channel: row.channel, lastErrorCode: row.lastErrorCode, source: 'outbound-tracking' },
          },
        })
        return null
      })
    } catch (error) {
      // Another active row for the shipment and channel appeared between the check and the move.
      if (!isOneActiveTrackingViolation(error)) throw error
      reason = 'ALREADY_QUEUED'
    }
    if (reason) skipped.push({ id: row.id, reason })
    else requeued += 1
  }
  return { requeued, skipped }
}

/**
 * POST /fulfillment/outbound/tracking-uploads/send-missing — one PENDING upload per shipment that left with a tracking
 * number, through the one writer as an explicit upload: it refuses a channel the job cannot serve, an order Amazon ships,
 * a shipment with no tracking number and one that already has a row for its channel (so a second press queues nothing).
 * A shipment that has not left (or is in the bin) is refused here first.
 */
export async function sendMissingTrackingUploads(shipmentIds: string[], actor: string) {
  const shipments = await prisma.shipment.findMany({
    where: { id: { in: shipmentIds } },
    select: { id: true, status: true, deletedAt: true, shippedAt: true, trackingNumber: true, trackingUrl: true, carrierCode: true, order: { select: { channel: true } } },
  })
  const byId = new Map(shipments.map((s) => [s.id, s]))
  const results: Array<{ shipmentId: string } & TrackingUploadOutcome> = []
  for (const id of shipmentIds) {
    const s = byId.get(id)
    let outcome: TrackingUploadOutcome
    if (!s || s.deletedAt) outcome = { queued: false, reason: 'no such shipment' }
    else if (!(LEFT_STATUSES as readonly string[]).includes(s.status)) outcome = { queued: false, reason: `it has not left yet (${s.status})` }
    else {
      outcome = await enqueueTrackingUpload(s.id, {
        shippedAt: s.shippedAt ?? new Date(),
        trackingNumber: s.trackingNumber,
        trackingUrl: s.trackingUrl,
        carrierCode: s.carrierCode,
      }, { explicit: true })
      if (outcome.queued) {
        await prisma.auditLog.create({
          data: {
            userId: actor,
            entityType: 'Shipment',
            entityId: s.id,
            action: 'tracking-upload-send-missing',
            after: { trackingMessageLogId: outcome.logId, channel: s.order?.channel ?? null, status: 'PENDING' },
            metadata: { trackingNumber: s.trackingNumber, source: 'outbound-tracking' },
          },
        })
      }
    }
    results.push({ shipmentId: id, ...outcome })
  }
  return { queued: results.filter((r) => r.queued).length, results }
}
