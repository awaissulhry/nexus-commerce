import { describe, expect, it } from 'vitest'

import type { FbaPlanView } from '@nexus/shared/fba-send'

import {
  PACKING_FEE_ASK, SEND_SKU_NOTE, beforeWords, SEND_STEPS, casesWords, endedBanner, optionName, optionsEnded, packingFeeHeld, packingFeeStop, priceWords, refreshWords, sendBoxRows, sendCostRows, sendNowTitle, sendPill, sendRail, sendRefusal,
  sendSkuRows, sendStep, sendTabOf, sendTabs, sendWait, settledNote, shortId, shortTracking, unknownWords,
} from './sendFrameModel'

/** FBA v3 FW-27 — the send window's frame, with the numbers of boards F58 / F59 (IT restock 12-15). */

const NOW = Date.parse('2026-12-14T09:42:00Z') // 10:42 in Rome
const iso = (ms: number) => new Date(ms).toISOString()
const OPTS = { now: NOW, timeZone: 'Europe/Rome' }

type Shipment = FbaPlanView['shipments'][number]
const box = (id: string, msku: string, qty: number, kg: number | null) => ({ boxId: id, kind: 'case' as const, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: kg, items: [{ msku, quantity: qty }] })
const shipment = (over: Partial<Shipment> = {}): Shipment => ({
  id: 's1', amazonShipmentId: 'sh1', shipmentConfirmationId: 'FBA15K2XQU000014', destinationFc: 'MXP5', status: 'WORKING', units: 120,
  boxes: [box('b1', 'GALE-JKT-GRY-M', 24, 14.9), box('b2', 'GALE-JKT-GRY-M', 24, 14.6)],
  transport: null, tracking: null, shippedAt: null, shippedBy: null,
  ...over,
})
const line = (sku: string, quantity: number, cases: Array<[number, number]>, loose = 0) => ({
  productId: sku, sku, msku: sku, quantity, cases: cases.map(([n, size]) => ({ cases: n, unitsPerCase: size })), looseUnits: loose,
  prepOwner: 'SELLER', labelOwner: 'SELLER', shippedQuantity: 0, held: true, fnsku: 'X00', imageUrl: null,
})
const plan = (over: Partial<FbaPlanView> = {}): FbaPlanView => ({
  id: 'p', name: 'IT restock 12-15', status: 'PLACING', step: 'PLACE', source: 'automation', amazonPlanId: 'wf', market: 'IT', marketplaceId: 'm',
  from: { locationId: 'l', code: 'IT-MAIN', name: 'Main' }, readyToShipOn: null, mixedBox: null, skus: 5, units: 217, shippedUnits: 0, totalWeightKg: 177.2,
  lines: [line('GALE-JKT-GRY-M', 96, [[4, 24]]), line('GALE-JKT-BLK-L', 52, [[2, 24]], 4)],
  steps: [
    { step: 'BOXES', call: null, operationId: 'op1', shipmentId: null, startedAt: '2026-12-14T09:30:00Z', finishedAt: '2026-12-14T09:31:00Z', result: 'SUCCESS', problems: [], note: null },
    { step: 'PLACE', call: null, operationId: '7c1e9b', shipmentId: null, startedAt: '2026-12-14T09:42:00Z', finishedAt: null, result: 'IN_PROGRESS', problems: [], note: null },
  ],
  options: null, choice: null, shipments: [shipment()], problems: [], message: null, nextCheckAt: iso(NOW + 4_000), createdAt: iso(NOW - 86_400_000), createdBy: null,
  confirmedAt: null, confirmedBy: null, cancelledAt: null,
  can: { edit: false, send: false, discard: false, choose: false, newOptions: false, retry: false, cancel: true },
  ...over,
})

