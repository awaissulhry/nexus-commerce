/**
 * Part shipments (PR A) — what the order drawer says about each parcel: its number, the parcel it was split from, a
 * held parcel's reason, its lines, and whether its tracking reached the channel (per parcel: each parcel confirms only
 * its own lines; Etsy hears the tracking once, with the last parcel). Pure, so it is tested without a browser.
 */
export interface ParcelFactsInput {
  id: string
  status: string
  heldReason: string | null
  splitFromShipmentId?: string | null
  trackingNumber: string | null
  trackingPushedAt?: string | null
  trackingPushError?: string | null
  items: Array<{ sku: string; quantity: number }>
}

export type ParcelTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const LEFT = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED']
const UPLOAD_CHANNELS: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }

/** The channel upload state of one parcel. */
export function parcelUpload(parcel: ParcelFactsInput, channel: string, parcelCount: number): { tone: ParcelTone; label: string; title?: string } {
  const name = UPLOAD_CHANNELS[channel]
  if (!name) return { tone: 'neutral', label: 'No channel upload' }
  if (parcel.trackingPushedAt) return { tone: 'success', label: `Sent to ${name}` }
  if (parcel.trackingPushError) return { tone: 'danger', label: `${name} upload failed`, title: parcel.trackingPushError }
  if (!LEFT.includes(parcel.status)) return { tone: 'neutral', label: `Not sent to ${name} yet` }
  if (channel === 'ETSY' && parcelCount > 1) return { tone: 'info', label: 'Etsy: sent with the last parcel' }
  return { tone: 'info', label: `${name} upload queued` }
}

/** "Parcel 2 of 2 · split from parcel 1" — nothing for an order of one parcel. */
export function parcelTitle(parcel: ParcelFactsInput, live: ParcelFactsInput[]): string | null {
  if (live.length < 2) return null
  const n = live.findIndex((p) => p.id === parcel.id) + 1
  const from = parcel.splitFromShipmentId ? live.findIndex((p) => p.id === parcel.splitFromShipmentId) + 1 : 0
  return `Parcel ${n} of ${live.length}${from > 0 ? ` · split from parcel ${from}` : ''}`
}

/** "SKU-A ×2 · SKU-B ×1" */
export function parcelLinesWords(parcel: ParcelFactsInput): string {
  return parcel.items.map((it) => `${it.sku} ×${it.quantity}`).join(' · ')
}
