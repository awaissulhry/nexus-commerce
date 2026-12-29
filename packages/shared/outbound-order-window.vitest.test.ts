import { describe, expect, it } from 'vitest'
import { isCarrierScan, nextAction, orderBlockers, parcelStep, orderSteps, orderWindow, waitWords, type OrderWindowInput, type ParcelInput } from './outbound-order-window.js'

const NOW = new Date('2026-12-14T10:00:00Z')
const h = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)

function parcel(over: Partial<ParcelInput> = {}): ParcelInput {
  return {
    id: 'p1', status: 'DRAFT', carrierCode: 'SENDCLOUD', trackingNumber: null, createdAt: h(10), packedAt: null, labelPrintedAt: null,
    shippedAt: null, deliveredAt: null, heldAt: null, heldReason: null, voidUnconfirmed: false, firstScanAt: null, lastScanAt: null, ...over,
  }
}

function input(over: Partial<OrderWindowInput> = {}, order: Partial<OrderWindowInput['order']> = {}): OrderWindowInput {
  return {
    now: NOW,
    order: { status: 'PROCESSING', cancelledAt: null, purchaseDate: h(48), paidAt: h(47), deliveredAt: null, shipSnoozedUntil: null, shipSnoozedByName: null, shipToCountry: 'IT', ...order },
    stock: { stockState: 'READY', shortUnits: 0, shortLines: [], canShipWhatWeHave: false },
    linesWithoutHs: [],
    parcels: [],
    uploads: [],
    channelName: 'eBay',
    ...over,
  }
}

describe('isCarrierScan', () => {
  it('counts carrier events, not Nexus announcements, cancels or manual entries', () => {
    expect(isCarrierScan({ code: 'IN_TRANSIT', source: 'SENDCLOUD' })).toBe(true)
    expect(isCarrierScan({ code: 'INFO', source: 'AMAZON' })).toBe(true)
    expect(isCarrierScan({ code: 'ANNOUNCED', source: 'SENDCLOUD' })).toBe(false)
    expect(isCarrierScan({ code: 'CANCELLED', source: 'SENDCLOUD' })).toBe(false)
    expect(isCarrierScan({ code: 'IN_TRANSIT', source: 'MANUAL' })).toBe(false)
  })
})

describe('parcelStep: one rule for the window and for a row', () => {
  const manual = (over: Partial<ParcelInput> = {}) => parcel({ status: 'PACKED', carrierCode: 'MANUAL', ...over })
  it('a label to buy, a number to type, or a parcel that can leave; the window says the same', () => {
    for (const [parcels, kind] of [
      [[parcel()], 'buy_label'], [[manual()], 'enter_tracking'], [[manual({ trackingNumber: 'T1' })], 'mark_shipped'], [[parcel({ status: 'LABEL_PRINTED' })], 'mark_shipped'],
      [[manual({ id: 'p2' }), parcel()], 'buy_label'],
    ] as const) {
      expect(parcelStep(parcels)?.kind).toBe(kind)
      expect(nextAction(input({ parcels: [...parcels] }), [])?.kind).toBe(kind)
    }
  })
  it('no parcel, a cancelled or a held one, and one that left: no step', () => {
    expect([[], [parcel({ status: 'CANCELLED' })], [manual({ status: 'ON_HOLD' })], [parcel({ status: 'SHIPPED' })]].map((parcels) => parcelStep(parcels))).toEqual([null, null, null, null])
  })
})

describe('waitWords', () => {
  it('words hours, then days', () => {
    expect(waitWords(10 * 60_000)).toBe('under an hour')
    expect(waitWords(5 * 3_600_000)).toBe('5 h')
    expect(waitWords(8 * 86_400_000)).toBe('8 days')
  })
})