describe('the rail: one step per press, then Amazon receives it', () => {
  it('the steps are what a person presses for, not Amazon\'s own', () => {
    expect(SEND_STEPS).toEqual(['Units', 'Price', 'Book', 'Labels', 'Shipped', 'Receiving'])
  })

  it('where the plan is, and who acts', () => {
    expect(sendStep(plan({ status: 'DRAFT', step: null }))).toEqual({ index: 0, who: 'you' })
    expect(sendStep(plan({ status: 'QUEUED', step: null }))).toEqual({ index: 1, who: 'nexus' })
    expect(sendStep(plan())).toEqual({ index: 1, who: 'amazon' })
    expect(sendStep(plan({ status: 'WAITING_FOR_CHOICE' }))).toEqual({ index: 2, who: 'you' })
    expect(sendStep(plan({ status: 'READY_TO_SHIP' }))).toEqual({ index: 4, who: 'you' })
    expect(sendStep(plan({ status: 'AT_AMAZON' }))).toEqual({ index: 5, who: 'amazon' })
    expect(sendStep(plan({ status: 'CLOSED' })).index).toBeNull()
    // A failed plan sits where it stopped, and waits on a person.
    expect(sendStep(plan({ status: 'FAILED', step: 'BOXES' }))).toEqual({ index: 1, who: 'you' })
    expect(sendStep(plan({ status: 'FAILED', step: 'CONFIRM' }))).toEqual({ index: 2, who: 'you' })
  })

  it('Amazon works on the price: Units carries its result, Price says "Amazon 10:42"', () => {
    const rail = sendRail(plan(), OPTS)
    expect(rail.map((s) => s.state)).toEqual(['done', 'current', 'todo', 'todo', 'todo', 'todo'])
    expect(rail[0].note).toBe('217 units · 5 SKUs')
    expect(rail[1]).toMatchObject({ label: 'Price', current: true, note: 'Amazon 10:42' })
    expect(rail[1].yourTurn).toBeUndefined()
  })

  it('the price is there: Book is "Your turn", the card says the price; expired: the step is late with "ended 07:56"', () => {
    const pick = plan({ status: 'WAITING_FOR_CHOICE', can: { ...plan().can, choose: true } })
    expect(sendRail(pick, OPTS)[1]).toMatchObject({ state: 'done' })
    expect(sendRail(pick, OPTS)[1].note).toBeUndefined()
    expect(sendRail(pick, OPTS)[2]).toMatchObject({ yourTurn: true, current: true })
    const inSince = plan({ status: 'WAITING_FOR_CHOICE', options: { readAt: iso(NOW), expiresAt: iso(NOW + 3_600_000), placements: [] }, can: { ...plan().can, choose: true } })
    expect(sendRail(inSince, OPTS)[2].note).toBe('price in since 10:42')
    expect(sendRail({ ...inSince, options: { ...inSince.options!, readAt: '2026-12-13T09:42:00Z' } }, OPTS)[2].note).toBe('price in since 13 Dec 10:42')
    expect(sendWait(plan({ status: 'CONFIRMING', step: 'CONFIRM', nextCheckAt: new Date(NOW + 86_340_000).toISOString() }), NOW)?.line).toContain('next check in 24 h.')
    const ended = plan({
      status: 'WAITING_FOR_CHOICE', options: { readAt: iso(NOW - 3_600_000), expiresAt: '2026-12-14T06:56:00Z', placements: [] },
      can: { ...plan().can, newOptions: true },
    })
    expect(optionsEnded(ended, NOW)).toBe('2026-12-14T06:56:00Z')
    expect(sendRail(ended, OPTS)[2].late).toBe('ended 07:56')
    expect(sendPill(ended, OPTS)).toEqual({ words: 'Prices expired', tone: 'warning' })
    expect(endedBanner('2026-12-14T06:56:00Z', OPTS)).toEqual({
      title: 'Amazon’s prices have expired', text: 'They ended at 07:56. Nothing was booked and the boxes are kept: ask again for new prices.',
    })
  })

  it('a draft of the nightly run: "Your turn", its units, and who made it', () => {
    const draft = plan({ status: 'DRAFT', step: null, steps: [], createdAt: '2026-12-14T01:00:00Z' })
    expect(sendRail(draft, OPTS)[0]).toMatchObject({ yourTurn: true, note: '217 units · 5 SKUs · made by the 02:00 run' })
  })

  it('Pack & weigh is no step: the station holds a draft on Units, a plan at BOXES on Price', () => {
    const draft = plan({ status: 'DRAFT', step: null, steps: [], source: 'manual' as FbaPlanView['source'], shipments: [] })
    expect(sendStep(draft, true)).toEqual({ index: 0, who: 'you' })
    expect(sendNowTitle(draft, 'pack')).toBe('Now · pack and weigh')
    const boxes = plan({ status: 'BOXES', step: 'BOXES', steps: [] })
    expect(sendStep(boxes)).toEqual({ index: 1, who: 'amazon' })
    expect(sendStep(boxes, true)).toEqual({ index: 1, who: 'you' })
    expect(sendRail(boxes, { ...OPTS, packing: true, packingNote: 'since 09:58 · marco' })[1]).toMatchObject({ state: 'current', yourTurn: true, note: 'since 09:58 · marco' })
    // FW-32: a person stopped the run: no refusal by Amazon.
    const halted = plan({ status: 'FAILED', step: 'CONFIRM', message: 'The run was stopped for this plan: Amazon has the placement, but no carrier is booked' })
    expect(sendRefusal(halted)).toBeNull()
    expect(sendPill(halted, { now: NOW })).toEqual({ words: 'Run stopped', tone: 'warning' })
    expect(sendNowTitle(halted)).toBe('Now · book the carrier or cancel')
    expect(sendPill(boxes, { now: NOW, packing: true })).toEqual({ words: 'Packing', tone: 'info' })
    expect(sendPill(boxes, { now: NOW })).toEqual({ words: 'Waiting for Amazon', tone: 'neutral' })
    expect(sendNowTitle(boxes, 'pack')).toBe('Now · pack and weigh')
    expect(sendNowTitle(boxes, 'review')).toBe('Now · check the differences')
    // Boxes n: Amazon's boxes once named, else the station's real boxes.
    expect(sendTabs({ ...boxes, shipments: [] }, { packedBoxes: 5 }).find((t) => t.id === 'shipments')?.count).toBe(5)
    // The plan's own boxes count the ones nobody opened; not read = no number, never 0; read and empty = 0.
    expect(sendTabs({ ...boxes, shipments: [], boxes: Array(5).fill({}) }, { packedBoxes: 3 }).find((t) => t.id === 'shipments')?.count).toBe(5)
    expect(sendTabs({ ...boxes, shipments: [] }).find((t) => t.id === 'shipments')).not.toHaveProperty('count')
    expect(sendTabs({ ...boxes, shipments: [], boxes: [] }).find((t) => t.id === 'shipments')?.count).toBe(0)
    expect(sendTabs(plan(), { packedBoxes: 5 }).find((t) => t.id === 'shipments')?.count).toBe(2)
  })

  it('a closed plan: every step done', () => {
    expect(sendRail(plan({ status: 'CLOSED' }), OPTS).every((s) => s.state === 'done')).toBe(true)
  })

  it('a booked send: what it cost under Price, who takes it where under Book', () => {
    const p = plan({
      status: 'LABELS', step: 'LABELS', choice: { placementOptionId: 'a', transport: [] } as unknown as FbaPlanView['choice'],
      options: { readAt: iso(NOW), expiresAt: null, placements: [{ placementOptionId: 'a' }, { placementOptionId: 'b' }] } as unknown as FbaPlanView['options'],
      shipments: [shipment({ transport: { carrierName: 'UPS' } as never }), shipment({ id: 's2', destinationFc: 'FCO1' })],
      costs: { basis: 'CONFIRMED', total: 23.4, currency: 'EUR' } as unknown as FbaPlanView['costs'],
    })
    expect(optionName(p)).toBe('Option A')
    expect(sendRail(p, OPTS)[1].note).toBe('€23.40')
    expect(sendRail(p, OPTS)[2].note).toBe('UPS · MXP5, FCO1')
    // No cost known (an own carrier): the step stays without a line, never "€0.00".
    expect(sendRail({ ...p, costs: { basis: 'CONFIRMED', total: null, currency: null } as unknown as FbaPlanView['costs'] }, OPTS)[1].note).toBeUndefined()
  })
  it('everything left: the step says the boxes are on the way, not only "Amazon"', () => {
    expect(sendRail(plan({ status: 'SHIPPED', step: null, shipments: [shipment({ shippedAt: iso(NOW) })] }), OPTS)[4].note).toBe('On the way')
  })
})

