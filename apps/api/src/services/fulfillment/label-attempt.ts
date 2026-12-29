/**
 * Outbound T11 (G12, N5) — one paid label per shipment.
 *
 * print-label CLAIMS the shipment before any carrier call: a conditional update sets `labelAttemptId` (a fresh id) and
 * `labelAttemptAt` only while the shipment is in DRAFT…PACKED, has no label and no running attempt. Of two
 * simultaneous clicks one wins; the other is refused (409 LABEL_IN_PROGRESS). The claim holds the order's row, so a wait
 * that starts at the same moment (order-wait.ts) either refuses it (409 ORDER_WAITS) or sees the running purchase. Then, still before the charge, an
 * AWAITED audit row `label-purchase-started {attemptId, carrier}` is written — a purchase is never made without one.
 *
 * Outcome of the carrier call:
 *   - the label came back  → `recordLabel` writes it and clears the claim in one update (only while the claim is ours);
 *   - a definite refusal   → `releaseLabelAttempt` clears the claim (nothing was bought);
 *   - timeout / no answer  → the claim STAYS: a retry is refused while it is younger than 15 minutes, and
 *     `reconcileLabelAttempt` (the reconcile job every 10 minutes, or a print-label retry after 15 minutes) asks the
 *     carrier by the attempt id: found → the label is recorded (never bought again); not found → the claim is cleared.
 *
 * Idempotency per carrier:
 *   - Sendcloud: the parcel's `external_reference` is the attempt id ("must be unique across parcels"), so the same
 *     attempt cannot make two parcels, and `GET /parcels?external_reference=<attemptId>` finds it.
 *   - Amazon Buy Shipping (Merchant Fulfillment v0): `createShipment` takes no client reference and there is no call
 *     that lists an order's label purchases, so an unknown outcome cannot be checked. The reconcile clears the stale
 *     claim and raises a notice "check Seller Central" for the business; the label's ShipmentId is stored in
 *     `carrierShipmentId` whenever the answer arrives (N6: needed to void it).
 */
import { randomUUID } from 'node:crypto'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { sayStillPaid } from './label-still-paid.js'
import { trackingCarrierFrom } from './tracking-carrier.js'
import { waitRefusal, WAIT_SELECT, type OrderWaitsBody } from './order-wait.js'
import { PRINTABLE_STATUSES, printLabelRefusal, shipmentStateRefusal } from './shipment-state.js'

/** A claim younger than this is a purchase that may still be running; an older one is checked with the carrier. */
export const LABEL_ATTEMPT_STALE_MS = 15 * 60_000

/** Sendcloud parcel statuses that mean no label stands: 1002 announcement failed, 1999 cancellation requested, 2000 cancelled. */
export const SENDCLOUD_NO_LABEL_STATUSES = new Set([1002, 1999, 2000])

export interface LabelAttemptRefusal {
  error: string
  code: 'LABEL_IN_PROGRESS' | 'LABEL_STATE_UNKNOWN'
  attemptAt?: string | null
}

type ShipmentRow = {
  id: string
  status: string
  carrierCode?: string | null
  warehouseId?: string | null
  labelUrl?: string | null
  sendcloudParcelId?: string | null
  labelAttemptId?: string | null
  labelAttemptAt?: Date | null
  orderId?: string | null
}

export type ClaimResult =
  | { ok: true; attemptId: string; refusal?: undefined }
  | { ok: false; attemptId?: undefined; refusal: LabelAttemptRefusal | OrderWaitsBody | ReturnType<typeof shipmentStateRefusal> }

function isStale(at: Date | null | undefined, now = Date.now()): boolean {
  return !at || now - new Date(at).getTime() >= LABEL_ATTEMPT_STALE_MS
}

/** 409 LABEL_IN_PROGRESS: a label purchase holds this shipment (also refuses a service change meanwhile). */
export function inProgress(at: Date | null | undefined): LabelAttemptRefusal {
  return {
    error: 'A label is being bought for this shipment right now. Wait for it to finish, then reload.',
    code: 'LABEL_IN_PROGRESS',
    attemptAt: at ? new Date(at).toISOString() : null,
  }
}

/** true = claimed; false = the shipment is not free; a refusal = its order waits. */
async function tryClaim(id: string, attemptId: string, expectedVersion?: number): Promise<boolean | OrderWaitsBody> {
  return prisma.$transaction(async (tx) => {
    // FOR SHARE waits for a wait that is being written (setOrderWait locks the same row); the read after it sees it.
    await tx.$queryRaw`SELECT o.id FROM "Order" o JOIN "Shipment" s ON s."orderId" = o.id WHERE s.id = ${id} FOR SHARE OF o`
    const shipment = await tx.shipment.findUnique({ where: { id }, select: { order: { select: WAIT_SELECT } } })
    const waits = shipment?.order ? waitRefusal(shipment.order) : null
    if (waits) return waits.body
    const { count } = await tx.shipment.updateMany({
      where: {
        id, status: { in: [...PRINTABLE_STATUSES] as never }, labelUrl: null, sendcloudParcelId: null, labelAttemptId: null,
        ...(expectedVersion === undefined ? {} : { version: expectedVersion }),
      },
      // A note of an earlier label (address-moved.ts) is over: this one is bought with the address of now.
      data: { labelAttemptId: attemptId, labelAttemptAt: new Date(), heldReason: null },
    })
    return count === 1
  })
}