describe('orderSteps', () => {
  it('a step is when the LAST live parcel reached it; null while one has not', () => {
    const steps = orderSteps(input({
      parcels: [
        parcel({ id: 'a', packedAt: h(5), labelPrintedAt: h(4) }),
        parcel({ id: 'b', packedAt: h(3), labelPrintedAt: null }),
        parcel({ id: 'c', status: 'CANCELLED', packedAt: null }),
      ],
    }))
    expect(steps.packedAt).toBe(h(3).toISOString())
    expect(steps.labelPrintedAt).toBeNull()
    expect(steps.shipmentCreatedAt).toBe(h(10).toISOString())
    expect(steps.orderedAt).toBe(h(48).toISOString())
    expect(steps.paidAt).toBe(h(47).toISOString())
  })

  it('no parcel: no parcel times, never a guess', () => {
    const steps = orderSteps(input())
    expect(steps).toMatchObject({ shipmentCreatedAt: null, packedAt: null, shippedAt: null, firstScanAt: null, lastScanAt: null, deliveredAt: null })
  })

  it('first scan = earliest of any parcel, last scan = latest; delivered falls back to the order date', () => {
    const steps = orderSteps(input({
      parcels: [parcel({ id: 'a', firstScanAt: h(30), lastScanAt: h(20) }), parcel({ id: 'b', firstScanAt: h(25), lastScanAt: h(2) })],
    }, { deliveredAt: h(1) }))
    expect(steps.firstScanAt).toBe(h(30).toISOString())
    expect(steps.lastScanAt).toBe(h(2).toISOString())
    expect(steps.deliveredAt).toBe(h(1).toISOString())
  })
})

