import { buyerLanguageOf } from '../services/outside/buyer-language.js'
import { parcelPageUrl } from '../services/outside/parcel-link.js'
import { readNumberForBuyer } from '../services/orders/number-for-buyer.js'
import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * O.7 — Sendcloud webhook receiver.
 *
 * POST /api/webhooks/sendcloud
 *
 * Sendcloud sends a webhook each time a parcel transitions: ready,
 * picked up by carrier, in transit, out for delivery, delivered,
 * exception, returned to sender, cancelled. Each call:
 *   1. Finds the business whose Sendcloud signed it (HMAC-SHA256 over the
 *      raw body, services/fulfillment/sendcloud-message.ts), then writes
 *      one row of the inbound ledger there. The same message twice is one row
 *      and counts once, for each business.
 *   2. Resolves the parcel → Shipment via sendcloudParcelId.
 *   3. Maps the carrier code → our normalized TrackingEvent.code.
 *   4. Inserts a TrackingEvent row (idempotent on duplicate deliveries
 *      via a fingerprint check).
 *   5. Advances Shipment.status when the event is terminal
 *      (LABEL_PRINTED → SHIPPED → IN_TRANSIT → DELIVERED).
 *   6. Enqueues a TrackingMessageLog (status=PENDING) so the retry
 *      job (O.12) pushes the tracking + status back to the order's
 *      channel (Amazon submitShippingConfirmation, eBay markAsShipped,
 *      Shopify fulfillmentCreate, Woo status update).
 *
 * In dryRun mode (NEXUS_ENABLE_SENDCLOUD_REAL=false) Sendcloud isn't
 * sending real webhooks — but the route still works for manual curl
 * tests + future replay tooling. Signature check is enforced regardless
 * so the surface stays safe to expose publicly.
 */

import type { FastifyInstance } from 'fastify'
import prisma from '../db.js'
import { withIngressWorkspace } from '../lib/workspace-ingress.js'
import { logger } from '../utils/logger.js'
import { tellUnknownWord } from '../services/channel-word.js'
import { claimInbound, runWithInboundClaim } from '../services/cx/ingress/claims.js'
import { digestOf, inboundNotRecorded, recordInbound } from '../services/cx/ingress/ledger.js'
import { keptOf, ownerOfMessage, SENDCLOUD_EVENT, type OwnerOfMessage, type SendcloudMessage } from '../services/fulfillment/sendcloud-message.js'
import { registerRawJsonParser } from '../utils/webhook.js'
import type { RawBodyRequest } from '../utils/webhook.js'
import { publishOutboundEvent } from '../services/outbound-events.service.js'
import { enqueueTrackingUpload } from '../services/fulfillment/tracking-upload.service.js'
import { resolveTrackingCarrierKey, trackingCarrierByKey } from '@nexus/shared/tracking-carriers'
import { canTransition, moveShipment } from '../services/fulfillment/shipment-state.js'
import { shipShipment } from '../services/fulfillment/ship-shipment.service.js'

/** "brt" is "BRT" for a buyer: the carrier's own name, without our notes in brackets. */
const carrierNameFor = (code: string): string => trackingCarrierByKey(resolveTrackingCarrierKey(code))?.label.replace(/ \(.*\)$/, '') ?? code

/** K5 — the statuses that say a parcel left; the first scan into one of them is the shipment's "shipped". */
const LEFT_BY_SCAN: readonly string[] = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED']