describe('the draft: one list and one button, nothing asked twice', () => {
  it('says before the press what it does', () => {
    expect(priceWords({ units: 36, from: 'IT-MAIN', writesOn: true })).toEqual({ off: false, text: 'Holds 36 units at IT-MAIN. Free to cancel until you book.' })
    expect(priceWords({ units: 1, from: 'IT-MAIN', writesOn: null })).toEqual({ off: false, text: 'Holds 1 unit at IT-MAIN. Free to cancel until you book.' })
  })
  it('sending switched off on the server: said BEFORE the press, with what the press still does', () => {
    expect(priceWords({ units: 36, from: 'IT-MAIN', writesOn: false })).toEqual({
      off: true, text: 'Nothing goes to Amazon: sending is switched off on the server. The button only holds 36 units at IT-MAIN; the send waits.',
    })
  })
  it('a weight that will be saved on the product is said first, also while sending is switched off', () => {
    const saves = 'Saves 1.9 kg as the unit weight of 4 SKUs.'
    expect(priceWords({ units: 36, from: 'IT-MAIN', writesOn: true, saves })?.text).toBe(`${saves} Holds 36 units at IT-MAIN. Free to cancel until you book.`)
    expect(priceWords({ units: 36, from: 'IT-MAIN', writesOn: false, saves })?.text).toContain(saves)
  })
  it('a held button says why where everybody sees it: a phone has no hover', () => {
    const does = { off: false, text: 'Holds 36 units at IT-MAIN. Free to cancel until you book.' }
    expect(beforeWords(null, does)).toBe(does)
    expect(beforeWords('Type the unit weight of 4 SKUs', does)).toEqual({ off: true, text: 'Type the unit weight of 4 SKUs.' })
    expect(beforeWords('Fill Settings › Company.', null)).toEqual({ off: true, text: 'Fill Settings › Company.' })
  })
  it('no units yet: nothing to say about a hold', () => {
    expect(priceWords({ units: 0, from: 'IT-MAIN', writesOn: true })).toBeNull()
  })
  it('a draft shows its one list: no tabs beside it', () => {
    expect(sendTabs(plan({ status: 'DRAFT' }))).toEqual([])
  })
})

