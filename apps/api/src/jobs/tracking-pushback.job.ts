/**
 * O.12 — Tracking pushback retry job.
 *
 * Walks TrackingMessageLog rows where status IN ('PENDING','FAILED') AND
 * nextAttemptAt <= NOW() (T9: a FAILED row is retried; before T9 only
 * PENDING was read, so a failed upload was never sent again), routes each
 * to the appropriate channel pushback module (O.9 Amazon FBM, O.10 eBay,
 * the Shopify order actions, Etsy; WooCommerce was removed in P1.6), and
 * finalizes the row to SUCCESS / FAILED / DEAD_LETTER per the outcome.
 *
 * Backoff: nextAttemptAt = now + min(5min × 2^attemptCount, 12h).
 * After attemptCount >= maxAttempts (default 8 → ≈26h of attempts),
 * the row moves to DEAD_LETTER for operator inspection.
 *
 * T9 pacing: per tick, per channel and account, at most CAP_PER_ACCOUNT
 * rows (Amazon 20, eBay 20, Shopify 20, Etsy 10), oldest first. The
 * gateway's own rate-limit refusal (RATE_LIMITED_LOCAL: nothing was sent)
 * puts the row back to PENDING after the wait the gateway names, without
 * counting an attempt, and ends that account's turn for this tick.
 *
 * T9 (Owner decision D4): FAILED rows left from before T9 (never retried
 * then) that are older than 7 days go to DEAD_LETTER with a reason instead
 * of being sent now; the younger ones are retried.
 *
 * A cancelled order's upload is never sent: it goes to DEAD_LETTER with the reason.
 *
 * Cadence: every 2 minutes. Tight enough that a SHIPPED webhook
 * triggers a confirmation push within 2 minutes (close to "real
 * time" for marketplace SLAs), loose enough that the cron isn't a
 * noisy neighbor on a single API server.
 *
 * Idempotency: each row is claimed by setting status=IN_FLIGHT
 * before the network call. If the process dies mid-call, the row
 * stays IN_FLIGHT until a follow-up sweep moves it back to PENDING
 * via the staleness reaper (any row IN_FLIGHT for >10 minutes is
 * stuck — this job's first action each tick is the reap).
 *
 * Gated behind NEXUS_ENABLE_TRACKING_PUSHBACK_CRON (default ON
 * because silent failures here mean Amazon/eBay charge late-ship
 * penalties). Per-channel ENABLE_*_SHIP_CONFIRM flags still control
 * whether the underlying pushback hits the real API (Shopify:
 * NEXUS_ENABLE_SHOPIFY_SHIP_CONFIRM, P1.4b).
 */

import cron from '../lib/cron/clustered.js'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { publishOutboundEvent } from '../services/outbound-events.service.js'
import { recordCronRun } from '../utils/cron-observability.js'
import {
  submitShippingConfirmation as amazonSubmit,
  buildConfirmationInputForShipment as amazonBuild,
  AmazonPushbackError,
} from '../services/amazon-pushback/index.js'
import { marketplaceCodeToId, normalizeMarketplaceCode } from '../utils/marketplace-code.js'
import {
  submitShippingFulfillment as ebaySubmit,
  buildFulfillmentInputForShipment as ebayBuild,
  EbayPushbackError,
} from '../services/ebay-pushback/index.js'
import { shipmentChannelCarrier } from '../services/fulfillment/tracking-carrier.js'
import { ParcelLinesError, noChannelLineIdSentence, parcelLines } from '../services/fulfillment/parcel-lines.js'
import { resolveTrackingCarrierKey, trackingUrlFor } from '@nexus/shared/tracking-carriers'
import { trackingPushbackSchedule } from './tracking-pushback-schedule.js'

const STALENESS_MINUTES = 10
const MAX_BACKOFF_HOURS = 12
const DEFAULT_MAX_ATTEMPTS = 8

let scheduledTask: ReturnType<typeof cron.schedule> | null = null
let lastRunAt: Date | null = null
let lastStats: SweepStats = { processed: 0, succeeded: 0, failed: 0, dead: 0, reaped: 0, rateLimited: 0, retired: 0 }