/**
 * Claims the shipment for one label purchase, then writes the awaited audit row. Refuses with 409 LABEL_IN_PROGRESS
 * (an attempt is running), SHIPMENT_STATE (T1: labelled / wrong status) or LABEL_STATE_UNKNOWN (an old attempt that
 * the carrier cannot be asked about), ORDER_WAITS (the parcel waits). An attempt older than 15 minutes is first checked with the carrier
 * (`reconcileLabelAttempt`): a label found is recorded and the click refused; none found → the claim is taken.
 * `expectedVersion` (the shipment version print-label read with the address): an edit of the ship-to address bumps the
 * version, so a purchase that read the old address is refused ("changed while buying its label; reload").
 */
export async function claimLabelAttempt(id: string, carrier: string, log?: { warn: (...a: any[]) => void }, expectedVersion?: number): Promise<ClaimResult> {
  const attemptId = randomUUID()
  let claimed = await tryClaim(id, attemptId, expectedVersion)
  if (typeof claimed === 'object') return { ok: false, refusal: claimed }
  if (!claimed) {
    const row = await prisma.shipment.findUnique({ where: { id } }) as ShipmentRow | null
    if (!row) return { ok: false, refusal: shipmentStateRefusal('UNKNOWN', 'LABEL_PRINTED', 'Shipment not found.') }
    const stateRefused = printLabelRefusal(row)
    if (stateRefused) return { ok: false, refusal: stateRefused }
    if (row.labelAttemptId) {
      if (!isStale(row.labelAttemptAt)) return { ok: false, refusal: inProgress(row.labelAttemptAt) }
      const outcome = await reconcileLabelAttempt(row)
      if (outcome === 'recorded') {
        return { ok: false, refusal: shipmentStateRefusal(row.status, 'LABEL_PRINTED', 'An earlier attempt bought a label for this shipment; it is now recorded. Reload.') }
      }
      if (outcome === 'unverified') {
        return {
          ok: false,
          refusal: {
            error: 'An earlier label purchase for this shipment got no answer from Amazon Buy Shipping. Check Seller Central for a label on this order before you print again.',
            code: 'LABEL_STATE_UNKNOWN',
            attemptAt: row.labelAttemptAt ? new Date(row.labelAttemptAt).toISOString() : null,
          },
        }
      }
      if (outcome === 'kept') return { ok: false, refusal: { error: 'Could not check an earlier label purchase with the carrier. Try again in a few minutes.', code: 'LABEL_STATE_UNKNOWN', attemptAt: row.labelAttemptAt ? new Date(row.labelAttemptAt).toISOString() : null } }
      claimed = await tryClaim(id, attemptId, expectedVersion)
      if (typeof claimed === 'object') return { ok: false, refusal: claimed }
    }
    if (!claimed) {
      const again = await prisma.shipment.findUnique({ where: { id } }) as ShipmentRow | null
      if (again?.labelAttemptId) return { ok: false, refusal: inProgress(again.labelAttemptAt) }
      return { ok: false, refusal: (again && printLabelRefusal(again)) ?? shipmentStateRefusal(row.status, 'LABEL_PRINTED', 'The shipment changed while buying its label; reload and try again.') }
    }
  }

  // Awaited, before the charge: a purchase is never made without its trace. A failed write releases the claim.
  try {
    await prisma.auditLog.create({
      data: { entityType: 'Shipment', entityId: id, action: 'label-purchase-started', metadata: { attemptId, carrier } as never },
    })
  } catch (error) {
    await releaseLabelAttempt(id, attemptId)
    log?.warn({ err: error, shipmentId: id }, '[print-label] audit row failed; no label bought')
    throw error
  }
  return { ok: true, attemptId }
}

/** Clears the claim (only if it is still this attempt's): the carrier refused, or the purchase stopped before it. */
export async function releaseLabelAttempt(id: string, attemptId: string): Promise<boolean> {
  const { count } = await prisma.shipment.updateMany({
    where: { id, labelAttemptId: attemptId },
    data: { labelAttemptId: null, labelAttemptAt: null },
  })
  return count === 1
}

