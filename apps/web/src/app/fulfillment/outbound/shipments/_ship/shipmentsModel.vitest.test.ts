/**
 * Outbound › Shipments — the page's pure logic (plan U6 PR 1; boards O18LabelToBuy, O18bStates): the address and the
 * API query, the counts, the columns per tab, the money words, the rate reads, the buy plan and body, a buy's answer, the
 * 409 words and the bulk result. Names and SKUs are the canvas FIXTURES'.
 */
import { describe, expect, it } from 'vitest'
import {
  batchLabelsQuery, chosenAtStart, withoutChoose,
  BUYING, DEFAULT_PARAMS, MANUAL_NO_LABEL, NOT_RECORDED, RELOAD_FIRST, SHIP_TABS, blockedRows, boughtNotice, freedBy, moneyMoved, retryPlan, settleUnrecorded, stepHeldReason, bulkBuyWords, buyAnswer, buyBody, buyHeldReason, buyPlan,
  chunks, clearedParams, conflictWords, countLabel, refusedIds, csvColumns, exceptionWords, filtersOn, footWords,
  holdResultWords, idsToRate, moreRowsWords, parseShipParams, ratesFromAnswer, readErrorWords, sameParams,
  serializeShipParams, shipApiQuery, shipRowView, tabColumns, tabCount, uploadWords,
  type BuyOutcome, type RateRead, type ShipRow,
} from './shipmentsModel'

const NOW = new Date(2026, 11, 9, 12, 0)
const RATE = { id: 's1', priceEur: 6.2, carrier: 'GLS', serviceName: 'GLS Business Parcel 0-2 kg', source: 'SENDCLOUD' }
const RATE2 = { id: 's2', priceEur: 7.85, carrier: 'AMZN', serviceName: 'BRT Express', source: 'AMAZON_BUY_SHIPPING' }