describe('the tabs (F58)', () => {
  it('Now · SKUs n · Boxes n · Costs · Activity', () => {
    expect(sendTabs(plan())).toEqual([
      { id: 'overview', label: 'Now' }, { id: 'skus', label: 'SKUs', count: 5 }, { id: 'shipments', label: 'Boxes', count: 2 },
      { id: 'costs', label: 'Costs' }, { id: 'timeline', label: 'Activity' },
    ])
  })
  it('an old ?tab= lands on its section; anything else on Now', () => {
    expect(sendTabOf('shipments')).toBe('shipments')
    expect(sendTabOf('costs')).toBe('costs')
    expect(sendTabOf('nope')).toBe('overview')
    expect(sendTabOf(null)).toBe('overview')
  })
})

describe('the state pill and Now (F59)', () => {
  it('pill words per state', () => {
    expect(sendPill(plan(), OPTS)).toEqual({ words: 'Waiting for Amazon', tone: 'neutral' })
    expect(sendPill(plan({ status: 'FAILED' }), OPTS)).toEqual({ words: 'Failed', tone: 'danger' })
    expect(sendPill(plan({ status: 'WAITING_FOR_CHOICE' }), OPTS)).toEqual({ words: 'Ready to book', tone: 'warning' })
    expect(sendPill(plan(), { ...OPTS, unknown: true })).toEqual({ words: 'Outcome unknown', tone: 'warning' })
    const transit = plan({ status: 'SHIPPED', shipments: [shipment({ shippedAt: iso(NOW) }), shipment({ id: 's2' })] })
    expect(sendPill(transit, OPTS)).toEqual({ words: 'In transit · 1 of 2', tone: 'info' })
  })

  it('Now titles', () => {
    expect(sendNowTitle(plan())).toBe('Now · Amazon is working')
    expect(sendNowTitle(plan({ status: 'WAITING_FOR_CHOICE' }))).toBe('Now · book it')
    // Expired prices cannot be booked.
    expect(sendNowTitle(plan({ status: 'WAITING_FOR_CHOICE', can: { ...plan().can, newOptions: true } }))).toBe('Now · ask Amazon again')
    expect(sendNowTitle(plan({ status: 'DRAFT' }))).toBe('Now · what goes to Amazon')
  })

  it('Amazon is working: the parts of the step and the next check', () => {
    expect(sendWait(plan(), NOW)).toEqual({
      title: 'Amazon is working out where it goes',
      parts: [
        { words: 'Plan', state: 'done' }, { words: 'Packing', state: 'done' }, { words: 'Boxes', state: 'done' },
        { words: 'Where it goes', state: 'current' }, { words: 'Carrier prices', state: 'todo' },
      ],
      line: 'Step 4 of 5 · next check in 4 s. You can close this window. The bell tells you when the price is there.',
    })
    expect(sendWait(plan({ status: 'WAITING_FOR_CHOICE' }), NOW)).toBeNull()
    expect(sendWait(plan({ nextCheckAt: iso(NOW - 1_000) }), NOW)?.line).toBe('Step 4 of 5. You can close this window. The bell tells you when the price is there.')
    // After the booking the next thing the bell names is the labels.
    expect(sendWait(plan({ status: 'LABELS', step: 'LABELS', nextCheckAt: null }), NOW)?.line).toBe('You can close this window. The bell tells you when the labels are there.')
  })

  it('Amazon refused a step: Amazon\'s words, the operation id, never rewritten', () => {
    const failed = plan({
      status: 'FAILED', step: 'BOXES', problems: [{ code: 'X', message: 'Box dimension exceeds 63.5 cm', severity: 'ERROR' }] as FbaPlanView['problems'],
      steps: [{ step: 'BOXES', call: null, operationId: '7c1e9b', shipmentId: 's1', startedAt: '2026-12-14T09:41:00Z', finishedAt: '2026-12-14T09:42:00Z', result: 'FAILED', problems: [], note: null }],
    })
    expect(sendRefusal(failed, OPTS)).toEqual({
      title: 'Amazon refused the boxes',
      text: 'FBA15K…U000014: "Box dimension exceeds 63.5 cm" (operation 7c1e…, 10:42). Nothing was confirmed.',
    })
    expect(sendRefusal(plan(), OPTS)).toBeNull()
  })

  it('a booking without a clear answer is not "refused": Nexus\'s own words; booked after all = it says so', () => {
    const entry = (over: object) => ({ step: 'CONFIRM', call: 'confirmTransportationOptions', operationId: null, shipmentId: null, startedAt: '2026-12-14T09:12:00Z', finishedAt: null, result: null, problems: [], note: null, ...over })
    const at = (message: string, ...steps: object[]) => plan({ status: 'FAILED', step: 'CONFIRM', message, steps: steps as FbaPlanView['steps'] })
    const notThere = entry({ result: 'FAILED', problems: [{ code: 'NOT_AT_AMAZON', message: 'x', severity: 'WARNING', details: null }] })
    const refusedRead = entry({ call: null, result: 'FAILED', problems: [{ code: 'X', message: 'No access.', severity: 'ERROR', details: null }] })
    expect(sendRefusal(at('not there now', notThere), OPTS)).toEqual({ title: 'Amazon gave no clear answer', text: 'not there now' })
    expect(sendRefusal(at('not known yet', entry({ unclear: true }), refusedRead), OPTS)).toEqual({ title: 'Amazon gave no clear answer', text: 'not known yet' })
    expect(sendRefusal(at('booked late', notThere, entry({ result: 'SUCCESS' })), OPTS)).toEqual({ title: 'Amazon did book the carrier', text: 'booked late' })
    // Amazon's own no to a later try keeps Amazon's words.
    expect(sendRefusal(at('No such carrier.', notThere, entry({ result: 'FAILED', problems: [{ code: 'X', message: 'No such carrier.', severity: 'ERROR', details: null }] })), OPTS)).toMatchObject({ title: 'Amazon refused the pick' })
  })

  it('outcome unknown and refresh failed words', () => {
    expect(unknownWords('UPS was booked', NOW, OPTS)).toEqual({
      title: 'We do not know yet if UPS was booked',
      text: 'The answer never came (10:42). Press it again: the same request cannot run twice.',
    })
    expect(refreshWords(NOW - 90 * 60_000, OPTS)).toBe('The numbers below are from 09:12. Buttons still work and check the server first.')
  })

  it('short ids as on the board', () => {
    expect(shortId('FBA15K2XQU000014')).toBe('FBA15K…U000014')
    expect(shortId('FBA15K2XQ7RM')).toBe('FBA15K2XQ7RM')
    expect(shortTracking('1Z999AA10123450121')).toBe('1Z…0121')
  })
})