/**
 * Writes a bought label and clears the claim in one update, only while the claim is this attempt's. The shipment
 * moves to LABEL_PRINTED when it is still in DRAFT…PACKED (T1 table); if it moved meanwhile (held, cancelled) the
 * label is still recorded — it was paid for — and the status is kept. `ok:false` = the claim is no longer ours.
 */
export async function recordLabel(id: string, attemptId: string, data: Record<string, unknown>): Promise<{ ok: boolean; moved: boolean; row: any }> {
  const label = { ...data, labelAttemptId: null, labelAttemptAt: null, version: { increment: 1 } }
  const moved = await prisma.shipment.updateMany({
    where: { id, labelAttemptId: attemptId, status: { in: [...PRINTABLE_STATUSES] as never } },
    data: { ...label, status: 'LABEL_PRINTED' } as never,
  })
  let ok = moved.count === 1
  if (!ok) {
    const kept = await prisma.shipment.updateMany({ where: { id, labelAttemptId: attemptId }, data: label as never })
    ok = kept.count === 1
  }
  const row = await prisma.shipment.findUnique({ where: { id } })
  // The channel cancelled the order while the carrier made this label: nobody will send it, so a person has to give it back.
  if (ok && moved.count !== 1 && row?.status === 'CANCELLED' && row.orderId) {
    await sayStillPaid(row.orderId, [{ shipmentId: id, carrier: String(row.carrierCode), tracking: row.trackingNumber, costCents: row.costCents, why: 'The order was cancelled while its label was being bought.' }])
  }
  return { ok, moved: moved.count === 1, row }
}

/** The label fields of a Sendcloud parcel (print-label and the reconcile write the same). */
export function sendcloudLabelData(id: string, parcel: any): Record<string, unknown> {
  return {
    sendcloudParcelId: String(parcel.id),
    carrierShipmentId: String(parcel.id),
    trackingNumber: parcel.tracking_number ?? null,
    trackingUrl: parcel.tracking_url ?? null,
    labelUrl: parcel.label?.normal_printer?.[0] ?? null,
    serviceCode: parcel.shipment?.name ?? null,
    serviceName: parcel.shipment?.name ?? null,
    // T8 (N2) — the real carrier (Sendcloud's carrier.code, else its method name), for the tracking upload.
    trackingCarrier: trackingCarrierFrom('sendcloud-label', id, parcel.carrier?.code, parcel.shipment?.name),
    labelPrintedAt: new Date(),
  }
}

/** Sendcloud: a 4xx answer is a definite refusal (no parcel). 5xx, a network error or a timeout: unknown. */
export function isDefiniteSendcloudRefusal(error: any): boolean {
  return error?.name === 'SendcloudError' && typeof error.status === 'number' && error.status >= 400 && error.status < 500
}

const AMAZON_UNKNOWN_CODES = new Set(['ETIMEDOUT', 'ECONNRESET', 'ESOCKETTIMEDOUT', 'ECONNABORTED', 'InternalFailure', 'InternalServerError', 'ServiceUnavailable', 'EMPTY_RESPONSE'])

/**
 * Amazon Buy Shipping: the gateway refused (nothing sent), or Amazon answered with an error code of its own (4xx) →
 * definite refusal. No answer, a timeout, a 5xx or an empty purchase answer → unknown.
 */
export function isDefiniteBuyShippingRefusal(error: any): boolean {
  if (!error) return false
  if (error.name === 'GatewayRefusal') return true
  if (error.name === 'GatewayNoAnswer') return false
  const status = typeof error.statusCode === 'number' ? error.statusCode : typeof error.status === 'number' ? error.status : null
  if (status != null) return status >= 400 && status < 500
  const code = typeof error.code === 'string' ? error.code : null
  if (!code || AMAZON_UNKNOWN_CODES.has(code)) return false
  return /^[A-Z][A-Za-z]+$/.test(code)
}

export type ReconcileOutcome = 'recorded' | 'cleared' | 'unverified' | 'kept'

/**
 * One stale attempt: ask the carrier by the attempt id. Sendcloud → a standing parcel is recorded as the label (never
 * bought again); none → the claim is cleared. Amazon Buy Shipping cannot be asked → the claim is cleared and the
 * business gets a notice to check Seller Central (`unverified`). A failed carrier search keeps the claim (`kept`).
 */