// ── Sendcloud parcel-status code → our normalized TrackingEvent code ──
// Subset; full list at https://api.sendcloud.dev. Anything not in the
// map falls through to 'INFO' so we still record the event without
// forcing a transition.
const PARCEL_STATUS_MAP: Record<number, {
  trackingCode: string
  shipmentStatus?: 'SHIPPED' | 'IN_TRANSIT' | 'DELIVERED' | 'CANCELLED' | 'RETURNED'
}> = {
  // "Ready to send" — label printed, carrier hasn't picked up yet.
  1: { trackingCode: 'ANNOUNCED' },
  // Picked up by carrier (depot scan).
  3: { trackingCode: 'PICKED_UP', shipmentStatus: 'SHIPPED' },
  // In transit through the network.
  4: { trackingCode: 'IN_TRANSIT', shipmentStatus: 'IN_TRANSIT' },
  // Out for delivery (last-mile vehicle).
  5: { trackingCode: 'OUT_FOR_DELIVERY', shipmentStatus: 'IN_TRANSIT' },
  // Delivered.
  11: { trackingCode: 'DELIVERED', shipmentStatus: 'DELIVERED' },
  // Awaiting customer pickup at a service point.
  13: { trackingCode: 'INFO' },
  // Delivery attempt failed.
  15: { trackingCode: 'DELIVERY_ATTEMPTED' },
  // Returned to sender.
  62: { trackingCode: 'RETURNED_TO_SENDER', shipmentStatus: 'RETURNED' },
  // Exception (damaged, lost, address issue).
  80: { trackingCode: 'EXCEPTION' },
  // Cancelled.
  999: { trackingCode: 'CANCELLED', shipmentStatus: 'CANCELLED' },
}

export async function sendcloudWebhookRoutes(app: FastifyInstance) {
  // CX.0 (S9): Sendcloud signs the bytes it sent — capture the raw JSON body
  // for this plugin only, instead of re-serialising the parsed object.
  registerRawJsonParser(app)
  // Sendcloud sends application/x-www-form-urlencoded by default; some
  // integrations are configured for JSON. We accept both — for URL-encoded
  // we read raw and parse manually (form bodies wrap the JSON payload as a
  // single `payload` field per Sendcloud's docs).
  app.post('/api/webhooks/sendcloud', async (request, reply) => {
    const signature = (request.headers['sendcloud-signature'] ?? request.headers['x-sendcloud-signature']) as string | undefined
    // The raw JSON bytes come from registerRawJsonParser; a form-encoded
    // delivery arrives as a string body and is verified as-is.
    const raw: Buffer | string | undefined =
      (request as RawBodyRequest).rawBody ?? (typeof request.body === 'string' ? request.body : undefined)
    if (!raw) {
      app.log.warn('[sendcloud-webhook] raw body unavailable — refusing')
      return reply.code(400).send({ error: 'Raw body unavailable' })
    }

    // Whose message it is comes first: until then nothing of it is read or written anywhere.
    let owner: OwnerOfMessage
    try { owner = await ownerOfMessage(raw, signature) } catch (err) {
      app.log.error({ err }, '[sendcloud-webhook] the business of a message could not be looked up')
      return reply.code(503).send({ error: 'The business of this message could not be looked up.' })
    }
    if ('refused' in owner) {
      app.log.warn({ reason: owner.refused }, '[sendcloud-webhook] refused, nothing written')
      if (owner.refused === 'no_secret') return reply.code(503).send({ error: 'Webhook secret not configured' })
      if (owner.refused === 'wrong_signature') return reply.code(401).send({ error: 'Invalid signature' })
      // The signature is right, and sending it again changes nothing: 200, so that Sendcloud stops.
      return reply.send({ ok: true, ignored: owner.refused === 'nobody_has_parcel' ? 'unknown_parcel' : owner.refused })
    }

    const message = (typeof request.body === 'string' ? JSON.parse(request.body) : request.body) as SendcloudMessage
    return withIngressWorkspace(owner.workspaceId, async () => {
      const row = await recordInbound({
        // The raw body holds the buyer's address: only its fingerprint is kept, as the key that knows the same message again.
        channel: 'SENDCLOUD', eventType: SENDCLOUD_EVENT, externalId: `body:${digestOf(raw)}`, rawBody: null, payload: keptOf(message), signatureOk: true, verifiedBy: 'sendcloud_hmac',
        providerTimestamp: message.timestamp ? new Date(message.timestamp * 1000) : null,
      })
      if (!row.id) {
        app.log.error(`[sendcloud-webhook] not taken: ${inboundNotRecorded(row)}`)
        return reply.code(503).send({ error: `Not recorded: ${inboundNotRecorded(row)}.` })
      }
      if (row.duplicate && row.existingStatus === 'done') return { ok: true, deduped: true }
      const claim = await claimInbound(row.id)
      if (!claim) return { ok: true, queued: true }
      // When it throws, the row waits for its next try (jobs/inbound-retry.job.ts), and Sendcloud hears a 500.
      return runWithInboundClaim(claim, (stored) => handleSendcloudMessage(stored.payload))
    })
  })
}

