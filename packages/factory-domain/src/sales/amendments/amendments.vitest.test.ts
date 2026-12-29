import { describe, expect, it } from 'vitest'
import { amendmentDiff, amendmentProblems, amendStateProblem, amountMoves, changeOfMoney, customerAsked, leftOutOf, nextRevision, snapshotOf, totalGoesUp, type AmendableLine, type SnapshotHeader, type SnapshotLine } from './amendments' // B-OL-005: + amountMoves, customerAsked, totalGoesUp
import { AUTOMATIC_REASONS, isAutomaticReason, reasonOr } from './reasons' // B-OL-004
import { putBackReasonWords, requestReasonWords, serverReasonOf, SERVER_REASON_CODES } from './reasons' // B-OC-012
import { PRICE_REASONS, reasonForCustomer, reasonHandedOn, reasonSaid, reasonWithoutTyped, splitReasonWords } from './reasons'

const header: SnapshotHeader = { customerRef: 'PO-1', requestedDate: null, promiseDate: '2026-12-20', paymentTerms: 'Bonifico', currency: 'EUR', taxMode: 'IT_B2B', netAmount: 624_000, vatAmount: 137_280, grossAmount: 761_280 }
const blk: SnapshotLine = {
  id: 'L1',
  seq: 10,
  kind: 'SIZE_GRID',
  styleId: 'S',
  colourwayId: 'BLK',
  description: 'Jacket BLK',
  note: null,
  quantity: 8,
  unitPrice: '450',
  netAmount: 360_000,
  vatRatePct: '22.00',
  vatAmount: 79_200,
  closedShortQuantity: null,
  sizes: [
    { size: '50', quantity: 2, unitPrice: null },
    { size: '52', quantity: 4, unitPrice: null },
    { size: '54', quantity: 2, unitPrice: null },
  ],
}
const red: SnapshotLine = { ...blk, id: 'L2', seq: 20, colourwayId: 'RED', description: 'Jacket RED', quantity: 6, unitPrice: '440', netAmount: 264_000, vatAmount: 58_080, sizes: [{ size: '52', quantity: 6, unitPrice: null }] }

describe('the snapshot and the difference (SAL-217)', () => {
  it('lists lines added, removed and changed, sizes old → new and the money change', () => {
    const before = snapshotOf(header, [red, blk])
    expect(before.lines.map((line) => line.id)).toEqual(['L1', 'L2'])
    const changed: SnapshotLine = { ...blk, quantity: 10, netAmount: 450_000, sizes: [{ size: '50', quantity: 2, unitPrice: null }, { size: '52', quantity: 6, unitPrice: null }, { size: '54', quantity: 2, unitPrice: null }] }
    const added: SnapshotLine = { ...blk, id: 'N1', seq: 30, colourwayId: 'TAN', quantity: 2, netAmount: 90_000, sizes: [{ size: '48', quantity: 2, unitPrice: null }] }
    const after = snapshotOf({ ...header, netAmount: 540_000, grossAmount: 658_800, requestedDate: '2026-12-01' }, [changed, added])
    const diff = amendmentDiff(before, after)
    expect(diff.lines.map((line) => [line.change, line.lineId, line.piecesBefore, line.piecesAfter])).toEqual([
      ['CHANGED', 'L1', 8, 10],
      ['REMOVED', 'L2', 6, 0],
      ['ADDED', 'N1', 0, 2],
    ])
    expect(diff.lines[0]!.sizes).toEqual([{ size: '52', before: 4, after: 6 }])
    expect(diff.header).toEqual([{ field: 'requestedDate', before: null, after: '2026-12-01' }])
    expect([diff.netBefore, diff.netAfter, diff.reacceptanceNeeded, diff.empty]).toEqual([624_000, 540_000, true, false])
  })

  it('a price change alone is a change; the same order is no change and needs no new acceptance', () => {
    const before = snapshotOf(header, [blk])
    const priced = amendmentDiff(before, snapshotOf(header, [{ ...blk, unitPrice: '455' }]))
    expect(priced.lines[0]).toMatchObject({ change: 'CHANGED', unitPrice: { before: '450', after: '455' }, sizes: [] })
    expect(priced.reacceptanceNeeded).toBe(false)
    expect(amendmentDiff(before, snapshotOf(header, [blk])).empty).toBe(true)
  })
})

