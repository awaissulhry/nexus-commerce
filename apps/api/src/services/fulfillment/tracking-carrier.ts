/**
 * T8 (N2) — the carrier a shipment's tracking upload sends each channel, from the tracking-carrier registry
 * (@nexus/shared/tracking-carriers). Before T8 every builder sent `Shipment.carrierCode` — 'SENDCLOUD' / 'MANUAL' /
 * 'AMAZON_BUY_SHIPPING' — so Amazon got "Other" (Valid Tracking Rate), eBay 'OTHER', Shopify 'SENDCLOUD'.
 *
 * Order of truth: `Shipment.trackingCarrier` (set by the label writers, the Sendcloud webhook and the MANUAL tracking
 * PATCH) → for older rows the service name (a Buy Shipping CarrierName, a Sendcloud method such as "BRT 0–2kg", a
 * MANUAL typed carrier). Nothing usable → null, and the caller keeps its pre-T8 behaviour (logged).
 */
import {
  channelCarrierName,
  resolveTrackingCarrierKey,
  type ChannelCarrier,
  type TrackingChannel,
} from '@nexus/shared/tracking-carriers'
import { logger } from '../../utils/logger.js'

export interface ShipmentCarrierFields {
  id?: string
  trackingCarrier?: string | null
  carrierCode?: string | null
  serviceName?: string | null
}

export function shipmentChannelCarrier(channel: TrackingChannel, shipment: ShipmentCarrierFields): ChannelCarrier | null {
  if (shipment.trackingCarrier) {
    const sent = channelCarrierName(channel, shipment.trackingCarrier)
    if (sent) return sent
  }
  const fromService = resolveTrackingCarrierKey(shipment.serviceName)
  if (fromService) return channelCarrierName(channel, fromService)
  // A MANUAL shipment's service name is the carrier the operator typed: free text is still the real carrier.
  if (shipment.carrierCode === 'MANUAL' && shipment.serviceName?.trim()) return channelCarrierName(channel, shipment.serviceName)
  logger.warn('[tracking-carrier] no real carrier known for the upload; the old carrier value is sent', {
    shipmentId: shipment.id ?? null,
    channel,
    carrierCode: shipment.carrierCode ?? null,
    serviceName: shipment.serviceName ?? null,
  })
  return null
}

/**
 * T8 — the registry key to store as `Shipment.trackingCarrier` from what a label source names (a Sendcloud
 * `carrier.code`, then its method name; a Buy Shipping CarrierName). The first that resolves wins; none → null
 * (logged), and the upload keeps its pre-T8 behaviour.
 */
export function trackingCarrierFrom(source: string, shipmentId: string, ...names: Array<string | null | undefined>): string | null {
  for (const n of names) {
    const key = resolveTrackingCarrierKey(n)
    if (key) return key
  }
  logger.warn('[tracking-carrier] carrier not in the registry; trackingCarrier left empty', { source, shipmentId, names: names.filter(Boolean) })
  return null
}