export async function reconcileLabelAttempt(row: ShipmentRow): Promise<ReconcileOutcome> {
  const attemptId = row.labelAttemptId
  if (!attemptId) return 'cleared'
  const carrier = row.carrierCode ?? 'SENDCLOUD'
  const { auditLogService } = await import('../audit-log.service.js')

  if (carrier === 'SENDCLOUD') {
    const sendcloud = await import('../sendcloud/index.js')
    let parcels: any[]
    try {
      const creds = await sendcloud.resolveCredentials(row.warehouseId)
      parcels = await sendcloud.findParcelsByReference(creds, attemptId)
    } catch (error) {
      logger.warn('label-reconcile: Sendcloud search failed; claim kept', { shipmentId: row.id, attemptId, error: error instanceof Error ? error.message : String(error) })
      return 'kept'
    }
    const standing = parcels.find((p) => !SENDCLOUD_NO_LABEL_STATUSES.has(Number(p?.status?.id)))
    if (standing) {
      const recorded = await recordLabel(row.id, attemptId, sendcloudLabelData(row.id, standing))
      if (!recorded.ok) return 'cleared'
      await prisma.trackingEvent.create({
        data: { shipmentId: row.id, occurredAt: new Date(), code: 'ANNOUNCED', description: 'Label found with Sendcloud after a lost answer; recorded', source: 'SENDCLOUD', carrierRawCode: String(standing.status?.id ?? '') },
      }).catch(() => { /* the label is recorded; the timeline line is a nicety */ })
      void auditLogService.write({
        entityType: 'Shipment', entityId: row.id, action: 'label-purchase-reconciled',
        after: { sendcloudParcelId: String(standing.id), trackingNumber: standing.tracking_number ?? null },
        metadata: { attemptId, carrier, found: true, statusMoved: recorded.moved },
      })
      logger.warn('label-reconcile: label found with Sendcloud and recorded', { shipmentId: row.id, attemptId, parcelId: standing.id })
      return 'recorded'
    }
    await releaseLabelAttempt(row.id, attemptId)
    void auditLogService.write({ entityType: 'Shipment', entityId: row.id, action: 'label-purchase-cleared', metadata: { attemptId, carrier, found: false } })
    return 'cleared'
  }

  if (carrier === 'AMAZON_BUY_SHIPPING') {
    const released = await releaseLabelAttempt(row.id, attemptId)
    if (!released) return 'cleared'
    void auditLogService.write({ entityType: 'Shipment', entityId: row.id, action: 'label-purchase-cleared', metadata: { attemptId, carrier, found: null, reason: 'Buy Shipping cannot be searched' } })
    const order = row.orderId ? await prisma.order.findUnique({ where: { id: row.orderId }, select: { channelOrderId: true } }).catch(() => null) : null
    const orderRef = order?.channelOrderId ?? row.orderId ?? row.id
    const { notifyAutomationDetailed } = await import('../advertising/ads-automation-notify.service.js')
    await notifyAutomationDetailed({
      type: 'label-purchase-unverified',
      severity: 'warn',
      title: `Check Seller Central for a Buy Shipping label: order ${orderRef}`,
      body: `A Buy Shipping label purchase for order ${orderRef} got no answer from Amazon. Nexus cannot ask Amazon whether it was bought. Open Seller Central › Manage Orders: if a label exists, enter its tracking number; if not, print the label again.`,
      href: '/fulfillment/outbound',
      meta: { shipmentId: row.id, attemptId, amazonOrderId: order?.channelOrderId ?? null },
    })
    logger.warn('label-reconcile: Buy Shipping attempt cleared unverified; notice raised', { shipmentId: row.id, attemptId })
    return 'unverified'
  }

  // MANUAL (or anything else) never calls a carrier: nothing to ask.
  await releaseLabelAttempt(row.id, attemptId)
  return 'cleared'
}

/** The reconcile sweep: every attempt older than 15 minutes with no label, oldest first, at most `limit`. */
export async function runLabelPurchaseReconcile(limit = 100): Promise<{ scanned: number; recorded: number; cleared: number; unverified: number; kept: number }> {
  const staleBefore = new Date(Date.now() - LABEL_ATTEMPT_STALE_MS)
  const rows = await prisma.shipment.findMany({
    where: { labelAttemptId: { not: null }, labelAttemptAt: { lt: staleBefore }, labelUrl: null, sendcloudParcelId: null },
    select: { id: true, status: true, carrierCode: true, warehouseId: true, labelUrl: true, sendcloudParcelId: true, labelAttemptId: true, labelAttemptAt: true, orderId: true },
    orderBy: { labelAttemptAt: 'asc' },
    take: limit,
  })
  const stats = { scanned: rows.length, recorded: 0, cleared: 0, unverified: 0, kept: 0 }
  for (const row of rows) {
    try {
      stats[await reconcileLabelAttempt(row as ShipmentRow)]++
    } catch (error) {
      stats.kept++
      logger.warn('label-reconcile: shipment failed', { shipmentId: row.id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  // A claim on a shipment that got its label another way (void + manual entry, webhook) is just cleared.
  await prisma.shipment.updateMany({
    where: { labelAttemptId: { not: null }, labelAttemptAt: { lt: staleBefore }, OR: [{ labelUrl: { not: null } }, { sendcloudParcelId: { not: null } }] },
    data: { labelAttemptId: null, labelAttemptAt: null },
  })
  return stats
}
