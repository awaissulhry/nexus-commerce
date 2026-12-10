import { describe, expect, it } from 'vitest'
import { parcelLinesWords, parcelTitle, parcelUpload, type ParcelFactsInput } from './parcelModel'

const parcel = (over: Partial<ParcelFactsInput> = {}): ParcelFactsInput => ({
  id: 'p1', status: 'SHIPPED', heldReason: null, splitFromShipmentId: null, trackingNumber: 'TRK', trackingPushedAt: null, trackingPushError: null,
  items: [{ sku: 'GALE-M', quantity: 2 }], ...over,
})

describe('parcel facts (part shipments)', () => {
  it('upload state per parcel: sent, failed, not sent yet, queued; Etsy with several parcels waits for the last one', () => {
    expect(parcelUpload(parcel({ trackingPushedAt: '2026-12-10T10:00:00Z' }), 'AMAZON', 2)).toEqual({ tone: 'success', label: 'Sent to Amazon' })
    expect(parcelUpload(parcel({ trackingPushError: 'refused' }), 'EBAY', 1)).toEqual({ tone: 'danger', label: 'eBay upload failed', title: 'refused' })
    expect(parcelUpload(parcel({ status: 'ON_HOLD' }), 'SHOPIFY', 2).label).toBe('Not sent to Shopify yet')
    expect(parcelUpload(parcel(), 'SHOPIFY', 1).label).toBe('Shopify upload queued')
    expect(parcelUpload(parcel(), 'ETSY', 2).label).toBe('Etsy: sent with the last parcel')
    expect(parcelUpload(parcel(), 'MANUAL', 1).label).toBe('No channel upload')
  })
  it('the parcel title names its place and the parcel it was split from; one parcel has none', () => {
    const root = parcel({ id: 'r' })
    const held = parcel({ id: 'h', status: 'ON_HOLD', splitFromShipmentId: 'r', heldReason: 'Held' })
    expect(parcelTitle(held, [root, held])).toBe('Parcel 2 of 2 · split from parcel 1')
    expect(parcelTitle(root, [root, held])).toBe('Parcel 1 of 2')
    expect(parcelTitle(root, [root])).toBeNull()
    expect(parcelLinesWords(parcel({ items: [{ sku: 'A', quantity: 2 }, { sku: 'B', quantity: 1 }] }))).toBe('A ×2 · B ×1')
  })
})
