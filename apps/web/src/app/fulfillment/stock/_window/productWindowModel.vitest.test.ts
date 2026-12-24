import { describe, expect, it } from 'vitest'
import {
  actorWords, channelRows, costView, endsWords, heroOf, referenceWords, locationRows, lotRows, movementRows, ownLevel, reasonWords, reservationRows,
  serialSummary, sizeRows, startTab, subtitleOf, tagsOf, titleOf, toSellEquation, variantWords, windowTabs, writesHeld,
  type BundleLevel, type ProductBundle,
} from './productWindowModel'
import { listRow, productListOf } from './productList'
import { supplySample } from '@/design-system/viz/supply/supplySamples'
import { NEUTRAL, type StockSupplyView } from '../../_area/supply/stockSupplyModel'
import { fbaMissing, sizeSupplies, sizeSupplyRows, supplyHero, supplyLanes, windowHero } from './windowSupplyModel'

const NOW = Date.parse('2026-12-14T10:42:00Z')
const MAIN = { id: 'loc-main', code: 'IT-MAIN', name: 'Milano', type: 'WAREHOUSE' }
const RIC = { id: 'loc-ric', code: 'IT-RICCIONE', name: 'shop', type: 'WAREHOUSE' }
const FBA = { id: 'loc-fba', code: 'DE', name: 'Amazon DE', type: 'AMAZON_FBA' }
const SHOP = { id: 'loc-shop', code: 'Milano store', name: 'Milano store', type: 'SHOPIFY_LOCATION' }

const level = (location: typeof MAIN, quantity: number, reserved = 0, over: Partial<BundleLevel> = {}): BundleLevel => ({
  id: `lvl-${location.id}`, location, quantity, reserved, available: quantity - reserved, reorderThreshold: 4, lastUpdatedAt: '2026-12-02T09:00:00Z', activeReservations: reserved ? 1 : 0, ...over,
})

function bundle(over: Partial<ProductBundle> = {}): ProductBundle {
  return {
    product: { id: 'p1', sku: 'GALE-JKT-BLK-L', name: 'GALE Touring Jacket · Black · L', amazonAsin: 'B0CX4GALEL', isParent: false, abcClass: 'A', lowStockThreshold: 5, costPrice: 90, weightedAvgCostCents: 9640, thumbnailUrl: null },
    stockLevels: [level(MAIN, 9, 3), level(RIC, 4), level(FBA, 14, 2), level(SHOP, 3, 0)],
    channelListings: [],
    atpPerChannel: [],
    movements: [],
    salesVelocity: { last30Units: 16, avgDailyUnits: 0.53, daysOfStock: 60, totalAvailable: 10, dailyHistory: [] },
    atp: { leadTimeDays: 21, totalOpenInbound: 0, transfersInTransit: [{ destinationLocationId: 'loc-ric', units: 2 }], fbaInbound: 10, openPurchaseOrders: [] },
    costing: { method: 'WAC', weightedAvgCostCents: 9640, layers: [] },
    reservations: [],
    lots: [],
    serials: [],
    serialCounts: {},
    poolSource: null,
    family: null,
    ...over,
  }
}

describe('tabs', () => {
  it('a product has six tabs with counts; a parent has Sizes, Movements, Channels', () => {
    const b = bundle({ reservations: [{ id: 'r', quantity: 1, orderId: null, reason: 'MANUAL_HOLD', expiresAt: null, createdAt: '', location: { id: 'loc-main', code: 'IT-MAIN' }, usedBy: null, source: null }] })
    expect(windowTabs(b).map((t) => `${t.id}:${t.count ?? '-'}`)).toEqual(['stock:-', 'reserved:1', 'channels:0', 'movements:-', 'lots:0', 'cost:-', 'supply:-'])
    // X06: "Supply story 24" = the story's events in 90 days; a parent has no story tab.
    expect(windowTabs(b, false, 24).at(-1)).toEqual({ id: 'supply', label: 'Supply story', count: 24 })
    expect(startTab('supply', false)).toBe('supply')
    expect(startTab('supply', true)).toBe('sizes')
    expect(windowTabs(bundle({ product: { ...b.product, isParent: true } })).map((t) => t.id)).toEqual(['sizes', 'movements', 'channels'])
  })
  it('the address tab wins when the product has it; unknown or missing → the first tab', () => {
    expect(startTab('channels', false)).toBe('channels')
    expect(startTab('nope', false)).toBe('stock')
    expect(startTab(null, true)).toBe('sizes')
    expect(startTab('cost', true)).toBe('sizes')
    expect(startTab('Movements', true)).toBe('movements')
  })
})

