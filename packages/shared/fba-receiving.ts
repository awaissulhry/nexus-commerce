/**
 * Outbound visual pass B3b — what Amazon received of a Send-to-FBA plan, per SKU and per shipment, and "Amazon shows
 * it shipped but Nexus did not mark it". Pure: the API's plan read (`services/fba-inbound/read.service.ts`) feeds it
 * the plan's shipments with their items; the receiving sync (`jobs/fba-receiving-sync.ts`) writes the numbers it reads
 * (`FBAShipmentItem.quantityReceived`, from Amazon's v0 getShipmentItemsByShipmentId).
 *
 * Kept apart from `fba-send.ts` on purpose (another builder edits that file for costs at the same time).
 */

/** Amazon's raw shipment words at which Amazon has the shipment as shipped (SHIPPED or any later step). */
export const FBA_AMAZON_SHIPPED_OR_LATER: readonly string[] = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'CHECKED_IN', 'RECEIVING', 'CLOSED']

/** True when Amazon's raw word says the shipment left (SHIPPED or later; never CANCELLED / DELETED / ERROR). */
export function isAmazonShippedOrLater(amazonStatus: string | null | undefined): boolean {
  return FBA_AMAZON_SHIPPED_OR_LATER.includes(String(amazonStatus ?? '').toUpperCase())
}

/** Local shipment statuses that end a shipment (no more receipts will come). */
const TERMINAL = new Set(['CLOSED', 'CANCELLED', 'DELETED', 'ERROR'])

/** One shipment of a plan as the receiving block reads it. */
export interface FbaReceivingShipmentInput {
  /** FBAShipment.id */
  id: string
  /** FBA15… */
  shipmentConfirmationId: string
  destinationFc: string
  /** Local FBAShipment.status. */
  status: string
  amazonStatus: string | null
  shippedAt: Date | string | null
  amazonShippedSeenAt: Date | string | null
  receivedSyncedAt: Date | string | null
  items: ReadonlyArray<{
    productId: string
    sku: string
    msku: string | null
    fnsku: string | null
    quantitySent: number
    quantityReceived: number
    /** Amazon's QuantityShipped for the line; null until the sync read it. */
    quantityShippedAmazon: number | null
  }>
}

/** One SKU's place in one shipment. */
export interface FbaReceivingLineShipment {
  /** FBAShipment.id */
  shipmentId: string
  shipmentConfirmationId: string
  destinationFc: string
  status: string
  sent: number
  received: number
}
/** One SKU of the plan: sent / received / difference (received − sent; negative = missing so far). */
export interface FbaReceivingLine {
  productId: string
  sku: string
  msku: string | null
  fnsku: string | null
  sent: number
  received: number
  /** received − sent. */
  diff: number
  /** Amazon's QuantityShipped summed over the shipments that reported it; null when none did yet. */
  amazonShipped: number | null
  shipments: FbaReceivingLineShipment[]
}
/** The plan's receiving block (P2 A4.3). */
export interface FbaPlanReceiving {
  sent: number
  received: number
  /** Σ per SKU of max(0, sent − received). */
  missing: number
  /** Σ per SKU of max(0, received − sent). */
  extra: number
  /** Every shipment is terminal at Amazon: these numbers are final. */
  final: boolean
  /** Final, and some SKU is still missing units (Amazon's Reconcile in Seller Central). */
  closedShort: boolean
  /** The latest receiving read of any shipment of the plan (ISO); null when Amazon was not read yet. */
  syncedAt: string | null
  lines: FbaReceivingLine[]
}
/** "Amazon shows it shipped, Nexus did not mark it" — a flag only: marking shipped (and moving stock) stays a person's tap. */
export interface FbaAmazonAhead {
  /** FBAShipment.id — `:id` of the shipped route. */
  shipmentId: string
  shipmentConfirmationId: string
  amazonStatus: string | null
  /** When the poll first saw it (ISO). */
  since: string
}

const isoOf = (value: Date | string | null): string | null => (value === null ? null : typeof value === 'string' ? value : value.toISOString())

/**
 * The receiving block of a plan from its shipments, or null while nothing has left (no shipment marked shipped by a
 * person nor seen shipped at Amazon). Lines are per product, in first-seen order of the shipments' items.
 */
export function fbaPlanReceiving(shipments: readonly FbaReceivingShipmentInput[]): FbaPlanReceiving | null {
  const left = shipments.filter((s) => s.shippedAt !== null || s.amazonShippedSeenAt !== null || isAmazonShippedOrLater(s.amazonStatus))
  if (left.length === 0) return null
  const byProduct = new Map<string, FbaReceivingLine>()
  let syncedAt: string | null = null
  for (const shipment of left) {
    const synced = isoOf(shipment.receivedSyncedAt)
    if (synced && (!syncedAt || synced > syncedAt)) syncedAt = synced
    for (const item of shipment.items) {
      let line = byProduct.get(item.productId)
      if (!line) {
        line = { productId: item.productId, sku: item.sku, msku: item.msku, fnsku: item.fnsku, sent: 0, received: 0, diff: 0, amazonShipped: null, shipments: [] }
        byProduct.set(item.productId, line)
      }
      line.msku ??= item.msku
      line.fnsku ??= item.fnsku
      line.sent += item.quantitySent
      line.received += item.quantityReceived
      if (item.quantityShippedAmazon !== null) line.amazonShipped = (line.amazonShipped ?? 0) + item.quantityShippedAmazon
      line.shipments.push({
        shipmentId: shipment.id, shipmentConfirmationId: shipment.shipmentConfirmationId, destinationFc: shipment.destinationFc,
        status: shipment.status, sent: item.quantitySent, received: item.quantityReceived,
      })
    }
  }
  const lines = [...byProduct.values()].map((line) => ({ ...line, diff: line.received - line.sent }))
  const missing = lines.reduce((sum, l) => sum + Math.max(0, -l.diff), 0)
  const final = left.every((s) => TERMINAL.has(s.status))
  return {
    sent: lines.reduce((sum, l) => sum + l.sent, 0),
    received: lines.reduce((sum, l) => sum + l.received, 0),
    missing,
    extra: lines.reduce((sum, l) => sum + Math.max(0, l.diff), 0),
    final,
    closedShort: final && missing > 0,
    syncedAt,
    lines,
  }
}

/** The first shipment Amazon shows shipped that Nexus did not mark shipped, or null. */
export function fbaAmazonAhead(shipments: readonly FbaReceivingShipmentInput[]): FbaAmazonAhead | null {
  const ahead = shipments.find((s) => s.shippedAt === null && s.amazonShippedSeenAt !== null)
  if (!ahead) return null
  return { shipmentId: ahead.id, shipmentConfirmationId: ahead.shipmentConfirmationId, amazonStatus: ahead.amazonStatus, since: isoOf(ahead.amazonShippedSeenAt)! }
}
