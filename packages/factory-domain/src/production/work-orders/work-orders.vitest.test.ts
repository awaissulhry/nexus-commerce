import { checkPassable } from './release-overrides'
import { describe, expect, it } from 'vitest'
import type { BomLineData } from '../../product/bom/rules'
import type { StepData } from '../../product/routing/rules'
import type { ItemUnits } from '../../product/units/units'
import { canTransition } from '../../state/machine'
import { allOpenCells, cellProblems, clashProblems, duplicateRequests, lineProblems, NO_CUSTOMER_WORDS, ONE_CUSTOMER_WORDS, openSizes, revisionFor, type OrderLineFacts } from './cells'
import { compareSpec, type SpecSnapshot } from './compare'
import { daysLate, moveChange, nextActions, workOrderMachine } from './machine'
import {
  batchCheck,
  bomCheck,
  cellsCheck,
  RELEASE_CHECKS,
  certificateCheck,
  draftVersionIt,
  labelCheck,
  materialCheck,
  materialLines,
  releaseChecklist,
  releaseRefusal,
  revisionCheck,
  workCentreCheck,
  type MaterialFacts,
} from './release'
import { planMaterials, planOperations, type SpecCell } from './spec'
import { ONE_CUSTOMER_SPLIT_WORDS, splitParty } from './split'

