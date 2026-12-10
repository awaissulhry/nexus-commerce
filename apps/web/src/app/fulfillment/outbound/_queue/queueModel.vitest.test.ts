/**
 * Outbound › Ship queue — the page's pure logic (plan U2): the API query, the tabs and urgency buckets, the verbs each
 * tab offers, snooze times, the toasts' words and the CSV rows.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SHIP_QUEUE_PARAMS, parseShipQueueParams } from '../_lib/outboundParams'
import {
  SHIP_QUEUE_CSV_COLUMNS, TAB_DEFS, URGENCY_DEFS, carrierBanner, countryOf, createResultWords, shipByWords, shipToCountryOfRow, shipQueueApiQuery, skipWords,
  partShipConfirm, partShipResultWords, snoozeUntil, stockWords, tabActions, tabCount, toggleUrgency, urgencyCount, urgencyOfRow, verbResultWords,
  type QueueAnswer, type QueueOrder,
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
  counts: { overdue: 2, today: 0, tomorrow: 1, thisWeek: 4, later: 0, unknown: 3, byChannel: { AMAZON: 9 }, tabs: { ready: 9, waiting: 2, held: 0, snoozed: 1 }, ...over },
})

describe('the API query', () => {
  it('always names the tab, sort and paging; urgency in the API spelling; q as search', () => {
    expect(shipQueueApiQuery(DEFAULT_SHIP_QUEUE_PARAMS)).toBe('tab=ready&sort=ship-by-asc&page=1&pageSize=50')
    const state = parseShipQueueParams('?tab=held&urgency=this-week,overdue&channel=EBAY&q=ada&sort=age-desc&page=2&pageSize=200')
    expect(shipQueueApiQuery(state)).toBe('tab=held&urgency=OVERDUE%2CTHIS_WEEK&channel=EBAY&search=ada&sort=age-desc&page=2&pageSize=200')
  })
})

describe('tabs and urgency', () => {
  it('four tabs in order, keys 1–4, counted by the server; unknown stays null (not 0)', () => {
    expect(TAB_DEFS.map((t) => [t.id, t.key])).toEqual([['ready', '1'], ['waiting', '2'], ['held', '3'], ['snoozed', '4']])
    expect(TAB_DEFS.map((t) => tabCount(answer(), t.id))).toEqual([9, 2, 0, 1])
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
  it('queue orders create or snooze; On hold releases; Snoozed creates or wakes', () => {
    expect(tabActions('ready')).toEqual({ create: true, release: false, snooze: true, wake: false, partShip: false })
    expect(tabActions('waiting')).toEqual({ create: true, release: false, snooze: true, wake: false, partShip: true })
    expect(tabActions('held')).toEqual({ create: false, release: true, snooze: false, wake: false, partShip: false })
    expect(tabActions('snoozed')).toEqual({ create: true, release: false, snooze: false, wake: true, partShip: false })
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
    expect(shipByWords('2026-12-09T07:00:00.000Z', now)).toBe('5h late')
    expect(shipByWords('2026-12-06T12:00:00.000Z', now)).toBe('3d late')
    expect(shipByWords('2026-12-09T18:00:00.000Z', now)).toBe('in 6h')
    expect(shipByWords('2026-12-12T12:00:00.000Z', now)).toBe('in 3d')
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
    expect(verbResultWords('wake', 1, 1)).toEqual({ tone: 'warning', words: '1 order woken. 1 order left as it was.' })
    expect(verbResultWords('snooze', 0, 2).tone).toBe('warning')
    expect(skipWords({ orderId: 'o1', reason: 'NO_SHIPMENT', detail: 'create one first' }, '402-1')).toBe('402-1 has no shipment — create one first')
  })
})

describe('Export CSV', () => {
  it('one row per order, the cells the grid shows', () => {
    const row = SHIP_QUEUE_CSV_COLUMNS.map((c) => c.value(order({ snoozedUntil: '2026-12-10T09:00:00.000Z', hold: { shipmentId: 's1', heldAt: null, reason: 'Check address' } })))
    expect(Object.fromEntries(SHIP_QUEUE_CSV_COLUMNS.map((c, i) => [c.header, row[i]]))).toEqual({
      'Order id': 'o1', Channel: 'AMAZON', Market: 'IT', 'Channel order id': '402-1', Customer: 'Ada, "AL" Lovelace', Country: 'IT',
      Lines: 2, Units: 3, 'First SKU': 'GALE-M', Stock: 'Ready', Value: '59.90', Currency: 'EUR', 'Ship by': '2026-12-10T12:00:00.000Z',
      Urgency: 'This week', Prime: 'yes', 'Snoozed until': '2026-12-10T09:00:00.000Z', 'Hold reason': 'Check address',
    })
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
