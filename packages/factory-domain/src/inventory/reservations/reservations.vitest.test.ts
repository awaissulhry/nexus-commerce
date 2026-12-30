import { describe, expect, it } from 'vitest'
import {
  availabilityOf,
  consumption,
  demandDone,
  giveBack,
  isDoneWorkOrder,
  issueConflict,
  kindFor,
  openOf,
  OTHER_WORK_WORDS,
  otherWorkOf,
  otherWorkWords,
  releaseReasonProblem,
  releaseRefusal,
  heldLotWarning,
  reserveRefusals,
  systemReleaseReason,
  type HeldReservation,
  type ReserveRequest,
  type StockPart,
} from './rules'

// Made-up stock of one black leather at one site: lot L1 released (hides H1 50, H2 40), lot L2 in quarantine (H3 30).
const STOCK: StockPart[] = [
  { lotId: 'L1', hideId: 'H1', onHand: '50.0000', held: false },
  { lotId: 'L1', hideId: 'H2', onHand: '40.0000', held: false },
  { lotId: 'L2', hideId: 'H3', onHand: '30.0000', held: true },
]

const reservation = (over: Partial<HeldReservation> & { id: string }): HeldReservation => ({
  kind: 'AREA',
  lotId: null,
  hideId: null,
  quantity: '10.0000',
  issuedQuantity: '0.0000',
  workOrderId: 'WO-A',
  salesOrderLineId: null,
  demandOpen: true,
  ...over,
})

const request = (over: Partial<ReserveRequest> & { index: number }): ReserveRequest => ({
  kind: 'AREA',
  lotId: null,
  hideId: null,
  baseQuantity: '10.0000',
  label: 'TEST-LEATHER BLK',
  lotCode: null,
  lotHeld: false,
  hideCode: null,
  baseUom: 'FT2',
  ...over,
})

const holder = (row: HeldReservation) => (row.workOrderId ? `work order ${row.workOrderId}` : 'an order line')

describe('kinds and open quantities', () => {
  it('reserves leather by area or hide, anything else by quantity', () => {
    expect(kindFor('HIDE', false)).toBe('AREA')
    expect(kindFor('HIDE', true)).toBe('HIDE')
    expect(kindFor('LOT', false)).toBe('QUANTITY')
    expect(kindFor('NONE', false)).toBe('QUANTITY')
    expect(kindFor('LOT', true)).toBeNull()
  })

  it('holds what is not issued yet, never below 0', () => {
    expect(openOf({ quantity: '10', issuedQuantity: '3.5' }).toFixed(4)).toBe('6.5000')
    expect(openOf({ quantity: '10', issuedQuantity: '10' }).toFixed(4)).toBe('0.0000')
  })
})

describe('available = on hand − held − reserved', () => {
  it('for the item and colour, and for one lot', () => {
    const held = [reservation({ id: 'R1', quantity: '20' }), reservation({ id: 'R2', lotId: 'L1', quantity: '15', issuedQuantity: '5' })]
    const whole = availabilityOf(STOCK, held)
    expect([whole.onHand, whole.held, whole.reserved, whole.available].map((value) => value.toFixed(4))).toEqual(['120.0000', '30.0000', '30.0000', '60.0000'])
    const lot = availabilityOf(STOCK, held, { lotId: 'L1' })
    expect([lot.onHand, lot.reserved, lot.available].map((value) => value.toFixed(4))).toEqual(['90.0000', '10.0000', '80.0000'])
  })

  it('counts nothing for a done demand, and says when a key is over-reserved', () => {
    expect(availabilityOf(STOCK, [reservation({ id: 'R1', quantity: '500', demandOpen: false })]).reserved.toFixed(4)).toBe('0.0000')
    const over = availabilityOf(STOCK, [reservation({ id: 'R1', quantity: '100' })])
    expect(over.available.toFixed(4)).toBe('-10.0000')
    expect(over.overReserved).toBe(true)
  })
})

