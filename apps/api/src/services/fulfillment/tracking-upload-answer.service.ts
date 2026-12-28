/**
 * Tracking to channels › one upload: what Nexus tells the channel and what the channel answered, and "Send another carrier name".
 *
 *   readTrackingAnswer(id)              the facts of the message and of the answer, from what is stored; no call to a channel
 *   sendAnotherCarrier(id, body, by)    another name of the carrier on the parcel, then the same retry as "Send again"
 *
 * The stored answer is never handed on as it came: Etsy answers with the whole order, the buyer's name and street in it, and a payload may
 * hold anything. Only the fields named in ANSWER_WORDS leave here, as words and short values.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { isTrackingChannel, trackingCarrierByKey, trackingCarrierOptions, trackingUrlFor, type TrackingCarrierOption } from '@nexus/shared/tracking-carriers'
import { RouteAnswer } from '../../lib/route-answer.js'
import { resolveManualCarrier } from './shipment.service.js'
import { shipmentChannelCarrier } from './tracking-carrier.js'
import { RETRYABLE_STATUSES, retryTrackingUploads } from './tracking-upload-read.service.js'

export interface Fact { label: string; value: string }
export interface TrackingTry { at: Date; ok: boolean; status: number | null; words: string | null }
export interface TrackingAnswer {
  id: string
  status: string
  /** What the message says. `carrier`: the name the channel gets, null = Nexus knows none it takes. */
  sent: { orderNumber: string | null; trackingNumber: string | null; carrier: string | null; link: string | null; shippedAt: Date | null; lines: Array<{ sku: string; quantity: number }> }
  /** What came back. Empty while the channel answered nothing. */
  answer: { at: Date | null; error: string | null; code: string | null; facts: Fact[] }
  /** The calls to the channel for this order since the upload was made, the newest first. Only eBay's calls name their order. */
  tries: TrackingTry[]
  /** The carrier on the parcel now (a key of the list, or its own name), and the names this channel knows. */
  carrierNow: string | null
  carriers: TrackingCarrierOption[]
}

/** The only fields of a stored answer that a person sees: numbers and states of the channel, nothing about the buyer. */
const ANSWER_WORDS: Readonly<Record<string, string>> = {
  feedId: 'Feed number at Amazon', feedDocumentId: 'Feed document', fulfillmentId: 'Shipping number at the channel', receipt_shipping_id: 'Shipping number at Etsy',
  status: 'State', alreadyThere: 'The channel had it already', sentWithLastParcel: 'Went with the last parcel of the order', dryRun: 'Only a dry run',
}
export function answerFacts(payload: unknown): Fact[] {
  if (!payload || typeof payload !== 'object') return []
  return Object.entries(ANSWER_WORDS).flatMap(([key, label]) => {
    const v = (payload as Record<string, unknown>)[key]
    if (typeof v === 'boolean') return v ? [{ label, value: 'Yes' }] : []
    return typeof v === 'number' || (typeof v === 'string' && v.trim() && v.length <= 200) ? [{ label, value: String(v).trim() }] : []
  })
}

export async function readTrackingAnswer(id: string): Promise<TrackingAnswer | null> {
  const row = await prisma.trackingMessageLog.findUnique({
    where: { id },
    select: {
      id: true, status: true, channel: true, createdAt: true, updatedAt: true, lastAttemptedAt: true, lastError: true, lastErrorCode: true, responsePayload: true,
      shipment: { select: {
        id: true, trackingNumber: true, trackingUrl: true, trackingCarrier: true, carrierCode: true, serviceName: true, shippedAt: true,
        items: { select: { sku: true, quantity: true }, orderBy: { id: 'asc' } }, order: { select: { id: true, channelOrderId: true } },
      } },
    },
  })
  if (!row) return null
  const { shipment } = row, channel = String(row.channel)
  const known = isTrackingChannel(channel)
  const name = known ? shipmentChannelCarrier(channel, shipment)?.name ?? null : null
  const calls = shipment.order
    ? await prisma.outboundApiCallLog.findMany({
        where: { channel, orderId: shipment.order.id, operation: 'createShippingFulfillment', createdAt: { gte: row.createdAt } },
        orderBy: { createdAt: 'desc' }, take: 20, select: { createdAt: true, success: true, statusCode: true, errorMessage: true },
      })
    : []
  return {
    id: row.id,
    status: row.status,
    sent: {
      orderNumber: shipment.order?.channelOrderId ?? null, trackingNumber: shipment.trackingNumber, carrier: name,
      link: shipment.trackingUrl ?? (shipment.trackingNumber ? trackingUrlFor(shipment.trackingCarrier, shipment.trackingNumber) : null),
      shippedAt: shipment.shippedAt, lines: shipment.items,
    },
    answer: {
      at: row.status === 'SUCCESS' ? row.updatedAt : row.lastAttemptedAt,
      error: row.status === 'SUCCESS' ? null : row.lastError, code: row.status === 'SUCCESS' ? null : row.lastErrorCode, facts: answerFacts(row.responsePayload),
    },
    tries: calls.map((c) => ({ at: c.createdAt, ok: c.success, status: c.statusCode, words: c.success ? null : c.errorMessage })),
    carrierNow: shipment.trackingCarrier,
    carriers: known ? trackingCarrierOptions(channel) : [],
  }
}

