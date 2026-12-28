/**
 * Outbound › Ship queue — the page's pure logic (plan U2): the API query, the tabs and urgency buckets, the verbs each
 * tab offers, snooze times, the toasts' words and the CSV rows.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SHIP_QUEUE_PARAMS, parseShipQueueParams } from '../_lib/outboundParams'
import {
  SHIP_QUEUE_CSV_COLUMNS, TAB_DEFS, URGENCY_DEFS, carrierBanner, countryOf, createResultWords, shipByWords, shipToCountryOfRow, shipQueueApiQuery, skipWords,
  partShipConfirm, partShipResultWords, snoozeUntil, stockWords, tabActions, tabCount, toggleUrgency, urgencyCount, urgencyOfRow, verbResultWords,
  BULK_RATES_MAX, KNOWN_MARKETS, chunk, createWords, failedRates, heldRateIds, holdsLinkShown,
  cardCountWords, orderCountWords, marketOptions, mergeRates, sameHeldRows, needsCarrier, PHONE_HIDDEN, phoneHideLeftover, queuePersistKeys, queueLines, rateCellOf, rateNames,
  type BulkRate, type QueueAnswer, type QueueOrder,
} from './queueModel'

const order = (over: Partial<QueueOrder> = {}): QueueOrder => ({
  id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1', status: 'PENDING', customerName: 'Ada, "AL" Lovelace',
  customerEmail: 'ada@example.com', shippingAddress: { CountryCode: 'it' }, purchaseDate: null, shipByDate: '2026-12-10T12:00:00.000Z',
  isPrime: true, totalPrice: 59.9, currencyCode: 'EUR', createdAt: '2026-12-09T08:00:00.000Z', itemCount: 2, totalQuantity: 3,
  items: [{ id: 'i1', sku: 'GALE-M', quantity: 2, productId: 'p1', price: 20 }, { id: 'i2', sku: 'GALE-L', quantity: 1, productId: 'p2', price: 19.9 }],
  urgency: 'THIS_WEEK', stockState: 'READY', shortUnits: 0, shortLines: [], snoozedUntil: null, snoozedBy: null, ...over,
})

const answer = (over: Partial<QueueAnswer['counts']> = {}): QueueAnswer => ({
  tab: 'ready', items: [], total: 0, page: 1, pageSize: 50, totalPages: 1,
  counts: { overdue: 2, today: 0, tomorrow: 1, thisWeek: 4, later: 0, unknown: 3, byChannel: { AMAZON: 9 }, tabs: { ready: 9, waiting: 2, held: 0, snoozed: 1, unpaid: 0 }, ...over },
})

describe('the API query', () => {
  it('always names the tab, sort and paging; urgency in the API spelling; q as search', () => {
    expect(shipQueueApiQuery(DEFAULT_SHIP_QUEUE_PARAMS)).toBe('tab=ready&sort=ship-by-asc&page=1&pageSize=50')
    const state = parseShipQueueParams('?tab=held&urgency=this-week,overdue&channel=EBAY&q=ada&sort=age-desc&page=2&pageSize=200')
    expect(shipQueueApiQuery(state)).toBe('tab=held&urgency=OVERDUE%2CTHIS_WEEK&channel=EBAY&search=ada&sort=age-desc&page=2&pageSize=200')
  })
})

describe('tabs and urgency', () => {
  it('five tabs in order, keys 1–5, counted by the server; unknown stays null (not 0)', () => {
    expect(TAB_DEFS.map((t) => [t.id, t.key])).toEqual([['ready', '1'], ['waiting', '2'], ['held', '3'], ['snoozed', '4'], ['unpaid', '5']])
    expect(TAB_DEFS.map((t) => tabCount(answer(), t.id))).toEqual([9, 2, 0, 1, 0])
    expect(tabCount(null, 'ready')).toBeNull()
  })

  it('six buckets with their counts; a row\'s API urgency maps back', () => {
    expect(URGENCY_DEFS.map((d) => urgencyCount(answer(), d.id))).toEqual([2, 0, 1, 4, 0, 3])
    expect(urgencyCount(null, 'overdue')).toBeNull()
    expect(urgencyOfRow('OVERDUE')).toMatchObject({ id: 'overdue', tone: 'danger' })
    expect(urgencyOfRow('THIS_WEEK').label).toBe('This week')
    expect(urgencyOfRow('???').id).toBe('unknown')
  })

  it('a tile press toggles its bucket, keeps the order, and goes back to page 1', () => {
    const start = { ...DEFAULT_SHIP_QUEUE_PARAMS, urgency: ['later' as const], page: 3 }
    expect(toggleUrgency(start, 'overdue')).toMatchObject({ urgency: ['overdue', 'later'], page: 1 })
    expect(toggleUrgency(start, 'later')).toMatchObject({ urgency: [], page: 1 })
  })
})

describe('verbs per tab', () => {
  it('🔴 queue orders create, hold or snooze; On hold releases; Snoozed creates, holds or wakes', () => {
    expect(tabActions('ready')).toEqual({ create: true, hold: true, release: false, snooze: true, wake: false, partShip: false })
    expect(tabActions('unpaid')).toEqual(tabActions('ready'))
    expect(tabActions('waiting')).toEqual({ create: true, hold: true, release: false, snooze: true, wake: false, partShip: true })
    expect(tabActions('held')).toEqual({ create: false, hold: false, release: true, snooze: false, wake: false, partShip: false })
    expect(tabActions('snoozed')).toEqual({ create: true, hold: true, release: false, snooze: false, wake: true, partShip: false })
  })

  it('"Ship what we have" confirm leads with the totals, then names each short line: need, have, what ships now and what stays; Etsy is told it hears the tracking once', () => {
    const short = order({
      stockState: 'SHORT', shortUnits: 3, totalQuantity: 5,
      shortLines: [
        { sku: 'GALE-M', productId: 'p1', need: 2, have: 1, reason: 'SHORT' },
        { sku: 'NOLINK', productId: null, need: 2, have: 0, reason: 'UNLINKED' },
      ],
    })
    const c = partShipConfirm([short, order({ id: 'o2', channelOrderId: 'R-9', channel: 'ETSY', stockState: 'SHORT', totalQuantity: 1, shortLines: [{ sku: 'X', productId: 'p9', need: 1, have: 0, reason: 'SHORT' }] })])
    expect(c.title).toBe('Ship what we have for 2 orders?')
    expect(c.consequences).toEqual([
      'Ships now: 2 items · Stays on the order: 4 items',
      '402-1 · GALE-M: need 2, have 1 — 1 ship now, 1 stay on the order',
      '402-1 · NOLINK: no product linked — all 2 stay on the order',
      'R-9 · X: need 1, have 0 — 0 ship now, 1 stay on the order',
    ])
    expect(c.sideEffects.join(' ')).toContain('Waiting for stock')
    expect(c.sideEffects).toContain('Etsy hears the tracking once, with the last parcel.')
    expect(partShipConfirm([short]).title).toBe('Ship what we have for 402-1?')
    // One unit each way reads in the singular; an order not short adds nothing.
    const one = order({ stockState: 'SHORT', totalQuantity: 2, shortLines: [{ sku: 'GALE-M', productId: 'p1', need: 2, have: 1, reason: 'SHORT' }] })
    expect(partShipConfirm([one, order({ id: 'o3' })]).consequences[0]).toBe('Ships now: 1 item · Stays on the order: 1 item')
    expect(partShipResultWords(2, 2, null).tone).toBe('success')
    expect(partShipResultWords(1, 2, 'Nothing in stock.')).toEqual({ tone: 'warning', words: '1 of 2 part shipments created. Nothing in stock.' })
    expect(partShipResultWords(0, 1, 'Nothing in stock.')).toEqual({ tone: 'danger', words: 'Nothing in stock.' })
  })

  it('snooze ends 1 h, 4 h, 3 days on, or tomorrow at 9:00 in the viewer\'s clock', () => {
    const now = new Date(2026, 11, 9, 16, 30)
    expect(snoozeUntil('1h', now).getTime() - now.getTime()).toBe(3_600_000)
    expect(snoozeUntil('4h', now).getTime() - now.getTime()).toBe(4 * 3_600_000)
    expect(snoozeUntil('3d', now).getTime() - now.getTime()).toBe(3 * 86_400_000)
    const tomorrow = snoozeUntil('tomorrow', now)
    expect([tomorrow.getDate(), tomorrow.getHours(), tomorrow.getMinutes()]).toEqual([10, 9, 0])
  })
})

describe('words', () => {
  it('ship by: late, soon, far', () => {
    const now = Date.parse('2026-12-09T12:00:00.000Z')
    expect(shipByWords(null, now)).toBe('No date')
    expect(shipByWords('2026-12-09T12:20:00.000Z', now)).toBe('now')
    expect(shipByWords('2026-12-09T07:00:00.000Z', now)).toBe('Late 5 h')
    expect(shipByWords('2026-12-06T12:00:00.000Z', now)).toBe('Late 3 d')
    expect(shipByWords('2026-12-09T18:00:00.000Z', now)).toBe('in 6 h')
    expect(shipByWords('2026-12-12T12:00:00.000Z', now)).toBe('in 3 d')
  })

  it('stock: Ready, Short n with the lines, Not linked', () => {
    expect(stockWords(order())).toMatchObject({ tone: 'success', label: 'Ready' })
    const short = stockWords(order({ stockState: 'SHORT', shortUnits: 2, shortLines: [{ sku: 'GALE-M', productId: 'p1', need: 2, have: 0, reason: 'SHORT' }] }))
    expect(short).toEqual({ tone: 'warning', label: 'Short 2', detail: 'GALE-M: need 2, have 0' })
    const unlinked = stockWords(order({ stockState: 'SHORT', shortUnits: 0, shortLines: [{ sku: 'X', productId: null, need: 0, have: 0, reason: 'UNLINKED' }] }))
    expect(unlinked).toMatchObject({ label: 'Not linked', detail: 'X: no product linked' })
  })

  it('ship-to country across channel spellings', () => {
    expect(countryOf({ CountryCode: 'it' })).toBe('IT')
    expect(countryOf({ countryCode: 'DE' })).toBe('DE')
    expect(countryOf({ country: 'fr' })).toBe('FR')
    expect(countryOf(null)).toBe('')
  })

  it('the Ship to column takes the API\'s effective ship-to country (an edited address wins), else the channel\'s', () => {
    expect(shipToCountryOfRow({ shipToCountry: 'FR', shippingAddress: { CountryCode: 'IT' } })).toBe('FR')
    expect(shipToCountryOfRow({ shipToCountry: null, shippingAddress: { CountryCode: 'it' } })).toBe('IT')
    const csv = SHIP_QUEUE_CSV_COLUMNS.find((c) => c.header === 'Country')!
    expect(csv.value(order({ shipToCountry: 'FR' }))).toBe('FR')
  })

  it('create toasts from the server counts', () => {
    expect(createResultWords(1, 1, 0)).toEqual({ tone: 'success', words: 'Shipment created. It moves to Shipments.' })
    expect(createResultWords(3, 3, 0).words).toBe('3 shipments created. They move to Shipments.')
    expect(createResultWords(2, 3, 1)).toEqual({ tone: 'warning', words: '2 of 3 shipments created; 1 order could not be.' })
    expect(createResultWords(0, 2, 2)).toEqual({ tone: 'danger', words: 'No shipment created; 2 orders could not be.' })
  })

  it('verb toasts name what changed and what was left', () => {
    expect(verbResultWords('release', 2, 0)).toEqual({ tone: 'success', words: '2 orders released; they go back to Shipments.' })
    // An order that was held before it had a shipment does not go to Shipments.
    expect(verbResultWords('release', 1, 0, undefined, 1).words).toBe('1 order released; it goes back to the queue.')
    expect(verbResultWords('release', 5, 0, undefined, 2).words).toBe('5 orders released; they go back: 3 to Shipments, 2 to the queue.')
    expect(verbResultWords('wake', 1, 1)).toEqual({ tone: 'warning', words: '1 order woken. 1 order left as it was.' })
    expect(verbResultWords('snooze', 0, 2).tone).toBe('warning')
    expect(skipWords({ orderId: 'o1', reason: 'NO_SHIPMENT', detail: 'create one first' }, '402-1')).toBe('402-1 has no shipment — create one first')
  })
})

describe('Export CSV', () => {
  it('one row per order, the cells the grid shows', () => {
    const row = SHIP_QUEUE_CSV_COLUMNS.map((c) => c.value(order({ snoozedUntil: '2026-12-10T09:00:00.000Z', hold: { shipmentId: 's1', heldAt: null, reason: 'Check address' } })))
    expect(Object.fromEntries(SHIP_QUEUE_CSV_COLUMNS.map((c, i) => [c.header, row[i]]))).toEqual({
      'Order id': 'o1', Channel: 'AMAZON', Market: 'IT', 'Channel order id': '402-1', Buyer: 'Ada, "AL" Lovelace', Country: 'IT',
      Lines: 2, Units: 3, 'First SKU': 'GALE-M', Stock: 'Ready', Value: '59.90', Currency: 'EUR', 'Ship by': '2026-12-10T12:00:00.000Z',
      Urgency: 'This week', Prime: 'yes', 'Snoozed until': '2026-12-10T09:00:00.000Z', 'Hold reason': 'Check address',
    })
    const reason = SHIP_QUEUE_CSV_COLUMNS.find((c) => c.header === 'Hold reason')!
    expect([reason.value(order({ hold: null, wait: { kind: 'UNTIL_RELEASED', reason: 'Wait for stock' } })), reason.value(order({ wait: { kind: 'SIZE_CHECK', reason: 'We asked the buyer' } }))]).toEqual(['Wait for stock', ''])
    expect(SHIP_QUEUE_CSV_COLUMNS.find((c) => c.header === 'Stock')!.value(order({ stockState: 'SHORT', shortUnits: 4 }))).toBe('Short 4')
  })
})

describe('carrierBanner', () => {
  it('shows no banner while a carrier is active, whatever Amazon says', () => {
    expect(carrierBanner(true, true)).toBe('none')
    expect(carrierBanner(true, false)).toBe('none')
    expect(carrierBanner(true, null)).toBe('none')
  })
  it('says nothing when the carrier read failed or has not answered', () => {
    expect(carrierBanner(null, true)).toBe('none')
    expect(carrierBanner(null, false)).toBe('none')
    expect(carrierBanner(null, null)).toBe('none')
  })
  it('no carrier and the Amazon read failed or was refused: the plain onboarding banner', () => {
    expect(carrierBanner(false, null)).toBe('no-carrier')
  })
  it('no carrier: Amazon Buy Shipping still works when Amazon is connected, else the onboarding banner', () => {
    expect(carrierBanner(false, true)).toBe('no-sendcloud-amazon-ok')
    expect(carrierBanner(false, false)).toBe('no-carrier')
  })
})

describe('the market filter', () => {
  it('goes to the API as marketplace=', () => {
    expect(shipQueueApiQuery(parseShipQueueParams('?market=it,de'))).toBe('tab=ready&marketplace=DE%2CIT&sort=ship-by-asc&page=1&pageSize=50')
  })

  it('offers IT DE FR ES UK NL, then the two-letter markets seen in rows and the picked ones', () => {
    expect(marketOptions([], [])).toEqual([...KNOWN_MARKETS])
    expect(marketOptions([{ marketplace: 'pl' }, { marketplace: 'EBAY-GLOBAL' }, { marketplace: null }, { marketplace: 'IT' }], ['SE'])).toEqual(['IT', 'DE', 'FR', 'ES', 'UK', 'NL', 'PL', 'SE'])
  })
})

describe('the row cells', () => {
  it('Items: each line with its title, variant, qty and photo (unlinked → nulls)', () => {
    const row = order({ items: [
      { id: 'i1', sku: 'GALE-M', quantity: 2, productId: 'p1', price: 20, title: 'GALE jacket', variant: 'Black / M', thumbnailUrl: 'https://img/g.jpg' },
      { id: 'i2', sku: 'X', quantity: 1, productId: null, price: 1 },
    ] })
    expect(queueLines(row)).toEqual([
      { sku: 'GALE-M', title: 'GALE jacket', variant: 'Black / M', qty: 2, image: 'https://img/g.jpg' },
      { sku: 'X', title: null, variant: null, qty: 1, image: null },
    ])
  })

  it('Create: plain when stock covers it; "Create anyway…" on a short order, named with what is short', () => {
    expect(createWords(order())).toEqual({ word: 'Create shipment', label: 'Create shipment' })
    const short = order({ stockState: 'SHORT', shortUnits: 3, shortLines: [{ sku: 'A', productId: 'p', need: 4, have: 1, reason: 'SHORT' }] })
    expect(createWords(short)).toEqual({ word: 'Create anyway…', label: 'Create a shipment for the whole order although 3 units are short; asks first' })
    const one = order({ stockState: 'SHORT', shortUnits: 0, shortLines: [{ sku: 'A', productId: 'p', need: 2, have: 1, reason: 'SHORT' }] })
    expect(createWords(one).label).toBe('Create a shipment for the whole order although 1 unit is short; asks first')
    const unlinked = order({ stockState: 'SHORT', shortUnits: 0, shortLines: [{ sku: 'A', productId: null, need: 1, have: 0, reason: 'UNLINKED' }] })
    expect(createWords(unlinked).label).toBe('Create a shipment for the whole order although a line has no product linked; asks first')
  })

  it('Holds link: Waiting for stock only, and only when a line is short (not merely unlinked)', () => {
    const short = order({ stockState: 'SHORT', shortLines: [{ sku: 'A', productId: 'p', need: 2, have: 0, reason: 'SHORT' }] })
    const unlinked = order({ stockState: 'SHORT', shortLines: [{ sku: 'A', productId: null, need: 1, have: 0, reason: 'UNLINKED' }] })
    expect(holdsLinkShown(short, 'waiting')).toBe(true)
    expect(holdsLinkShown(short, 'ready')).toBe(false)
    expect(holdsLinkShown(unlinked, 'waiting')).toBe(false)
  })
})

describe('On hold rates (bulk-rates)', () => {
  const held = (id: string, channel = 'AMAZON', shipmentId = `s-${id}`) => order({ id, channel, hold: { shipmentId, heldAt: null, reason: 'Address check' } })

  it('chunk: at most 50 ids a call, no empty call', () => {
    const ids = Array.from({ length: 101 }, (_, i) => `s${i}`)
    expect(BULK_RATES_MAX).toBe(50)
    expect(chunk(ids).map((c) => c.length)).toEqual([50, 50, 1])
    expect(chunk([])).toEqual([])
    expect(chunk(['a', 'b', 'c'], 2)).toEqual([['a', 'b'], ['c']])
  })

  it('heldRateIds: each held shipment once; not the rows no carrier can buy (Sendcloud off, not Amazon)', () => {
    const rows = [held('a'), held('b', 'EBAY'), held('c', 'AMAZON', 's-a'), order({ id: 'd' })]
    expect(heldRateIds(rows, true)).toEqual(['s-a', 's-b'])
    expect(heldRateIds(rows, null)).toEqual(['s-a', 's-b'])
    expect(heldRateIds(rows, false)).toEqual(['s-a'])
    expect(needsCarrier({ channel: 'SHOPIFY' }, false)).toBe(true)
    expect(needsCarrier({ channel: 'AMAZON' }, false)).toBe(false)
    expect(needsCarrier({ channel: 'SHOPIFY' }, null)).toBe(false)
  })

  it('rateNames: the carrier leads the service unless the service already names it; the source names the buyer', () => {
    expect(rateNames({ source: 'AMAZON_BUY_SHIPPING', carrier: 'Poste Italiane', serviceName: 'Crono' })).toEqual({ service: 'Poste Italiane Crono', carrier: 'Amazon Buy Shipping' })
    expect(rateNames({ source: 'SENDCLOUD', carrier: 'BRT', serviceName: 'BRT Express' })).toEqual({ service: 'BRT Express', carrier: 'Sendcloud' })
    expect(rateNames({ source: 'OTHER', carrier: 'GLS', serviceName: 'Euro Business' })).toEqual({ service: 'GLS Euro Business', carrier: 'GLS' })
  })

  it('rateCellOf: no shipment → create first; Sendcloud off → needs a carrier; no answer → reading; error → no rate; else the chip', () => {
    const rates = new Map<string, BulkRate>([
      ['s-a', { id: 's-a', priceEur: 5.92, carrier: 'Poste Italiane', serviceName: 'Crono', serviceCode: 'x', source: 'AMAZON_BUY_SHIPPING', matched: 'CHEAPEST' }],
      ['s-e', { id: 's-e', error: 'No carrier offers a rate for this parcel.' }],
    ])
    expect(rateCellOf(order(), true, rates)).toEqual({ kind: 'ask', held: null })
    expect(rateCellOf(held('b', 'EBAY'), false, rates)).toEqual({ kind: 'needs-carrier' })
    expect(rateCellOf(held('z'), true, rates)).toEqual({ kind: 'reading' })
    expect(rateCellOf(held('z'), true, null)).toEqual({ kind: 'reading' })
    expect(rateCellOf(held('e'), true, rates)).toEqual({ kind: 'no-rate', why: 'No carrier offers a rate for this parcel.' })
    expect(rateCellOf(held('a'), false, rates)).toEqual({ kind: 'rate', amount: { value: 5.92, currency: 'EUR' }, service: 'Poste Italiane Crono', carrier: 'Amazon Buy Shipping', warehouse: null })
    const withCode = order({ id: 'a', hold: { shipmentId: 's-a', heldAt: null, reason: null, warehouseCode: ' IT-MAIN ' } })
    expect(rateCellOf(withCode, true, rates)).toMatchObject({ kind: 'rate', warehouse: 'IT-MAIN' })
  })

  it('failedRates: a failed call answers every id it asked for with its reason', () => {
    expect(failedRates(['a', 'b'], 'Nexus answered 500.')).toEqual([{ id: 'a', error: 'Nexus answered 500.' }, { id: 'b', error: 'Nexus answered 500.' }])
  })
})

describe('mergeRates: a bulk-rates answer into the page', () => {
  const a: BulkRate = { id: 's1', error: 'x' }
  const b: BulkRate = { id: 's2', priceEur: 5, carrier: 'BRT', serviceName: 'Express', serviceCode: 'e', source: 'SENDCLOUD' }
  it('the first answer of a page starts a map; the next one adds to it', () => {
    const one = mergeRates(null, 10, 10, [a])
    expect([...one!.map.keys()]).toEqual(['s1'])
    expect([...mergeRates(one, 10, 10, [b])!.map.keys()]).toEqual(['s1', 's2'])
  })
  it('a late answer for an older page is dropped', () => {
    const now = mergeRates(null, 20, 20, [b])
    expect(mergeRates(now, 10, 20, [a])).toBe(now)
    expect(mergeRates(null, 10, null, [a])).toBeNull()
  })
  it('an answer for a new page drops the old map', () => {
    const old = mergeRates(null, 10, 10, [a])
    expect([...mergeRates(old, 20, 20, [b])!.map.keys()]).toEqual(['s2'])
  })
})

describe('sameHeldRows: an order event re-reads the rates only when a held row changed', () => {
  const heldRow = (over: Partial<QueueOrder> = {}) => order({ hold: { shipmentId: 's1', heldAt: null, reason: null }, ...over })
  const read = (tab: QueueAnswer['tab'], items: QueueOrder[]): QueueAnswer => ({ ...answer(), tab, items })
  it('the same rows: the rates stand', () => {
    expect(sameHeldRows(read('held', [heldRow()]), read('held', [heldRow()]))).toBe(true)
  })
  it('a new, changed or gone row: they are read again', () => {
    const before = read('held', [heldRow()])
    expect(sameHeldRows(before, read('held', [heldRow(), heldRow({ id: 'o2' })]))).toBe(false)
    expect(sameHeldRows(before, read('held', [heldRow({ totalQuantity: 4 })]))).toBe(false)
    expect(sameHeldRows(before, read('held', []))).toBe(false)
  })
  it('the other tabs have no rates to keep', () => {
    expect(sameHeldRows(read('ready', []), read('ready', []))).toBe(false)
  })
})

describe('phone', () => {
  it('the grid remembers column visibility, but not on Waiting for stock', () => {
    expect(queuePersistKeys()).toContain('columnVisibility')
    expect(queuePersistKeys('waiting')).toEqual(['columnSizing', 'columnOrder', 'columnPinning'])
  })
  it('a grid that opens with every older-phone column hidden shows them again; a hand-hidden column stays hidden', () => {
    expect(phoneHideLeftover([...PHONE_HIDDEN])).toBe(true)
    expect(phoneHideLeftover([...PHONE_HIDDEN, 'shipBy'])).toBe(true)
    expect(phoneHideLeftover(['customer', 'value'])).toBe(false)
  })
  it('the card list counts the orders and says the sort (board O02ShipQueuePhone)', () => {
    expect(cardCountWords(12, false, 'Ship by, soonest first')).toBe('12 orders · Ship by, soonest first')
    expect(cardCountWords(1, true, 'Value, highest first')).toBe('1 order matches · Value, highest first')
    expect(orderCountWords(1, false)).toBe('1 order')
    expect(orderCountWords(3, true)).toBe('3 orders match')
  })
})
