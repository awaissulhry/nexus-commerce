/**
 * T3 (Outbound redesign, S3 / D6) — where a shipment's label cost came from (`Shipment.costSource`).
 *
 * Each label writer sets it together with costCents; null = unknown. Analytics splits the cost totals by it and marks
 * the Sendcloud part as an estimate.
 */
export const SHIPMENT_COST_SOURCES = ['CARRIER_INVOICE', 'BUY_SHIPPING_QUOTE', 'SENDCLOUD_ESTIMATE', 'MANUAL'] as const
export type ShipmentCostSource = (typeof SHIPMENT_COST_SOURCES)[number]

/** Sources that are not what the carrier actually billed. */
export const ESTIMATED_COST_SOURCES: readonly ShipmentCostSource[] = ['SENDCLOUD_ESTIMATE']

/** True for a cost that is an estimate (D6: shown as "estimated"). */
export function isEstimatedCostSource(source: string | null | undefined): boolean {
  return source != null && (ESTIMATED_COST_SOURCES as readonly string[]).includes(source)
}

type SendcloudMethod = { id: number | string; name?: string; price: number }

/**
 * D6 — a Sendcloud label's cost is the price of the parcel's shipping method for the destination country (Sendcloud's
 * parcel answer carries no price). The method is found by the parcel's `shipment.id`, else by its name. Returns null
 * when the method is not listed or has no price: the cost then stays unknown.
 */
export function sendcloudCostEstimate(
  methods: readonly SendcloudMethod[],
  parcel: { shipment?: { id?: number | string | null; name?: string | null } | null } | null | undefined,
): { costCents: number; currencyCode: 'EUR'; costSource: 'SENDCLOUD_ESTIMATE' } | null {
  const id = parcel?.shipment?.id
  const name = parcel?.shipment?.name
  const method = (id != null ? methods.find((m) => String(m.id) === String(id)) : undefined)
    ?? (name ? methods.find((m) => m.name === name) : undefined)
  if (!method || !Number.isFinite(method.price) || method.price <= 0) return null
  // Sendcloud's method prices are in EUR (sendcloud/client.ts listShippingMethods).
  return { costCents: Math.round(method.price * 100), currencyCode: 'EUR', costSource: 'SENDCLOUD_ESTIMATE' }
}

/** The method list for the estimate; never throws and never waits longer than `ms` (the estimate is optional). */
export async function sendcloudMethodsForEstimate(
  list: () => Promise<SendcloudMethod[]>,
  ms = 5_000,
): Promise<SendcloudMethod[]> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      list(),
      new Promise<SendcloudMethod[]>((resolve) => { timer = setTimeout(() => resolve([]), ms) }),
    ])
  } catch {
    return []
  } finally {
    if (timer) clearTimeout(timer)
  }
}