describe('stock by location', () => {
  it('own warehouses first with the own total; FBA and mirrors apart, read only, never added', () => {
    const v = locationRows(bundle())
    expect(v.own.map((r) => [r.code, r.onHand, r.reserved, r.available, r.inTransit, r.editable])).toEqual([
      ['IT-MAIN', 9, 3, 6, 0, true], ['IT-RICCIONE', 4, 0, 4, 2, true],
    ])
    expect(v.total).toEqual({ onHand: 13, reserved: 3, available: 10, inTransit: 2 })
    // The Overview's "Reorder at" for the same shelf: its own number (4), else the product's (5).
    const [main, ...rest] = bundle().stockLevels
    const none = locationRows(bundle({ stockLevels: [{ ...main, reorderThreshold: null }, ...rest] }))
    expect(none.own.map((r) => r.reorderAt)).toEqual([5, 4])
    expect(v.apart.map((r) => [r.kind, r.code, r.editable, r.inTransit])).toEqual([['fba', 'DE', false, 10], ['mirror', 'Milano store', false, 0]])
  })
  it('the only write door is an own warehouse level: FBA and Shopify are never offered', () => {
    const b = bundle()
    expect(ownLevel(b, 'loc-main')?.location.code).toBe('IT-MAIN')
    expect(ownLevel(b, 'loc-fba')).toBeNull()
    expect(ownLevel(b, 'loc-shop')).toBeNull()
  })
})

describe('the why of available', () => {
  it('on hand − reserved − buffer = to sell; FBA is never in it', () => {
    const b = bundle({ atpPerChannel: [
      { channelListingId: 'l1', channel: 'AMAZON', marketplace: 'IT', fulfillmentMethod: 'FBM', externalListingId: null, listingStatus: 'ACTIVE', stockBuffer: 1, followMasterQuantity: true, resolvedLocationCode: null, source: 'OWN', state: 'FOLLOW', onHand: 10, available: 9, channelQuantity: 9, drift: 0 },
      { channelListingId: 'l2', channel: 'SHOPIFY', marketplace: 'IT', fulfillmentMethod: 'FBM', externalListingId: null, listingStatus: 'ACTIVE', stockBuffer: 2, followMasterQuantity: true, resolvedLocationCode: null, source: 'OWN', state: 'FOLLOW', onHand: 10, available: 8, channelQuantity: 8, drift: -1 },
    ] })
    const eq = toSellEquation(b)
    expect(eq.terms.map((t) => `${t.op}${t.label} ${t.value}`)).toEqual(['On hand 13', '−reserved 3', '−buffer 1'])
    expect(eq.result).toBe(9)
    expect(eq.note).toBe('drift Shopify IT −1')
  })
  it('a pool adds its free units as "shared", beside own stock', () => {
    const eq = toSellEquation(bundle({ poolSource: { lenderName: 'Riccione Moto srl', quantity: 30, reserved: 3, available: 27 } }))
    expect(eq.terms.map((t) => t.label)).toEqual(['On hand', 'reserved', 'shared'])
    expect(eq.result).toBe(37)
  })
})