describe('reserving', () => {
  it('gives what is available, line after line, and refuses the rest in words', () => {
    const refusals = reserveRefusals(STOCK, [reservation({ id: 'R1', quantity: '40' })], [request({ index: 0, baseQuantity: '30' }), request({ index: 1, baseQuantity: '30' })], holder)
    expect(refusals).toMatchObject([{ index: 1, code: 'NOT_AVAILABLE', message: expect.stringMatching(/20\.0000 ft² available .* 30\.0000 ft² asked/) }])
  })

  it('checks the lot too: any-lot reservations do not free a lot that others hold', () => {
    const refusals = reserveRefusals(STOCK, [reservation({ id: 'R1', lotId: 'L1', quantity: '80' })], [request({ index: 0, lotId: 'L1', lotCode: 'LOT-1', baseQuantity: '20' })], holder)
    expect(refusals).toMatchObject([{ index: 0, code: 'NOT_AVAILABLE' }])
    const fits = reserveRefusals(STOCK, [reservation({ id: 'R1', quantity: '10' })], [request({ index: 0, lotId: 'L1', lotCode: 'LOT-1', baseQuantity: '80' })], holder)
    expect(fits).toEqual([])
  })

  it('refuses a hide another reservation holds, a hide not in stock and held stock', () => {
    const held = [reservation({ id: 'R1', kind: 'HIDE', lotId: 'L1', hideId: 'H1', quantity: '50' })]
    const refusals = reserveRefusals(
      STOCK,
      held,
      [
        request({ index: 0, kind: 'HIDE', lotId: 'L1', hideId: 'H1', hideCode: 'HD-1', baseQuantity: '50' }),
        request({ index: 1, kind: 'HIDE', lotId: 'L1', hideId: 'H9', hideCode: 'HD-9', baseQuantity: '0' }),
        request({ index: 2, kind: 'HIDE', lotId: 'L2', hideId: 'H3', hideCode: 'HD-3', lotCode: 'LOT-2', lotHeld: true, baseQuantity: '30' }),
        request({ index: 3, kind: 'HIDE', lotId: 'L1', hideId: 'H2', hideCode: 'HD-2', baseQuantity: '40' }),
      ],
      holder,
    )
    expect(refusals.map((refusal) => [refusal.index, refusal.code])).toEqual([
      [0, 'HIDE_RESERVED'],
      [1, 'HIDE_NOT_IN_STOCK'],
      [2, 'LOT_HELD'],
    ])
    expect(refusals[0]!.message).toBe('Hide HD-1 is reserved already, for work order WO-A: release that reservation first.')
  })

  it('a hide reserved twice in one batch is refused the second time', () => {
    const twice = [request({ index: 0, kind: 'HIDE', lotId: 'L1', hideId: 'H2', hideCode: 'HD-2', baseQuantity: '40' }), request({ index: 1, kind: 'HIDE', lotId: 'L1', hideId: 'H2', hideCode: 'HD-2', baseQuantity: '40' })]
    expect(reserveRefusals(STOCK, [], twice, holder).map((refusal) => refusal.code)).toEqual(['HIDE_RESERVED'])
  })
})