describe('orderBlockers + nextAction', () => {
  it('a ready order with no parcel: no blocker, Create shipment', () => {
    const v = orderWindow(input())
    expect(v.blockers).toEqual([])
    expect(v.nextAction).toEqual({ kind: 'create', label: 'Create shipment', shipmentIds: [], productId: null })
    expect(v.stockState).toBe('READY')
    expect(v.customsReady).toBeNull()
  })

  it('short: says what is short, on Overview; Ship what we have when the split has both halves', () => {
    const stock = { stockState: 'SHORT' as const, shortUnits: 2, shortLines: [{ sku: 'MOSS-BOOT-43', productId: 'x', need: 2, have: 0, reason: 'SHORT' as const }, { sku: 'LOOSE', productId: null, need: 1, have: 0, reason: 'UNLINKED' as const }], canShipWhatWeHave: true }
    const v = orderWindow(input({ stock }))
    expect(v.blockers).toEqual([{ kind: 'stock', words: "Can't ship: 2 of 2 MOSS-BOOT-43 short · LOOSE has no product linked", tab: 'overview', shipmentId: null, since: null }])
    expect(v.nextAction?.kind).toBe('ship_what_we_have')
    expect(v.shortLines).toHaveLength(2)
    expect(orderWindow(input({ stock: { ...stock, canShipWhatWeHave: false } })).nextAction).toMatchObject({ kind: 'create_anyway', label: 'Create anyway…' })
  })

  it('not on the queue: stock unknown is null, never READY', () => {
    const v = orderWindow(input({ stock: null, parcels: [parcel({ status: 'LABEL_PRINTED' })] }))
    expect(v).toMatchObject({ stockState: null, shortUnits: null, shortLines: null })
    expect(v.nextAction).toMatchObject({ kind: 'mark_shipped', shipmentIds: ['p1'] })
  })

  it('held: the reason as a field and a Parcels blocker; Release (anyway… when still short)', () => {
    const p = parcel({ status: 'ON_HOLD', heldAt: h(3), heldReason: "Rule 'Orders over €500'" })
    const v = orderWindow(input({ parcels: [p] }))
    expect(v.hold).toEqual({ shipmentId: 'p1', reason: "Rule 'Orders over €500'", heldAt: h(3).toISOString() })
    expect(v.blockers[0]).toEqual({ kind: 'hold', words: "On hold: Rule 'Orders over €500'", tab: 'parcels', shipmentId: 'p1', since: h(3).toISOString() })
    expect(v.nextAction).toMatchObject({ kind: 'release', label: 'Release', shipmentIds: ['p1'] })
    const short = { stockState: 'SHORT' as const, shortUnits: 1, shortLines: [{ sku: 'A', productId: 'a', need: 1, have: 0, reason: 'SHORT' as const }], canShipWhatWeHave: false }
    expect(nextAction(input({ parcels: [p], stock: short }), orderBlockers(input({ parcels: [p], stock: short })))).toMatchObject({ kind: 'release', label: 'Release anyway…' })
  })

  it('names the parcel when there are several; a missing reason is said, not invented', () => {
    const v = orderWindow(input({ parcels: [parcel({ id: 'a', status: 'LABEL_PRINTED' }), parcel({ id: 'b', status: 'ON_HOLD' })] }))
    expect(v.blockers[0].words).toBe('Parcel 2: on hold: no reason stored')
  })

  it('customs: a line without HS code outside the EU blocks, on the Customs tab, with Open product', () => {
    const v = orderWindow(input({ linesWithoutHs: [{ sku: 'MOSS-KEY-OLV', productId: 'k' }] }, { shipToCountry: 'GB' }))
    expect(v.customsReady).toBe(false)
    expect(v.blockers).toEqual([{ kind: 'customs', words: 'MOSS-KEY-OLV has no HS code (GB, outside the EU)', tab: 'customs', shipmentId: null, since: null }])
    expect(v.nextAction).toEqual({ kind: 'open_product', label: 'Open product', shipmentIds: [], productId: 'k' })
    // Inside the EU the HS code is not needed.
    expect(orderWindow(input({ linesWithoutHs: [{ sku: 'X', productId: 'x' }] })).blockers).toEqual([])
    // Once every parcel left, customs no longer blocks.
    expect(orderWindow(input({ linesWithoutHs: [{ sku: 'X', productId: 'x' }], stock: null, parcels: [parcel({ status: 'SHIPPED', shippedAt: h(1) })] }, { shipToCountry: 'GB' })).blockers).toEqual([])
  })

  it('no ship-to country: an address blocker', () => {
    const v = orderWindow(input({}, { shipToCountry: null }))
    expect(v.blockers.map((b) => b.kind)).toEqual(['address'])
    expect(v.nextAction?.kind).toBe('edit_address')
  })

  it('shipped 8 days ago, no carrier scan, upload pending 8 days: both flagged, Check with carrier', () => {
    const p = parcel({ status: 'SHIPPED', trackingNumber: 'T1', shippedAt: h(8 * 24) })
    const v = orderWindow(input({
      stock: null,
      parcels: [p],
      uploads: [{ shipmentId: 'p1', channel: 'EBAY', marketplace: null, state: 'PENDING', attempts: 0, maxAttempts: 8, lastError: null, waitingSince: h(8 * 24), sentAt: null }],
    }))
    expect(v.blockers.map((b) => [b.kind, b.words, b.tab])).toEqual([
      ['no_scan', 'No carrier scan in 8 days since it shipped', 'parcels'],
      ['upload_waiting', 'Upload to eBay pending for 8 days', 'activity'],
    ])
    expect(v.nextAction).toMatchObject({ kind: 'check_carrier', shipmentIds: ['p1'] })
    expect(v.uploads[0]).toMatchObject({ state: 'PENDING', waitedMs: 8 * 86_400_000, waitingSince: h(8 * 24).toISOString() })
  })

  it('a stale last scan is flagged; a fresh one and a delivered parcel are not', () => {
    const stale = orderWindow(input({ stock: null, parcels: [parcel({ status: 'IN_TRANSIT', shippedAt: h(200), lastScanAt: h(130) })] }))
    expect(stale.blockers[0]).toMatchObject({ kind: 'no_scan', words: 'No carrier scan for 5 days' })
    expect(orderWindow(input({ stock: null, parcels: [parcel({ status: 'IN_TRANSIT', shippedAt: h(200), lastScanAt: h(10) })] })).blockers).toEqual([])
    expect(orderWindow(input({ stock: null, parcels: [parcel({ status: 'DELIVERED', shippedAt: h(200), deliveredAt: h(100) })] })).blockers).toEqual([])
  })

  it('upload failed / gave up: Activity, Send again; sent: no wait', () => {
    const p = parcel({ status: 'SHIPPED', trackingNumber: 'T', shippedAt: h(2), lastScanAt: h(1) })
    const failed = orderWindow(input({ stock: null, parcels: [p], uploads: [{ shipmentId: 'p1', channel: 'EBAY', marketplace: 'IT', state: 'DEAD_LETTER', attempts: 8, maxAttempts: 8, lastError: 'InvalidParameterValue', waitingSince: h(2), sentAt: null }] }))
    expect(failed.blockers[0]).toEqual({ kind: 'upload_failed', words: 'Upload to eBay IT gave up after 8 tries: InvalidParameterValue', tab: 'activity', shipmentId: 'p1', since: h(2).toISOString() })
    expect(failed.nextAction).toMatchObject({ kind: 'retry_upload', label: 'Send again', shipmentIds: ['p1'] })
    const sent = orderWindow(input({ stock: null, parcels: [p], uploads: [{ shipmentId: 'p1', channel: 'EBAY', marketplace: null, state: 'SUCCESS', attempts: 1, maxAttempts: 8, lastError: null, waitingSince: h(2), sentAt: h(1) }] }))
    expect(sent.blockers).toEqual([])
    expect(sent.uploads[0]).toMatchObject({ waitedMs: null, sentAt: h(1).toISOString() })
    expect(sent.nextAction).toMatchObject({ kind: 'mark_delivered' })
  })

  it('a missing upload a day after shipping is flagged in its own words', () => {
    const v = orderWindow(input({ stock: null, parcels: [parcel({ status: 'SHIPPED', trackingNumber: 'T', shippedAt: h(30), lastScanAt: h(2) })], uploads: [{ shipmentId: 'p1', channel: 'EBAY', marketplace: null, state: 'MISSING', attempts: null, maxAttempts: null, lastError: null, waitingSince: h(30), sentAt: null }] }))
    expect(v.blockers).toEqual([{ kind: 'upload_waiting', words: 'Tracking never queued for eBay (30 h since it shipped)', tab: 'activity', shipmentId: 'p1', since: h(30).toISOString() }])
  })

  it('cancelled: one blocker, no action', () => {
    const v = orderWindow(input({ stock: null, parcels: [parcel({ status: 'ON_HOLD' })] }, { status: 'CANCELLED', cancelledAt: h(1) }))
    expect(v.blockers.map((b) => b.kind)).toEqual(['cancelled'])
    expect(v.nextAction).toBeNull()
  })

  it('void unconfirmed comes before everything else', () => {
    const v = orderWindow(input({ stock: null, parcels: [parcel({ status: 'LABEL_PRINTED', voidUnconfirmed: true })] }))
    expect(v.nextAction).toMatchObject({ kind: 'check_void', shipmentIds: ['p1'] })
  })

  it('snoozed with no parcel: snooze info, Wake; a past snooze is nothing', () => {
    const v = orderWindow(input({}, { shipSnoozedUntil: new Date(NOW.getTime() + 3_600_000), shipSnoozedByName: 'Marco' }))
    expect(v.snooze).toEqual({ until: new Date(NOW.getTime() + 3_600_000).toISOString(), byName: 'Marco' })
    expect(v.blockers[0]).toMatchObject({ kind: 'snoozed', words: 'Snoozed by Marco', tab: 'overview' })
    expect(v.nextAction?.kind).toBe('wake')
    expect(orderWindow(input({}, { shipSnoozedUntil: h(1) })).snooze).toBeNull()
  })

  it('the flow: label to buy → manual tracking → ship', () => {
    expect(orderWindow(input({ stock: null, parcels: [parcel({ status: 'PACKED' })] })).nextAction).toMatchObject({ kind: 'buy_label', shipmentIds: ['p1'] })
    expect(orderWindow(input({ stock: null, parcels: [parcel({ status: 'PACKED', carrierCode: 'MANUAL' })] })).nextAction).toMatchObject({ kind: 'enter_tracking' })
    expect(orderWindow(input({ stock: null, parcels: [parcel({ status: 'PACKED', carrierCode: 'MANUAL', trackingNumber: 'T' })] })).nextAction).toMatchObject({ kind: 'mark_shipped' })
  })
})