describe('hero: the one next step', () => {
  it('a recalled lot wins over everything', () => {
    const h = heroOf(bundle({ lots: [{ id: 'l', lotNumber: 'L-2609-GALE', receivedAt: null, expiresAt: null, unitsReceived: 5, unitsRemaining: 2, supplierLotRef: null, recalls: [{ id: 'RC-007', reason: null, openedAt: null }] }] }), NOW)
    expect(h).toMatchObject({ id: 'recall', tone: 'danger', title: '2 units are in a recalled lot', action: { kind: 'recall', recallId: 'RC-007' } })
  })
  it('a failed push comes next, with the error in words', () => {
    const h = heroOf(bundle({
      channelListings: [{ id: 's', channel: 'SHOPIFY', marketplace: null, listingStatus: 'ACTIVE', syncStatus: 'IDLE', lastSyncedAt: '2026-12-14T10:33:00Z', lastSyncStatus: 'FAILED', lastSyncError: 'Shopify said 429 Too many requests', quantity: 8, stockBuffer: 0, externalListingId: '#8812004' }],
      atpPerChannel: [{ channelListingId: 's', channel: 'SHOPIFY', marketplace: 'IT', fulfillmentMethod: 'FBM', externalListingId: '#8812004', listingStatus: 'ACTIVE', stockBuffer: 0, followMasterQuantity: true, resolvedLocationCode: null, source: 'OWN', state: 'FOLLOW', onHand: 9, available: 9, channelQuantity: 8, drift: 1 }],
    }), NOW)
    expect(h).toMatchObject({ id: 'push', tone: 'danger', title: 'Shopify did not take the last number' })
    expect(h.desc).toContain('It shows 8; it should show 9.')
  })
  it('only at Amazon: nothing to adjust here', () => {
    const h = heroOf(bundle({ stockLevels: [level(FBA, 40)] }), NOW)
    expect(h).toMatchObject({ id: 'fbaOnly', title: 'All of this product is at Amazon', action: { kind: 'fba' } })
  })
  it('reorder soon names the days, the lead time and the PO', () => {
    const b = bundle({ salesVelocity: { last30Units: 16, avgDailyUnits: 0.53, daysOfStock: 19, totalAvailable: 10, dailyHistory: [] },
      atp: { leadTimeDays: 21, totalOpenInbound: 10, openPurchaseOrders: [{ purchaseOrderId: 'po', poNumber: 'PO-2026-118', status: 'APPROVED', expectedAt: '2026-12-22T00:00:00Z', remainingUnits: 10, countsAsSupply: true }] } })
    const h = heroOf(b, NOW)
    expect(h.title).toBe('Reorder soon: about 19 days of own stock left')
    expect(h.desc).toBe('10 available at 0.53 sold a day; the supplier needs 21 days. PO-2026-118 brings 10 on 22 Dec. Reorder at 4 per warehouse.')
    expect(h.action).toEqual({ kind: 'replenish', sku: 'GALE-JKT-BLK-L' })
  })
  it('reorder soon is amber; red only when nothing is left to sell', () => {
    const soon = bundle({ salesVelocity: { last30Units: 54, avgDailyUnits: 1.8, daysOfStock: 5, totalAvailable: 10, dailyHistory: [] }, atp: { leadTimeDays: 45, totalOpenInbound: 0, openPurchaseOrders: [] } })
    expect(heroOf(soon, NOW)).toMatchObject({ id: 'reorder', tone: 'warning' })
    const out = bundle({ salesVelocity: { last30Units: 54, avgDailyUnits: 1.8, daysOfStock: 0, totalAvailable: 0, dailyHistory: [] }, atp: { leadTimeDays: 45, totalOpenInbound: 0, openPurchaseOrders: [] } })
    expect(heroOf(out, NOW)).toMatchObject({ id: 'reorder', tone: 'danger', title: 'Reorder now: no days of own stock left' })
  })
  it('nothing to do otherwise', () => {
    expect(heroOf(bundle(), NOW).id).toBe('none')
  })
})