describe('issuing against reservations', () => {
  const words = { label: 'TEST-LEATHER BLK', baseUom: 'FT2', lotCode: 'LOT-1', hideCode: 'HD-1', holderOf: holder }
  const mine = (row: HeldReservation) => row.workOrderId === 'WO-A'

  it('refuses a hide another work order holds, and more than the others leave free', () => {
    const others = [reservation({ id: 'R9', workOrderId: 'WO-B', kind: 'HIDE', lotId: 'L1', hideId: 'H1', quantity: '50' })]
    expect(issueConflict(STOCK, others, mine, { lotId: 'L1', hideId: 'H1', baseQuantity: '50' }, words)).toMatch(/^Hide HD-1 is reserved for work order WO-B/)
    expect(issueConflict(STOCK, others, mine, { lotId: 'L1', hideId: 'H2', baseQuantity: '40' }, words)).toBeNull()
    const lotHeld = [reservation({ id: 'R8', workOrderId: 'WO-B', lotId: 'L1', quantity: '60' })]
    // The site as a whole has the area (another released lot), lot L1 does not: the lot's words.
    const more = [...STOCK, { lotId: 'L4', hideId: 'H4', onHand: '100.0000', held: false }]
    expect(issueConflict(more, lotHeld, mine, { lotId: 'L1', hideId: 'H1', baseQuantity: '50' }, words)).toMatch(/^Lot LOT-1: only 30\.0000 ft² is free; the rest is reserved for work order WO-B/)
    // Short at the site: the material's words.
    expect(issueConflict(STOCK, lotHeld, mine, { lotId: 'L1', hideId: 'H1', baseQuantity: '50' }, words)).toMatch(/^TEST-LEATHER BLK: only 30\.0000 ft² is free at this site/)
  })

  // owr-ov-f (BLOCKS F22, F23): passed under concession or a quality hold, an issue takes its own lot's held stock.
  it('lets an issue passed under concession take its own held hide; held stock is never free otherwise', () => {
    const others = [reservation({ id: 'R7', workOrderId: 'WO-B', quantity: '90' })]
    // H3 (lot L2, held): no reservation stands on it, yet without the concession it is not free (the others hold the rest).
    expect(issueConflict(STOCK, others, mine, { lotId: 'L2', hideId: 'H3', baseQuantity: '30' }, words)).toMatch(/is free/)
    expect(issueConflict(STOCK, others, mine, { lotId: 'L2', hideId: 'H3', baseQuantity: '30' }, words, { takesHeld: true })).toBeNull()
    // Never more than the held hide itself, and never another demand's hide.
    expect(issueConflict(STOCK, others, mine, { lotId: 'L2', hideId: 'H3', baseQuantity: '31' }, words, { takesHeld: true })).toMatch(/is free/)
    const hide = [reservation({ id: 'R6', workOrderId: 'WO-B', kind: 'HIDE', lotId: 'L2', hideId: 'H3', quantity: '30' })]
    expect(issueConflict(STOCK, hide, mine, { lotId: 'L2', hideId: 'H3', baseQuantity: '30' }, words, { takesHeld: true })).toMatch(/^Hide HD-1 is reserved for work order WO-B/)
  })

  it('takes its own reserved stock, and stock of a done demand', () => {
    const own = [reservation({ id: 'R1', lotId: 'L1', quantity: '90' })]
    expect(issueConflict(STOCK, own, mine, { lotId: 'L1', hideId: 'H1', baseQuantity: '50' }, words)).toBeNull()
    const stale = [reservation({ id: 'R2', workOrderId: 'WO-DONE', lotId: 'L1', quantity: '90', demandOpen: false })]
    expect(issueConflict(STOCK, stale, mine, { lotId: 'L1', hideId: 'H1', baseQuantity: '50' }, words)).toBeNull()
  })

  it('counts an issue against the hide first, then the lot, then any lot', () => {
    const own = [
      reservation({ id: 'ANY', quantity: '30' }),
      reservation({ id: 'LOT', lotId: 'L1', quantity: '20' }),
      reservation({ id: 'HIDE', kind: 'HIDE', lotId: 'L1', hideId: 'H1', quantity: '50' }),
    ]
    expect(consumption(own, { lotId: 'L1', hideId: 'H1', baseQuantity: '50' })).toEqual([{ id: 'HIDE', issuedQuantity: '50.0000', issued: true }])
    expect(consumption(own, { lotId: 'L1', hideId: 'H2', baseQuantity: '40' })).toEqual([
      { id: 'LOT', issuedQuantity: '20.0000', issued: true },
      { id: 'ANY', issuedQuantity: '20.0000', issued: false },
    ])
    expect(consumption(own, { lotId: 'L2', hideId: null, baseQuantity: '45' })).toEqual([{ id: 'ANY', issuedQuantity: '30.0000', issued: true }])
  })

  it('gives an undone issue back to the reservations still active, any lot first', () => {
    const own = [reservation({ id: 'LOT', lotId: 'L1', quantity: '20', issuedQuantity: '15' }), reservation({ id: 'ANY', quantity: '30', issuedQuantity: '10' })]
    expect(giveBack(own, { lotId: 'L1', hideId: null, baseQuantity: '18' })).toEqual([
      { id: 'ANY', issuedQuantity: '0.0000', issued: false },
      { id: 'LOT', issuedQuantity: '7.0000', issued: false },
    ])
  })
})