type Log = Record<'info' | 'warn' | 'error', (context: object, words: string) => void>
const ours: Log = { info: (context, words) => logger.info(words, context), warn: (context, words) => logger.warn(words, context), error: (context, words) => logger.error(words, context) }

/** True when Sendcloud names a state that is not in the list above; it is told once a day (services/channel-word.ts). */
async function tellUnknownParcelWord(parcel: { id?: unknown; status?: { id?: number; message?: string } | null }): Promise<boolean> {
  const id = parcel.status?.id
  if (id == null || PARCEL_STATUS_MAP[id]) return false
  await tellUnknownWord({ channel: 'Sendcloud', about: 'the state of a parcel', word: `${id} ${parcel.status?.message ?? ''}`, example: `parcel ${String(parcel.id)}` })
  return true
}

/** One message of a parcel, inside its business: the receiver above and a later try both come here, with what the ledger keeps. */
export async function handleSendcloudMessage(payload: unknown, _context?: unknown, log: Log = ours): Promise<Record<string, unknown>> {
    const body = (payload ?? {}) as SendcloudMessage
    const parcel = body.parcel
    // Sendcloud also tells about the integration itself: such a message proves that messages arrive, and changes nothing.
    if (!parcel?.id) return { ok: true, ignored: 'no_parcel' }

    // Resolve parcel → Shipment first (the common, outbound path).
    const shipment = await prisma.shipment.findUnique({
      where: { workspace_sendcloudParcelId: workspaceKey({ sendcloudParcelId: String(parcel.id) }) },
      include: { order: { select: { id: true, channel: true, marketplace: true } } },
    })
    if (!shipment) {
      // R0.3 (B3) — fall back to Return resolution. /generate-label
      // creates Sendcloud parcels with is_return=true and stores the
      // parcel id on Return.sendcloudParcelId. When the customer
      // hands the box to a carrier, the same status webhook fires
      // and we want to advance Return.status (REQUESTED → IN_TRANSIT)
      // instead of black-boxing.
      const ret = await prisma.return.findFirst({
        where: { sendcloudParcelId: String(parcel.id) },
        select: {
          id: true,
          status: true,
          rmaNumber: true,
          returnTrackingNumber: true,
          inTransitAt: true,
          receivedAt: true,
          inspectedAt: true,
        },
      })
      if (ret) {
        const mapped = PARCEL_STATUS_MAP[parcel.status?.id ?? 0] ?? { trackingCode: 'INFO' }
        await tellUnknownParcelWord(parcel)
        // Every scan is kept (`lastScanAt`): ten days without one, and the parcel may be lost.
        // "Delivered" says that the parcel is here, not that somebody saw it: the clocks of the channel run from that day, and
        // the page asks for it after 48 hours (`arrivalFrom` CARRIER, services/returns/desk/steps.ts). The check stays a person's.
        // An approved return moves too (it stayed AUTHORIZED for ever before 24 December 2026), and a refunded one gets
        // the time of its first scan: its goods are still on the way.
        const scanned = mapped.trackingCode === 'PICKED_UP' || mapped.trackingCode === 'IN_TRANSIT'
        const isFirstScan = scanned && (ret.status === 'REQUESTED' || ret.status === 'AUTHORIZED')
        const updateData: any = {
          version: { increment: 1 },
        }
        if (isFirstScan) updateData.status = 'IN_TRANSIT'
        if (scanned && !ret.inTransitAt && !ret.receivedAt) updateData.inTransitAt = new Date()
        const delivered = mapped.trackingCode === 'DELIVERED'
        if (scanned || delivered || mapped.trackingCode === 'OUT_FOR_DELIVERY') updateData.lastScanAt = body.timestamp ? new Date(body.timestamp * 1000) : new Date()
        if (delivered && !ret.receivedAt && !ret.inspectedAt) {
          updateData.receivedAt = updateData.lastScanAt
          updateData.arrivalFrom = 'CARRIER'
          if (!['REFUNDED', 'REJECTED'].includes(ret.status)) updateData.status = 'RECEIVED'
        }
        if (parcel.tracking_number && !ret.returnTrackingNumber) {
          updateData.returnTrackingNumber = parcel.tracking_number
        }
        if (Object.keys(updateData).length > 1) {
          await prisma.return.update({
            where: { id: ret.id },
            data: updateData,
          })
        }
        // A size that is kept "until the old one is posted" leaves now (services/returns/desk/swap.ts). Its own transaction:
        // when it fails, the minute job tries again.
        if (scanned || delivered) {
          const { swapMoves } = await import('../services/returns/desk/swap.js')
          await swapMoves(ret.id, null).catch((err: unknown) => log.warn({ err, returnId: ret.id }, '[sendcloud-webhook] the parcel of a swap could not be made'))
        }
        // Audit the carrier event regardless of whether we advanced
        // status — operators reading the audit trail want to see all
        // carrier scans, not just the ones that flipped state.
        try {
          await prisma.auditLog.create({
            data: {
              entityType: 'Return',
              entityId: ret.id,
              action: 'carrier-scan',
              metadata: {
                source: 'SENDCLOUD',
                code: mapped.trackingCode,
                statusId: parcel.status?.id ?? null,
                tracking: parcel.tracking_number ?? null,
                advancedTo: isFirstScan ? 'IN_TRANSIT' : null,
              } as any,
            },
          })
        } catch (e) {
          log.warn({ err: e }, '[sendcloud-webhook] return audit write failed')
        }
        return { ok: true, kind: 'return', returnId: ret.id, advanced: isFirstScan }
      }
      // Unknown parcel — log + 200 so Sendcloud doesn't retry forever.
      log.info({ parcelId: parcel.id }, '[sendcloud-webhook] unknown parcel')
      return { ok: true, ignored: 'unknown_parcel' }
    }

    const statusId = parcel.status?.id ?? 0
    const mapped = PARCEL_STATUS_MAP[statusId] ?? { trackingCode: 'INFO' }
    const description = parcel.status?.message ?? mapped.trackingCode
    const unknown = await tellUnknownParcelWord(parcel)

    // Idempotency: dedupe on (shipmentId, code, occurredAt). Sendcloud
    // occasionally re-delivers the same status; we don't want duplicate
    // timeline rows. occurredAt comes from parcel_status_history when
    // available, otherwise body.timestamp, otherwise now().
    const occurredAt =
      parcel.parcel_status_history?.find((h) => h.parcel_status?.id === statusId)?.timestamp
        ? new Date(parcel.parcel_status_history.find((h) => h.parcel_status?.id === statusId)!.timestamp!)
        : body.timestamp
        ? new Date(body.timestamp * 1000)
        : new Date()
    const location =
      parcel.parcel_status_history?.find((h) => h.parcel_status?.id === statusId)?.location ?? null

    const existing = await prisma.trackingEvent.findFirst({
      where: {
        shipmentId: shipment.id,
        code: mapped.trackingCode,
        occurredAt,
      },
      select: { id: true },
    })
    if (existing) {
      return { ok: true, deduped: true }
    }

    // Insert TrackingEvent.
    await prisma.trackingEvent.create({
      data: {
        shipmentId: shipment.id,
        occurredAt,
        code: mapped.trackingCode,
        description,
        location,
        source: 'SENDCLOUD',
        carrierRawCode: String(statusId),
        carrierRawPayload: parcel as any,
      },
    })

    // T4 (S4) — the shipment keeps the carrier's newest scan for the Shipments screen's Exceptions tab. Conditional, so
    // an older scan replayed out of order never overwrites a newer one.
    await prisma.shipment.updateMany({
      where: { id: shipment.id, OR: [{ lastTrackingAt: null }, { lastTrackingAt: { lte: occurredAt } }] },
      // A state that Nexus does not know is a scan all the same, but it never takes a problem off the Exceptions tab.
      data: { ...(unknown ? {} : { lastTrackingCode: mapped.trackingCode }), lastTrackingAt: occurredAt },
    })

    // T8 (N2) — the real carrier (Sendcloud's carrier.code → a tracking-carrier key) for the channel's tracking upload,
    // when the label step did not record it. An unknown code leaves it empty: the upload keeps its old value.
    if (!shipment.trackingCarrier) {
      const carrierKey = resolveTrackingCarrierKey(parcel.carrier?.code)
      if (carrierKey) {
        await prisma.shipment.update({ where: { id: shipment.id }, data: { trackingCarrier: carrierKey } })
      } else if (parcel.carrier?.code) {
        log.warn({ shipmentId: shipment.id, carrier: parcel.carrier.code }, '[sendcloud-webhook] carrier not in the tracking-carrier registry')
      }
    }

    // O.32: push to SSE subscribers so open browsers refresh in real time.
    publishOutboundEvent({
      type: 'tracking.event',
      shipmentId: shipment.id,
      code: mapped.trackingCode,
      ts: Date.now(),
    })

    // Advance Shipment.status by the one state table (Outbound T1, shipment-state.ts). It only
    // moves forward, so it never downgrades — if the shipment is already DELIVERED, an IN_TRANSIT
    // event arriving out of order (Sendcloud's history-replay can produce these) is ignored.
    if (mapped.shipmentStatus) {
      const newStatus = mapped.shipmentStatus
      // The shipment's status after this scan: the new one when the state table moved it, else unchanged.
      let statusNow: string = shipment.status
      if (canTransition(shipment.status, newStatus)) {
        const updateData: any = {
          version: { increment: 1 },
        }
        if (newStatus === 'SHIPPED' && !shipment.shippedAt) updateData.shippedAt = occurredAt
        if (newStatus === 'DELIVERED' && !shipment.deliveredAt) updateData.deliveredAt = occurredAt
        if (newStatus === 'CANCELLED' && !shipment.cancelledAt) updateData.cancelledAt = occurredAt
        // Mirror tracking number/url onto the shipment if Sendcloud is
        // delivering them now (sometimes label creation predates them).
        if (parcel.tracking_number && !shipment.trackingNumber) {
          updateData.trackingNumber = parcel.tracking_number
        }
        if (parcel.tracking_url && !shipment.trackingUrl) {
          updateData.trackingUrl = parcel.tracking_url
        }
        if (LEFT_BY_SCAN.includes(newStatus) && !LEFT_BY_SCAN.includes(shipment.status)) {
          // K5 (G4) — the first scan that says the parcel left goes through the one writer of "shipped"
          // (ship-shipment.service.ts): the state table, Order.shippedAt, the event, and with NEXUS_SHIP_TAKES_STOCK
          // the order's held stock. A scan is a physical fact: recorded even for a cancelled order.
          const { shippedAt: _set, version: _v, ...scanData } = updateData
          const shipped = await shipShipment({ id: shipment.id, source: 'carrier-scan', to: newStatus as 'SHIPPED' | 'IN_TRANSIT' | 'DELIVERED', occurredAt, data: scanData })
          if (shipped.outcome !== 'shipped') {
            // Another writer moved it since it was read (as a refused conditional move before K5).
            log.warn({ shipmentId: shipment.id, outcome: shipped.outcome }, '[sendcloud-webhook] status move refused')
            return { ok: true, statusSkipped: true }
          }
          statusNow = newStatus
        } else {
          // Conditional: only if no other writer moved the shipment since it was read.
          const moved = await moveShipment({ id: shipment.id, from: shipment.status, to: newStatus, data: updateData })
          if (!moved.ok) {
            log.warn({ shipmentId: shipment.id, refusal: moved.refusal }, '[sendcloud-webhook] status move refused')
            return { ok: true, statusSkipped: true }
          }
          statusNow = newStatus
          // O.32: push the status transition.
          publishOutboundEvent({
            type: 'shipment.updated',
            shipmentId: shipment.id,
            status: newStatus,
            ts: Date.now(),
          })
        }

        // O.4: project shipment terminal timestamps onto the parent
        // Order so audit / list views aren't dependent on a Shipment
        // join. updateMany with `shippedAt: null` in the WHERE clause
        // makes this a no-op when an earlier shipment already
        // populated the field — for split-package orders, Order.
        // shippedAt = first ship-out (the SLA milestone). Same shape
        // for delivery: first DELIVERED scan owns the timestamp.
        // (The first ship-out's Order.shippedAt is set by ship-shipment.service.ts, K5.)
        if (shipment.order) {
          if (newStatus === 'DELIVERED') {
            // RRL.4 — stamp source=CARRIER_WEBHOOK. This is a REAL delivery
            // confirmation (a carrier "delivered" scan), so it must be marked
            // authoritative — otherwise the review pipeline's hourly ship+3d
            // estimate sweep (which fills unsourced rows) would overwrite this
            // real timestamp with a guess. CARRIER_WEBHOOK outranks the
            // heuristic in canOverwriteWithHeuristic(), so this stays put.
            await prisma.order.updateMany({
              where: { id: shipment.order.id, deliveredAt: null },
              data: { deliveredAt: occurredAt, deliveredAtSource: 'CARRIER_WEBHOOK' },
            })
          }
        }

        // O.30: customer email on terminal transitions for direct
        // channels (Shopify, Woo). Marketplace channels (Amazon, eBay)
        // skip — those marketplaces send their own. Fire-and-forget
        // (non-blocking).
        if (shipment.order && (newStatus === 'SHIPPED' || newStatus === 'DELIVERED')) {
          const isDirect = ['SHOPIFY', 'WOOCOMMERCE'].includes(shipment.order.channel as string)
          if (isDirect) {
            void (async () => {
              try {
                const { sendShipmentEmail } = await import('../services/email/index.js')
                // Need full order for email — re-fetch with the
                // customer fields. Cheap; webhook is rare.
                const fullOrder = await prisma.order.findUnique({
                  where: { id: shipment.order!.id },
                  select: {
                    customerEmail: true,
                    customerName: true,
                    channelOrderId: true,
                    latestDeliveryDate: true,
                    marketplace: true,
                    shippingAddress: true,
                    shippingAddressOverride: true,
                  },
                })
                if (!fullOrder?.customerEmail) return
                const { shipToOf } = await import('../services/orders/ship-to.js')
                const destCity = shipToOf(fullOrder).city
                const language = buyerLanguageOf(fullOrder)
                const trackingNumber = parcel.tracking_number ?? shipment.trackingNumber
                await sendShipmentEmail(newStatus === 'SHIPPED' ? 'shipped' : 'delivered', {
                  to: fullOrder.customerEmail,
                  customerName: fullOrder.customerName ?? '',
                  orderId: shipment.order!.id,
                  orderChannelId: await readNumberForBuyer({ id: shipment.order!.id, channel: String(shipment.order!.channel), channelOrderId: fullOrder.channelOrderId }),
                  trackingNumber,
                  trackingUrl: parcel.tracking_url ?? shipment.trackingUrl,
                  carrier: carrierNameFor(parcel.carrier?.code ?? shipment.carrierCode),
                  estimatedDelivery: fullOrder.latestDeliveryDate
                    ? fullOrder.latestDeliveryDate.toISOString()
                    : null,
                  destinationCity: destCity,
                  // Our own page: the business, the buyer's language, and the proof that shows the goods. It finds the parcel by
                  // the number the shipment holds.
                  brandedTrackingUrl: parcelPageUrl(shipment.trackingNumber ?? trackingNumber, language),
                  locale: language,
                })
              } catch (err) {
                log.warn({ err }, '[sendcloud-webhook] customer email failed (non-fatal)')
              }
            })()
          }
        }
      }

      // T9 (N4) — the channel's tracking upload, on every scan that says the parcel left: the first SHIPPED scan, a first
      // scan that is already IN_TRANSIT / DELIVERED (no SHIPPED scan ever came), and a scan on a shipment the operator
      // marked shipped before the carrier's first scan (the state table refuses SHIPPED → SHIPPED, so the status block above skipped it). The upload
      // writer keeps one row per shipment and channel, so repeated scans queue nothing more.
      const shippedish = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED']
      if (shipment.order && shippedish.includes(newStatus) && shippedish.includes(statusNow)) {
        await enqueueTrackingUpload(shipment.id, {
          shippedAt: shipment.shippedAt ?? occurredAt,
          trackingNumber: parcel.tracking_number ?? shipment.trackingNumber,
          trackingUrl: parcel.tracking_url ?? shipment.trackingUrl,
          carrierCode: parcel.carrier?.code ?? shipment.carrierCode,
        })
      }
    }

    return { ok: true }
}

export default sendcloudWebhookRoutes