describe('channels', () => {
  it('FBA is read only (Amazon counts); pinned says its number; drift and never-synced in words', () => {
    const b = bundle({
      channelListings: [
        { id: 'a', channel: 'AMAZON', marketplace: 'DE', listingStatus: 'ACTIVE', syncStatus: 'IDLE', lastSyncedAt: null, lastSyncStatus: null, lastSyncError: null, quantity: 12, stockBuffer: 0, externalListingId: 'X-FBA' },
        { id: 'e', channel: 'EBAY', marketplace: 'DE', listingStatus: 'ACTIVE', syncStatus: 'IDLE', lastSyncedAt: '2026-12-09T10:00:00Z', lastSyncStatus: 'SUCCESS', lastSyncError: null, quantity: 5, stockBuffer: 0, externalListingId: '1659' },
        { id: 'n', channel: 'EBAY', marketplace: 'IT', listingStatus: 'ACTIVE', syncStatus: 'IDLE', lastSyncedAt: null, lastSyncStatus: null, lastSyncError: null, quantity: 9, stockBuffer: 0, externalListingId: '1660' },
      ],
      atpPerChannel: [
        { channelListingId: 'a', channel: 'AMAZON', marketplace: 'DE', fulfillmentMethod: 'FBA', externalListingId: null, listingStatus: 'ACTIVE', stockBuffer: 0, followMasterQuantity: false, resolvedLocationCode: null, source: 'FBA', state: 'FBA_EXCLUDED', onHand: 12, available: 12, channelQuantity: 12, drift: null },
        { channelListingId: 'e', channel: 'EBAY', marketplace: 'DE', fulfillmentMethod: 'FBM', externalListingId: null, listingStatus: 'ACTIVE', stockBuffer: 0, followMasterQuantity: false, resolvedLocationCode: null, source: 'OWN', state: 'PINNED', onHand: 10, available: 5, channelQuantity: 5, drift: 0 },
        { channelListingId: 'n', channel: 'EBAY', marketplace: 'IT', fulfillmentMethod: 'FBM', externalListingId: null, listingStatus: 'ACTIVE', stockBuffer: 0, followMasterQuantity: true, resolvedLocationCode: null, source: 'OWN', state: 'FOLLOW', onHand: 10, available: 10, channelQuantity: 9, drift: 1 },
      ],
    })
    const rows = channelRows(b)
    expect(rows.map((r) => [r.channelLabel, r.shows, r.shouldShow, r.mode, r.stateWord])).toEqual([
      ['Amazon FBA', 12, null, 'Amazon counts', 'Read only'],
      ['eBay', 5, 5, 'Fixed 5', 'In step'],
      ['eBay', 9, 10, 'Follows own stock', 'Never synced'],
    ])
  })
})

describe('reserved', () => {
  it('only a manual hold of this business can be released; an order and another business say why not', () => {
    const base = { expiresAt: '2026-12-14T11:29:00Z', createdAt: '', location: { id: 'loc-main', code: 'IT-MAIN' }, source: null }
    const rows = reservationRows(bundle({ reservations: [
      { ...base, id: 'o', quantity: 1, orderId: '402-8812345', reason: 'OPEN_ORDER', usedBy: null },
      { ...base, id: 'm', quantity: 1, orderId: null, reason: 'MANUAL_HOLD', usedBy: null },
      { ...base, id: 'x', quantity: 2, orderId: null, reason: 'PENDING_ORDER', usedBy: { businessName: 'Riccione Moto srl', orderRef: 'R-1' } },
    ] }), NOW)
    expect(rows.map((r) => [r.id, r.canRelease, r.note, r.ends])).toEqual([
      ['o', false, 'Consumed when it ships', 'in 47 min'],
      ['m', true, null, 'in 47 min'],
      ['x', false, 'Held for another business', 'in 47 min'],
    ])
  })
  it('ends in words', () => {
    expect(endsWords('2026-12-16T10:42:00Z', NOW)).toBe('in 2 d')
    expect(endsWords('2026-12-14T07:42:00Z', NOW)).toBe('ended 3 h ago')
    expect(endsWords(null, NOW)).toBe('—')
    expect(endsWords('2027-12-14T07:42:00Z', NOW)).toBe('no end')
  })
})