describe('what an amendment may do (SAL-209)', () => {
  const current: AmendableLine[] = [
    { id: 'L1', seq: 10, kind: 'SIZE_GRID', closedShort: false, sizes: blk.sizes, inWorkOrders: new Map([['52', 4]]) },
    { id: 'L2', seq: 20, kind: 'SIZE_GRID', closedShort: false, sizes: red.sizes, inWorkOrders: new Map() },
    { id: 'L3', seq: 30, kind: 'SIZE_GRID', closedShort: true, sizes: red.sizes, inWorkOrders: new Map() },
  ]

  it('only while nothing shipped', () => {
    expect(amendStateProblem('IN_PRODUCTION')).toBeNull()
    expect(amendStateProblem('PARTLY_SHIPPED')).toMatch(/its lines no longer change/)
    // owr-ov-a39a48 (BLOCKS A39, a bug): an order waiting for a yes is amended too (nothing of it was made or shipped).
    expect(amendStateProblem('PENDING_APPROVAL')).toBeNull()
    for (const status of ['CANCELLED', 'CLOSED', 'SHIPPED', 'DELIVERED'] as const) expect(amendStateProblem(status), status).toMatch(/its lines no longer change/)
  })

  it('no reason needed (B-OL-004); under what work orders make is allowed (B-SA-042); a line closed short is never left out (B-OP-014: one in work orders is)', () => {
    const problems = amendmentProblems({
      status: 'CONFIRMED',
      reason: ' ',
      current,
      lines: [
        { id: 'L1', sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 3 }] },
        { id: 'L3', sizes: [{ size: '52', quantity: 2 }] },
        { styleId: 'S', sizes: [{ size: '50', quantity: 1 }] },
        { id: 'L9' },
      ],
    })
    // B-SA-042 (P6', R1): line 0 lowers size 52 under what work orders make (4, 3 asked): allowed now, the gap goes to the work order.
    // B-OL-004 (D2): a blank reason is no problem any more (the server stores the automatic words).
    expect(problems.map((issue) => issue.path)).toEqual(['body/lines/1/sizes', 'body/lines/2/colourwayId', 'body/lines/3/id'])
    expect(problems.some((issue) => issue.message.includes('work orders already make'))).toBe(false)
    const removal = amendmentProblems({ status: 'CONFIRMED', reason: 'Customer asked.', current, lines: [{ id: 'L2' }] })
    // B-OP-014: line 10 (in work orders) left out is closed short, not refused; line 30 (closed short already) still is.
    expect(removal.map((issue) => issue.message)).toEqual(['Line 30 is closed short: reopen it before removing it.'])
    expect(amendmentProblems({ status: 'CONFIRMED', reason: 'Customer asked.', current, lines: [{ id: 'L1' }, { id: 'L2', sizes: [{ size: '52', quantity: 4 }] }, { id: 'L3' }] })).toEqual([])
  })

  it("owr-ov-a5 (BLOCKS A40): the office's own amendment may name another colour or product for a kept line; a closed-short line never; off: as before", () => {
    const restyled = [{ id: 'L1' }, { id: 'L2', colourwayId: 'TAN' }, { id: 'L3' }]
    // Off (a customer's request carried out, a split, a put-back): a line keeps its style and colourway.
    expect(amendmentProblems({ status: 'CONFIRMED', reason: 'x', current, lines: restyled }).map((issue) => issue.message)).toEqual(['A line keeps its style and colourway: remove it and add a new line for another one.'])
    // On: the API decides (before print it is a warning passed with a reason; once work orders make it, a stop).
    expect(amendmentProblems({ status: 'CONFIRMED', reason: 'x', current, lines: restyled, restyle: true })).toEqual([])
    expect(amendmentProblems({ status: 'CONFIRMED', reason: 'x', current, lines: [{ id: 'L1' }, { id: 'L2' }, { id: 'L3', styleId: 'OTHER' }], restyle: true }).map((issue) => issue.message)).toEqual([
      'This line is closed short: reopen it first.',
    ])
    const unit: AmendableLine[] = [{ id: 'U1', seq: 10, kind: 'MADE_TO_MEASURE', closedShort: false, sizes: [], inWorkOrders: new Map() }]
    expect(amendmentProblems({ status: 'CONFIRMED', reason: 'x', current: unit, lines: [{ id: 'U1', colourwayId: 'TAN' }], restyle: true }).map((issue) => issue.path)).toEqual(['body/lines/0/colourwayId'])
  })

  // ── B-OL-004 (order lines plan D2; 18 F22) ──
  it('B-OL-004: a reason is optional — none or blank is fine, one too long is refused; the automatic words per act', () => {
    const lines = [{ id: 'L1' }, { id: 'L2' }, { id: 'L3' }]
    expect(amendmentProblems({ status: 'CONFIRMED', reason: undefined, current, lines })).toEqual([])
    expect(amendmentProblems({ status: 'CONFIRMED', reason: '   ', current, lines })).toEqual([])
    expect(amendmentProblems({ status: 'CONFIRMED', reason: 'x'.repeat(1001), current, lines }).map((issue) => issue.path)).toEqual(['body/reason'])
    expect(reasonOr('amend', undefined)).toBe('Changed on the order page.')
    expect(reasonOr('close', '  ')).toBe('Closed on the order page.')
    expect(reasonOr('reopen', null)).toBe('Reopened on the order page.')
    expect(reasonOr('promise', '')).toBe('Date changed on the order page.')
    expect(reasonOr('amend', '  The customer asked by phone. ')).toBe('The customer asked by phone.')
    for (const words of Object.values(AUTOMATIC_REASONS)) expect(isAutomaticReason(words)).toBe(true)
    expect(isAutomaticReason('The customer asked by phone.')).toBe(false)
    expect(isAutomaticReason(null)).toBe(false)
  })
  // ── end B-OL-004 ──

  // ── B-OL-005 (order lines plan D3; 18 F10) ──
  it('B-OL-005: the customer is asked when ticked; not said, only when what it pays goes up (a higher net, or a fee)', () => {
    const up = { netBefore: 100_000, netAfter: 120_000 }
    const down = { netBefore: 120_000, netAfter: 100_000 }
    const same = { netBefore: 100_000, netAfter: 100_000 }
    // The default: up asks, down and same do not (before, every change of the net asked — a lower one too).
    expect([customerAsked(undefined, up), customerAsked(undefined, down), customerAsked(null, same)]).toEqual([true, false, false])
    // A fee (a priced change's, CHARGE's) is what the customer pays too: asked by default, even with a lower net.
    expect(customerAsked(undefined, { ...down, feeAmount: 2_500 })).toBe(true)
    expect(customerAsked(undefined, { ...same, feeAmount: null })).toBe(false)
    // The office's tick decides either way.
    expect([customerAsked(true, same), customerAsked(false, up), customerAsked(true, down)]).toEqual([true, false, true])
    // The preview's flags: the amount moves (every writer) and which way (the price grain only).
    expect([amountMoves(up), amountMoves(down), amountMoves(same), amountMoves({ ...same, feeAmount: 100 })]).toEqual([true, true, false, true])
    expect([totalGoesUp(up), totalGoesUp(down), totalGoesUp(same), totalGoesUp({ ...same, feeAmount: 100 })]).toEqual([true, false, false, true])
  })
  // ── end B-OL-005 ──

  it('numbers amendments one after another', () => {
    expect(nextRevision([])).toBe(1)
    expect(nextRevision([1, 3, 2])).toBe(4)
  })

  it('B-SA-042: one made to measure keeps its size and its piece, under work orders or not; its price alone may change', () => {
    const unit: AmendableLine = { id: 'U1', seq: 40, kind: 'MADE_TO_MEASURE', closedShort: false, sizes: [{ size: '52', quantity: 1 }], inWorkOrders: new Map([['', 1]]) }
    const problems = amendmentProblems({ status: 'IN_PRODUCTION', reason: 'Fewer', current: [unit], lines: [{ id: 'U1', sizes: [{ size: '52', quantity: 0 }] }] })
    const stays = 'This line is made to measure for one person: its size and its piece stay. Its price may change.'
    expect(problems.map((issue) => issue.message)).toEqual([stays])
    const of = (line: object, over: Partial<AmendableLine> = {}) => amendmentProblems({ status: 'IN_PRODUCTION', reason: 'Made-up: another price', current: [{ ...unit, ...over }], lines: [{ id: 'U1', ...line }] }).map((issue) => issue.message)
    expect(of({ unitPrice: '480' })).toEqual([])
    expect(of({ unitPrice: '480', sizes: [{ size: '52', quantity: 1 }] })).toEqual([])
    // Put back as it was: named with no sizes, when it has none.
    expect(of({ unitPrice: '480', sizes: [] }, { sizes: [] })).toEqual([])
    expect(of({ unitPrice: '480', sizes: [{ size: '54', quantity: 1 }] })).toEqual([stays])
    expect(of({ sizes: [{ size: '52', quantity: 1, unitPrice: '480' }] })).toEqual([stays])
    expect(of({ unitPrice: '480' }, { closedShort: true })).toEqual(['This line is closed short: reopen it first.'])
  })
})