// Every id, code and number is made up.
const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`

describe('the work order machine (MES-007)', () => {
  it('moves DRAFT → RELEASED → IN_PROGRESS → COMPLETED → CLOSED, and cancels before completion with a reason', () => {
    expect(nextActions('DRAFT')).toEqual(['RELEASED', 'CANCELLED'])
    expect(nextActions('COMPLETED')).toEqual(['CLOSED'])
    expect(nextActions('CLOSED')).toEqual([])
    expect(nextActions('CANCELLED')).toEqual([])
    expect(canTransition(workOrderMachine, 'DRAFT', 'RELEASED', { releaseBlockers: [] }).ok).toBe(true)
    expect(canTransition(workOrderMachine, 'DRAFT', 'RELEASED', {})).toMatchObject({ ok: false, missing: ['the release check'] })
    expect(canTransition(workOrderMachine, 'DRAFT', 'RELEASED', { releaseBlockers: ['a deposit'] })).toMatchObject({ ok: false, missing: ['a deposit'] })
    expect(canTransition(workOrderMachine, 'RELEASED', 'CANCELLED', { reason: '  ' })).toMatchObject({ ok: false, missing: ['a reason for the cancellation'] })
    expect(canTransition(workOrderMachine, 'IN_PROGRESS', 'CANCELLED', { reason: 'Order cancelled' }).ok).toBe(true)
    expect(canTransition(workOrderMachine, 'COMPLETED', 'CANCELLED', { reason: 'late' })).toMatchObject({ ok: false, reason: 'not_allowed' })
    expect(canTransition(workOrderMachine, 'DRAFT', 'IN_PROGRESS', {})).toMatchObject({ ok: false, reason: 'not_allowed' })
  })

  it('sets each move\'s time with it (the trigger refuses a status without its time)', () => {
    const now = new Date('2026-11-20T10:00:00.000Z')
    expect(moveChange('IN_PROGRESS', now)).toEqual({ status: 'IN_PROGRESS', startedAt: now })
    expect(moveChange('CLOSED', now)).toEqual({ status: 'CLOSED', closedAt: now })
    expect(moveChange('CANCELLED', now, ' Customer withdrew ')).toEqual({ status: 'CANCELLED', cancelledAt: now, cancelReason: 'Customer withdrew' })
  })

  it('counts whole days late for open work orders only (MES-305)', () => {
    expect(daysLate('RELEASED', '2026-11-10', '2026-11-13')).toBe(3)
    expect(daysLate('DRAFT', '2026-11-10', '2026-11-10')).toBe(0)
    expect(daysLate('IN_PROGRESS', '2026-02-27', '2026-03-02')).toBe(3)
    expect(daysLate('COMPLETED', '2026-11-10', '2026-11-13')).toBeNull()
    expect(daysLate('DRAFT', null, '2026-11-13')).toBeNull()
  })
})

const line = (over: Partial<OrderLineFacts> = {}): OrderLineFacts => ({
  id: id(1),
  seq: 10,
  orderId: id(2),
  orderNumber: 'SO-1',
  orderStatus: 'CONFIRMED',
  companyId: id(3),
  partyId: id(4),
  kind: 'SIZE_GRID',
  styleId: id(5),
  styleRevisionId: null,
  colourwayId: id(6),
  siteId: null,
  sizes: [
    { size: '50', quantity: 2 },
    { size: '52', quantity: 4 },
  ],
  quantity: 6, // owr-s2-ov2b: the line's count (its size rows' pieces)
  onWorkOrders: { '52': 3 },
  ...over,
})
const target = { companyId: id(3), siteId: id(7), styleId: id(5), styleSizes: ['50', '52', '54'], styleRevisionId: id(8) }

describe('cells from order lines (MES-001, MES-002)', () => {
  it('opens each size: ordered less already on other work orders', () => {
    expect(openSizes(line())).toEqual([
      { size: '50', ordered: 2, onWorkOrders: 0, open: 2 },
      { size: '52', ordered: 4, onWorkOrders: 3, open: 1 },
    ])
    expect(allOpenCells(line({ onWorkOrders: { '50': 2 } }))).toEqual([{ salesOrderLineId: id(1), size: '52', quantity: 4 }])
  })

  it('refuses another style, company, site, revision or an order not confirmed', () => {
    expect(lineProblems(line(), target, 'body/lines/0')).toEqual([])
    const messages = lineProblems(line({ orderStatus: 'SHIPPED', companyId: id(9), styleId: id(9), siteId: id(9), styleRevisionId: id(9) }), target, 'p').map((issue) => issue.message)
    expect(messages).toEqual([
      'SO-1 line 10: the order is SHIPPED; work orders are made for CONFIRMED or IN_PRODUCTION orders.',
      "SO-1 line 10 is an order of another company than the work order's site.",
      'SO-1 line 10 is another style: a work order makes one style.',
      'SO-1 line 10 is made at another site.',
      "SO-1 line 10 is ordered to another version of the style than the work order's.",
    ])
  })

  it('a closed line: nothing more of it is made; what the work order holds already may stay or go down; reopened, it counts again', () => {
    const closed = line({ closed: { '52': 1 } })
    expect(openSizes(closed).map((size) => [size.size, size.open])).toEqual(openSizes(line()).map((size) => [size.size, size.size === '52' ? 1 : 0]))
    expect(allOpenCells(line({ closed: {} }))).toEqual([])
    const target = { styleSizes: line().sizes.map((row) => row.size) }
    expect(cellProblems(closed, target, '52', 1, 'c')).toEqual([])
    expect(cellProblems(closed, target, '52', 0, 'c')).toEqual([])
    expect(cellProblems(closed, target, '52', 2, 'c')).toMatchObject([{ path: 'c/quantity', message: 'SO-1 line 10 is closed: no more of it is made. Reopen the line first.' }])
  })

  it('takes at most what is open, in the style range and the line\'s grid', () => {
    expect(cellProblems(line(), target, '52', 1, 'c')).toEqual([])
    expect(cellProblems(line(), target, '52', 2, 'c')).toMatchObject([{ path: 'c/quantity', message: 'SO-1 line 10 size 52: 4 ordered, 3 already on other work orders, so 1 can still be made; 2 asked.' }])
    expect(cellProblems(line(), target, '54', 1, 'c')).toMatchObject([{ path: 'c/size', message: 'SO-1 line 10 orders no size 54.' }])
    expect(cellProblems(line(), target, '58', 1, 'c')).toMatchObject([{ path: 'c/size', message: "Size 58 is not in the style's size range." }])
    expect(cellProblems(line(), target, '50', -1, 'c')[0]!.path).toBe('c/quantity')
    expect(cellProblems(line(), target, '50', 0, 'c')).toEqual([])
  })

  it('vid PR-17: the print (anySize) makes a size out of the style range all the same; the line\'s grid and what is open still hold', () => {
    const print = { ...target, anySize: true }
    const outside = line({ sizes: [{ size: '58', quantity: 2 }], onWorkOrders: {} })
    expect(cellProblems(outside, print, '58', 2, 'c')).toEqual([])
    expect(cellProblems(outside, target, '58', 2, 'c')).toMatchObject([{ path: 'c/size', message: "Size 58 is not in the style's size range." }])
    expect(cellProblems(outside, print, '60', 1, 'c')).toMatchObject([{ path: 'c/size', message: 'SO-1 line 10 orders no size 60.' }])
    expect(cellProblems(outside, print, '58', 3, 'c')[0]!.path).toBe('c/quantity')
  })

  it('keeps one cell per colourway and size, and one request per line and size', () => {
    const held = [{ salesOrderLineId: id(1), colourwayId: id(6), size: '50' }]
    expect(clashProblems([{ salesOrderLineId: id(1), colourwayId: id(6), size: '50', quantity: 1 }], held, 'b')).toEqual([])
    expect(clashProblems([{ salesOrderLineId: id(9), colourwayId: id(6), size: '50', quantity: 1 }], held, 'b')).toHaveLength(1)
    expect(clashProblems([{ salesOrderLineId: id(9), colourwayId: id(6), size: '50', quantity: 0 }], held, 'b')).toEqual([])
    expect(duplicateRequests([{ salesOrderLineId: id(1), size: '50', quantity: 1 }, { salesOrderLineId: id(1), size: '50', quantity: 2 }], 'b')).toMatchObject([{ path: 'b/1', message: 'Size 50 of this order line is named twice.' }])
  })

  it('chooses the revision asked, else the one the lines fix, else the released one', () => {
    expect(revisionFor(null, [{ styleRevisionId: null }], id(8))).toEqual({ revisionId: id(8), problem: null })
    expect(revisionFor(null, [{ styleRevisionId: id(9) }], id(8))).toEqual({ revisionId: id(9), problem: null })
    expect(revisionFor(id(8), [{ styleRevisionId: null }], null)).toEqual({ revisionId: id(8), problem: null })
    expect(revisionFor(id(8), [{ styleRevisionId: id(9) }], id(8)).problem).toMatch(/another version/)
    expect(revisionFor(null, [{ styleRevisionId: id(9) }, { styleRevisionId: id(10) }], id(8)).problem).toMatch(/different versions/)
    expect(revisionFor(null, [], null)).toEqual({ revisionId: null, problem: null })
  })
})

// B-PR-02 (production plan: the brand wall): a work order is of ONE customer; the words never name one.
describe('one customer per work order', () => {
  const P1 = id(41)
  const P2 = id(42)
  const namesNoCustomer = (text: string) => {
    expect(text).not.toContain(P1)
    expect(text).not.toContain(P2)
  }

  it('refuses lines of two customers on one work order, in words that name neither (it + en)', () => {
    const ofP1 = { ...target, partyId: P1 }
    expect(lineProblems(line({ partyId: P1 }), ofP1, 'body/lines/0')).toEqual([])
    const problems = lineProblems(line({ id: id(11), orderNumber: 'SO-2', partyId: P2 }), ofP1, 'body/lines/1')
    expect(problems).toEqual([{ path: 'body/lines/1', message: 'These order lines are of two customers: one customer per work order.', words: { en: 'These order lines are of two customers: one customer per work order.', it: "Queste righe d'ordine sono di due clienti: un solo cliente per ordine di lavoro." } }])
    expect(ONE_CUSTOMER_WORDS).toEqual({
      en: 'These order lines are of two customers: one customer per work order.',
      it: "Queste righe d'ordine sono di due clienti: un solo cliente per ordine di lavoro.",
    })
    for (const text of [problems[0]!.message, ONE_CUSTOMER_WORDS.en, ONE_CUSTOMER_WORDS.it]) namesNoCustomer(text)
    // The customer rule sits beside the others: each problem once.
    expect(lineProblems(line({ partyId: P2, styleId: id(9) }), ofP1, 'p').map((issue) => issue.message)).toEqual([
      'SO-1 line 10 is another style: a work order makes one style.',
      'These order lines are of two customers: one customer per work order.',
    ])
  })

  it('takes no order line on a work order of no single customer (one that mixes customers, made before the rule)', () => {
    expect(lineProblems(line({ partyId: P1 }), { ...target, partyId: null }, 'body/cells/0')).toEqual([
      { path: 'body/cells/0', message: 'This work order is of no single customer, so it takes no order line: make a new work order for these lines.', words: { en: 'This work order is of no single customer, so it takes no order line: make a new work order for these lines.', it: "Questo ordine di lavoro non è di un solo cliente, quindi non accetta righe d'ordine: crea un nuovo ordine di lavoro per queste righe." } },
    ])
    expect(NO_CUSTOMER_WORDS.it).toBe("Questo ordine di lavoro non è di un solo cliente, quindi non accetta righe d'ordine: crea un nuovo ordine di lavoro per queste righe.")
    for (const text of [NO_CUSTOMER_WORDS.en, NO_CUSTOMER_WORDS.it]) namesNoCustomer(text)
  })

  it('checks nothing more where the caller names no customer yet (today\'s calls, until the API passes it)', () => {
    expect(lineProblems(line({ partyId: P2 }), target, 'p')).toEqual([])
  })

  it('a split keeps its parent\'s customer', () => {
    const cells = [
      { id: id(51), partyId: P1 },
      { id: id(52), partyId: P1 },
    ]
    expect(splitParty({ partyId: P1 }, cells, [{ cellId: id(51), quantity: 1 }])).toEqual({ partyId: P1, problems: [] })
    // A cell of another customer on it (the database refuses one) is never carried into the new work order.
    expect(splitParty({ partyId: P1 }, [...cells, { id: id(53), partyId: P2 }], [{ cellId: id(53), quantity: 1 }])).toEqual({
      partyId: null,
      problems: [{ path: 'body/cells', message: ONE_CUSTOMER_SPLIT_WORDS.en, words: { en: "These sizes are of more than one customer: move one customer's sizes at a time (one customer per work order).", it: 'Queste taglie sono di più clienti: sposta le taglie di un cliente alla volta (un solo cliente per ordine di lavoro).' } }],
    })
  })

  it('lets cells leave a mixed draft one customer at a time: the new work order is that customer\'s', () => {
    const mixed = [
      { id: id(61), partyId: P1 },
      { id: id(62), partyId: P2 },
      { id: id(63), partyId: P2 },
    ]
    expect(splitParty({ partyId: null }, mixed, [{ cellId: id(62), quantity: 2 }, { cellId: id(63), quantity: 1 }])).toEqual({ partyId: P2, problems: [] })
    const both = splitParty({ partyId: null }, mixed, [{ cellId: id(61), quantity: 1 }, { cellId: id(62), quantity: 1 }], 'body/cells')
    expect(both).toEqual({ partyId: null, problems: [{ path: 'body/cells', message: "These sizes are of more than one customer: move one customer's sizes at a time (one customer per work order).", words: { en: "These sizes are of more than one customer: move one customer's sizes at a time (one customer per work order).", it: 'Queste taglie sono di più clienti: sposta le taglie di un cliente alla volta (un solo cliente per ordine di lavoro).' } }] })
    expect(ONE_CUSTOMER_SPLIT_WORDS.it).toBe('Queste taglie sono di più clienti: sposta le taglie di un cliente alla volta (un solo cliente per ordine di lavoro).')
    for (const text of [ONE_CUSTOMER_SPLIT_WORDS.en, ONE_CUSTOMER_SPLIT_WORDS.it]) namesNoCustomer(text)
    // An unknown cell is splitProblems' to name; it decides no customer here.
    expect(splitParty({ partyId: null }, mixed, [{ cellId: id(99), quantity: 1 }, { cellId: id(61), quantity: 1 }])).toEqual({ partyId: P1, problems: [] })
  })
})

const step = (seq: number, kind: StepData['workCentreKind'], minutes = '10.000'): StepData => ({
  id: id(100 + seq),
  seq,
  operationId: id(200 + seq),
  code: `OP-${seq}`,
  name: `Step ${seq}`,
  nameI18n: null,
  workCentreKind: kind,
  standardMinutes: minutes,
  scanRequired: true,
  instructions: null,
})
const leatherUnits: ItemUnits = { baseUom: 'FT2', purchaseUom: 'FT2', purchaseFactor: '1', consumptionUom: 'FT2', consumptionFactor: '1' }
const liningUnits: ItemUnits = { baseUom: 'M', purchaseUom: 'ROLL', purchaseFactor: '50', consumptionUom: 'M', consumptionFactor: '1' }
const bomLine = (over: Partial<BomLineData>): BomLineData => ({
  id: id(300),
  seq: 10,
  itemId: id(400),
  placement: null,
  qty: '1',
  uom: 'FT2',
  wastagePct: '0',
  sizeDependent: false,
  colourDependent: false,
  itemColourId: null,
  colourwayId: null,
  supplierId: null,
  note: null,
  sizes: [],
  colours: [],
  ...over,
})
const BLK = id(500)
const RED = id(501)
const leather = bomLine({
  id: id(301),
  itemId: id(401),
  qty: '45',
  wastagePct: '12',
  sizeDependent: true,
  colourDependent: true,
  sizes: [
    { size: '50', qty: '43' },
    { size: '52', qty: '45' },
  ],
  colours: [{ colourwayId: BLK, itemColourId: id(601) }],
})
const lining = bomLine({ id: id(302), seq: 20, itemId: id(402), qty: '1.8', uom: 'CM', wastagePct: '5', itemColourId: id(602) })
const redPatch = bomLine({ id: id(303), seq: 30, itemId: id(403), qty: '0.3333', uom: 'FT2', colourwayId: RED })
const units = new Map([
  [id(401), leatherUnits],
  [id(402), liningUnits],
  [id(403), leatherUnits],
])
const code = (itemId: string) => ({ [id(401)]: 'LEA', [id(402)]: 'LIN', [id(403)]: 'PATCH' })[itemId] ?? '?'
const cell = (n: number, colourwayId: string, size: string, quantity: number): SpecCell => ({ id: id(700 + n), colourwayId, colourwayCode: colourwayId === BLK ? 'BLK' : 'RED', size, quantity })

describe('the frozen spec builder (MES-005, PRD-192)', () => {
  it('maps every routing step to the first active work centre of its kind, and names the kinds the site lacks', () => {
    const centres = [
      { id: id(801), code: 'SEW-2', name: 'Sewing 2', kind: 'SEWING' as const, status: 'ACTIVE' },
      { id: id(802), code: 'SEW-1', name: 'Sewing 1', kind: 'SEWING' as const, status: 'ACTIVE' },
      { id: id(803), code: 'CUT', name: 'Cutting', kind: 'CUTTING' as const, status: 'ARCHIVED' },
    ]
    const { operations, missing } = planOperations([step(20, 'SEWING', '96.5'), step(10, 'CUTTING'), step(30, 'FINISHING'), step(40, 'CUTTING')], centres)
    expect(operations.map((op) => [op.seq, op.routingSeq, op.code, op.standardMinutes, op.workCentreCode])).toEqual([
      [10, 10, 'OP-10', '10.000', null],
      [20, 20, 'OP-20', '96.5', 'SEW-1'],
      [30, 30, 'OP-30', '10.000', null],
      [40, 40, 'OP-40', '10.000', null],
    ])
    expect(missing).toEqual([
      { kind: 'CUTTING', steps: [{ seq: 10, code: 'OP-10', name: 'Step 10' }, { seq: 40, code: 'OP-40', name: 'Step 40' }] },
      { kind: 'FINISHING', steps: [{ seq: 30, code: 'OP-30', name: 'Step 30' }] },
    ])
  })

  it('plans BOM line × cell with wastage, in the line\'s unit and the base unit, rounded up once', () => {
    const { materials, gaps } = planMaterials([leather, lining, redPatch], [cell(1, BLK, '52', 2), cell(2, RED, '50', 3)], (itemId) => units.get(itemId), code)
    expect(materials.map((m) => [m.cellId, m.itemId, m.itemColourId, m.quantity, m.uom, m.baseQuantity, m.baseUom])).toEqual([
      // 45 × 1.12 × 2 = 100.8 ft²; 1.8 cm × 1.05 × 2 = 3.78 cm = 0.0378 m
      [id(701), id(401), id(601), '100.8', 'FT2', '100.8', 'FT2'],
      [id(701), id(402), id(602), '3.78', 'CM', '0.0378', 'M'],
      // 1.8 × 1.05 × 3 = 5.67 cm = 0.0567 m; 0.3333 × 3 = 0.9999 ft²
      [id(702), id(402), id(602), '5.67', 'CM', '0.0567', 'M'],
      [id(702), id(403), null, '0.9999', 'FT2', '0.9999', 'FT2'],
    ])
    // RED is not in the leather's colour grid: the BOM lacks the colourway.
    expect(gaps).toMatchObject([{ code: 'COLOURWAY_NOT_IN_BOM', cellId: id(702), bomLineId: id(301), message: 'RED 50: the colourway is not in the version\'s BOM (line 10 (LEA) names no colour for it).' }])
  })

  it('refuses a size the frozen BOM lacks and rounds a third up, never down', () => {
    const third = bomLine({ id: id(304), itemId: id(403), qty: '0.33333', uom: 'FT2' })
    const { materials, gaps } = planMaterials([leather, third], [cell(3, BLK, '54', 1)], (itemId) => units.get(itemId), code)
    expect(gaps.map((gap) => gap.code)).toEqual(['SIZE_NOT_IN_BOM'])
    expect(gaps[0]!.message).toBe("BLK 54: size 54 is not in the version's BOM (line 10 (LEA) has no quantity for it).")
    expect(materials.map((m) => m.quantity)).toEqual(['0.3334'])
  })

  it('leaves out a size that uses none of a line (0)', () => {
    const zero = bomLine({ id: id(305), itemId: id(401), sizeDependent: true, sizes: [{ size: '52', qty: '0' }] })
    expect(planMaterials([zero], [cell(4, BLK, '52', 2)], (itemId) => units.get(itemId), code)).toEqual({ materials: [], gaps: [] })
  })
})

// owr-s2-f15dep (the Owner's word 2026-12-03, "Follow the prototype", rec.js:458): production never waits for the deposit — the release
// checks have no DEPOSIT; a work order of no order line has no cells, and CELLS holds it.
describe('no deposit gate (owr-s2-f15dep)', () => {
  it('the release checks name no deposit; an empty work order is held by CELLS', () => {
    expect(RELEASE_CHECKS).not.toContain('DEPOSIT')
    expect(cellsCheck([])).toMatchObject({ state: 'BLOCKED', message: 'The work order has no cells: add sizes from its order lines.' })
  })
})

describe('material availability (A1 §2.5: available, or a planner override with a reason)', () => {
  const facts = (over: Partial<MaterialFacts>): MaterialFacts => ({
    itemId: id(401),
    itemColourId: id(601),
    label: 'LEA BLK',
    baseUom: 'FT2',
    planned: '100.8',
    issued: '0',
    usable: '150',
    committed: '0',
    held: [],
    ...over,
  })

  it('needs planned less issued, from usable stock less what other released work orders still need', () => {
    expect(materialLines([facts({ issued: '20.8', usable: '100', committed: '30' })])[0]).toMatchObject({ needed: '80', available: '70', short: '10' })
    expect(materialLines([facts({ issued: '120' , usable: '0' })])[0]).toMatchObject({ needed: '0', short: '0' })
    expect(materialLines([facts({ committed: '200' })])[0]).toMatchObject({ available: '0', short: '100.8' })
  })

  it('blocks a shortage in words, with the stock that is there but not usable; a reason overrides it', () => {
    const lines = materialLines([facts({ usable: '51.8', held: [{ reason: 'CR_VI_PENDING', quantity: '53.2' }] }), facts({ itemId: id(402), itemColourId: null, label: 'LIN', baseUom: 'M', planned: '3', usable: '120' })])
    const check = materialCheck(lines, null)
    expect(check).toMatchObject({ code: 'MATERIAL', state: 'BLOCKED' })
    expect(check.problems).toEqual([
      {
        path: `materials/${id(401)}/${id(601)}`,
        message: 'LEA BLK: 100.8 ft² needed, 51.8 usable on hand and 0 promised to other released work orders, so 49 ft² short. On hand but not usable: 53.2 ft² no chromium VI test result yet.',
      },
    ])
    expect(materialCheck(lines, { reason: '  ' }).state).toBe('BLOCKED')
    expect(materialCheck(lines, { reason: 'Leather arrives Monday; cutting starts Tuesday' })).toMatchObject({ state: 'OVERRIDDEN', problems: [expect.objectContaining({ path: `materials/${id(401)}/${id(601)}` })] })
    expect(materialCheck(materialLines([facts({})]), null)).toMatchObject({ state: 'OK', message: 'Usable stock at the site covers every material (1).' })
  })
})

describe('the release checklist (A1 §2.5, design 02 "Release check")', () => {
  const style = id(5)
  const released = { id: id(8), revision: 2, status: 'RELEASED', styleId: style }

  it('names the revision, label, certificate, work centres, BOM and cells in words', () => {
    expect(revisionCheck(style, released, released).state).toBe('OK')
    expect(revisionCheck(style, { ...released, status: 'OBSOLETE' }, { id: id(9), revision: 3 }).message).toBe(
      "Version 2 is OBSOLETE; a work order is released only with a RELEASED version. The style's released version now is 3: choose it on the work order.",
    )
    expect(draftVersionIt(4, 3)).toBe('La versione 4 è ancora una bozza: un ordine di lavoro parte solo con una versione rilasciata. La versione rilasciata del prodotto ora è la 3: sceglila nell’ordine di lavoro.')
    expect(draftVersionIt(1, null)).toMatch(/non ha una versione rilasciata: prima rilasciane una\.$/)
    expect(revisionCheck(style, null, null).message).toMatch(/No released version of the style is chosen. The style has no released version/)
    expect(labelCheck(released, null).message).toMatch(/names no garment label template/)
    expect(labelCheck(released, null).problems[0]!.path).toBe('checks/LABEL_TEMPLATE/none')
    // The product's own label serves a released revision that names none; a number on each garment needs a label before the work starts.
    const own = { id: id(11), code: 'LBL-OWN', revision: 2, status: 'ACTIVE' }
    expect(labelCheck(released, null, { serial: true, own })).toMatchObject({ state: 'OK', message: expect.stringContaining('LBL-OWN v2') })
    expect(labelCheck(released, null, { serial: true, own: null }).problems.map((problem) => problem.path)).toEqual(['checks/LABEL_TEMPLATE/number'])
    expect(labelCheck(released, { id: id(10), code: 'LBL', revision: 1, status: 'RETIRED' }).message).toBe('Garment label template LBL v1 is RETIRED; the release needs it ACTIVE.')
    expect(labelCheck(released, { id: id(10), code: 'LBL', revision: 1, status: 'ACTIVE' }).state).toBe('OK')
    // Active, and too narrow for the number of these garments: the work does not start with it; no reason passes it.
    const noRoom = { en: 'Too narrow (made up).', it: 'Troppo stretta (inventata).' }
    for (const check of [labelCheck(released, { id: id(10), code: 'LBL', revision: 1, status: 'ACTIVE', noRoom }), labelCheck(released, null, { serial: true, own: { ...own, noRoom } })]) {
      expect(check).toMatchObject({ state: 'BLOCKED', problems: [{ path: 'checks/LABEL_TEMPLATE/room', words: noRoom }] })
      expect(checkPassable(check, { scope: true, revision: true })).toBe(false)
    }
    expect(workCentreCheck('A1', 0, []).state).toBe('BLOCKED')
    expect(workCentreCheck('A1', 3, [{ kind: 'FINISHING', steps: [{ seq: 30, code: 'PRESS', name: 'Press' }] }]).problems).toMatchObject([
      { path: 'checks/WORK_CENTRES/FINISHING', message: 'No active FINISHING work centre on site A1 for step 30 PRESS (Press).' },
    ])
    expect(bomCheck(released, []).state).toBe('OK')
    expect(cellsCheck([]).message).toBe('The work order has no cells: add sizes from its order lines.')
    expect(cellsCheck([{ id: id(1), label: 'BLK 58', inRange: false }]).problems[0]!.path).toBe(`cells/${id(1)}/size`)
    expect(batchCheck(false).message).toMatch(/no active batch number series/)
  })

  it('needs a certificate covering every cell of PPE, and none for a style that is not PPE', () => {
    const covered = { outcome: 'covered' as const, certificateNumber: 'CERT-1', validTo: '2029-01-01', reasons: [], message: null }
    expect(certificateCheck([{ cellId: id(1), label: 'BLK 50', ...covered }, { cellId: id(2), label: 'BLK 52', ...covered }])).toMatchObject({
      state: 'OK',
      message: "Certificate CERT-1 (valid to 2029-01-01) covers every cell's colourway and size.",
    })
    const refused = certificateCheck([
      { cellId: id(1), label: 'BLK 50', ...covered },
      { cellId: id(2), label: 'BLK 56', outcome: 'refused', certificateNumber: null, validTo: null, reasons: ['Certificate CERT-1 does not cover size 56.'], message: null },
    ])
    expect(refused).toMatchObject({ state: 'BLOCKED', problems: [{ path: `cells/${id(2)}/certificate`, message: 'BLK 56: Certificate CERT-1 does not cover size 56.' }] })
    expect(refused.message).toBe('No valid certificate covers BLK 56 today (Reg. (EU) 2016/425): 1 of 2 cell(s).')
    expect(certificateCheck([{ cellId: id(1), label: 'BLK 50', outcome: 'not_required', certificateNumber: null, validTo: null, reasons: [], message: 'Style X is not PPE.' }])).toMatchObject({ state: 'NOT_REQUIRED', message: 'Style X is not PPE.' })
  })

  it('sorts the checks, lists every blocker and says how many in the refusal', () => {
    const checklist = releaseChecklist([batchCheck(true), cellsCheck([]), revisionCheck(style, released, released), labelCheck(released, null)])
    expect(checklist.checks.map((check) => check.code)).toEqual(['REVISION', 'LABEL_TEMPLATE', 'CELLS', 'BATCH_NUMBER'])
    expect(checklist.releasable).toBe(false)
    // owr-ov-b2 (BLOCKS B10): a revision naming no label has its own path (a stop the release may pass with a reason).
    expect(checklist.blockers.map((issue) => issue.path)).toEqual(['checks/LABEL_TEMPLATE/none', 'checks/CELLS'])
    expect(releaseRefusal('WO-00007', checklist)).toBe('Work order WO-00007 cannot be released yet: 2 problem(s) to fix first (label template, cells).')
    expect(releaseChecklist([batchCheck(true), materialCheck([], null)]).releasable).toBe(true)
  })
})

describe('the frozen spec against today\'s master (MES-005)', () => {
  const snapshot = (revisionId: string, revision: number, over: Partial<SpecSnapshot> = {}): SpecSnapshot => ({
    revision: { id: revisionId, revision, status: 'RELEASED' },
    label: { id: id(10), code: 'LBL', revision: 1, status: 'ACTIVE' },
    bom: { plannedHideYieldPct: '75', labelTemplateId: id(10), lines: [leather, lining] },
    steps: [step(10, 'CUTTING'), step(20, 'SEWING', '96.5')],
    ...over,
  })

  it('says nothing changed while the frozen revision is still the released one', () => {
    const same = compareSpec(snapshot(id(8), 1), snapshot(id(8), 1))
    expect(same).toMatchObject({ sameRevision: true, noMaster: false, label: { changed: false } })
    expect(same.summary).toEqual(["Version 1 is still the style's released version: nothing changed."])
  })

  it('lists what a newer revision changed: BOM, routing, minutes and label', () => {
    const newer = snapshot(id(9), 2, {
      label: { id: id(11), code: 'LBL', revision: 2, status: 'ACTIVE' },
      bom: { plannedHideYieldPct: '75', labelTemplateId: id(11), lines: [{ ...leather, wastagePct: '15' }] },
      steps: [step(10, 'CUTTING'), step(20, 'SEWING', '90'), step(30, 'INSPECTION', '5')],
    })
    const diff = compareSpec(snapshot(id(8), 1), newer)
    expect(diff.summary).toEqual([
      "The style's released version is now 2; the work order keeps version 1.",
      'BOM: 1 line removed, 1 line changed.',
      'Routing: 1 step added, 1 step changed, standard minutes 106.5 → 105 per garment.',
      'Garment label template: LBL v1 → LBL v2.',
    ])
    expect(compareSpec(snapshot(id(8), 1), null)).toMatchObject({ noMaster: true, summary: ['The style has no released version today; the work order keeps version 1.'] })
    expect(compareSpec(snapshot(id(8), 1), snapshot(id(9), 2)).summary).toEqual([
      "The style's released version is now 2; the work order keeps version 1.",
      'Its BOM, routing and label template are the same.',
    ])
  })
})