describe('lots, cost, sizes, movements', () => {
  it('lots: recalled, expiring within 30 days, OK', () => {
    const lot = (id: string, expiresAt: string | null, recall = false) => ({ id, lotNumber: id, receivedAt: '2026-12-12T00:00:00Z', expiresAt, unitsReceived: 7, unitsRemaining: 7, supplierLotRef: null, recalls: recall ? [{ id: 'RC-007', reason: null, openedAt: null }] : [] })
    expect(lotRows(bundle({ lots: [lot('A', null), lot('B', '2026-12-30T00:00:00Z'), lot('C', null, true)] }), NOW).map((l) => [l.lot, l.stateWord])).toEqual([
      ['A', 'OK'], ['B', 'Expiring soon'], ['C', 'Recalled'],
    ])
    expect(serialSummary(bundle())).toBe('Serials: not tracked for this product.')
    expect(serialSummary(bundle({ serialCounts: { IN_STOCK: 4, SOLD: 1 } }))).toBe('Serials: 4 in stock · 1 sold.')
  })
  it('cost: own value and FBA value kept apart', () => {
    const c = costView(bundle({ costing: { method: 'WAC', weightedAvgCostCents: 9640, layers: [{ id: 'l', receivedAt: '2026-12-12T00:00:00Z', unitCostCents: 9700, unitsReceived: 10, unitsRemaining: 10, inboundShipmentId: null, notes: 'PO-2026-104 receipt', locationCode: 'IT-MAIN' }] } }))
    expect(c).toMatchObject({ wacCents: 9640, ownUnits: 13, ownValueCents: 125320, fbaUnits: 14, fbaValueCents: 134960 })
    expect(c.layers[0]).toMatchObject({ received: '12 Dec', unitsLeft: 10, from: 'PO-2026-104' })
  })
  it('cost 0 is not a cost: the cost price stands in, else not known', () => {
    const costing = { method: 'WAC', weightedAvgCostCents: 0, layers: [] }
    const at = (costPrice: number | null) => costView(bundle({ costing, product: { ...bundle().product, costPrice } }))
    expect(at(24.9)).toMatchObject({ wacCents: 2490 })
    expect(at(0)).toMatchObject({ wacCents: null, ownValueCents: null, fbaValueCents: null })
    expect(at(null)).toMatchObject({ wacCents: null })
  })
  it('sizes: per own warehouse, FBA locked apart', () => {
    const b = bundle({ product: { ...bundle().product, sku: 'GALE-JKT-BLK', isParent: true }, family: { totalStock: 0, totalReserved: 0, totalAvailable: 0, locations: [], children: [
      { id: 'c1', sku: 'GALE-JKT-BLK-S', name: 'S', thumbnailUrl: null, abcClass: null, lowStockThreshold: 5, totalStock: 7, totalReserved: 1, totalAvailable: 6, inTransit: 0, poolSource: null,
        stockLevels: [{ locationId: 'loc-main', locationCode: 'IT-MAIN', locationType: 'WAREHOUSE', quantity: 4, reserved: 1, available: 3 }, { locationId: 'loc-ric', locationCode: 'IT-RICCIONE', locationType: 'WAREHOUSE', quantity: 3, reserved: 0, available: 3 }, { locationId: 'loc-fba', locationCode: 'DE', locationType: 'AMAZON_FBA', quantity: 156, reserved: 0, available: 156 }] },
    ] } })
    const [r] = sizeRows(b)
    expect(r).toMatchObject({ label: 'Size S', byLocation: { 'IT-MAIN': { onHand: 4, reserved: 1 }, 'IT-RICCIONE': { onHand: 3, reserved: 0 } }, ownAvailable: 6, fba: 156 })
    expect(subtitleOf(b, null)).toBe('GALE-JKT-BLK · parent · 1 size · 2 warehouses')
  })
  it('movements: a reference and a person are named; a record id never shows', () => {
    expect(referenceWords({ referenceType: 'StockTransferLine', referenceId: 'isr2_st_tline_2', referenceLabel: 'TR-000129' })).toBe('TR-000129')
    expect(referenceWords({ referenceType: 'CycleCount', referenceId: 'k6', referenceLabel: 'auto-scheduled (A=4 B=5)' })).toBe('Auto count (ABC)')
    expect(referenceWords({ referenceType: 'CycleCount', referenceId: 'isr2_st_count_k3' })).toBe('Count')
    expect(referenceWords({ referenceType: 'StockReservation', referenceId: 'isr2_st_res_1', referenceLabel: null })).toBe('Hold')
    expect(referenceWords({ referenceType: 'Order', referenceId: '402-8812345-1102231' })).toBe('402-8812345-1102231')
    expect(referenceWords({ orderId: 'cmxnnv55200347w6dg3hvwp1v' })).toBe('Order')
    expect(referenceWords({})).toBe('—')
    expect(actorWords('smoke_f7254710-f152-4c11-833b-b62d440655bc')).toBe('A team member')
    expect(actorWords('user:cmxnnv55200347w6dg3hvwp1v')).toBe('A team member')
    expect([actorWords('bulk-transfer'), actorWords('a.rossi'), actorWords('Marco')]).toEqual(['System', 'a.rossi', 'Marco'])
  })
  it('movements: signed change, transfer path, reason pick, actor words', () => {
    const codes = new Map([['loc-main', 'IT-MAIN'], ['loc-ric', 'IT-RICCIONE']])
    const rows = movementRows([
      { id: '1', change: -2, balanceAfter: 10, reason: 'TRANSFER_OUT', createdAt: '2026-12-13T16:02:00Z', fromLocationId: 'loc-main', toLocationId: 'loc-ric', actor: 'Marco', referenceId: 'TR-0042' },
      { id: '2', change: -1, balanceAfter: 2, reason: 'INVENTORY_COUNT', notes: '[RECOUNT]', createdAt: '2026-12-02T11:40:00Z', locationId: 'loc-main', actor: 'products-grid-location-edit' },
    ], codes, 'UTC')
    expect(rows.map((r) => [r.when, r.where, r.changeWords, r.reason, r.by, r.reference])).toEqual([
      ['13 Dec 16:02', 'IT-MAIN → IT-RICCIONE', '−2', 'Transfer sent', 'Marco', 'TR-0042'],
      ['2 Dec 11:40', 'IT-MAIN', '−1', 'Recount', 'System', '—'],
    ])
    expect(reasonWords('WRITE_OFF', '[DETERIORATION] wet box')).toBe('Write-off · Deterioration')
    expect(actorWords('Sara')).toBe('Sara')
  })
})