// ── B-OP-014 (order page plan N1), R6 (owner round 2026-12-17): a line left out is taken out — closed in the same command, never deleted ──
describe('B-OP-014: a line left out of an amendment', () => {
  const current: AmendableLine[] = [
    { id: 'L1', seq: 10, kind: 'SIZE_GRID', closedShort: false, sizes: blk.sizes, inWorkOrders: new Map([['52', 4]]) },
    { id: 'L2', seq: 20, kind: 'SIZE_GRID', closedShort: false, sizes: red.sizes, inWorkOrders: new Map() },
    { id: 'L4', seq: 40, kind: 'SIZE_GRID', closedShort: false, sizes: red.sizes, inWorkOrders: new Map() },
  ]

  it('is closed whether work orders make it or nothing refers to it: no line is ever deleted', () => {
    expect(leftOutOf({ current, lines: [{ id: 'L2' }] })).toEqual(['L1', 'L4'])
    expect(leftOutOf({ current, lines: [{ id: 'L1' }, { id: 'L2' }, { id: 'L4' }] })).toEqual([])
    // Nothing refuses it any more: the amendment's own checks pass.
    expect(amendmentProblems({ status: 'IN_PRODUCTION', reason: 'The customer drops the black.', current, lines: [{ id: 'L2' }, { id: 'L4' }] })).toEqual([])
  })

  it('a made-to-measure unit is never left out (cancel it instead), in work orders or not', () => {
    const unit: AmendableLine = { id: 'U1', seq: 50, kind: 'MADE_TO_MEASURE', closedShort: false, sizes: [{ size: '52', quantity: 1 }], inWorkOrders: new Map([['', 1]]) }
    expect(amendmentProblems({ status: 'IN_PRODUCTION', reason: 'Fewer', current: [...current, unit], lines: [{ id: 'L1' }, { id: 'L2' }, { id: 'L4' }] }).map((issue) => issue.message)).toEqual([
      'Line 50 is made to measure for one person: a change never leaves it out. Close the line instead.',
    ])
  })

  it('the diff names a line closed short by the amendment REMOVED, what is left of it to 0, its money kept on the line', () => {
    const before = snapshotOf(header, [blk, red])
    const after = snapshotOf(header, [{ ...blk, closedShortQuantity: 8 }, red])
    const diff = amendmentDiff(before, after)
    expect(diff.lines).toEqual([
      {
        change: 'REMOVED',
        lineId: 'L1',
        seq: 10,
        styleId: 'S',
        colourwayId: 'BLK',
        piecesBefore: 8,
        piecesAfter: 0,
        sizes: [
          { size: '50', before: 2, after: 0 },
          { size: '52', before: 4, after: 0 },
          { size: '54', before: 2, after: 0 },
        ],
        unitPrice: null,
        netBefore: 360_000,
        netAfter: 360_000,
        textChanged: false,
        closedShort: true,
        reopened: false,
      },
    ])
    // Closing short moves no money (a closed line is not billed): the customer is not asked to accept again; it is a change.
    expect([diff.reacceptanceNeeded, diff.empty]).toEqual([false, false])
    // A line closed short before and after (reopened by nobody) is no change.
    expect(amendmentDiff(after, after).empty).toBe(true)
    // An ordinary removal and change say closedShort false.
    expect(amendmentDiff(before, snapshotOf(header, [red])).lines[0]).toMatchObject({ change: 'REMOVED', closedShort: false, netAfter: 0 })
  })

  it('a put-back reopens it: the diff names it CHANGED and reopened, what was left of it back (0 → its sizes)', () => {
    const closed = snapshotOf(header, [{ ...blk, closedShortQuantity: 8 }, red])
    const diff = amendmentDiff(closed, snapshotOf(header, [blk, red]))
    expect(diff.lines).toEqual([
      expect.objectContaining({ change: 'CHANGED', lineId: 'L1', piecesBefore: 0, piecesAfter: 8, closedShort: false, reopened: true, sizes: [{ size: '50', before: 0, after: 2 }, { size: '52', before: 0, after: 4 }, { size: '54', before: 0, after: 2 }], unitPrice: null, netBefore: 360_000, netAfter: 360_000 }),
    ])
    expect(diff.empty).toBe(false)
  })
})
// ── end B-OP-014 ──