/** T9 — the most rows one channel account is sent per tick, oldest first. */
const CAP_PER_ACCOUNT: Record<string, number> = { AMAZON: 20, EBAY: 20, SHOPIFY: 20, ETSY: 10 }
/** A channel the job cannot serve: its rows only need their UNSUPPORTED_CHANNEL verdict. */
const OTHER_CHANNEL_CAP = 10
/** How many due rows are read per channel each tick, to fill every account's cap. */
const CANDIDATES_PER_CHANNEL = 200
/** The wait after a gateway rate refusal that names none. */
const RATE_REFUSAL_FALLBACK_MS = 60_000

/** T9 (D4) — FAILED rows from before T9 older than this are not retried. */
const LEGACY_FAILED_MAX_AGE_DAYS = 7
/** T9 shipped on this day: a FAILED row last tried before it is one that was never retried. */
const T9_CUTOFF = new Date('2026-12-09T00:00:00Z')
export const LEGACY_FAILED_REASON = 'older than 7 days at T9 deploy — not retried'

/**
 * N9 — the SP-API marketplaceId of the order's market, from the shared code ↔ id map
 * (utils/marketplace-code.ts), or null. Never a silent fall back to Italy: the job had its own 9-market
 * list and sent every other market (BE, IE, TR…) to IT's marketplace.
 */
function amazonMarketplaceId(market: string | null | undefined): string | null {
  const code = normalizeMarketplaceCode(market, '')
  return marketplaceCodeToId(code === 'GB' ? 'UK' : code)
}

/** N8 — the gateway refused for its own rate limit (nothing was sent): the wait it names, else null. */
function rateRefusalWaitMs(err: unknown): number | null {
  let cur: any = err
  for (let depth = 0; cur && depth < 3; depth++, cur = cur.cause) {
    if (cur?.code === 'RATE_LIMITED_LOCAL') {
      return typeof cur.retryAfterMs === 'number' && cur.retryAfterMs > 0 ? cur.retryAfterMs : RATE_REFUSAL_FALLBACK_MS
    }
  }
  return null
}

type Outcome =
  | { success: true; response: unknown }
  | { success: false; error: string; code: string | null; retryAfterMs?: number; dead?: true; waiting?: true }

/** A thrown error as the row's failure; a gateway rate refusal carries its wait. */
function failureFrom(e: any): Extract<Outcome, { success: false }> {
  const error = e?.message ?? String(e)
  const wait = rateRefusalWaitMs(e)
  if (wait != null) return { success: false, error, code: 'RATE_LIMITED_LOCAL', retryAfterMs: wait }
  // Part shipments — a parcel whose lines cannot be named to the channel: no retry can mend it.
  if (e instanceof ParcelLinesError) return { success: false, error, code: e.code, dead: true }
  if (e instanceof AmazonPushbackError || e instanceof EbayPushbackError) return { success: false, error, code: e.code ?? null }
  return { success: false, error, code: e?.code ?? null }
}

type CarrierShipment = { id: string; trackingCarrier: string | null; carrierCode: string; serviceName: string | null }

/** T8 — Shopify's tracking company for the shipment's real carrier; nothing known → carrierCode, as before T8. */
export function shopifyCompany(shipment: CarrierShipment): string {
  return shipmentChannelCarrier('SHOPIFY', shipment)?.name ?? shipment.carrierCode
}

/**
 * T8 — the tracking URL sent with the Shopify fulfillment: the shipment's own, else the carrier's tracking page from the
 * registry. Shopify builds no link for a company outside its supported list (SDA, free text), so the URL must go.
 */
export function shopifyTrackingUrl(shipment: CarrierShipment & { trackingUrl: string | null; trackingNumber: string | null }): string | null {
  if (shipment.trackingUrl) return shipment.trackingUrl
  if (!shipment.trackingNumber) return null
  return trackingUrlFor(shipment.trackingCarrier ?? resolveTrackingCarrierKey(shipment.serviceName), shipment.trackingNumber)
}

/** T8 — Etsy's carrier_name for the shipment's real carrier; nothing known → the pre-T8 lower-cased name. */
export function etsyCarrierName(shipment: CarrierShipment): string {
  return shipmentChannelCarrier('ETSY', shipment)?.name ?? (shipment.serviceName ?? shipment.carrierCode).toLowerCase()
}

/**
 * Part shipments — Shopify order line item ids + quantities of a parcel that is not the whole order; undefined for a
 * whole parcel (every open fulfillment order, as before). Throws ParcelLinesError when a line cannot be named.
 */