describe('header and footer', () => {
  it('subtitle and tags', () => {
    expect(subtitleOf(bundle(), 'A-03-2')).toBe('GALE-JKT-BLK-L · ASIN B0CX4GALEL · bin A-03-2')
    expect(tagsOf(bundle())).toEqual(['FBM', 'FBA'])
  })
  it('writes are held with the reason: permission, parent, no own shelf (FBA only)', () => {
    expect(writesHeld(bundle(), 'Needs the Adjust stock permission.')).toEqual({ adjust: 'Needs the Adjust stock permission.', move: 'Needs the Adjust stock permission.', reserve: 'Needs the Adjust stock permission.' })
    expect(writesHeld(bundle({ product: { ...bundle().product, isParent: true } }), null).adjust).toMatch(/^Open a size/)
    expect(writesHeld(bundle({ stockLevels: [level(FBA, 40)] }), null).adjust).toMatch(/Amazon FBA and channel mirrors are read only/)
    expect(writesHeld(bundle(), null)).toEqual({ adjust: null, move: null, reserve: null })
  })
})

describe('the list the window walks', () => {
  it('one entry per SKU in the order shown; a parent row is a parent', () => {
    const list = productListOf('Overview', [
      { sku: 'A', productId: 'pa', parentId: null, title: 'A', kind: 'parent' },
      { sku: 'B', productId: 'pb', parentId: 'pa', title: 'B', kind: 'child' },
      { sku: 'B', productId: 'pb', parentId: 'pa', title: 'B', kind: 'child' },
    ])
    expect(list.rows.map((r) => [r.sku, r.isParent])).toEqual([['A', true], ['B', false]])
    expect(listRow(list, 'B')?.productId).toBe('pb')
    expect(listRow(list, 'Z')).toBeNull()
  })
})

describe('window title', () => {
  it('names the variant from the PIM attributes, else the SKU tail of a child', () => {
    expect(variantWords('Black · L', 'GALE-JKT-BLK-L', 'p1')).toBe('Black · L')
    expect(variantWords(null, 'GALE-JKT-BLK-L', 'p1')).toBe('L')
    expect(variantWords(undefined, 'MOSS-KEY-OLV', null)).toBeNull()
    expect(titleOf('GALE Touring Jacket', 'Black · L')).toBe('GALE Touring Jacket · Black · L')
    expect(titleOf('GALE Touring Jacket', null)).toBe('GALE Touring Jacket')
  })
  it('the sub-line carries the ASIN when the product has one', () => {
    const b = bundle()
    expect(subtitleOf({ ...b, product: { ...b.product, amazonAsin: 'B0CX4GALEL' } }, 'A-03-2')).toBe('GALE-JKT-BLK-L · ASIN B0CX4GALEL · bin A-03-2')
  })
})

// ── X06: the supply add-on ──