// ── B-OC-012 (order changes tab R8): the server's own reason words, read back by one recognizer (no column) ──
describe('B-OC-012: serverReasonOf — the automatic words, an accepted request, a put-back; anything typed is null', () => {
  it('reads the writers’ own templates back', () => {
    const table: readonly (readonly [string | null | undefined, string | null])[] = [
      [AUTOMATIC_REASONS.amend, 'AUTOMATIC'],
      [`  ${AUTOMATIC_REASONS.promise}  `, 'AUTOMATIC'],
      [requestReasonWords({ kind: 'CHANGE', reasonCode: null, askedOn: '2026-11-19', reason: null }), 'REQUEST'],
      [requestReasonWords({ kind: 'CHANGE', reasonCode: null, askedOn: '2026-11-19', reason: 'Made-up: two fewer in 52.' }), 'REQUEST'],
      [requestReasonWords({ kind: 'CANCEL', reasonCode: 'NO_LONGER_NEEDED', askedOn: '2026-11-19', reason: null }), 'REQUEST'],
      [putBackReasonWords(2, 'CUSTOMER_REFUSED'), 'PUT_BACK'],
      [putBackReasonWords(12, 'YES_REFUSED'), 'PUT_BACK'],
      [putBackReasonWords(3, 'CUSTOMER_SILENT'), 'PUT_BACK'], // B-OC-013
      ['Made-up: the customer phoned, one more jacket.', null],
      ["The customer's change request came by phone", null],
      ['', null],
      [null, null],
      [undefined, null],
    ]
    for (const [reason, code] of table) expect(serverReasonOf(reason), String(reason)).toBe(code)
    expect(SERVER_REASON_CODES).toEqual(['AUTOMATIC', 'REQUEST', 'PUT_BACK'])
  })

  it('the templates say what the writers wrote before (one source, the words unchanged)', () => {
    expect(requestReasonWords({ kind: 'CHANGE', reasonCode: null, askedOn: '2026-11-19', reason: 'Made-up: two fewer.' })).toBe("The customer's change request of 2026-11-19 from the portal: Made-up: two fewer.")
    expect(requestReasonWords({ kind: 'CANCEL', reasonCode: 'NO_LONGER_NEEDED', askedOn: '2026-11-19', reason: null })).toBe("The customer's cancel request (NO_LONGER_NEEDED) of 2026-11-19 from the portal")
    expect(putBackReasonWords(2, 'YES_REFUSED')).toBe('Put back as before version 2: its yes was refused.')
    expect(putBackReasonWords(2, 'CUSTOMER_REFUSED')).toBe('Put back as before version 2: the customer refused it.')
    // B-OC-013 (Owner D5): silence is not a yes — restored after the customer's ask expired.
    expect(putBackReasonWords(2, 'CUSTOMER_SILENT')).toBe('Put back as before version 2: the customer did not answer in time.')
  })
})
// ── end B-OC-012 ──