describe('SKUs · Boxes · Costs (F58)', () => {
  it('SKUs: units, who preps, barcode, cases', () => {
    expect(casesWords({ cases: [{ cases: 2, unitsPerCase: 24 }], looseUnits: 4, quantity: 52 })).toBe('2 × 24 + 4 loose')
    expect(casesWords({ cases: [], looseUnits: 9, quantity: 9 })).toBe('9 loose')
    const [first] = sendSkuRows(plan())
    expect(first).toMatchObject({ sku: 'GALE-JKT-GRY-M', units: '96', whoPreps: 'We prep', barcode: 'FNSKU label', cases: '4 × 24', dangerous: '—' })
    const line = plan().lines[0]!
    expect(sendSkuRows({ lines: [{ ...line, barcodeKind: 'MAKER_EAN', dangerousGoods: true, newOnFba: true }] })[0]).toMatchObject({ barcode: 'Maker’s barcode · new at Amazon', dangerous: 'Yes' })
    expect(sendSkuRows({ lines: [{ ...line, barcodeKind: 'FNSKU_LABEL', dangerousGoods: false, newOnFba: false }] })[0]).toMatchObject({ barcode: 'FNSKU label', dangerous: 'No' })
  })

  it('Boxes: numbered 1…n, contents, FC, weighed kg, size, tracking', () => {
    const p = plan({ shipments: [shipment({ tracking: { boxes: [{ boxId: 'b1', trackingId: '1Z999AA10123450121' }], sentAt: null } })] })
    expect(sendBoxRows(p)[0]).toEqual({ id: 's1:b1', n: 1, contents: 'GALE-JKT-GRY-M × 24', fc: 'MXP5', weighed: '14.9', size: '60 × 40 × 35', tracking: '1Z…0121' })
    expect(sendBoxRows(p)[1]).toMatchObject({ n: 2, tracking: '—' })
  })

  it('Costs: at placement from the server, booked from the quotes, settled from Amazon’s settlement', () => {
    const p = plan({
      costs: { currency: 'EUR', mixedCurrency: false, basis: 'CONFIRMED', packing: 0, placementFees: 0, placementDiscounts: 0, carrier: 231.4, total: 231.4, units: 217, perUnit: 1.07, ownCarrier: false, options: [] },
      shipments: [shipment({ transport: { transportationOptionId: 't', carrierName: 'UPS', carrierCode: null, shippingMode: 'SP', shippingSolution: 'AMAZON_PARTNERED_CARRIER', deliveryWindow: null, quote: { amount: 231.4, currency: 'EUR' } } })],
    })
    const rows = sendCostRows(p)
    expect(rows.map((r) => r.label)).toEqual(['Placement', 'Carrier · UPS partnered', 'Prep by Amazon', 'Box content (API)', 'Item labels by Amazon', 'Total'])
    expect(rows[1]).toMatchObject({ placement: '€231.40', booked: '€231.40', settled: '—' })
    expect(rows[5]).toMatchObject({ placement: '€231.40', booked: '€231.40', settled: '—', total: true })
    // Amazon took more than was booked, and a charge of a kind the board has no row for.
    const none = { currency: null, settledAt: null, lines: 0, expectedCents: null, expectedBasis: null, diffCents: null, reRatedUp: null, settledCents: null }
    const settled = {
      kinds: [{ ...none, kind: 'placement' as const }, { ...none, kind: 'transport' as const, settledCents: 24360, currency: 'EUR', settledAt: '2026-12-16T00:00:00Z', diffCents: 1220, reRatedUp: true },
        { ...none, kind: 'prep' as const }, { ...none, kind: 'labels' as const }, { ...none, kind: 'other' as const, settledCents: 90, currency: 'EUR' }],
      totalCents: 24450, currency: 'EUR', settledAt: '2026-12-16T00:00:00Z', reportsRead: 1, reRatedUp: ['transport' as const], toleranceCents: 100, comingLater: [],
    }
    const paid = sendCostRows({ ...p, settled })
    expect(paid.map((r) => [r.id, r.settled])).toEqual([['placement', '—'], ['carrier', '€243.60 · €12.20 more'], ['prep', '—'], ['boxContent', '—'], ['itemLabels', '—'], ['other', '€0.90'], ['total', '€244.50']])
    expect(settledNote({ status: 'CLOSED', settled }, 'Europe/Rome')).toBe('Settled by Amazon up to 16 Dec.')
    expect(settledNote({ status: 'CLOSED', settled: { ...settled, settledAt: null, comingLater: [{ field: 'settled', words: 'Amazon settles about every two weeks.' }] } })).toBe('Amazon settles about every two weeks.')
    expect(settledNote({ status: 'DRAFT', settled: undefined })).toBeNull()
  })
})