describe('releasing', () => {
  it('needs a reason and an ACTIVE reservation', () => {
    expect(releaseReasonProblem('  ')).toBe('A release says why.')
    expect(releaseReasonProblem('Order cancelled by the customer')).toBeNull()
    expect(releaseRefusal({ status: 'ACTIVE' }, 'Reservation 1')).toBeNull()
    expect(releaseRefusal({ status: 'ISSUED' }, 'Reservation 1')).toMatch(/fully issued/)
    expect(releaseRefusal({ status: 'RELEASED' }, 'Reservation 1')).toMatch(/released already/)
  })
})

describe('released by the system (B-W2b-15; SCM-211)', () => {
  it('only once the demand is done: a work order completed, closed or cancelled; an order line closed short or an order no longer open', () => {
    expect(['DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD'].map((status) => demandDone({ type: 'WorkOrder', number: 'WO-1', status }))).toEqual([false, false, false, false])
    expect(['COMPLETED', 'CLOSED', 'CANCELLED'].map((status) => demandDone({ type: 'WorkOrder', number: 'WO-1', status }))).toEqual([true, true, true])
    expect(demandDone({ type: 'SalesOrderLine', number: 'SO-1', seq: 10, orderStatus: 'CONFIRMED', closedShort: false })).toBe(false)
    expect(demandDone({ type: 'SalesOrderLine', number: 'SO-1', seq: 10, orderStatus: 'CONFIRMED', closedShort: true })).toBe(true)
    expect(['SHIPPED', 'CLOSED', 'CANCELLED'].map((orderStatus) => demandDone({ type: 'SalesOrderLine', number: 'SO-1', seq: 10, orderStatus, closedShort: false }))).toEqual([true, true, true])
    expect(isDoneWorkOrder('ON_HOLD')).toBe(false)
  })

  it('keeps a reason in words that says the system released it and why', () => {
    expect(systemReleaseReason({ type: 'WorkOrder', number: 'WO-26-0031', status: 'COMPLETED' }, 'WORK_ORDER_DONE')).toBe('Released by the system: work order WO-26-0031 is completed, so nothing needs the rest any more.')
    expect(systemReleaseReason({ type: 'WorkOrder', number: 'WO-26-0031', status: 'CANCELLED' }, 'NIGHTLY_CLEANUP')).toBe('Released by the nightly clean-up: work order WO-26-0031 is cancelled, so nothing needs it any more.')
    expect(systemReleaseReason({ type: 'SalesOrderLine', number: 'ORD-7', seq: 20, orderStatus: 'CONFIRMED', closedShort: true }, 'NIGHTLY_CLEANUP')).toContain('line 20 of order ORD-7 was closed short')
    expect(systemReleaseReason({ type: 'SalesOrderLine', number: 'ORD-7', seq: 20, orderStatus: 'PARTLY_SHIPPED', closedShort: false }, 'NIGHTLY_CLEANUP')).toContain('order ORD-7 is partly shipped')
  })
})

describe('owr-ov-ffloor (BLOCKS F31): held stock earmarked with a reason', () => {
  it('a held lot passed with its reason is free for that request alone (its own held stock); not passed, it is refused as before', () => {
    const held = request({ index: 0, kind: 'HIDE', lotId: 'L2', hideId: 'H3', hideCode: 'HD-3', lotCode: 'LOT-2', lotHeld: true, baseQuantity: '30' })
    expect(reserveRefusals(STOCK, [], [held], holder).map((refusal) => refusal.code)).toEqual(['LOT_HELD'])
    expect(reserveRefusals(STOCK, [], [{ ...held, heldPassed: true }], holder)).toEqual([])
    // More than the lot holds stays refused, in what is free for it.
    const more = request({ index: 0, lotId: 'L2', lotCode: 'LOT-2', lotHeld: true, heldPassed: true, baseQuantity: '31' })
    expect(reserveRefusals(STOCK, [], [more], holder).map((refusal) => [refusal.code, refusal.message])).toEqual([['LOT_NOT_AVAILABLE', 'Lot LOT-2: 30.0000 ft² available (on hand 30.0000 ft², reserved 0.0000 ft²); 31.0000 ft² asked.']])
  })

  it('the warning says it is issued once released', () => {
    expect(heldLotWarning('LOT-2')).toEqual({ code: 'LOT_HELD', words: 'Lot LOT-2 is not released: it is earmarked now and issued once it is released.', said: { en: 'Lot LOT-2 is not released: it is earmarked now and issued once it is released.', it: 'Il lotto LOT-2 non è rilasciato: si mette da parte adesso e si preleva quando è rilasciato.' }, overridable: true })
  })
})