describe('the reason as the customer reads it', () => {
  it('leaves out every reason the server wrote for the office; a typed one is said as typed', () => {
    const ours = [...Object.values(AUTOMATIC_REASONS), ...Object.values(PRICE_REASONS), splitReasonWords(['SO-1', 'SO-2']), putBackReasonWords(2, 'CUSTOMER_REFUSED')]
    expect(ours.map(reasonForCustomer)).toEqual(ours.map(() => ''))
    expect(reasonForCustomer('Leather went up.')).toBe('Leather went up.')
  })
})

describe('a change about money, and why it was made', () => {
  const plain = { priceDeltaLines: null, feeAmount: null }
  const of = (before: readonly SnapshotLine[], after: readonly SnapshotLine[], price: { priceDeltaLines: unknown; feeAmount: number | null } = plain) => changeOfMoney({ before: snapshotOf(header, [...before]), after: snapshotOf(header, [...after]), ...price })
  const more: SnapshotLine = { ...blk, quantity: 9, netAmount: 405_000, sizes: [{ size: '50', quantity: 3, unitPrice: null }, ...blk.sizes.slice(1)] }
  const charge: SnapshotLine = { ...blk, id: 'F1', seq: 90, kind: 'FEE', quantity: 1, unitPrice: '40', netAmount: 4_000, sizes: [] }
  it('a price moved, a charge added or taken off, a price of its own: yes; more pieces, another product, other words: no', () => {
    expect(of([blk], [{ ...blk, unitPrice: '430' }])).toBe(true)
    expect(of([blk], [{ ...blk, sizes: [{ size: '50', quantity: 2, unitPrice: '480' }, ...blk.sizes.slice(1)] }])).toBe(true)
    expect(of([blk], [blk, charge])).toBe(true)
    expect(of([blk, charge], [blk])).toBe(true)
    expect(of([blk], [more], { priceDeltaLines: [], feeAmount: null })).toBe(true)
    expect(of([blk], [more], { priceDeltaLines: null, feeAmount: 0 })).toBe(true)
    expect(of([blk], [more])).toBe(false)
    expect(of([blk], [blk, red])).toBe(false)
    expect(of([blk, red], [blk])).toBe(false)
    expect(of([blk], [{ ...blk, note: 'Made-up note' }])).toBe(false)
    // The sizes alone: one leaves, one comes at the line's price, the same ones in another order. One that comes with a price of its own is money.
    const sized = (sizes: SnapshotLine['sizes'], own: Partial<SnapshotLine> = {}): SnapshotLine => ({ ...blk, quantity: sizes.reduce((sum, size) => sum + size.quantity, 0), ...own, sizes })
    const [s50, s52, s54] = blk.sizes as [SnapshotLine['sizes'][number], SnapshotLine['sizes'][number], SnapshotLine['sizes'][number]]
    expect(of([blk], [sized([s52, s54])])).toBe(false)
    expect(of([blk], [sized([s50, s52, s54, { size: '56', quantity: 1, unitPrice: null }])])).toBe(false)
    expect(of([blk], [sized([s54, s52, s50])])).toBe(false)
    expect(of([blk], [sized([s50, s52, s54, { size: '56', quantity: 1, unitPrice: '480' }])])).toBe(true)
    // A size with a price of its own: it leaves (nothing else moved), or its price goes back to the line's.
    const dear = sized([s50, s52, { size: '60', quantity: 1, unitPrice: '520' }])
    expect(of([dear], [sized([s50, s52])])).toBe(false)
    expect(of([dear], [sized([s50, s52, { size: '60', quantity: 1, unitPrice: null }])])).toBe(true)
  })
  it('without what a person typed: the words of the server stay, a customer’s request stays one', () => {
    expect(reasonWithoutTyped('We take 20 off each.')).toBeNull()
    for (const words of [AUTOMATIC_REASONS.amend, PRICE_REASONS.typed, PRICE_REASONS.back, putBackReasonWords(2, 'CUSTOMER_REFUSED')]) expect(reasonWithoutTyped(words)).toBe(words)
    const asked = { kind: 'CHANGE', reasonCode: null, askedOn: '2026-12-01' }
    expect(reasonWithoutTyped(requestReasonWords({ ...asked, reason: 'Please: 430 each,\nas agreed.' }))).toBe(requestReasonWords({ ...asked, reason: null }))
    expect(reasonWithoutTyped(requestReasonWords({ ...asked, reason: null }))).toBe(requestReasonWords({ ...asked, reason: null }))
    // What goes on to the lines and the work orders: never empty, never typed.
    expect(reasonHandedOn('We take 20 off each.')).toBe(AUTOMATIC_REASONS.amend)
    expect(reasonHandedOn(PRICE_REASONS.typed)).toBe(PRICE_REASONS.typed)
    // They are kept in English: a page that has no words of its own for them says them in the reader's language. What was typed stays.
    for (const words of [...Object.values(AUTOMATIC_REASONS), ...Object.values(PRICE_REASONS)]) expect([reasonSaid(words, 'en'), reasonSaid(words, 'it') === words]).toEqual([words, false])
    expect(reasonSaid('No 50 any more, they were too small.', 'it')).toBe('No 50 any more, they were too small.')
  })
})