function row(over: Partial<ShipRow> = {}): ShipRow {
  return {
    id: 's1',
    orderId: 'o1',
    status: 'PACKED',
    carrierCode: 'SENDCLOUD',
    serviceName: null,
    createdAt: new Date(2026, 11, 9, 9, 2).toISOString(),
    packedAt: new Date(2026, 11, 9, 9, 30).toISOString(),
    warehouse: { code: 'IT-MAIN', name: 'Riccione' },
    items: [{ sku: 'XAVIA-GLV-RED-S', quantity: 1, title: 'Racing gloves' }, { sku: 'XAVIA-CAP-BLK', quantity: 2 }],
    order: { id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1234567-1234567', customerName: 'Marco Rossi', isPrime: true, fulfilment: 'FBM' },
    ...over,
  }
}

describe('the address', () => {
  it('reads every filter and leaves defaults out when written back', () => {
    const q = parseShipParams('?tab=exceptions&carrier=SENDCLOUD&warehouse=w1&channel=AMAZON,EBAY&from=2026-12-01&to=2026-12-09&sort=oldest&q=rossi&order=o9')
    expect(q).toEqual({ tab: 'exceptions', carrier: 'SENDCLOUD', warehouse: 'w1', batch: '', channel: ['AMAZON', 'EBAY'], stage: [], reason: [], from: '2026-12-01', to: '2026-12-09', shippedFrom: '', shippedTo: '', sort: 'oldest', q: 'rossi' })
    expect(serializeShipParams(DEFAULT_PARAMS)).toBe('')
    expect(serializeShipParams(q, '?order=o9')).toBe('?order=o9&tab=exceptions&carrier=SENDCLOUD&warehouse=w1&channel=AMAZON%2CEBAY&from=2026-12-01&to=2026-12-09&sort=oldest&q=rossi')
  })

  it('W4: the shipped day (Analytics "Open this day in Shipments") is read, counted, written back and sent as Rome days', () => {
    const q = parseShipParams('?tab=delivered&shippedFrom=2026-12-08&shippedTo=2026-12-08')
    expect([q.shippedFrom, q.shippedTo, filtersOn(q)]).toEqual(['2026-12-08', '2026-12-08', 2])
    expect(serializeShipParams(q)).toBe('?tab=delivered&shippedFrom=2026-12-08&shippedTo=2026-12-08')
    expect(shipApiQuery(q)).toContain('shippedFrom=2026-12-08&shippedTo=2026-12-08')
    expect(parseShipParams('?shippedFrom=monday').shippedFrom).toBe('')
    expect(clearedParams(q).shippedFrom).toBe('')
  })

  it('an unknown tab is Label to buy; a bad date is no date', () => {
    const q = parseShipParams('tab=nope&from=yesterday')
    expect(q.tab).toBe('label_to_buy')
    expect(q.from).toBe('')
  })

  it('round-trips, counts filters (not the tab or sort) and clears them keeping tab and sort', () => {
    const q = parseShipParams('tab=trash&carrier=MANUAL&channel=EBAY&sort=oldest&q=x')
    expect(sameParams(parseShipParams(serializeShipParams(q)), q)).toBe(true)
    expect(filtersOn(q)).toBe(3)
    expect(clearedParams(q)).toEqual({ ...DEFAULT_PARAMS, tab: 'trash', sort: 'oldest' })
    expect(filtersOn(clearedParams(q))).toBe(0)
  })

  it('the Stage chip (V02): Label to buy only, in its own order, into `stage=`', () => {
    const q = parseShipParams('?stage=packed,draft,nope')
    expect(q.stage).toEqual(['draft', 'packed'])
    expect(serializeShipParams(q)).toBe('?stage=draft%2Cpacked')
    expect(filtersOn(q)).toBe(1)
    expect(new URLSearchParams(shipApiQuery(q)).get('stage')).toBe('draft,packed')
    const other = parseShipParams('?tab=label_printed&stage=packed')
    expect(other.stage).toEqual([])
    expect(new URLSearchParams(shipApiQuery({ ...other, stage: ['packed'] })).get('stage')).toBeNull()
    expect(filtersOn({ ...other, stage: ['packed'] })).toBe(0)
  })

  it('the reason bar (O20): Exceptions only, into `reason=` in the API\'s words', () => {
    const q = parseShipParams('?tab=exceptions&reason=returned,nope')
    expect(q.reason).toEqual(['returned'])
    expect(serializeShipParams(q)).toBe('?tab=exceptions&reason=returned')
    expect(filtersOn(q)).toBe(1)
    expect(new URLSearchParams(shipApiQuery(q)).get('reason')).toBe('RETURNED,RETURNED_TO_SENDER')
    const other = parseShipParams('?tab=in_transit&reason=returned')
    expect(other.reason).toEqual([])
    expect(new URLSearchParams(shipApiQuery({ ...other, reason: ['returned'] })).get('reason')).toBeNull()
  })

  it('the API query: Trash is `bin`, the whole last day, the API cap', () => {
    const qs = new URLSearchParams(shipApiQuery(parseShipParams('tab=trash&to=2026-12-09&warehouse=w1&carrier=SENDCLOUD&channel=AMAZON&q=rossi')))
    expect(qs.get('tab')).toBe('bin')
    expect(qs.get('dateTo')).toBe('2026-12-09T23:59:59.999Z')
    expect(qs.get('warehouseId')).toBe('w1')
    expect(qs.get('carrierCode')).toBe('SENDCLOUD')
    expect(qs.get('channel')).toBe('AMAZON')
    expect(qs.get('search')).toBe('rossi')
    expect(qs.get('pageSize')).toBe('200')
  })
})

describe('tabs and counts', () => {
  it('six tabs, keys 1–6, in the board order', () => {
    expect(SHIP_TABS.map((t) => `${t.key} ${t.label}`)).toEqual(['1 Label to buy', '2 Label printed', '3 In transit', '4 Delivered', '5 Exceptions', '6 Trash'])
  })

  it('an unknown count is undefined (no count drawn), never a guessed 0', () => {
    expect(tabCount(null, 'label_to_buy')).toBeUndefined()
    expect(tabCount({ labelPrinted: 4 }, 'label_to_buy')).toBeUndefined()
    expect(tabCount({ labelToBuy: 0 }, 'label_to_buy')).toBe(0)
    expect(tabCount({ bin: 3 }, 'trash')).toBe(3)
  })

  it('the toolbar count and the footer', () => {
    expect(countLabel(2, 2, false)).toBe('2 shipments')
    expect(countLabel(1, 1, false)).toBe('1 shipment')
    expect(countLabel(1, 2, true)).toBe('1 shown of 2')
    expect(countLabel(3, undefined, true)).toBe('3 shipments')
    expect(footWords(2, 'label_to_buy')).toEqual({ count: 2, rest: 'shipments in Label to buy' })
    expect(moreRowsWords(200, 200)).toBeNull()
    expect(moreRowsWords(200, 340)).toBe('Showing the newest 200: narrow the filters to see the others')
  })
})

describe('columns per tab (board rules)', () => {
  it('status, money and the To channel column', () => {
    // Visual pass (boards O18–O21): Where it is on every tab but Trash; Problem / Status only on Exceptions / Trash; the
    // date only on Trash; To channel only on In transit and Delivered.
    expect(tabColumns('label_to_buy')).toMatchObject({ showStatus: false, showStage: true, showDate: false, showMoney: false, showTrack: false, dateHead: 'Created' })
    expect(tabColumns('label_printed')).toMatchObject({ showStatus: false, showStage: true, showDate: false, showMoney: true, showTrack: false, moneyHead: 'Label cost' })
    expect(tabColumns('in_transit')).toMatchObject({ showStatus: false, showStage: true, showDate: false, showMoney: true, showTrack: true })
    expect(tabColumns('delivered')).toMatchObject({ showStatus: false, showStage: true, showDate: false, showMoney: true, showTrack: true })
    expect(tabColumns('exceptions')).toMatchObject({ showStatus: true, showStage: true, showDate: false, statusHead: 'Problem', showMoney: true, showTrack: false })
    expect(tabColumns('trash')).toMatchObject({ showStatus: true, showStage: false, showDate: true, statusHead: 'Status', showMoney: false, showTrack: false, dateHead: 'Moved to trash' })
  })

  it('the CSV follows the same columns', () => {
    expect(csvColumns('label_to_buy').map((c) => c.header)).toEqual(['Order', 'Channel · customer', 'Items', 'Status', 'Carrier', 'Service', 'Tracking', 'Created'])
    expect(csvColumns('delivered').map((c) => c.header)).toEqual(['Order', 'Channel · customer', 'Items', 'Status', 'Carrier', 'Service', 'Tracking', 'Delivered', 'Label cost', 'To channel'])
  })
})

describe('row words', () => {
  it('Label to buy: the rate names the carrier and service; the status line is the warehouse', () => {
    const v = shipRowView(row(), 'label_to_buy', NOW, { state: 'read', rate: RATE })
    expect(v.orderRef).toBe('402-1234567-1234567')
    expect(v.chanBuyer).toBe('Amazon IT · Marco Rossi')
    expect(v.fulfilment).toBe('FBM')
    expect(v.carrier).toBe('Sendcloud')
    expect(v.service).toBe('GLS Business Parcel 0-2 kg')
    expect(v.stText).toBe('Packed')
    expect(v.stSub).toBe('IT-MAIN')
    expect(v.date).toBe('Today 09:02')
    expect(v.tracking).toBe('')
  })

  it('money: from the server cost, "estimated" for a Sendcloud estimate, a dash when none', () => {
    expect(shipRowView(row({ costCents: 620, costSource: 'BUY_SHIPPING_QUOTE' }), 'label_printed', NOW)).toMatchObject({ money: '€6.20', moneySub: 'from carrier' })
    expect(shipRowView(row({ costCents: 785, costSource: 'SENDCLOUD_ESTIMATE' }), 'label_printed', NOW)).toMatchObject({ money: '€7.85', moneySub: 'estimated' })
    expect(shipRowView(row(), 'label_printed', NOW)).toMatchObject({ money: '—', moneySub: 'No cost stored' })
    // R12: a stored 0 (a manual carrier, an old label) is no cost, never "€0.00 estimated".
    expect(shipRowView(row({ carrierCode: 'MANUAL', costCents: 0, costSource: 'SENDCLOUD_ESTIMATE' }), 'delivered', NOW)).toMatchObject({ money: '—', moneySub: 'No cost stored' })
    expect(shipRowView(row({ costCents: 0, costSource: 'BUY_SHIPPING_QUOTE' }), 'in_transit', NOW)).toMatchObject({ money: '—', moneySub: 'No cost stored' })
  })

  it('an unknown fulfilment is no tag; no order reads "No order"', () => {
    expect(shipRowView(row({ order: { id: 'o1', channel: 'EBAY', fulfilment: 'WHAT' } }), 'in_transit', NOW).fulfilment).toBeNull()
    expect(shipRowView(row({ order: null, orderId: null }), 'trash', NOW)).toMatchObject({ orderRef: 'No order', tracking: 'No label', stSub: 'Was packed' })
    // Board O21: who moved it, then "Has a label".
    const deletedAt = new Date(2026, 11, 8, 16, 10).toISOString()
    expect(shipRowView(row({ deletedAt, deletedByName: 'M. Prova', trackingNumber: 'T1' }), 'trash', NOW).dateSub).toBe('by M. Prova · Has a label')
    expect(shipRowView(row({ deletedAt, deletedByName: null, trackingNumber: null }), 'trash', NOW).dateSub).toBe('')
  })

  it('days (R5: the one whenWords, weekday and no comma)', () => {
    expect(shipRowView(row({ shippedAt: new Date(2026, 11, 8, 16, 10).toISOString() }), 'in_transit', NOW).date).toBe('Yesterday 16:10')
    expect(shipRowView(row({ shippedAt: new Date(2026, 11, 7, 8, 10).toISOString() }), 'in_transit', NOW).date).toBe('Mon 7 Dec 08:10')
  })

  it('exceptions and the upload tag', () => {
    expect(exceptionWords(row({ exceptionReason: 'NO_PICKUP_48H', labelPrintedAt: new Date(2026, 11, 7, 10, 0).toISOString() }), NOW)).toMatchObject({ text: 'No pickup for 2 d', tone: 'warning' })
    expect(exceptionWords(row({ exceptionReason: 'UPLOAD_FAILED', trackingUpload: { id: 't', status: 'FAILED', lastError: 'Invalid carrier' } }), NOW)).toMatchObject({ text: 'Tracking upload failed', sub: 'Invalid carrier' })
    expect(uploadWords(row({ trackingUpload: { id: 't', status: 'SUCCESS' } }))).toEqual({ tone: 'success', text: 'Sent' })
    expect(uploadWords(row({ trackingUpload: { id: 't', status: 'IN_FLIGHT' } }))).toEqual({ tone: 'warning', text: 'Waiting' })
    // No upload at all for a parcel that left with a number: "Not sent" (a channel the job serves), else a dash.
    expect(uploadWords(row({ status: 'IN_TRANSIT', trackingNumber: 'T1' }))).toEqual({ tone: 'warning', text: 'Not sent' })
    expect(uploadWords(row({ status: 'IN_TRANSIT', trackingNumber: null }))).toEqual({ tone: 'neutral', text: '—' })
    expect(uploadWords(row({ status: 'IN_TRANSIT', trackingNumber: 'T1', order: null }))).toEqual({ tone: 'neutral', text: '—' })
    expect(uploadWords(row({ trackingUpload: { id: 't', status: 'DEAD_LETTER' } }))).toEqual({ tone: 'danger', text: 'Failed' })
  })
})

describe('rates', () => {
  it('only Label to buy, never a manual carrier, never a row already read', () => {
    const rows = [row(), row({ id: 's2' }), row({ id: 's3', carrierCode: 'MANUAL' })]
    expect(idsToRate(rows, 'label_to_buy', {})).toEqual(['s1', 's2'])
    expect(idsToRate(rows, 'label_to_buy', { s1: { state: 'reading' } })).toEqual(['s2'])
    expect(idsToRate(rows, 'label_printed', {})).toEqual([])
  })

  it('a list read after a rate makes it stale: read again (never one being read now)', () => {
    const rows = [row(), row({ id: 's2' })]
    const known: Record<string, RateRead> = { s1: { state: 'read', rate: RATE, at: 100 }, s2: { state: 'reading' } }
    expect(idsToRate(rows, 'label_to_buy', known, 50)).toEqual([])
    expect(idsToRate(rows, 'label_to_buy', known, 200)).toEqual(['s1'])
    expect(ratesFromAnswer(['s1'], [RATE], null, 300).s1).toEqual({ state: 'read', rate: RATE, at: 300 })
  })

  it('calls of at most 50 ids', () => {
    expect(chunks(Array.from({ length: 120 }, (_, i) => i)).map((c) => c.length)).toEqual([50, 50, 20])
  })

  it('an answer per id: the rate, its refusal, left out, or the call failed', () => {
    const out = ratesFromAnswer(['s1', 's2', 's3'], [RATE, { id: 's2', error: 'No weight on the parcel' }], null)
    expect(out.s1).toEqual({ state: 'read', rate: RATE })
    expect(out.s2).toEqual({ state: 'none', reason: 'No weight on the parcel' })
    expect(out.s3).toEqual({ state: 'none', reason: 'No carrier offers a rate for this parcel.' })
    expect(ratesFromAnswer(['s1'], null, 'no answer').s1).toEqual({ state: 'none', reason: 'The rate could not be read: no answer' })
  })
})

describe('buying', () => {
  const rates: Record<string, RateRead> = { s1: { state: 'read', rate: RATE }, s2: { state: 'read', rate: RATE2 }, s4: { state: 'reading' } }
  const rows = [row(), row({ id: 's2' }), row({ id: 's3', carrierCode: 'MANUAL' }), row({ id: 's4' })]

  it('the plan buys ticked rows with a known rate; the total is the sum', () => {
    const plan = buyPlan(rows, new Set(['s1', 's2', 's3', 's4']), rates, {})
    expect(plan.items.map((it) => it.id)).toEqual(['s1', 's2'])
    expect(plan.total).toBe(14.05)
    expect(plan).toMatchObject({ manual: 1, unknown: 1 })
    expect(plan.items[0].line).toBe('XAVIA-GLV-RED-S × 1 +1')
  })

  it('a row being bought, or whose last buy is not settled, is in no plan; Buy says why', () => {
    const plan = buyPlan(rows, new Set(['s1', 's2']), rates, { s1: BUYING, s2: RELOAD_FIRST })
    expect(plan.items).toEqual([])
    expect(plan.busy).toBe(2)
    expect(buyHeldReason(plan)).toBe('The ticked parcels are being bought or wait for a reload')
    expect(buyPlan(rows, new Set(['s1', 's2']), rates, { s1: RELOAD_FIRST }).items.map((it) => it.id)).toEqual(['s2'])
  })

  it('while a bulk run runs, Buy n labels is held', () => {
    expect(buyHeldReason(buyPlan(rows, new Set(['s1']), rates, {}), true)).toBe('Labels are being bought: wait for the run to finish')
  })

  it('Hold and Move to trash are held for a ticked row being bought or not settled', () => {
    expect(stepHeldReason([row()], {})).toBeNull()
    expect(stepHeldReason([row(), row({ id: 's2' })], { s2: BUYING })).toBe('A ticked parcel’s label is being bought: wait for it to finish')
    expect(stepHeldReason([row()], { s1: RELOAD_FIRST })).toBe('A ticked parcel’s last label buy is not settled: reload or open its order first')
    expect(stepHeldReason([row(), row({ id: 's2' })], { s1: BUYING, s2: NOT_RECORDED })).toBe(NOT_RECORDED)
  })

  describe('a label bought but not recorded (LABEL_BOUGHT_STATE_CHANGED)', () => {
    const mark = { ref: '402-1', orderId: 'o1', key: 'k-1', body: { priceCents: 620 } }
    const marks = { s2: mark }

    it('holds Buy, Hold and Trash with the words, whatever else is going on', () => {
      expect(NOT_RECORDED).toBe('A label was already bought at the carrier for this parcel, but Nexus did not record it. Open the order and check with the carrier before buying again.')
      expect(blockedRows(new Set(['s2']), { s2: { at: 1, reason: RELOAD_FIRST } }, marks)).toEqual({ s2: NOT_RECORDED })
      expect(stepHeldReason([row({ id: 's2' })], blockedRows(new Set(), {}, marks))).toBe(NOT_RECORDED)
    })

    it('a bulk plan skips it and says why', () => {
      const plan = buyPlan(rows, new Set(['s1', 's2']), rates, blockedRows(new Set(), {}, marks))
      expect(plan.items.map((it) => it.id)).toEqual(['s1'])
      expect(plan.unrecorded).toBe(1)
      const only = buyPlan(rows, new Set(['s2']), rates, blockedRows(new Set(), {}, marks))
      expect(buyHeldReason(only)).toBe(NOT_RECORDED)
    })

    it('a later list read never frees it while the row is on Label to buy', () => {
      expect(settleUnrecorded(marks, { tab: 'label_to_buy', complete: true, ids: ['s1', 's2'] })).toBe(marks)
      // A filtered or partial read without the row proves nothing.
      expect(settleUnrecorded(marks, { tab: 'label_to_buy', complete: false, ids: ['s1'] })).toBe(marks)
      // Another tab without it proves nothing either.
      expect(settleUnrecorded(marks, { tab: 'label_printed', complete: true, ids: ['s9'] })).toBe(marks)
      // A wait-mark read (freedBy) has no say over it: it is not in Waiting at all.
      expect(blockedRows(new Set(), freedBy({}, 99), marks)).toEqual({ s2: NOT_RECORDED })
    })

    it('it clears only when the row leaves Label to buy', () => {
      expect(settleUnrecorded(marks, { tab: 'label_printed', complete: false, ids: ['s2'] })).toEqual({})
      expect(settleUnrecorded(marks, { tab: 'label_to_buy', complete: true, ids: ['s1'] })).toEqual({})
    })
  })

  it('blocked rows: being bought wins; a wait mark is freed only by a read that started after it (by number)', () => {
    expect(blockedRows(new Set(['a']), { a: { at: 5, reason: RELOAD_FIRST }, b: { at: 5, reason: RELOAD_FIRST } })).toEqual({ a: BUYING, b: RELOAD_FIRST })
    // Marked after reads 3 and 7 started: read 3 (or 7) frees nothing of its own; read 4 frees a, read 8 frees both.
    const w = { a: { at: 3, reason: RELOAD_FIRST }, b: { at: 7, reason: RELOAD_FIRST } }
    expect(freedBy(w, 3)).toBe(w)
    expect(freedBy(w, 4)).toEqual({ b: { at: 7, reason: RELOAD_FIRST } })
    expect(freedBy(w, 8)).toEqual({})
  })

  it('held words when nothing can be bought', () => {
    expect(buyHeldReason(buyPlan(rows, new Set(['s3']), rates, {}))).toBe(MANUAL_NO_LABEL)
    expect(buyHeldReason(buyPlan(rows, new Set(['s4']), rates, {}))).toBe('The price is not known yet for the ticked parcels')
    expect(buyHeldReason(buyPlan(rows, new Set(['s1']), rates, {}))).toBeNull()
  })

  it('the body carries the rate shown, in cents', () => {
    expect(buyBody(RATE)).toEqual({ source: 'SENDCLOUD', carrier: 'GLS', serviceName: 'GLS Business Parcel 0-2 kg', priceCents: 620, currencyCode: 'EUR' })
    expect(buyBody({ ...RATE, priceEur: 7.849999 }).priceCents).toBe(785)
  })
})

describe('a buy answer', () => {
  it('bought: what the server says was paid', () => {
    expect(buyAnswer(200, { costCents: 640, trackingNumber: 'GLS1', labelUrl: 'https://x/l.pdf' }, 'R1')).toEqual({ kind: 'bought', paidEur: 6.4, tracking: 'GLS1', labelUrl: 'https://x/l.pdf' })
  })

  it('no answer or a gateway is unsure, never "failed"', () => {
    expect(buyAnswer(null, null, 'R1').kind).toBe('unsure')
    expect(buyAnswer(504, null, 'R1').kind).toBe('unsure')
  })

  it('PRICE_CHANGED says the new price and that nothing was bought', () => {
    const a = buyAnswer(409, { code: 'PRICE_CHANGED', now: { priceCents: 710, currencyCode: 'EUR' } }, 'R1')
    expect(a).toMatchObject({ kind: 'refused', rereadRate: true, reason: 'The price changed to €7.10: nothing was bought' })
  })

  it('RATE_GONE and SOURCE_MISMATCH re-read the rate too; another refusal does not', () => {
    expect(buyAnswer(409, { code: 'RATE_GONE', error: 'gone' }, 'R1')).toMatchObject({ kind: 'refused', rereadRate: true })
    expect(buyAnswer(409, { code: 'SOURCE_MISMATCH', error: 'x' }, 'R1')).toMatchObject({ kind: 'refused', rereadRate: true })
    expect(buyAnswer(400, { code: 'CARRIER_REFUSED', error: 'no' }, 'R1')).toMatchObject({ kind: 'refused', rereadRate: false })
  })

  it('LABEL_BOUGHT_STATE_CHANGED: money moved, the label is NOT recorded: never failed, never "nothing charged"', () => {
    const body = { code: 'LABEL_BOUGHT_STATE_CHANGED', labelBought: true, error: 'A label was bought but the shipment changed meanwhile', trackingNumber: 'GLS9' }
    expect(moneyMoved(body)).toBe(true)
    expect(moneyMoved({ labelBought: true })).toBe(true)
    expect(moneyMoved({ code: 'PRICE_CHANGED' })).toBe(false)
    const a = buyAnswer(409, body, '402-1')
    expect(a.kind).toBe('notRecorded')
    if (a.kind !== 'notRecorded') return
    expect(a.reason).toBe(NOT_RECORDED)
    expect(a.banner.title).toBe('A label was bought for 402-1, but the parcel changed meanwhile')
    expect(a.banner.desc).toContain('The carrier charged for it (tracking GLS9)')
    expect(a.banner.desc).not.toMatch(/nothing was (charged|bought)/i)
    expect(a.banner.action).toEqual({ label: 'Open the order', kind: 'order' })
  })

  it('a key conflict (422 reused) or a JSON 500 without a code is unsure, never a refusal', () => {
    expect(buyAnswer(422, { error: 'This Idempotency-Key was already used for a different request.' }, 'R1').kind).toBe('unsure')
    expect(buyAnswer(500, null, 'R1').kind).toBe('unsure')
    expect(buyAnswer(409, { code: 'LABEL_STATE_UNKNOWN', error: 'x' }, 'R1').kind).toBe('unsure')
  })

  it('LABEL_IN_PROGRESS shows the board words', () => {
    const a = buyAnswer(409, { code: 'LABEL_IN_PROGRESS', error: 'busy' }, '402-1')
    expect(a.kind === 'refused' || a.kind === 'unsure').toBe(true)
    expect(a.kind !== 'bought' && a.banner.title).toBe('A label is being bought for this parcel right now')
  })
})

describe('409 words', () => {
  it('board CONFLICTS, with the order ref and count', () => {
    expect(conflictWords('SHIPMENT_LABELLED', 'R1', 2)?.title).toBe('2 shipments have a label: void the labels first')
    // O22: "Show them" ticks the shipments the 409 named.
    expect(conflictWords('SHIPMENT_LABELLED', 'R1', 2, ['s1', 's2'])?.action).toEqual({ label: 'Show them', kind: 'show', ids: ['s1', 's2'] })
    expect(refusedIds([{ id: 's1', reason: 'LABELLED' }, {}, null, { id: 7 }])).toEqual(['s1'])
    expect(refusedIds(undefined)).toEqual([])
    expect(conflictWords('SHIPMENT_STATE', 'R1')).toMatchObject({ title: 'This parcel already has a label', action: { kind: 'order' } })
    expect(conflictWords('SHIPMENT_SECOND_ROOT', 'R9')?.desc).toContain('order R9')
    expect(conflictWords('SOMETHING_ELSE', 'R1')).toBeNull()
  })
})

describe('bulk result', () => {
  const ok = (id: string, paid: number | null): BuyOutcome => ({ id, orderRef: id, rate: RATE, kind: 'bought', paidEur: paid, tracking: `T-${id}` })
  const bad = (id: string, kind: BuyOutcome['kind'] = 'refused', rereadRate = false): BuyOutcome => ({ id, orderRef: id, rate: { ...RATE2, id }, kind, reason: 'Refused', rereadRate })

  it('x of n bought, spent from the server; Retry failed with its total', () => {
    const outcomes = [ok('a', 6.2), ok('b', 6.4), bad('c')]
    const w = bulkBuyWords(outcomes)
    expect(w.title).toBe('2 of 3 labels bought · €12.60 spent')
    expect(w.subtitle).toBe('One label failed. Nothing was charged for it.')
    expect(retryPlan(outcomes, {}).label).toBe('Retry failed (1) · €7.85')
    expect(w.openLabel).toBe('Open 2 labels')
    expect(w.rows[0]).toMatchObject({ tag: { tone: 'success', text: 'Bought' }, detail: 'Sendcloud GLS Business Parcel 0-2 kg · €6.20 · T-a' })
    expect(w.rows[2].tag).toEqual({ tone: 'danger', text: 'Failed' })
  })

  it('Retry sends ONLY definite refusals: never an unsure row, never one bought but not recorded', () => {
    const outcomes = [bad('r'), bad('u', 'unsure'), bad('n', 'notRecorded'), ok('a', 6.2)]
    const plan = retryPlan(outcomes, {})
    expect(plan.items.map((it) => it.id)).toEqual(['r'])
    expect(plan.label).toBe('Retry failed (1) · €7.85')
    expect(retryPlan([bad('u', 'unsure'), bad('n', 'notRecorded')], {}).label).toBeNull()
  })

  it('an unsure row is "Not sure" (warning), never "Failed" or "nothing charged"', () => {
    const w = bulkBuyWords([ok('a', null), bad('c', 'unsure')])
    expect(w.title).toBe('1 of 2 labels bought · €0.00+ spent')
    expect(w.subtitle).toBe('One label did not answer: reload before buying again.')
    expect(w.rows[1].tag).toEqual({ tone: 'warning', text: 'Not sure' })
  })

  it('bought but not recorded: money moved, said so; spent is marked unknown; no "nothing was charged"', () => {
    const w = bulkBuyWords([ok('a', 6.2), bad('n', 'notRecorded')])
    expect(w.title).toBe('1 of 2 labels bought · €6.20+ spent')
    expect(w.subtitle).toBe('One label was bought at the carrier but not recorded on its parcel: open the order before anything else.')
    expect(w.subtitle).not.toMatch(/nothing was charged/i)
    expect(w.rows[1].tag).toEqual({ tone: 'warning', text: 'Bought, not recorded' })
  })

  it('PRICE_CHANGED in a bulk run: Retry waits for the re-read, then shows the NEW total (and says it went up)', () => {
    const outcomes = [bad('p', 'refused', true)]
    expect(retryPlan(outcomes, {})).toMatchObject({ items: [], heldReason: 'Reading the new price first' })
    expect(retryPlan(outcomes, { p: { state: 'reading' } }).heldReason).toBe('Reading the new price first')
    const up = retryPlan(outcomes, { p: { state: 'read', rate: { ...RATE2, id: 'p', priceEur: 9.1 } } })
    expect(up).toMatchObject({ label: 'Retry failed (1) · €9.10', wentUp: true, heldReason: null })
    expect(up.items[0].rate.priceEur).toBe(9.1)
    expect(retryPlan(outcomes, { p: { state: 'none', reason: 'gone' } })).toMatchObject({ label: null, heldReason: 'No carrier offers a rate for these parcels now' })
  })

  it('all bought', () => {
    expect(bulkBuyWords([ok('a', 6.2)])).toMatchObject({ title: '1 of 1 label bought · €6.20 spent', subtitle: 'Every label was bought.' })
    expect(retryPlan([ok('a', 6.2)], {}).label).toBeNull()
  })
})

describe('notices and errors', () => {
  it('one bought label', () => {
    expect(boughtNotice('R1', 6.4, RATE, true)).toEqual({ title: 'Label bought for R1', desc: '€6.40 · Sendcloud GLS Business Parcel 0-2 kg. It opens in a new tab to print.' })
    expect(boughtNotice('R1', null, RATE, false).desc).toBe('Sendcloud GLS Business Parcel 0-2 kg. It is in Label printed: open it there to print.')
  })

  it('hold result and a failed read', () => {
    expect(holdResultWords(2, 0).title).toBe('2 shipments held')
    expect(holdResultWords(1, 1).desc).toContain('1 could not be held')
    expect(readErrorWords(500)).toBe('Nexus answered 500.')
    expect(readErrorWords(500, { error: 'boom' })).toBe('boom')
    expect(readErrorWords(null)).toBe('Nexus did not answer.')
  })
})

describe('buyLeftOutWords (audit r2: "Buy 1 label" with 2 ticked)', () => {
  it('names what the buy leaves out, or null when it takes every ticked parcel', async () => {
    const { buyLeftOutWords } = await import('./shipmentsModel')
    expect(buyLeftOutWords({ items: [1], manual: 1, unknown: 0 })).toBe('Leaves out 1 with a manual carrier (Enter tracking)')
    expect(buyLeftOutWords({ items: [1], manual: 0, unknown: 2, busy: 1 })).toBe('Leaves out 2 with no price read yet, 1 being bought')
    expect(buyLeftOutWords({ items: [1, 2], manual: 0, unknown: 0 })).toBeNull()
    expect(buyLeftOutWords({ items: [], manual: 2, unknown: 0 })).toBeNull()
  })
})

describe('"Buy labels" of a picked batch', () => {
  it('brings the parcels of the batch: a filter of the server that stands in the address', () => {
    const q = parseShipParams(batchLabelsQuery('PL-0912'))
    expect(q).toMatchObject({ tab: 'label_to_buy', batch: 'PL-0912' })
    expect(shipApiQuery(q)).toContain('batch=PL-0912')
    expect(filtersOn(q)).toBe(1)
    expect(serializeShipParams(clearedParams(q))).toBe('')
  })
  it('each with its tick, but an order that a person must look at first; the word for it goes once it is done', () => {
    expect(chosenAtStart([row(), row({ id: 's2', askFirst: 'The buyer wants size 43, not 42' })])).toEqual(['s1'])
    expect(withoutChoose('batch=PL-0912&choose=1')).toBe('?batch=PL-0912')
  })
})
