/**
 * Outbound › Shipments — Label printed, In transit, Delivered (printedModel): every answer kind of Mark shipped, Void and
 * Reprint, the bulk result and its Retry set, and the held reasons.
 */
import { describe, expect, it } from 'vitest'
import {
  deliverAnswer, deliverAsk,
  PRINTED_HELD, SHIP_UNSURE, VOID_MOVED, VOID_UNSURE, bulkShipOutcomes, printedBulkHeld, reprintUrl, reprintWords, settleVoidMarks, shipAnswer, voidCheckedAnswer, voidHeldIds,
  shipLine, shipTrackingLine, shipTrackingWords, stepResultWords, voidAnswer, voidKeepsKey, voidKeyName, voidLine, voidOutcome,
} from './printedModel'
import type { ShipRow } from './shipmentsModel'

const row = (over: Partial<ShipRow> = {}): ShipRow => ({
  id: 's1', orderId: 'o1', status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD', serviceName: 'GLS Business Parcel 0-2 kg', trackingNumber: 'GLS1',
  labelUrl: 'https://label.test/1.pdf', createdAt: '2026-12-09T09:00:00.000Z', items: [{ sku: 'XAVIA-GLV-RED-S', quantity: 1 }],
  order: { id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1' },
  ...over,
})

describe('Mark shipped, one row', () => {
  it('done: the notice says where the tracking goes and WHEN, per carrier (finishShip queues it for MANUAL only)', () => {
    const manual = { carrierCode: 'MANUAL', trackingNumber: 'BRT1', order: { channel: 'AMAZON' } }
    expect(shipAnswer(200, null, '402-1', 'Amazon IT', manual)).toEqual({ kind: 'done', banner: { tone: 'success', title: '402-1 marked shipped', desc: 'Its tracking goes to Amazon IT now.' } })
    expect(shipAnswer(200, null, '402-1', 'Amazon IT', { carrierCode: 'SENDCLOUD' }).banner.desc).toBe('Its tracking goes to Amazon IT when the carrier first scans it.')
    expect(shipAnswer(200, null, '402-1', 'Amazon IT', { carrierCode: 'AMAZON_BUY_SHIPPING' }).banner.desc).toBe('Amazon already has its tracking from the Buy Shipping label.')
    expect(shipTrackingWords({ carrierCode: 'SENDCLOUD' }, 'eBay IT')).not.toContain('now')
  })
  it('MANUAL says "now" only with a tracking number on a channel Nexus uploads to; else nothing is uploaded', () => {
    expect(shipTrackingWords({ carrierCode: 'MANUAL', trackingNumber: null, order: { channel: 'EBAY' } }, 'eBay IT')).toBe('No tracking number: nothing is uploaded to the channel.')
    expect(shipTrackingWords({ carrierCode: 'MANUAL', trackingNumber: 'X1', order: { channel: 'WOOCOMMERCE' } }, 'WooCommerce')).toBe('Nexus does not upload tracking to WooCommerce: nothing is uploaded.')
    expect(shipTrackingLine([{ carrierCode: 'MANUAL', trackingNumber: null, order: { channel: 'EBAY' } }])).toBe('Manual-carrier parcels without a tracking number (or on a channel Nexus does not upload to) upload nothing.')
  })
  it('the bulk line names only the carriers ticked, in one sentence', () => {
    expect(shipTrackingLine([{ carrierCode: 'SENDCLOUD' }])).toBe('Carrier parcels send it at the carrier’s first scan.')
    const m = { carrierCode: 'MANUAL', trackingNumber: 'T', order: { channel: 'EBAY' } }
    expect(shipTrackingLine([m, { carrierCode: 'SENDCLOUD' }])).toBe('Manual-carrier parcels with a tracking number send it to the channel now and carrier parcels send it at the carrier’s first scan.')
    expect(shipTrackingLine([m, { carrierCode: 'SENDCLOUD' }, { carrierCode: 'AMAZON_BUY_SHIPPING' }])).toBe('Manual-carrier parcels with a tracking number send it to the channel now, carrier parcels send it at the carrier’s first scan and Buy Shipping labels gave Amazon their tracking already.')
  })
  it('no answer, a gateway, a bare 500: not sure, held until the next read (never "failed")', () => {
    for (const [status, body] of [[null, null], [502, null], [500, null]] as const) {
      const a = shipAnswer(status, body, '402-1', 'Amazon IT')
      expect(a.kind).toBe('unsure')
      if (a.kind === 'unsure') expect(a.reason).toBe(SHIP_UNSURE)
    }
  })
  it('a definite refusal in the board words (ORDER_CLOSED) or the API words', () => {
    const closed = shipAnswer(409, { code: 'ORDER_CLOSED', error: 'The order is CANCELLED' }, '402-1', 'Amazon IT')
    expect(closed).toMatchObject({ kind: 'refused', banner: { title: 'Order 402-1 is cancelled: its parcel is not marked shipped' } })
    const state = shipAnswer(409, { error: 'A PACKED shipment cannot be marked shipped: print its label first.' }, '402-1', 'Amazon IT')
    expect(state).toMatchObject({ kind: 'refused', reason: 'A PACKED shipment cannot be marked shipped: print its label first.' })
  })
})

describe('Mark shipped, ticked rows (bulk-mark-shipped)', () => {
  const rows = [row(), row({ id: 's2', order: { id: 'o2', channel: 'EBAY', channelOrderId: '23-2' } })]
  it('partial: only the refused ids failed; the rest shipped (or had left already)', () => {
    const out = bulkShipOutcomes(rows, 200, { refused: [{ id: 's2', error: 'This shipment is on hold: release it first.' }] })
    expect(out).toEqual([
      { id: 's1', orderRef: '402-1', kind: 'done' },
      { id: 's2', orderRef: '23-2', kind: 'refused', reason: 'This shipment is on hold: release it first.' },
    ])
  })
  it('no answer: every parcel is not sure; a refusal of the whole call: every parcel failed', () => {
    expect(bulkShipOutcomes(rows, null, null).map((o) => o.kind)).toEqual(['unsure', 'unsure'])
    expect(bulkShipOutcomes(rows, 400, { error: 'Max 200 shipments per call' })).toMatchObject([{ kind: 'refused', reason: 'Max 200 shipments per call' }, { kind: 'refused' }])
  })
  it('the result: x of n, why the rest, Retry for definite refusals only', () => {
    const w = stepResultWords('ship', [
      { id: 'a', orderRef: 'A', kind: 'done' },
      { id: 'b', orderRef: 'B', kind: 'refused', reason: 'on hold' },
      { id: 'c', orderRef: 'C', kind: 'unsure', reason: 'no answer' },
    ])
    expect(w.title).toBe('1 of 3 parcels marked shipped')
    expect(w.subtitle).toBe('1 not marked: nothing changed for it. 1 did not answer: it waits for the next read before anything else.')
    expect(w.rows.map((r) => r.tag.text)).toEqual(['Shipped', 'Failed', 'Not sure'])
    expect(w.retryLabel).toBe('Retry failed (1)')
    expect(w.retryIds).toEqual(['b'])
  })
})

describe('Void', () => {
  it('done: back in Label to buy, refunds by the carrier', () => {
    expect(voidAnswer(200, null, '402-1')).toMatchObject({ kind: 'done', banner: { title: 'Label voided for 402-1' } })
  })
  it('VOIDED_STATE_CHANGED: money moved back — its own kind, never retried, the key kept', () => {
    const body = { code: 'VOIDED_STATE_CHANGED', error: 'The label was voided at Sendcloud, but the shipment moved meanwhile.' }
    const a = voidAnswer(409, body, '402-1')
    expect(a).toMatchObject({ kind: 'moved', reason: VOID_MOVED, banner: { tone: 'danger', action: { kind: 'order' } } })
    expect(voidKeepsKey(409, body)).toBe(true)
    const w = stepResultWords('void', [voidOutcome(row(), a)])
    expect(w.rows[0].tag.text).toBe('Voided, not recorded')
    expect(w.retryLabel).toBeNull()
  })
  it('VOID_STATE_UNKNOWN, no answer, a gateway, a key conflict: not sure, the key kept', () => {
    const cases: Array<[number | null, { code?: string; error?: string } | null]> = [
      [502, { code: 'VOID_STATE_UNKNOWN', error: 'Sendcloud did not answer' }], [null, null], [504, null],
      [409, { error: 'The same request is still running. Try again in a moment.' }],
      [422, { error: 'This Idempotency-Key was already used for a different request.' }],
    ]
    for (const [status, body] of cases) {
      const a = voidAnswer(status, body, '402-1')
      expect(a.kind).toBe('unsure')
      if (a.kind === 'unsure') expect(a.reason).toBe(VOID_UNSURE)
      expect(voidKeepsKey(status, body)).toBe(true)
    }
    expect(voidAnswer(502, { code: 'VOID_STATE_UNKNOWN' }, '402-1').banner.title).toBe('Unknown whether the label was voided')
  })
  it('a definite refusal (CARRIER_REFUSED, VOID_IN_SELLER_CENTRAL, SHIPMENT_STATE): failed, retryable, the key dropped', () => {
    const refused = voidAnswer(502, { code: 'CARRIER_REFUSED', carrier: 'SENDCLOUD', reason: 'Parcel already announced' }, '402-1')
    expect(refused).toMatchObject({ kind: 'refused', banner: { title: 'Sendcloud refused: Parcel already announced', desc: 'Nothing was changed in Nexus.' } })
    expect(voidKeepsKey(502, { code: 'CARRIER_REFUSED' })).toBe(false)
    expect(voidAnswer(409, { code: 'VOID_IN_SELLER_CENTRAL', error: 'Void it in Seller Central' }, '402-1').kind).toBe('refused')
    expect(voidAnswer(409, { code: 'SHIPMENT_STATE' }, '402-1')).toMatchObject({ kind: 'refused', banner: { title: 'This parcel already has a label' } })
  })
  it('a carrier refusal that answers a RE-SENT unknown attempt proves nothing: not sure, never failed, never retried', () => {
    const a = voidAnswer(502, { code: 'CARRIER_REFUSED', carrier: 'SENDCLOUD', reason: 'Parcel already cancelled' }, '402-1', { resend: true })
    expect(a).toMatchObject({ kind: 'unsure', reason: VOID_UNSURE, banner: { desc: VOID_UNSURE, action: { label: 'Open the order', kind: 'order' } } })
    expect(voidOutcome(row(), a).kind).toBe('unsure')
    expect(stepResultWords('void', [voidOutcome(row(), a)]).retryIds).toEqual([])
    // A first attempt's refusal is still a plain failure.
    expect(voidAnswer(502, { code: 'CARRIER_REFUSED', carrier: 'SENDCLOUD', reason: 'no' }, '402-1').kind).toBe('refused')
  })
  it('the unsure words: check at the carrier before shipping or voiding again', () => {
    expect(VOID_UNSURE).toBe('Nexus is not sure the label was voided at the carrier. Check it at the carrier, then confirm what you found.')
  })
  it('the bulk result: partial, each kind with its tag; Retry only the refused', () => {
    const w = stepResultWords('void', [
      { id: 'a', orderRef: 'A', kind: 'done' }, { id: 'b', orderRef: 'B', kind: 'refused', reason: 'Sendcloud refused' },
      { id: 'c', orderRef: 'C', kind: 'unsure' }, { id: 'd', orderRef: 'D', kind: 'moved' },
    ])
    expect(w.title).toBe('1 of 4 labels voided')
    expect(w.subtitle).toContain('1 not voided: its label is kept.')
    expect(w.subtitle).toContain('1 voided at the carrier but not recorded on its parcel')
    expect(w.rows.map((r) => r.tag.text)).toEqual(['Voided', 'Failed', 'Not sure', 'Voided, not recorded'])
    expect(w.retryIds).toEqual(['b'])
  })
  it('one key per parcel AND label: a new label never inherits an old void key', () => {
    expect(voidKeyName(row())).toBe('void-label:s1:GLS1')
    expect(voidKeyName(row({ trackingNumber: 'GLS9' }))).not.toBe(voidKeyName(row()))
  })
  it('the confirm lines', () => {
    expect(voidLine(row())).toBe('402-1 · Sendcloud GLS Business Parcel 0-2 kg · GLS1')
    expect(shipLine(row())).toBe('402-1 · XAVIA-GLV-RED-S × 1')
    expect(shipLine(row({ askFirst: 'Check this buyer before you ship' })), 'ticked by hand: the question says why once more').toBe('402-1 · XAVIA-GLV-RED-S × 1 · Check this buyer before you ship')
  })
})

describe('Reprint', () => {
  it('the stored label, or none', () => {
    expect(reprintUrl(200, { labelUrl: 'https://l/1.pdf' })).toBe('https://l/1.pdf')
    expect(reprintUrl(400, { labelUrl: null })).toBeNull()
    expect(reprintUrl(null, null)).toBeNull()
  })
  it('honest about blocked tabs and unreadable labels; never says a label is bought', () => {
    expect(reprintWords(3, 3, 0)).toEqual({ tone: 'success', title: '3 labels opened', desc: 'All in one PDF. No new label is bought.' })
    expect(reprintWords(3, 0, 1)).toEqual({ tone: 'warning', title: '0 of 3 labels opened', desc: 'The browser blocked the new tab: allow pop-ups for Nexus and press Reprint again. 1 label could not be read: open its order. No new label is bought.' })
    expect(reprintWords(3, 2, 1)).toEqual({ tone: 'warning', title: '2 of 3 labels opened', desc: '1 label could not be read: open its order. No new label is bought.' })
  })
})

describe('Held reasons on Label printed', () => {
  it('Hold and Move to trash: void the label first', () => {
    expect(PRINTED_HELD.hold).toBe('A parcel with a label cannot be held. Void the label first.')
    expect(PRINTED_HELD.trash).toBe('A parcel with a label never goes to the trash. Void the label first.')
  })
  it('the bulk steps: held while a run runs, for a row not settled, over the caps, Reprint without a label', () => {
    expect(printedBulkHeld([row()], {}, false)).toEqual({ ship: null, void: null, reprint: null })
    expect(printedBulkHeld([row()], {}, true).ship).toBe(PRINTED_HELD.running)
    expect(printedBulkHeld([row()], { s1: SHIP_UNSURE }, false).void).toBe(PRINTED_HELD.blocked)
    expect(printedBulkHeld([row()], { s1: VOID_UNSURE }, false)).toEqual({ ship: VOID_UNSURE, void: VOID_UNSURE, reprint: VOID_UNSURE })
    const many = Array.from({ length: 51 }, (_, i) => row({ id: `s${i}` }))
    expect(printedBulkHeld(many, {}, false)).toMatchObject({ ship: null, void: PRINTED_HELD.voidMax })
    expect(printedBulkHeld([row({ labelUrl: null })], {}, false).reprint).toBe('A ticked parcel has no label to open: untick it')
  })
})

describe('A void with no known outcome (kept marks, settleVoidMarks)', () => {
  const mark = { ref: '402-1', orderId: 'o1', stamp: voidKeyName(row()) }
  const marks = { s1: mark }
  it('a read of Label printed that still shows the same label proves nothing: kept (complete or not)', () => {
    expect(settleVoidMarks(marks, { tab: 'label_printed', complete: true, rows: [row()] })).toBe(marks)
    expect(settleVoidMarks(marks, { tab: 'label_printed', complete: false, rows: [] })).toBe(marks)
    expect(settleVoidMarks(marks, { tab: 'in_transit', complete: true, rows: [] })).toBe(marks)
  })
  it('a LABEL_PRINTED row seen on Exceptions (old labels show there) keeps the mark; the API saying "not held" drops it', () => {
    expect(settleVoidMarks(marks, { tab: 'exceptions', complete: true, rows: [row()] })).toBe(marks)
    expect(settleVoidMarks(marks, { tab: 'exceptions', complete: true, rows: [row({ voidUnconfirmed: true })] })).toBe(marks)
    expect(settleVoidMarks(marks, { tab: 'label_printed', complete: true, rows: [row({ voidUnconfirmed: false })] })).toEqual({})
  })
  it('the API flag holds a row with no mark in this tab (another tab, the order popup, a teammate)', () => {
    expect(voidHeldIds([row({ id: 'a', voidUnconfirmed: true }), row({ id: 'b' })], { c: mark })).toEqual(['a', 'c'])
  })
  it('void-checked: done clears; NO_UNCONFIRMED_VOID clears with words; no answer keeps it held', () => {
    expect(voidCheckedAnswer(200, null, '402-1', 'voided')).toMatchObject({ tone: 'success', title: 'Void recorded for 402-1', clear: true })
    expect(voidCheckedAnswer(200, null, '402-1', 'not-voided')).toMatchObject({ title: 'Label kept for 402-1', clear: true })
    expect(voidCheckedAnswer(409, { code: 'NO_UNCONFIRMED_VOID' }, '402-1', 'voided')).toMatchObject({ tone: 'info', clear: true })
    expect(voidCheckedAnswer(null, null, '402-1', 'voided')).toMatchObject({ tone: 'warning', clear: false })
    expect(voidCheckedAnswer(409, { code: 'VOID_ALREADY_ANSWERED' }, '402-1', 'voided')).toMatchObject({ tone: 'info', title: 'Someone else already answered for this label', clear: true })
  })
  it('VOID_UNCONFIRMED from the API: a void is Not sure (never Failed); a bulk ship of a held parcel is Not sure, not retried', () => {
    expect(voidAnswer(409, { code: 'VOID_UNCONFIRMED', error: VOID_UNSURE }, '402-1').kind).toBe('unsure')
    const out = bulkShipOutcomes([row()], 200, { refused: [{ id: 's1', error: VOID_UNSURE }] })
    expect(out).toEqual([{ id: 's1', orderRef: '402-1', kind: 'unsure', reason: VOID_UNSURE }])
    expect(stepResultWords('ship', out).retryIds).toEqual([])
  })
  it('gone when the row left Label printed, when a complete read lacks it, or when its label changed', () => {
    expect(settleVoidMarks(marks, { tab: 'label_to_buy', complete: false, rows: [row({ status: 'PACKED' })] })).toEqual({})
    expect(settleVoidMarks(marks, { tab: 'label_printed', complete: true, rows: [] })).toEqual({})
    expect(settleVoidMarks(marks, { tab: 'label_printed', complete: false, rows: [row({ trackingNumber: 'GLS9' })] })).toEqual({})
  })

  it('bulk Mark shipped: the key layer\'s answers (still running = Not sure, reused = Failed with the words)', () => {
    const rows = [row({ id: 'c1' }), row({ id: 'c2' })]
    const running = bulkShipOutcomes(rows, 409, { error: 'x' }, 'running')
    expect(running.map((o) => o.kind)).toEqual(['unsure', 'unsure'])
    expect(running[0].reason).toContain('still running')
    const reused = bulkShipOutcomes(rows, 422, { error: 'x' }, 'reused')
    expect(reused.map((o) => o.kind)).toEqual(['refused', 'refused'])
    expect(reused[0].reason).toContain('was not applied')
  })
})

describe('Mark delivered, one parcel (In transit)', () => {
  it('asks first: it cannot be taken back, who says it by himself, and what starts from that day', () => {
    const own = deliverAsk(row({ carrierCode: 'MANUAL' })), theirs = deliverAsk(row({ carrierCode: 'SENDCLOUD' }))
    expect(own.title).toBe('Did the buyer get this parcel?')
    expect(own.consequences[0]).toContain('You cannot take it back.')
    expect(own.consequences[1]).toContain('Your own courier tells Nexus nothing')
    expect(theirs.consequences[1]).toContain('press this only when it did not')
    expect(own.consequences[2]).toContain('Your review rules count from that day.')
  })
  it('the answer: delivered, the order too with its last parcel; no answer is not a no', () => {
    expect(deliverAnswer(200, { orderDelivered: true }, 'TEST-1').banner.desc).toBe('It was the last one: the order is delivered too.')
    expect(deliverAnswer(200, { orderDelivered: false }, 'TEST-1').banner.desc).toBe('It moved to Delivered.')
    expect(deliverAnswer(null, null, 'TEST-1').kind).toBe('unsure')
    expect(deliverAnswer(409, { error: 'Only a parcel that is on its way can be marked delivered.', code: 'SHIPMENT_STATE' }, 'TEST-1').kind).toBe('refused')
  })
})