// owr-s5-gh-walk2-hides (glitch hunt S5 walk 2 E24): a reservation on held stock and that held stock count once.
describe('held stock and a reservation that stands on it count once (walk 2 E24)', () => {
  // Made-up: lot LH released, its only hide HH under a quality hold, 48 ft² of LH reserved by area for WO-S before the hold;
  // lot LF released, two free hides.
  const WALK: StockPart[] = [
    { lotId: 'LH', hideId: 'HH', onHand: '51.8000', held: true },
    { lotId: 'LF', hideId: 'F1', onHand: '55.0000', held: false },
    { lotId: 'LF', hideId: 'F2', onHand: '56.0000', held: false },
  ]
  const onHeld = [reservation({ id: 'RS', workOrderId: 'WO-S', lotId: 'LH', quantity: '48' })]

  it('the free hides of another lot can all be reserved', () => {
    const both = [request({ index: 0, kind: 'HIDE', lotId: 'LF', hideId: 'F1', hideCode: 'HD-F1', baseQuantity: '55' }), request({ index: 1, kind: 'HIDE', lotId: 'LF', hideId: 'F2', hideCode: 'HD-F2', baseQuantity: '56' })]
    expect(reserveRefusals(WALK, onHeld, both, holder)).toEqual([])
  })

  it('the figures: the site has the two free hides; the held lot has nothing free and is not reserved beyond what it holds', () => {
    const whole = availabilityOf(WALK, onHeld)
    expect([whole.onHand, whole.held, whole.reserved, whole.available].map((value) => value.toFixed(4))).toEqual(['162.8000', '51.8000', '48.0000', '111.0000'])
    expect(whole.overReserved).toBe(false)
    const lot = availabilityOf(WALK, onHeld, { lotId: 'LH' })
    expect([lot.onHand, lot.held, lot.reserved, lot.available].map((value) => value.toFixed(4))).toEqual(['51.8000', '51.8000', '48.0000', '0.0000'])
    expect(lot.overReserved).toBe(false)
  })

  it('an issue of the last free hide of the other lot is not refused (the other free hide is reserved for WO-C)', () => {
    const words = { label: 'TEST-LEATHER BLK', baseUom: 'FT2', lotCode: 'LOT-F', hideCode: 'HD-F2', holderOf: holder }
    const held = [...onHeld, reservation({ id: 'RC', workOrderId: 'WO-C', kind: 'HIDE', lotId: 'LF', hideId: 'F1', quantity: '55' })]
    expect(issueConflict(WALK, held, (row) => row.workOrderId === 'WO-A', { lotId: 'LF', hideId: 'F2', baseQuantity: '56' }, words)).toBeNull()
  })

  it('an earmark of a held lot (BLOCKS F31) stands on its held stock: the released lot stays free', () => {
    const earmark = [reservation({ id: 'RE', kind: 'HIDE', lotId: 'L2', hideId: 'H3', quantity: '30' })]
    expect(availabilityOf(STOCK, earmark).available.toFixed(4)).toBe('90.0000')
    expect(availabilityOf(STOCK, earmark, { lotId: 'L2' })).toMatchObject({ overReserved: false })
    expect(reserveRefusals(STOCK, earmark, [request({ index: 0, lotId: 'L1', lotCode: 'LOT-1', baseQuantity: '90' })], holder)).toEqual([])
  })

  it('a lot reserved beyond what it holds says so, and takes nothing from another lot', () => {
    const beyond = [reservation({ id: 'RB', lotId: 'L1', quantity: '100' })]
    expect(availabilityOf(STOCK, beyond, { lotId: 'L1' })).toMatchObject({ overReserved: true })
    expect(availabilityOf(STOCK, beyond, { lotId: 'L1' }).available.toFixed(4)).toBe('-10.0000')
    const more = [...STOCK, { lotId: 'L4', hideId: 'H4', onHand: '100.0000', held: false }]
    expect(availabilityOf(more, beyond).available.toFixed(4)).toBe('100.0000')
  })

  // Lead review: a hold may never lift — a lot's AREA / QUANTITY reservation stands on its FREE stock first, only the rest on held.
  it('a mixed lot (one hide held, one free) reserved by area: the free hide is not free again', () => {
    const mixed: StockPart[] = [
      { lotId: 'LX', hideId: 'XA', onHand: '5.0000', held: true },
      { lotId: 'LX', hideId: 'XB', onHand: '5.0000', held: false },
    ]
    const area = [reservation({ id: 'RX', workOrderId: 'WO-S', lotId: 'LX', quantity: '5' })]
    expect(availabilityOf(mixed, area).available.toFixed(4)).toBe('0.0000')
    expect(availabilityOf(mixed, area, { lotId: 'LX' })).toMatchObject({ overReserved: false })
    expect(availabilityOf(mixed, area, { lotId: 'LX' }).available.toFixed(4)).toBe('0.0000')
    const again = reserveRefusals(mixed, area, [request({ index: 0, kind: 'HIDE', lotId: 'LX', hideId: 'XB', hideCode: 'HD-XB', lotCode: 'LOT-X', baseQuantity: '5' })], holder)
    expect(again.map((refusal) => refusal.code)).toEqual(['NOT_AVAILABLE'])
    const words = { label: 'TEST-LEATHER BLK', baseUom: 'FT2', lotCode: 'LOT-X', hideCode: 'HD-XB', holderOf: holder }
    expect(issueConflict(mixed, area, (row) => row.workOrderId === 'WO-A', { lotId: 'LX', hideId: 'XB', baseQuantity: '5' }, words)).toMatch(/only 0\.0000 ft² is free/)
    // Its own work order may still take the free hide (its reservation is its own).
    expect(issueConflict(mixed, area, (row) => row.workOrderId === 'WO-S', { lotId: 'LX', hideId: 'XB', baseQuantity: '5' }, words)).toBeNull()
    // More reserved than free: the rest stands on the held hide, the lot is not "reserved beyond what it holds" until it is.
    const more = [reservation({ id: 'RY', workOrderId: 'WO-S', lotId: 'LX', quantity: '8' })]
    expect(availabilityOf(mixed, more, { lotId: 'LX' })).toMatchObject({ overReserved: false })
    expect(availabilityOf(mixed, [reservation({ id: 'RZ', workOrderId: 'WO-S', lotId: 'LX', quantity: '12' })], { lotId: 'LX' }).available.toFixed(4)).toBe('-2.0000')
  })

  it('a free hide reserved whole stays reserved beside a held hide of its lot (a HIDE reservation stands on its own hide)', () => {
    const mixed: StockPart[] = [
      { lotId: 'LM', hideId: 'MA', onHand: '50.0000', held: false },
      { lotId: 'LM', hideId: 'MB', onHand: '60.0000', held: true },
    ]
    const whole = [reservation({ id: 'RM', kind: 'HIDE', lotId: 'LM', hideId: 'MA', quantity: '50' })]
    expect(availabilityOf(mixed, whole).available.toFixed(4)).toBe('0.0000')
    expect(availabilityOf(mixed, whole, { lotId: 'LM' }).available.toFixed(4)).toBe('0.0000')
  })
})