export function shopifyParcelLines(
  orderItems: Array<{ id: string; quantity: number; externalLineItemId: string | null }>,
  parcelItems: Array<{ orderItemId: string | null; quantity: number }>,
): Array<{ lineItemId: string; quantity: number }> | undefined {
  const parcel = parcelLines(orderItems, parcelItems)
  if (parcel.whole) return undefined
  if (parcel.unmapped > 0) throw new ParcelLinesError('Nothing was sent: a line of this parcel names no line of the Shopify order.')
  return parcel.lines.map((line) => {
    if (!line.externalLineItemId) throw new ParcelLinesError(noChannelLineIdSentence('Shopify'))
    return { lineItemId: line.externalLineItemId, quantity: line.quantity }
  })
}

/** How long an Etsy upload waiting for the order's last parcel sleeps before it looks again. */
const ETSY_WAIT_MS = 30 * 60_000
export const ETSY_WAITING_CODE = 'WAITING_FOR_LAST_PARCEL'
/** The upload of an order that was cancelled before it went out: never sent. */
export const ORDER_CANCELLED_CODE = 'ORDER_CANCELLED'

type EtsyTurn = { send: boolean; outcome?: Outcome }
/** A parcel in one of these has left (ship-shipment.service.ts LEFT_STATUSES). */
const PARCEL_LEFT: readonly string[] = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED']

/**
 * Part shipments, Owner Q1 = A (2026-12-10) — Etsy hears the tracking ONCE, with the order's LAST parcel: its tracking
 * is receipt-level, and the first upload marks the whole receipt shipped. An order of one parcel sends as before.
 *   · a parcel of the order (not cancelled, not deleted) has not left yet → wait (nothing sent, no attempt counted);
 *   · this is the last parcel to leave (latest shippedAt, then id) → send;
 *   · an earlier parcel → done once the last parcel's upload succeeded ("sent with the last parcel"), else wait.
 */