/** Board X06: low here and at Amazon, PO-2026-118 lands 22 Dec (Inbound), 10 on the way to Amazon DE. */
const X06 = supplySample({
  sku: 'GALE-JKT-BLK-L',
  own: { level: 'LOW', units: 10, coverDays: 19, speed: 0.53, leadTimeDays: 21 },
  fba: { level: 'LOW', units: 14, coverDays: 12, speed: 1.1, leadTimeDays: 16 },
  pipeline: {
    po: { onOrderUnits: 10, first: { poId: 'po-118', poNumber: 'PO-2026-118', status: 'SENT', eta: '2026-12-22T00:00:00Z', etaSource: 'SUPPLIER_CONFIRMED', draft: false } },
    inbound: { units: 10, first: { shipmentId: 'ib-118', reference: 'PO-2026-118', eta: '2026-12-22T00:00:00Z', late: false, lateDays: 0 } },
    fba: { inTransit: 10 },
  },
})

describe('X06 supply hero', () => {
  it('reads its words and button from the status: the arrival → Inbound, not Replenishment', () => {
    const h = supplyHero(X06)
    expect(h.title).toBe('Low here and at Amazon · arrivals cover it')
    expect(h.desc).toBe('19 days of own stock (lead 21 d). Amazon 12 days (lead 16 d). Wait: PO-2026-118 lands 22 Dec. Nothing to decide today.')
    expect(h.tone).toBe('warning')
    expect(h.supplyAction).toEqual({ href: '/fulfillment/inbound?shipment=ib-118', label: 'Open in Inbound' })
  })
  it("replaces S03's own Reorder soon, so hero and M card never disagree", () => {
    const b = bundle({ salesVelocity: { last30Units: 16, avgDailyUnits: 0.53, daysOfStock: 19, totalAvailable: 10, dailyHistory: [] } })
    expect(heroOf(b, NOW).id).toBe('reorder')
    expect(windowHero(b, NOW, X06)).toMatchObject({ id: 'supply', actionLabel: 'Open in Inbound' })
    // No status (not read, not judged, failed): the hero as S03 drew it.
    expect(windowHero(b, NOW, null)).toMatchObject({ id: 'reorder', supplyAction: null })
    // OK: no reorder against it.
    const ok = supplySample({ sku: 'GALE-JKT-BLK-L', own: { level: 'OK', units: 40, coverDays: 40 } })
    expect(windowHero(b, NOW, ok)).toMatchObject({ id: 'supply', title: 'Nothing to do', supplyAction: null })
  })
  it('a parent: its sizes by their supply status, not by the shelf; a status that is not read is said', () => {
    const size = (tail: string, own: number) => ({
      id: tail, sku: `VEST-${tail}`, name: tail, thumbnailUrl: null, abcClass: null, lowStockThreshold: 5, totalStock: own, totalReserved: 0, totalAvailable: own, inTransit: 0, poolSource: null,
      stockLevels: [{ locationId: 'loc-main', locationCode: 'IT-MAIN', locationType: 'WAREHOUSE', quantity: own, reserved: 0, available: own }],
    })
    const b = bundle({ product: { ...bundle().product, sku: 'VEST', isParent: true }, lots: [], channelListings: [],
      family: { totalStock: 0, totalReserved: 0, totalAvailable: 0, locations: [], children: [size('S', 40), size('M', 1), size('L', 9)] } })
    const at = (level: 'OUT' | 'CRITICAL' | 'LOW' | 'OK'): StockSupplyView => ({ kind: 'status', status: supplySample({ sku: 'x', own: { level, units: 9, coverDays: 9 } }) })
    const hero = (views: Record<string, StockSupplyView>) => windowHero(b, NOW, null, sizeSupplies(b, sizeSupplyRows(b), (r) => views[r.productId]!))
    const notRead: StockSupplyView = { kind: 'neutral', ...NEUTRAL.notRead }
    // S has 40 on the shelf and is out (at Amazon); M has 1 and is fine.
    expect(hero({ S: at('OUT'), M: at('OK'), L: at('CRITICAL') })).toMatchObject({
      id: 'sizes', tone: 'danger', supplyAction: null, title: '1 size out · 1 critical', desc: 'Supply status: S out; L critical. Open a size for its next step.',
    })
    expect(hero({ S: at('LOW'), M: at('LOW'), L: at('OK') })).toMatchObject({ tone: 'warning', title: '2 sizes low' })
    expect(hero({ S: at('OK'), M: at('OK'), L: { kind: 'neutral', ...NEUTRAL.notJudged } })).toMatchObject({ id: 'none', title: 'Nothing to do' })
    expect(hero({ S: notRead, M: notRead, L: notRead })).toMatchObject({ id: 'sizes', title: 'The supply status of the sizes was not read' })
    expect(hero({ S: { kind: 'loading' }, M: at('OK'), L: at('OK') }).title).toBe('Reading the supply status of the sizes…')
  })
  it('a recall and a failed push stay first; all at Amazon stays when the status is OK', () => {
    const recalled = bundle({ lots: [{ id: 'l', lotNumber: 'L-1', receivedAt: null, expiresAt: null, unitsReceived: 5, unitsRemaining: 2, supplierLotRef: null, recalls: [{ id: 'RC-1', reason: null, openedAt: null }] }] })
    expect(windowHero(recalled, NOW, X06).id).toBe('recall')
    const fbaOnly = bundle({ stockLevels: [level(FBA, 40)] })
    const ok = supplySample({ sku: 'GALE-JKT-BLK-L', own: { level: 'OK', units: 0, coverDays: 30 } })
    expect(windowHero(fbaOnly, NOW, ok).id).toBe('fbaOnly')
    expect(windowHero(fbaOnly, NOW, X06).id).toBe('supply')
  })
  it('two places, two levels: each keeps its own word, the judged market and the other markets are named (audit 4, 5)', () => {
    const both = supplySample({ sku: 'AIREON-PNT-GRY-34', own: { level: 'LOW', units: 1, coverDays: 16, leadTimeDays: 21 }, fba: { level: 'OUT', units: 0, coverDays: 0, leadTimeDays: 16 } })
    expect(supplyHero(both).title).toMatch(/^Out at Amazon · Low here/)
    const judged = { ...both, where: { ...both.where, fba: { ...both.where.fba!, pool: { code: 'AMAZON-IT-FBA', market: 'IT' }, otherPools: [{ code: 'AMAZON-DE-FBA', market: 'DE', units: 100 }] } } }
    expect(supplyHero(judged).title).toMatch(/^Out at Amazon IT · Low here/)
    expect(supplyHero(judged).desc).toContain('16 days of own stock (lead 21 d). Amazon IT nothing to sell (lead 16 d; +100 at Amazon DE).')
  })
  it('out here is red; a step on the Stock page itself has no button', () => {
    const out = supplySample({ sku: 'S', own: { level: 'OUT', units: 0, coverDays: 0 }, reorderQuantity: 48 })
    expect(supplyHero(out)).toMatchObject({ tone: 'danger', title: 'Out here', supplyAction: { label: 'Open in Replenishment' } })
    expect(supplyHero(out).desc).toBe('No own stock to sell (lead 14 d). Draft PO · 48.')
    const unread = { ...out, where: { ...out.where, fbaNotRead: 'Amazon number not read: two seller SKUs' } }
    expect(supplyHero(unread).desc).toBe('No own stock to sell (lead 14 d). Amazon number not read: two seller SKUs. Draft PO · 48.')
    const slow = supplySample({ sku: 'S', own: { level: 'OVER', units: 57, coverDays: 190 } })
    expect(supplyHero(slow)).toMatchObject({ tone: 'info', title: 'Too much here', supplyAction: null })
  })
})

describe('X06 M card lanes', () => {
  it('names the own lane from the window\'s locations; never names the Amazon market (the status judges one market and does not say which)', () => {
    const view = locationRows(bundle())
    expect(supplyLanes(view, X06)).toEqual({
      OWN: { name: 'Own · IT-MAIN + IT-RICCIONE', sub: '0.5 a day · lead 21 d' },
      FBA: { sub: '1.1 a day · lead 16 d' },
    })
    const judged = { ...X06, where: { ...X06.where, fba: { ...X06.where.fba!, pool: { code: 'AMAZON-IT-FBA', market: 'IT' } } } }
    expect(supplyLanes(view, judged).FBA).toEqual({ name: 'Amazon · IT', sub: '1.1 a day · lead 16 d' })
    expect(supplyHero(judged).desc).toContain('Amazon IT 12 days (lead 16 d).')
    const multi = { ...X06, where: { ...X06.where, fba: { ...X06.where.fba!, pool: { code: 'AMAZON-EU-FBA', market: null } } } }
    expect(supplyLanes(view, multi).FBA?.name).toBe('Amazon · AMAZON-EU-FBA')
    expect(fbaMissing(view.apart)).toBe('not-read')
    expect(fbaMissing([])).toBe('not-sold')
  })
})