const no = (code: string, error: string, status = 409) => new RouteAnswer(status, { error, code })
export const CARRIER_MOVED = 'Somebody chose another carrier after you opened this. Nothing was sent. Look which one is right.'

/** Another carrier name on the parcel of a failed or stopped upload, and the upload back in the queue. Nothing calls the channel here. */
export async function sendAnotherCarrier(id: string, body: { carrier?: unknown; carrierOther?: unknown; seen?: unknown }, actor: string): Promise<RouteAnswer> {
  const row = await prisma.trackingMessageLog.findUnique({
    where: { id },
    select: { id: true, status: true, channel: true, shipmentId: true, shipment: { select: { trackingCarrier: true, trackingNumber: true, trackingUrl: true, carrierCode: true, serviceName: true, deletedAt: true } } },
  })
  if (!row) return no('NOT_FOUND', 'This upload no longer exists.', 404)
  if (!(RETRYABLE_STATUSES as readonly string[]).includes(row.status)) return no('NOT_RETRYABLE', row.status === 'SUCCESS' ? 'The channel has this tracking already: its carrier cannot be changed from here.' : 'This upload is on its way now. Wait for its answer.')
  if (!row.shipment.trackingNumber) return no('NO_TRACKING_NUMBER', 'This parcel has no tracking number: type it first.')
  if (typeof body.carrier !== 'string' || !body.carrier.trim()) return no('CARRIER_REQUIRED', 'Choose the carrier.', 400)
  const chosen = resolveManualCarrier({ carrier: body.carrier, carrierOther: body.carrierOther }, row.channel)
  if ('error' in chosen) return no('CARRIER_NOT_VALID_FOR_CHANNEL', chosen.error, 400)
  const now = row.shipment.trackingCarrier
  if (body.seen !== undefined && (body.seen ?? null) !== now) return no('CARRIER_CHANGED', CARRIER_MOVED)
  if (await prisma.trackingMessageLog.count({ where: { shipmentId: row.shipmentId, channel: row.channel, status: 'SUCCESS' } })) return no('ALREADY_SENT', 'The channel has the tracking of this parcel already.')
  // The link that Nexus made for the other carrier would lead the buyer to the wrong page.
  const { trackingNumber, trackingUrl } = row.shipment
  const madeByNexus = !trackingUrl || trackingUrl === trackingUrlFor(now, trackingNumber)
  const { count } = await prisma.shipment.updateMany({
    where: { id: row.shipmentId, deletedAt: null, trackingCarrier: now, trackingNumber },
    data: {
      trackingCarrier: chosen.stored, version: { increment: 1 },
      ...(madeByNexus ? { trackingUrl: trackingUrlFor(chosen.stored, trackingNumber) } : {}),
      // By our own courier the name of the service is the name of the carrier (setManualTrackingNumber).
      ...(row.shipment.carrierCode === 'MANUAL' && chosen.serviceName ? { serviceName: chosen.serviceName } : {}),
    },
  })
  if (count !== 1) return no('CARRIER_CHANGED', CARRIER_MOVED)
  await prisma.auditLog.create({
    data: {
      userId: actor, entityType: 'Shipment', entityId: row.shipmentId, action: 'tracking-carrier-changed',
      before: { trackingCarrier: now } as Prisma.InputJsonValue, after: { trackingCarrier: chosen.stored } as Prisma.InputJsonValue, metadata: { trackingMessageLogId: id, channel: row.channel } as Prisma.InputJsonValue,
    },
  })
  const { requeued, skipped } = await retryTrackingUploads([id], actor)
  const label = trackingCarrierByKey(chosen.stored)?.label ?? chosen.stored
  return new RouteAnswer(200, { carrier: label, queued: requeued === 1, ...(skipped[0] ? { reason: skipped[0].reason } : {}) })
}