async function etsyLastParcelTurn(shipmentId: string, orderId: string): Promise<EtsyTurn> {
  const parcels = await prisma.shipment.findMany({
    where: { orderId, deletedAt: null, status: { not: 'CANCELLED' } },
    select: { id: true, status: true, shippedAt: true },
  })
  if (parcels.length <= 1) return { send: true }
  const wait = (error: string): EtsyTurn => ({ send: false, outcome: { success: false, error, code: ETSY_WAITING_CODE, waiting: true } })
  const open = parcels.filter((p) => !PARCEL_LEFT.includes(p.status))
  if (open.length > 0) {
    return wait(`Waiting for the last parcel: Etsy hears the tracking once, with the order's last parcel (${open.length} of ${parcels.length} not shipped yet). Nothing was sent.`)
  }
  const last = [...parcels].sort((a, b) => (a.shippedAt?.getTime() ?? 0) - (b.shippedAt?.getTime() ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).at(-1)!
  if (last.id === shipmentId) return { send: true }
  const lastRow = await prisma.trackingMessageLog.findFirst({ where: { shipmentId: last.id, channel: 'ETSY', status: 'SUCCESS' }, select: { id: true } })
  if (lastRow) return { send: false, outcome: { success: true, response: { sentWithLastParcel: true, shipmentId: last.id } } }
  return wait('Waiting for the last parcel\'s upload: Etsy hears the tracking once, with the order\'s last parcel. Nothing was sent for this parcel.')
}

function backoffMs(attemptCount: number): number {
  const base = 5 * 60_000 * Math.pow(2, attemptCount) // 5min × 2^n
  const cap = MAX_BACKOFF_HOURS * 3_600_000
  return Math.min(base, cap)
}

interface SweepStats {
  processed: number
  succeeded: number
  failed: number
  dead: number
  reaped: number
  /** Rows the gateway's rate limit put back to PENDING (no attempt counted). */
  rateLimited: number
  /** D4 — FAILED rows from before T9, older than 7 days, moved to DEAD_LETTER. */
  retired: number
}

const dueWhere = (now: Date) => ({
  status: { in: ['PENDING' as const, 'FAILED' as const] },
  OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
})

/**
 * D4 — a FAILED row older than 7 days that was last tried before T9 shipped (when FAILED was never
 * retried) goes to DEAD_LETTER with the reason; it is not sent now. Rows tried since T9 are untouched.
 */
async function retireLegacyFailed(now: Date): Promise<number> {
  const res = await prisma.trackingMessageLog.updateMany({
    where: {
      status: 'FAILED',
      createdAt: { lt: new Date(now.getTime() - LEGACY_FAILED_MAX_AGE_DAYS * 86_400_000) },
      OR: [{ lastAttemptedAt: null }, { lastAttemptedAt: { lt: T9_CUTOFF } }],
    },
    data: { status: 'DEAD_LETTER', nextAttemptAt: null, lastError: LEGACY_FAILED_REASON, lastErrorCode: 'TOO_OLD_AT_T9' },
  })
  return res.count
}

/**
 * Reap stuck IN_FLIGHT rows back to PENDING. A row is "stuck" when
 * its updatedAt is older than STALENESS_MINUTES — implies the worker
 * crashed mid-call.
 */
async function reapStuck(): Promise<number> {
  const cutoff = new Date(Date.now() - STALENESS_MINUTES * 60_000)
  const reaped = await prisma.trackingMessageLog.updateMany({
    where: { status: 'IN_FLIGHT', updatedAt: { lt: cutoff } },
    data: { status: 'PENDING', nextAttemptAt: new Date() },
  })
  return reaped.count
}

/**
 * Process one TrackingMessageLog row. Returns the outcome so the caller
 * can update lastStats. The row is claimed (status → IN_FLIGHT) before
 * any network call so a sibling worker can't double-process.
 */
async function processOne(rowId: string): Promise<'SUCCESS' | 'FAILED' | 'DEAD_LETTER' | 'RATE_LIMITED' | 'WAITING' | 'SKIPPED'> {
  // Claim. Atomic: only the row that's still due (PENDING or FAILED, nextAttemptAt reached) gets claimed.
  const claimed = await prisma.trackingMessageLog.updateMany({
    where: { id: rowId, ...dueWhere(new Date()) },
    data: {
      status: 'IN_FLIGHT',
      lastAttemptedAt: new Date(),
      attemptCount: { increment: 1 },
    },
  })
  if (claimed.count === 0) {
    // Sibling worker won the race; skip.
    return 'SKIPPED'
  }

  const row = await prisma.trackingMessageLog.findUnique({
    where: { id: rowId },
    select: {
      id: true,
      shipmentId: true,
      channel: true,
      attemptCount: true,
      maxAttempts: true,
      shipment: { select: { order: { select: { status: true } } } },
    },
  })
  if (!row) return 'SKIPPED'

  try {
    let outcome: Outcome
    let etsyTurn: EtsyTurn | null = null

    if (row.shipment?.order?.status === 'CANCELLED') {
      // The order is over: "it shipped" would open it again at the channel, or be refused for ever. A person sees the reason.
      outcome = { success: false, error: 'The order is cancelled, so its tracking was not sent.', code: ORDER_CANCELLED_CODE, dead: true }
    } else if (row.channel === 'AMAZON') {
      let input: Awaited<ReturnType<typeof amazonBuild>> = null
      let built: Outcome | null = null
      try { input = await amazonBuild(row.shipmentId) } catch (e: any) { built = failureFrom(e) }
      if (built) {
        outcome = built
      } else if (!input) {
        outcome = { success: false, error: 'Cannot build Amazon input — missing tracking or order', code: 'INPUT_INCOMPLETE' }
      } else {
        // The order's own market (N9): an unknown market is refused, never sent as Italy.
        const shipment = await prisma.shipment.findUnique({ where: { id: row.shipmentId }, select: { order: { select: { marketplace: true } } } })
        const market = shipment?.order?.marketplace ?? null
        const marketplaceId = amazonMarketplaceId(market)
        if (!marketplaceId) {
          outcome = { success: false, error: `Nothing was sent: Nexus knows no Amazon marketplace id for the order's market (${market ?? 'none'}). Set the order's market, then retry.`, code: 'UNKNOWN_MARKETPLACE', dead: true }
        } else {
          try {
            const result = await amazonSubmit(input, [marketplaceId])
            outcome = { success: true, response: result }
          } catch (e: any) {
            outcome = failureFrom(e)
          }
        }
      }
    } else if (row.channel === 'EBAY') {
      let built: Awaited<ReturnType<typeof ebayBuild>> = null
      let buildFailed: Outcome | null = null
      try { built = await ebayBuild(row.shipmentId) } catch (e: any) { buildFailed = failureFrom(e) }
      if (buildFailed) {
        outcome = buildFailed
      } else if (!built || !built.connectionId) {
        outcome = { success: false, error: 'eBay input or connection unavailable', code: 'INPUT_INCOMPLETE' }
      } else {
        try {
          // Resolve internal Order.id for OutboundApiCallLog scoping.
          const shipment = await prisma.shipment.findUnique({
            where: { id: row.shipmentId },
            select: { orderId: true },
          })
          const result = await ebaySubmit(built.input, built.connectionId, shipment?.orderId ?? undefined)
          outcome = { success: true, response: result }
        } catch (e: any) {
          outcome = failureFrom(e)
        }
      }
    } else if (row.channel === 'SHOPIFY') {
      // P1.4b — the order's own Shopify account on the 2026-07 GraphQL client (services/shopify/
      // order-actions.service.ts). The old adapter used the env credentials and a `fulfillmentCreate`
      // input the API no longer has. Its own switch, as the other channels: off → nothing is sent and
      // the row stays a failure with that reason (never a pretended success).
      const shipment = await prisma.shipment.findUnique({
        where: { id: row.shipmentId },
        include: {
          order: { select: { id: true, channelOrderId: true, items: { select: { id: true, quantity: true, externalLineItemId: true } } } },
          items: { select: { orderItemId: true, quantity: true } },
        },
      })
      if (!shipment?.order || !shipment.trackingNumber) {
        outcome = { success: false, error: 'Shopify input incomplete', code: 'INPUT_INCOMPLETE' }
      } else if (process.env.NEXUS_ENABLE_SHOPIFY_SHIP_CONFIRM !== 'true') {
        outcome = { success: false, error: 'Shopify tracking push-back is switched off (NEXUS_ENABLE_SHOPIFY_SHIP_CONFIRM). Nothing was sent.', code: 'SHIP_CONFIRM_OFF' }
      } else {
        try {
          const lines = shopifyParcelLines(shipment.order.items ?? [], shipment.items ?? [])
          const { shopifyOrderAccount, fulfilShopifyOrder } = await import('../services/shopify/order-actions.service.js')
          const accountId = await shopifyOrderAccount({ orderId: shipment.order.id })
          const result = await fulfilShopifyOrder({
            accountId,
            channelOrderId: shipment.order.channelOrderId,
            // T8 (N2) — the real carrier's Shopify company (was 'SENDCLOUD'/'MANUAL'); unknown → the old value.
            tracking: { number: shipment.trackingNumber, company: shopifyCompany(shipment), url: shopifyTrackingUrl(shipment) },
            // Part shipments — a parcel that is not the whole order fulfils only its own lines.
            ...(lines ? { lines } : {}),
          })
          outcome = { success: true, response: result }
        } catch (e: any) {
          outcome = failureFrom(e)
        }
      }
    } else if (row.channel === 'ETSY') {
      // MCP full control 07 O17 — Etsy: the receipt's tracking (createReceiptShipment) on the order's own Etsy account,
      // through the gateway as an order action. Its own switch, as the other channels: off → nothing is sent and the
      // row stays a failure with that reason. Etsy has no idempotency key: the write client never retries the POST.
      const shipment = await prisma.shipment.findUnique({
        where: { id: row.shipmentId },
        include: { order: { select: { id: true, channelOrderId: true, channelConnectionId: true } } },
      })
      if (!shipment?.order || !shipment.trackingNumber || !shipment.order.channelConnectionId) {
        outcome = { success: false, error: 'Etsy input incomplete (order, tracking number or Etsy account)', code: 'INPUT_INCOMPLETE' }
      } else if (process.env.NEXUS_ENABLE_ETSY_SHIP_CONFIRM !== 'true') {
        outcome = { success: false, error: 'Etsy tracking push-back is switched off (NEXUS_ENABLE_ETSY_SHIP_CONFIRM). Nothing was sent.', code: 'SHIP_CONFIRM_OFF' }
      } else if (!(etsyTurn = await etsyLastParcelTurn(shipment.id, shipment.order.id)).send) {
        outcome = etsyTurn.outcome!
      } else {
        try {
          const { etsyWriter } = await import('../services/etsy/write-client.js')
          const writer = await etsyWriter(shipment.order.channelConnectionId)
          const result = await writer.send({
            path: `/shops/${encodeURIComponent(writer.shopId)}/receipts/${encodeURIComponent(shipment.order.channelOrderId)}/tracking`,
            method: 'POST',
            kind: 'action',
            operation: 'receipts.createReceiptShipment',
            form: { tracking_code: shipment.trackingNumber, carrier_name: etsyCarrierName(shipment) },
          })
          outcome = { success: true, response: result }
        } catch (e: any) {
          outcome = failureFrom(e)
        }
      }
    } else {
      outcome = { success: false, error: `Unsupported channel: ${row.channel}`, code: 'UNSUPPORTED_CHANNEL' }
    }

    // Pull the failure case explicitly so TS narrows reliably across
    // the post-await transactions. Without these locals, TS's flow
    // analysis loses track of the discriminator after awaits inside
    // the success arm. Manual cast is required because TS narrows
    // via the literal `success: false` branch, but won't track that
    // narrowing through a `let` after multiple branch reassignments.
    const successResponse = outcome.success ? outcome.response : null
    const fail = outcome as Extract<Outcome, { success: false }>
    const failureError = outcome.success ? null : fail.error
    const failureCode = outcome.success ? null : fail.code

    if (outcome.success) {
      await prisma.$transaction([
        prisma.trackingMessageLog.update({
          where: { id: rowId },
          data: {
            status: 'SUCCESS',
            responsePayload: successResponse as any,
            lastError: null,
            lastErrorCode: null,
          },
        }),
        // Mirror the success onto Shipment for the cheap drawer pill
        // read (per the O.2 invariant).
        prisma.shipment.update({
          where: { id: row.shipmentId },
          data: { trackingPushedAt: new Date(), trackingPushError: null },
        }),
      ])
      // O.32: push success so the open drawer's "tracking pushed" pill
      // updates without a refresh.
      publishOutboundEvent({
        type: 'shipment.updated',
        shipmentId: row.shipmentId,
        ts: Date.now(),
      })
      return 'SUCCESS'
    }

    // Part shipments (Etsy) — waiting for the order's last parcel: nothing was sent, no attempt is counted, and the row
    // looks again later (it is not a failure, and never goes to DEAD_LETTER for waiting).
    if (fail.waiting) {
      await prisma.trackingMessageLog.update({
        where: { id: rowId },
        data: {
          status: 'PENDING',
          nextAttemptAt: new Date(Date.now() + (fail.retryAfterMs ?? ETSY_WAIT_MS)),
          attemptCount: { decrement: 1 },
          lastError: failureError,
          lastErrorCode: failureCode,
        },
      })
      return 'WAITING'
    }

    // N8 — the gateway refused for its own rate limit: nothing reached the channel. Back to PENDING after the
    // wait it names; the attempt the claim counted is given back.
    if (fail.retryAfterMs != null) {
      await prisma.trackingMessageLog.update({
        where: { id: rowId },
        data: {
          status: 'PENDING',
          nextAttemptAt: new Date(Date.now() + fail.retryAfterMs),
          attemptCount: { decrement: 1 },
          lastError: failureError,
          lastErrorCode: failureCode,
        },
      })
      return 'RATE_LIMITED'
    }

    // Failure path. Decide retry vs DEAD_LETTER (a refusal no retry can mend goes straight there).
    const isDead = fail.dead === true || row.attemptCount >= row.maxAttempts
    const next = isDead ? null : new Date(Date.now() + backoffMs(row.attemptCount))
    await prisma.$transaction([
      prisma.trackingMessageLog.update({
        where: { id: rowId },
        data: {
          status: isDead ? 'DEAD_LETTER' : 'FAILED',
          nextAttemptAt: next,
          lastError: failureError,
          lastErrorCode: failureCode,
        },
      }),
      prisma.shipment.update({
        where: { id: row.shipmentId },
        data: { trackingPushError: failureError },
      }),
    ])
    return isDead ? 'DEAD_LETTER' : 'FAILED'
  } catch (err: any) {
    // Belt-and-braces: if anything inside the routing branches throws
    // unexpectedly, the row is left FAILED with a backoff nextAttemptAt, and
    // the sweep (which reads PENDING and FAILED rows) retries it then — rather
    // than stuck IN_FLIGHT for the staleness reaper. Out of attempts → DEAD_LETTER.
    const isDead = row.attemptCount >= row.maxAttempts
    await prisma.trackingMessageLog.update({
      where: { id: rowId },
      data: {
        status: isDead ? 'DEAD_LETTER' : 'FAILED',
        nextAttemptAt: isDead ? null : new Date(Date.now() + backoffMs(row.attemptCount)),
        lastError: err?.message ?? String(err),
        lastErrorCode: 'UNHANDLED',
      },
    })
    return isDead ? 'DEAD_LETTER' : 'FAILED'
  }
}

/** Run one sweep. Exported so an admin endpoint or a test can trigger it. */
export async function runTrackingPushbackSweep(): Promise<SweepStats> {
  const stats: SweepStats = { processed: 0, succeeded: 0, failed: 0, dead: 0, reaped: 0, rateLimited: 0, retired: 0 }
  const now = new Date()

  stats.reaped = await reapStuck()
  stats.retired = await retireLegacyFailed(now)

  // Due rows, oldest first, read per channel so one busy channel never hides another; then at most the cap
  // per channel account (the order's connection).
  const groups = new Map<string, { cap: number; ids: string[] }>()
  const seen = new Set<string>()
  const served = Object.keys(CAP_PER_ACCOUNT) as Array<'AMAZON' | 'EBAY' | 'SHOPIFY' | 'ETSY'>
  const channelFilters = [...served.map((c) => ({ channel: c })), { channel: { notIn: served } }]
  for (const channelFilter of channelFilters) {
    const rows = await prisma.trackingMessageLog.findMany({
      where: { ...dueWhere(now), ...channelFilter },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, channel: true, shipment: { select: { order: { select: { channelConnectionId: true } } } } },
      take: CANDIDATES_PER_CHANNEL,
    })
    for (const row of rows) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      const key = `${row.channel}:${row.shipment?.order?.channelConnectionId ?? '-'}`
      const group = groups.get(key) ?? { cap: CAP_PER_ACCOUNT[row.channel] ?? OTHER_CHANNEL_CAP, ids: [] }
      groups.set(key, group)
      if (group.ids.length < group.cap) group.ids.push(row.id)
    }
  }

  for (const group of groups.values()) {
    for (const id of group.ids) {
      const out = await processOne(id)
      if (out === 'SKIPPED' || out === 'WAITING') continue
      if (out === 'RATE_LIMITED') {
        // The account's bucket is empty: its other rows wait for the next tick.
        stats.rateLimited++
        break
      }
      stats.processed++
      if (out === 'SUCCESS') stats.succeeded++
      else if (out === 'DEAD_LETTER') stats.dead++
      else stats.failed++
    }
  }

  lastRunAt = new Date()
  lastStats = stats
  if (stats.processed > 0 || stats.reaped > 0 || stats.rateLimited > 0 || stats.retired > 0) {
    logger.info('tracking-pushback sweep complete', stats)
  }
  return stats
}

