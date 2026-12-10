/**
 * Outbound › Shipments — the page's pure logic (plan U6 PR 1; boards O18LabelToBuy, O18bStates): the address and the
 * API query, the counts, the columns per tab, the money words, the rate reads, the buy plan and body, a buy's answer, the
 * 409 words and the bulk result. Names and SKUs are the canvas FIXTURES'.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PARAMS, MANUAL_NO_LABEL, SHIP_TABS, boughtNotice, bulkBuyWords, buyAnswer, buyBody, buyHeldReason, buyPlan,
  chunks, clearedParams, conflictWords, countLabel, csvColumns, dayWords, exceptionWords, filtersOn, footWords,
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
    expect(q).toEqual({ tab: 'exceptions', carrier: 'SENDCLOUD', warehouse: 'w1', channel: ['AMAZON', 'EBAY'], from: '2026-12-01', to: '2026-12-09', sort: 'oldest', q: 'rossi' })
    expect(serializeShipParams(DEFAULT_PARAMS)).toBe('')
    expect(serializeShipParams(q, '?order=o9')).toBe('?order=o9&tab=exceptions&carrier=SENDCLOUD&warehouse=w1&channel=AMAZON%2CEBAY&from=2026-12-01&to=2026-12-09&sort=oldest&q=rossi')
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
    expect(tabColumns('label_to_buy')).toMatchObject({ showStatus: true, showMoney: false, showTrack: false, dateHead: 'Created' })
    expect(tabColumns('label_printed')).toMatchObject({ showStatus: false, showMoney: true, showTrack: false, dateHead: 'Label bought', moneyHead: 'Label cost' })
    expect(tabColumns('in_transit')).toMatchObject({ showStatus: true, showMoney: true, showTrack: true, dateHead: 'Shipped' })
    expect(tabColumns('delivered')).toMatchObject({ showStatus: false, showMoney: true, showTrack: true, dateHead: 'Delivered' })
    expect(tabColumns('exceptions')).toMatchObject({ showStatus: true, statusHead: 'Problem', showTrack: false, dateHead: 'Since' })
    expect(tabColumns('trash')).toMatchObject({ showMoney: false, showTrack: false, dateHead: 'Moved to trash' })
  })

  it('the CSV follows the same columns', () => {
    expect(csvColumns('label_to_buy').map((c) => c.header)).toEqual(['Order', 'Channel · buyer', 'Items', 'Status', 'Carrier', 'Service', 'Tracking', 'Created'])
    expect(csvColumns('delivered').map((c) => c.header)).toEqual(['Order', 'Channel · buyer', 'Items', 'Carrier', 'Service', 'Tracking', 'Delivered', 'Label cost', 'To channel'])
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
    expect(shipRowView(row(), 'label_printed', NOW)).toMatchObject({ money: '—', moneySub: 'no cost recorded' })
  })

  it('an unknown fulfilment is no tag; no order reads "No order"', () => {
    expect(shipRowView(row({ order: { id: 'o1', channel: 'EBAY', fulfilment: 'WHAT' } }), 'in_transit', NOW).fulfilment).toBeNull()
    expect(shipRowView(row({ order: null, orderId: null }), 'trash', NOW)).toMatchObject({ orderRef: 'No order', tracking: 'No label', stSub: 'Was packed' })
  })

  it('days', () => {
    expect(dayWords(new Date(2026, 11, 8, 16, 10).toISOString(), NOW)).toBe('Yesterday 16:10')
    expect(dayWords(new Date(2026, 11, 7, 8, 10).toISOString(), NOW)).toBe('7 Dec 08:10')
    expect(dayWords(null, NOW)).toBe('—')
  })

  it('exceptions and the upload tag', () => {
    expect(exceptionWords(row({ exceptionReason: 'NO_PICKUP_48H', labelPrintedAt: new Date(2026, 11, 7, 10, 0).toISOString() }), NOW)).toMatchObject({ text: 'No pickup for 50 h', tone: 'warning' })
    expect(exceptionWords(row({ exceptionReason: 'UPLOAD_FAILED', trackingUpload: { id: 't', status: 'FAILED', lastError: 'Invalid carrier' } }), NOW)).toMatchObject({ text: 'Tracking upload failed', sub: 'Invalid carrier' })
    expect(uploadWords(row({ trackingUpload: { id: 't', status: 'SUCCESS' } }))).toEqual({ tone: 'success', text: 'Sent' })
    expect(uploadWords(row({ trackingUpload: { id: 't', status: 'IN_FLIGHT' } }))).toEqual({ tone: 'warning', text: 'Pending' })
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
    const plan = buyPlan(rows, new Set(['s1', 's2', 's3', 's4']), rates, new Set())
    expect(plan.items.map((it) => it.id)).toEqual(['s1', 's2'])
    expect(plan.total).toBe(14.05)
    expect(plan).toMatchObject({ manual: 1, unknown: 1 })
    expect(plan.items[0].line).toBe('XAVIA-GLV-RED-S × 1 +1')
  })

  it('a row whose last buy did not answer is not bought again until a read', () => {
    expect(buyPlan(rows, new Set(['s1']), rates, new Set(['s1'])).items).toEqual([])
  })

  it('held words when nothing can be bought', () => {
    expect(buyHeldReason(buyPlan(rows, new Set(['s3']), rates, new Set()))).toBe(MANUAL_NO_LABEL)
    expect(buyHeldReason(buyPlan(rows, new Set(['s4']), rates, new Set()))).toBe('The price is not known yet for the ticked parcels')
    expect(buyHeldReason(buyPlan(rows, new Set(['s1']), rates, new Set()))).toBeNull()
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
    expect(a).toMatchObject({ kind: 'refused', priceChanged: true, reason: 'The price changed to €7.10: nothing was bought' })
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
    expect(conflictWords('SHIPMENT_STATE', 'R1')).toMatchObject({ title: 'This parcel already has a label', action: { kind: 'order' } })
    expect(conflictWords('SHIPMENT_SECOND_ROOT', 'R9')?.desc).toContain('order R9')
    expect(conflictWords('SOMETHING_ELSE', 'R1')).toBeNull()
  })
})

describe('bulk result', () => {
  const ok = (id: string, paid: number | null): BuyOutcome => ({ id, orderRef: id, rate: RATE, ok: true, paidEur: paid, tracking: `T-${id}` })
  const bad = (id: string, unsure = false): BuyOutcome => ({ id, orderRef: id, rate: RATE2, ok: false, unsure, reason: 'Refused' })

  it('x of n bought, spent from the server, Retry failed with its total', () => {
    const w = bulkBuyWords([ok('a', 6.2), ok('b', 6.4), bad('c')])
    expect(w.title).toBe('2 of 3 labels bought · €12.60 spent')
    expect(w.subtitle).toBe('One label failed. Nothing was charged for it.')
    expect(w.retryLabel).toBe('Retry failed (1) · €7.85')
    expect(w.openLabel).toBe('Open 2 labels')
    expect(w.rows[0]).toMatchObject({ ok: true, detail: 'Sendcloud GLS Business Parcel 0-2 kg · €6.20 · T-a' })
  })

  it('an unsure label is never "nothing was charged"; an unknown price is marked', () => {
    const w = bulkBuyWords([ok('a', null), bad('c', true)])
    expect(w.title).toBe('1 of 2 labels bought · €0.00+ spent')
    expect(w.subtitle).toBe('One label did not answer: reload before buying again.')
  })

  it('all bought', () => {
    expect(bulkBuyWords([ok('a', 6.2)])).toMatchObject({ title: '1 of 1 label bought · €6.20 spent', subtitle: 'Every label was bought.', retryLabel: null })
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
    expect(readErrorWords(500)).toBe('The server answered 500. Your filters are kept.')
    expect(readErrorWords(null)).toBe('The server did not answer. Your filters are kept.')
  })
})