describe('a way to pack with an Amazon fee (Owner, 2026-12-17)', () => {
  const offered = { packingOptionId: 'po-1', feeCents: 1250, currency: 'EUR' as const }
  const stop = (over: Partial<FbaPlanView> = {}) => plan({
    status: 'FAILED', step: 'PACK', packingFee: { offered }, message: 'Amazon has no free way to pack this send: the cheapest costs €12.50. Only the Owner accepts it. Nothing is booked.',
    problems: [{ code: 'PACKING_FEE', message: 'the same', severity: 'WARNING', details: null }], ...over,
  })

  it('a warning, never "Amazon refused"; one button that names the price', () => {
    expect(sendRefusal(stop())).toBeNull()
    expect(sendPill(stop(), { now: NOW })).toEqual({ words: 'Packing fee', tone: 'warning' })
    expect(sendNowTitle(stop())).toBe('Now · accept the packing fee or cancel')
    expect(sendStep(stop())).toEqual({ index: 1, who: 'you' })
    expect(packingFeeStop(stop())).toEqual({
      title: 'Amazon wants €12.50 to pack this send',
      text: 'Amazon has no free way to pack this send: the cheapest costs €12.50. Only the Owner accepts it. Nothing is booked.',
      accept: { label: 'Accept €12.50 and go on', title: 'Accept the packing fee of €12.50?', price: offered },
    })
    const gbp = { packingOptionId: 'po-1', feeCents: 500, currency: 'GBP' }
    expect(packingFeeStop(stop({ packingFee: { offered: gbp } }))).toMatchObject({ title: 'Amazon wants GBP 5.00 to pack this send', accept: { label: 'Accept GBP 5.00 and go on', price: gbp } })
    expect(PACKING_FEE_ASK.aside).toMatch(/exactly this price.*another price it stops.*No carrier is booked now/)
  })

  it('no clear price: nothing to accept, only a cancel', () => {
    const none = stop({ packingFee: { offered: null } })
    expect(packingFeeStop(none)).toMatchObject({ title: 'Amazon names no clear price for packing this send', text: expect.stringContaining('Cancel the send'), accept: null })
    expect(sendNowTitle(none)).toBe('Now · cancel the send')
  })

  it('held with the reason for a person who is not the Owner; any other failed send is as before', () => {
    expect([packingFeeHeld(false), packingFeeHeld(true), packingFeeHeld(null)]).toEqual(['Only the Owner accepts an Amazon fee', null, null])
    const other = plan({ status: 'FAILED', step: 'PACK', packingFee: null, message: 'No.' })
    expect(packingFeeStop(other)).toBeNull()
    expect(sendPill(other, { now: NOW })).toEqual({ words: 'Failed', tone: 'danger' })
    expect(sendRefusal(other)).not.toBeNull()
  })
})

describe('no code names on screen', () => {
  it('the SKU note and the label words name no call and no API', () => {
    expect(SEND_SKU_NOTE).not.toMatch(/setPrep|API/)
  })
})