export function startTrackingPushbackCron(): void {
  if (scheduledTask) {
    logger.warn('tracking-pushback cron already started — skipping')
    return
  }
  const schedule = trackingPushbackSchedule()
  if (!schedule) {
    logger.info('tracking-pushback cron disabled via env')
    return
  }
  if (!cron.validate(schedule)) {
    logger.error('tracking-pushback cron: invalid schedule', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    await recordCronRun('tracking-pushback', async () => {
      const stats = await runTrackingPushbackSweep()
      return `processed=${stats.processed} succeeded=${stats.succeeded} failed=${stats.failed} dead=${stats.dead} reaped=${stats.reaped} rateLimited=${stats.rateLimited} retired=${stats.retired}`
    }).catch((err) => {
      logger.error('tracking-pushback cron: failure', {
        error: err instanceof Error ? err.message : String(err),
      })
    })
  })
  logger.info('tracking-pushback cron: scheduled', { schedule })
}

export function stopTrackingPushbackCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

export function getTrackingPushbackStatus(): {
  scheduled: boolean
  lastRunAt: Date | null
  lastStats: SweepStats
  defaultMaxAttempts: number
} {
  return {
    scheduled: scheduledTask !== null,
    lastRunAt,
    lastStats,
    defaultMaxAttempts: DEFAULT_MAX_ATTEMPTS,
  }
}

export const __test = { backoffMs, amazonMarketplaceId, CAP_PER_ACCOUNT }