describe('what a customer gave', () => {
  const stock: StockPart[] = [
    { lotId: null, hideId: null, onHand: '30', held: false },
    { lotId: 'GAVE', hideId: null, onHand: '20', held: false, ownerPartyId: 'ANNA' },
  ]
  const other = reservation({ id: 'R-B', kind: 'QUANTITY', lotId: null, hideId: null, quantity: '30' })
  const words = { label: 'ZIP', baseUom: 'PCS', lotCode: null, hideCode: null, holderOf: () => 'other work' }
  const ask = (quantity: string, over: Partial<ReserveRequest> = {}): ReserveRequest => ({ index: 0, kind: 'QUANTITY', lotId: null, hideId: null, baseQuantity: quantity, label: 'ZIP', lotCode: null, lotHeld: false, hideCode: null, baseUom: 'PCS', ...over })

  it('is in no number of ours; a lot that is named counts whoever owns it', () => {
    expect(availabilityOf(stock, []).onHand.toFixed(0)).toBe('30')
    expect(availabilityOf(stock, [], { customer: 'ANNA' }).available.toFixed(0)).toBe('50')
    expect(availabilityOf(stock, [], { customer: 'BIRD' }).available.toFixed(0)).toBe('30')
    expect(availabilityOf(stock, [other], { lotId: 'GAVE' }).available.toFixed(0)).toBe('20')
  })

  it('ours that is held for one order is not given to another because a customer’s lies beside it', () => {
    expect(issueConflict(stock, [other], () => false, { lotId: null, hideId: null, baseQuantity: '20' }, words)).toContain('only 0.0000 pcs is free')
    // Theirs is held by nobody else: it goes out although all of ours is held.
    expect(issueConflict(stock, [other], () => false, { lotId: 'GAVE', hideId: null, baseQuantity: '20' }, words)).toBeNull()
    expect(issueConflict(stock, [other], () => false, { lotId: 'GAVE', hideId: null, baseQuantity: '21' }, words)).toContain('only 20.0000 pcs is free')
  })

  it('nobody reserves it but their own customer', () => {
    expect(reserveRefusals(stock, [], [ask('50', { customer: 'BIRD' })], () => '').map((refusal) => refusal.code)).toEqual(['NOT_AVAILABLE'])
    expect(reserveRefusals(stock, [], [ask('31')], () => '')).toHaveLength(1)
    expect(reserveRefusals(stock, [], [ask('50', { customer: 'ANNA' })], () => '')).toEqual([])
    // Ours all held: their own lot is still free for them.
    expect(reserveRefusals(stock, [other], [ask('20', { customer: 'ANNA', lotId: 'GAVE', lotCode: 'GAVE' })], () => '')).toEqual([])
  })
})

describe('FR-1f (review R1; the brand wall): the words for stock held for other work', () => {
  it('keeps the code and names only the own stock: no work order, order, number or figure, in English and Italian', () => {
    expect(Object.keys(OTHER_WORK_WORDS.it)).toEqual(Object.keys(OTHER_WORK_WORDS.en))
    expect(Object.isFrozen(OTHER_WORK_WORDS) && Object.isFrozen(OTHER_WORK_WORDS.en) && Object.isFrozen(OTHER_WORK_WORDS.it)).toBe(true)
    for (const words of [...Object.values(OTHER_WORK_WORDS.en), ...Object.values(OTHER_WORK_WORDS.it)]) {
      expect(words).toContain('{stock}')
      expect(words).not.toMatch(/work order|order line|\bSO-|\bWO-|ordine|reserved \d|\d/i)
    }
    expect(otherWorkWords('en', 'HIDE', 'H-0002')).toBe('Hide H-0002 is held for other work: take another hide, or ask the warehouse to release it.')
    expect(otherWorkWords('en-GB', 'ISSUED', 'H-0002')).toBe('Hide H-0002 is already issued to other work.')
    expect(otherWorkWords('it', 'LOT', 'LEA-01')).toMatch(/^Lotto LEA-01: .*impegnato per altro lavoro/)
    // Italian, the factory's language, when the person has none; a code with a $ is said as it is.
    expect(otherWorkWords(null, 'STOCK', 'LIN-$&')).toMatch(/^LIN-\$&: ora non è libero abbastanza/)
    expect(otherWorkWords('en', 'HIDE', null)).toBe('Hide — is held for other work: take another hide, or ask the warehouse to release it.')
  })

  it('takes the refusals that name a holder or the site\'s figures; the others are said as they are', () => {
    expect(otherWorkOf('HIDE_RESERVED')).toBe('HIDE')
    expect(otherWorkOf('LOT_NOT_AVAILABLE')).toBe('LOT')
    expect(otherWorkOf('NOT_AVAILABLE')).toBe('STOCK')
    expect(otherWorkOf('HIDE_NOT_IN_STOCK')).toBeNull()
    expect(otherWorkOf('LOT_HELD')).toBeNull()
  })
})
