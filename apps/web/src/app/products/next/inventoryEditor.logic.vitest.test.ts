import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CASE_COPY } from '@nexus/shared/stock-cases'

import {
  availableOf, buildMatrixModel, buildSingleModel, casesKey, casesOf, CASES_EDITOR_COPY, changesOf, countOf, countsCases, deltaOf, familyCaseSizes, farFrom, hasCaseColumns,
  undoOf, keepCasesOf, keepRefusedEdits, movedMessage, movedWords, onHandOf, pendingCellCount, refusedColumn, rowSyncStatus, rowTotalAvailable, stockLevelOf, totalsOf, withCasesEdit, withEdit,
  type MatrixModel,
} from './inventoryEditor.logic'
import { concernsEditor } from './useInventoryEditor'

const LOCS = [
  { id: 'fba', code: 'AMAZON-EU-FBA', name: 'Amazon FBA', type: 'AMAZON_FBA' },
  { id: 'it', code: 'IT-MAIN', name: 'Italy', type: 'WAREHOUSE' },
]
const model = (): MatrixModel => buildMatrixModel(LOCS, [
  { id: 'p1', sku: 'A-S', name: 'A small', thumbnailUrl: null, stockLevels: [{ locationId: 'it', locationCode: 'IT-MAIN', locationType: 'WAREHOUSE', quantity: 10, reserved: 2, available: 8, syncStatus: 'SYNCED' }] },
  { id: 'p2', sku: 'A-M', name: 'A medium', thumbnailUrl: null, stockLevels: [{ locationId: 'it', locationCode: 'IT-MAIN', locationType: 'WAREHOUSE', quantity: 3, reserved: 0, available: 3, syncStatus: 'FAILED' }, { locationId: 'fba', locationCode: 'AMAZON-EU-FBA', locationType: 'AMAZON_FBA', quantity: 7, reserved: 0, available: 7 }] },
])

describe('the model — one shape for a family and for a single product', () => {
  it('marks FBA and Shopify columns read-only and fills missing levels with zeros', () => {
    const m = model()
    expect(m.columns.map((c) => c.editable)).toEqual([false, true])
    expect(m.rows[0].cells.fba).toBeUndefined()
    expect(onHandOf(m.rows[0], 'fba', new Map())).toBe(0)
  })
  it('a single product is a one-row family with every active location present', () => {
    const m = buildSingleModel({ id: 'p9', sku: 'KNEE', name: 'Knee slider', thumbnailUrl: null, lowStockThreshold: 4 }, [{ location: LOCS[1], quantity: 20, reserved: 1, available: 19 }], LOCS)
    expect(m.rows).toHaveLength(1)
    expect(m.rows[0].lowStockThreshold).toBe(4)
    expect(availableOf(m.rows[0], 'it', new Map())).toBe(19)
    expect(availableOf(m.rows[0], 'fba', new Map())).toBe(0)
  })
})

describe('pending edits sit over the server numbers', () => {
  it('a typed value shows, moves Available live, and reports its delta', () => {
    const m = model()
    const p = withEdit(new Map(), m.rows[0], 'it', '15')
    expect(onHandOf(m.rows[0], 'it', p)).toBe(15)
    expect(availableOf(m.rows[0], 'it', p)).toBe(13)
    expect(deltaOf(m.rows[0], 'it', p)).toBe(5)
    expect(changesOf(p)).toEqual([{ productId: 'p1', locationId: 'it', value: 15, expected: 10 }])
  })
  it('🔴 a sale while the person types: the live re-read moves the server number, never the base — Apply sends the base the person saw', () => {
    // The cell shows 10; the person types 15 (+5).
    let p = withEdit(new Map(), model().rows[0], 'it', 15)
    // A sale books −1 and the editor re-reads quietly: the server now says 9, the edit stays over it.
    const reread = buildMatrixModel(LOCS, [{ id: 'p1', sku: 'A-S', name: 'A small', thumbnailUrl: null, stockLevels: [{ locationId: 'it', locationCode: 'IT-MAIN', locationType: 'WAREHOUSE', quantity: 9, reserved: 2, available: 7 }] }])
    expect(onHandOf(reread.rows[0], 'it', p)).toBe(15)
    expect(deltaOf(reread.rows[0], 'it', p)).toBe(5) // the person's change, not +6
    // Typing again over the re-read keeps the base too.
    p = withEdit(p, reread.rows[0], 'it', 16)
    expect(changesOf(p)).toEqual([{ productId: 'p1', locationId: 'it', value: 16, expected: 10 }])
    // Back to the base clears the edit, even though the server moved.
    expect(withEdit(p, reread.rows[0], 'it', 10).size).toBe(0)
  })
  it('🔴 the Undo of an Apply: only what was saved, back to the number of before, and never over a count that moved since', () => {
    const changes = [
      { productId: 'p1', locationId: 'it', value: 15, expected: 10 }, { productId: 'p2', locationId: 'it', value: 1, expected: 3 },
      { productId: 'p1', locationId: 'x', value: 7, expected: 7 }, { productId: 'p2', locationId: 'y', cases: [{ unitsPerCase: 6, cases: 2 }] },
    ]
    const results = [{ productId: 'p1', locationId: 'it', ok: true }, { productId: 'p2', locationId: 'it', ok: false }, { productId: 'p1', locationId: 'x', ok: true, noop: true }, { productId: 'p2', locationId: 'y', ok: true }]
    // `expected` = what this Apply wrote: a sale since then makes the server refuse the cell, by name.
    expect(undoOf(changes, results, () => 5)).toEqual([{ productId: 'p1', locationId: 'it', value: 10, expected: 15 }, { productId: 'p2', locationId: 'y', cases: [{ unitsPerCase: 6, cases: 5 }] }])
    expect(undoOf(changes, results.map((r) => ({ ...r, ok: false })), () => 5)).toEqual([])
  })
  it('after Apply: confirmed cells clear; a STALE_ON_HAND refusal keeps the value on the current number; other refusals keep the cell as it was', () => {
    let p = withEdit(new Map(), model().rows[0], 'it', 15)
    p = withEdit(p, model().rows[1], 'it', 1)
    const stale = keepRefusedEdits(p, [
      { productId: 'p1', locationId: 'it', ok: false, code: 'STALE_ON_HAND', current: 9 },
      { productId: 'p2', locationId: 'it', ok: true },
    ])
    expect([...stale.entries()]).toEqual([['p1:it', { value: 15, seen: 9 }]])
    expect(changesOf(stale)).toEqual([{ productId: 'p1', locationId: 'it', value: 15, expected: 9 }])
    const other = keepRefusedEdits(p, [{ productId: 'p2', locationId: 'it', ok: false, code: 'BELOW_RESERVED' }])
    expect([...other.entries()]).toEqual([['p2:it', { value: 1, seen: 3 }]])
  })
  it('🔴 a count typed while Apply is on its way stays, on the number that Apply wrote', () => {
    const sent = new Map([['p1:it', { value: 9, seen: 10 }], ['p2:it', { value: 1, seen: 3 }]])
    // Meanwhile: p1 typed again (12), p2 as sent, and another warehouse of p2 typed for the first time.
    const now = new Map([['p1:it', { value: 12, seen: 10 }], ['p2:it', { value: 1, seen: 3 }], ['p2:out', { value: 5, seen: 0 }]])
    const answers = [{ productId: 'p1', locationId: 'it', ok: true }, { productId: 'p2', locationId: 'it', ok: true }]
    expect([...keepRefusedEdits(now, answers, sent)]).toEqual([['p1:it', { value: 12, seen: 9 }], ['p2:out', { value: 5, seen: 0 }]])
    // Typed back to the old number during the save: the server holds 9 now, so the old number is a change again.
    expect([...keepRefusedEdits(new Map(), [answers[0]], sent)]).toEqual([['p1:it', { value: 10, seen: 9 }]])
    // A refused one that was typed again keeps the newer count.
    expect([...keepRefusedEdits(now, [{ productId: 'p1', locationId: 'it', ok: false, code: 'STALE_ON_HAND', current: 7 }, answers[1]], sent)][0]).toEqual(['p1:it', { value: 12, seen: 7 }])
  })
  it('🔴 sealed cases typed while Apply is on its way stay too', () => {
    const sent = new Map([['p1:it:12', 2], ['p2:it:12', 1]])
    expect([...keepCasesOf(new Map([['p1:it:12', 3], ['p2:it:12', 1], ['p2:out:12', 4]]), new Set(), sent)]).toEqual([['p1:it:12', 3], ['p2:out:12', 4]])
    expect([...keepCasesOf(sent, new Set(['p2:it']), sent)]).toEqual([['p2:it:12', 1]])
  })
  it('a count that moved while a person typed is asked about, with both numbers', () => {
    expect(movedWords(8, 7, 10)).toBe('It was 8 when you began to type, now it is 7. Write 10 all the same?')
    expect(movedMessage([{ sku: 'A-S', code: 'IT-MAIN', seen: 8, now: 7, value: 10 }])).toBe('A-S at IT-MAIN: It was 8 when you began to type, now it is 7. Write 10 all the same? Then press Apply.')
    expect(movedMessage([{ sku: 'A-S', code: 'IT-MAIN', seen: 8, now: 7, value: 10 }, { sku: 'A-M', code: 'IT-MAIN', seen: 3, now: 5, value: 4 }]))
      .toBe('2 counts moved while you typed. A-S at IT-MAIN: 8, now 7, yours 10. A-M at IT-MAIN: 3, now 5, yours 4. Write yours all the same? Then press Apply.')
    expect(movedMessage([])).toBeNull()
  })
  it('typing the server value back clears the edit; invalid input is refused', () => {
    const m = model()
    let p = withEdit(new Map(), m.rows[0], 'it', 15)
    p = withEdit(p, m.rows[0], 'it', 10)
    expect(p.size).toBe(0)
    expect(withEdit(p, m.rows[0], 'it', -1).size).toBe(0)
    expect(withEdit(p, m.rows[0], 'it', 2.5).size).toBe(0)
    expect(withEdit(p, m.rows[0], 'it', 'abc').size).toBe(0)
    // A cell that was emptied, an empty line of a pasted column, a letter in a number box: never a count of 0.
    for (const nothing of ['', '  ', null, undefined]) {
      expect(withEdit(new Map(), m.rows[0], 'it', nothing).size).toBe(0)
      expect(withCasesEdit(new Map(), m.rows[0], 'it', 12, nothing, new Map()).size).toBe(0)
    }
    for (const unclear of ['1.200', '12,5', '1e3', '0x10']) expect(withEdit(new Map(), m.rows[0], 'it', unclear).size).toBe(0)
  })
  it('available never goes below zero when on-hand is set under the reserved figure', () => {
    const m = model()
    const p = withEdit(new Map(), m.rows[0], 'it', 1)
    expect(availableOf(m.rows[0], 'it', p)).toBe(0)
  })
})

describe('totals and badges', () => {
  it('totals follow what the grid shows, pending included', () => {
    const m = model()
    const before = totalsOf(m, new Map())
    expect(before.cells.it).toEqual({ quantity: 13, reserved: 2, available: 11 })
    expect(before.totalAvailable).toBe(18)
    const p = withEdit(new Map(), m.rows[1], 'it', 13)
    expect(totalsOf(m, p).cells.it.quantity).toBe(23)
    expect(rowTotalAvailable(m.rows[1], m.columns, p)).toBe(20)
  })
  it('a row shows its worst sync state; a level with no state shows none', () => {
    const m = model()
    expect(rowSyncStatus(m.rows[0])).toBe('SYNCED')
    expect(rowSyncStatus(m.rows[1])).toBe('FAILED')
    expect(stockLevelOf(0, 10)).toBe('out'); expect(stockLevelOf(10, 10)).toBe('low'); expect(stockLevelOf(11, 10)).toBe('ok')
  })
})

// ── Step 3: cases — sealed per size + loose per warehouse ───────────────────────────────────
const c = (unitsPerCase: number, cases: number) => ({ unitsPerCase, cases })
const it_ = (quantity: number, cases?: Array<{ unitsPerCase: number; cases: number }>) => ({ locationId: 'it', locationCode: 'IT-MAIN', locationType: 'WAREHOUSE', quantity, reserved: 0, available: quantity, ...(cases === undefined ? {} : { cases }) })
/** p1: 12 / case, 4 sealed + 3 loose (51). p2: no case size. */
const cased = (): MatrixModel => buildMatrixModel(LOCS, [
  { id: 'p1', sku: 'A-S', name: 'A small', thumbnailUrl: null, caseSizes: [12], stockLevels: [it_(51, [c(12, 4)]), { locationId: 'fba', locationCode: 'AMAZON-EU-FBA', locationType: 'AMAZON_FBA', quantity: 7, reserved: 0, available: 7 }] },
  { id: 'p2', sku: 'A-M', name: 'A medium', thumbnailUrl: null, caseSizes: [], stockLevels: [it_(9)] },
])
/** q1: 12 / case and 6 / case — 2×12 + 1×6 + 3 loose (33). q2: 12 / case only, 1 + 5 (17). */
const twoSizes = (): MatrixModel => buildMatrixModel(LOCS, [
  { id: 'q1', sku: 'B-S', name: 'B small', thumbnailUrl: null, caseSizes: [6, 12], stockLevels: [it_(33, [c(12, 2), c(6, 1)])] },
  { id: 'q2', sku: 'B-M', name: 'B medium', thumbnailUrl: null, caseSizes: [12], stockLevels: [it_(17, [c(12, 1)])] },
])
const none = new Map<string, never>()

describe('cases — the model carries the case sizes and the sealed counts', () => {
  it('a family row and a single product both carry their case sizes (biggest first) and each level its sealed cases', () => {
    const m = cased()
    expect(m.rows[0].caseSizes).toEqual([12])
    expect(m.rows[0].cells.it.cases).toEqual([c(12, 4)])
    expect(m.rows[1].caseSizes).toEqual([])
    expect(twoSizes().rows[0].caseSizes).toEqual([12, 6])
    const single = buildSingleModel({ id: 'p9', sku: 'K', name: 'K', thumbnailUrl: null, caseSizes: [6] }, [{ location: LOCS[1], quantity: 13, reserved: 0, available: 13, cases: [c(6, 2)] }], LOCS)
    expect(single.rows[0].caseSizes).toEqual([6])
    expect(casesOf(single.rows[0], 'it', 6, none, none)).toMatchObject({ sealed: 2, loose: 1 })
  })
  it('the Cases columns show only at a warehouse and only when some row has a case size; one per family size', () => {
    expect(hasCaseColumns(cased())).toBe(true)
    expect(hasCaseColumns(model())).toBe(false)
    expect(cased().columns.map(countsCases)).toEqual([false, true])
    expect(countsCases({ locationType: 'SHOPIFY_LOCATION' })).toBe(false)
    expect(familyCaseSizes(cased())).toEqual([12])
    expect(familyCaseSizes(twoSizes())).toEqual([12, 6])
  })
  it('a broken case size is dropped; a stored count above the units reads clamped; an unknown size reads as none', () => {
    const m = buildMatrixModel(LOCS, [
      { id: 'a', sku: 'A', name: 'A', thumbnailUrl: null, caseSizes: [0, 2.5], stockLevels: [it_(10, [c(0, 1)])] },
      { id: 'b', sku: 'B', name: 'B', thumbnailUrl: null, caseSizes: [12], stockLevels: [it_(30, [c(12, 9), c(5, 2)])] },
    ])
    expect(m.rows[0].caseSizes).toEqual([])
    expect(casesOf(m.rows[0], 'it', 12, none, none)).toMatchObject({ size: null, loose: null })
    expect(casesOf(m.rows[1], 'it', 12, none, none)).toMatchObject({ sealed: 2, loose: 6, delta: 0 })
  })
})

describe('cases — one size: the cell shows "4 + 3" and previews a pending On hand (loose first, then a case opens)', () => {
  it('server numbers: 4 sealed + 3 loose', () => {
    const v = casesOf(cased().rows[0], 'it', 12, none, none)
    expect(v).toEqual({ size: 12, sealed: 4, loose: 3, delta: 0, typed: false, opens: 0, problem: null })
    expect(CASE_COPY.split([c(12, v.sealed)], v.loose!)).toBe('4 + 3')
  })
  it('lowering On hand takes the loose units first, then shows the case that opens', () => {
    const m = cased()
    expect(casesOf(m.rows[0], 'it', 12, withEdit(none, m.rows[0], 'it', 48), none)).toMatchObject({ sealed: 4, loose: 0, delta: 0, opens: 0 })
    const v = casesOf(m.rows[0], 'it', 12, withEdit(none, m.rows[0], 'it', 47), none)
    expect(v).toMatchObject({ sealed: 3, loose: 11, delta: -1, opens: 1, typed: false, problem: null })
    expect(CASES_EDITOR_COPY.opens(v.opens)).toBe('1 sealed case opens')
    expect(casesOf(m.rows[0], 'it', 12, withEdit(none, m.rows[0], 'it', 0), none)).toMatchObject({ sealed: 0, loose: 0, opens: 4 })
  })
  it('raising On hand never touches the sealed count: the units arrive loose', () => {
    const m = cased()
    expect(casesOf(m.rows[0], 'it', 12, withEdit(none, m.rows[0], 'it', 80), none)).toMatchObject({ sealed: 4, loose: 32, delta: 0 })
  })
})

describe('cases — several sizes: one column per size, the loose units after the smallest', () => {
  it('each size shows its own count; only the row\'s smallest own size carries the loose units', () => {
    const m = twoSizes()
    expect(casesOf(m.rows[0], 'it', 12, none, none)).toMatchObject({ size: 12, sealed: 2, loose: null })
    expect(casesOf(m.rows[0], 'it', 6, none, none)).toMatchObject({ size: 6, sealed: 1, loose: 3 })
    // q2 has no 6 / case: that cell has nothing to edit; its loose units sit in its 12 column.
    expect(casesOf(m.rows[1], 'it', 6, none, none)).toMatchObject({ size: null })
    expect(casesOf(m.rows[1], 'it', 12, none, none)).toMatchObject({ sealed: 1, loose: 5 })
  })
  it('a lower On hand opens the smallest case first', () => {
    const m = twoSizes()
    const p = withEdit(none, m.rows[0], 'it', 29)
    expect(casesOf(m.rows[0], 'it', 12, p, none)).toMatchObject({ sealed: 2, delta: 0, opens: 0 })
    expect(casesOf(m.rows[0], 'it', 6, p, none)).toMatchObject({ sealed: 0, loose: 5, delta: -1, opens: 1 })
  })
  it('a typed count is checked with the whole level: the other sizes keep theirs', () => {
    const m = twoSizes()
    // 2×12 + 2×6 = 36 > 33: the typed 6 / case cell is refused; the 12 cell is not typed and not red.
    const k = withCasesEdit(none, m.rows[0], 'it', 6, 2, none)
    expect(casesOf(m.rows[0], 'it', 6, none, k)).toMatchObject({ sealed: 2, typed: true, loose: null, problem: CASE_COPY.exceeds([c(12, 2), c(6, 2)], 33) })
    expect(casesOf(m.rows[0], 'it', 12, none, k)).toMatchObject({ sealed: 2, typed: false, problem: null })
    // One 12 case less makes room: both typed, both fine.
    const k2 = withCasesEdit(k, m.rows[0], 'it', 12, 1, none)
    expect(casesOf(m.rows[0], 'it', 6, none, k2)).toMatchObject({ sealed: 2, loose: 9, problem: null })
    expect(changesOf(none, k2)).toEqual([{ productId: 'q1', locationId: 'it', cases: [c(12, 1), c(6, 2)] }])
    expect(pendingCellCount(none, k2)).toBe(1)
  })
  it('a size the row does not have refuses a typed count', () => {
    const m = twoSizes()
    expect(withCasesEdit(none, m.rows[1], 'it', 6, 1, none).size).toBe(0)
  })
  it('the totals add each size and the loose units; the header names each size', () => {
    const m = twoSizes()
    expect(totalsOf(m, none).cases.it).toEqual({ sealed: [c(12, 3), c(6, 1)], loose: 8 })
    expect(CASES_EDITOR_COPY.header([12, 6], 6)).toBe('6 / case')
    expect(CASES_EDITOR_COPY.header([12], 12)).toBe('Cases')
    expect(CASES_EDITOR_COPY.headerTooltip([12])).toBe('Sealed cases + loose units (12 / case). A sale takes loose units first, then opens the smallest case.')
    expect(CASES_EDITOR_COPY.headerTooltip([12, 6])).toBe('Sealed cases + loose units. A sale takes loose units first, then opens the smallest case.')
  })
})

describe('cases — a typed sealed count', () => {
  it('shows as typed with its loose units and chip; typing the shown value back leaves nothing to apply', () => {
    const m = cased()
    let k = withCasesEdit(none, m.rows[0], 'it', 12, '2', none)
    expect(casesOf(m.rows[0], 'it', 12, none, k)).toMatchObject({ sealed: 2, loose: 27, delta: -2, typed: true, problem: null })
    k = withCasesEdit(k, m.rows[0], 'it', 12, 4, none)
    expect(k.size).toBe(0)
  })
  it('a count equal to the preview of a pending On hand is not a change (an undo restores the preview)', () => {
    const m = cased()
    const p = withEdit(none, m.rows[0], 'it', 47)
    let k = withCasesEdit(none, m.rows[0], 'it', 12, 2, p)
    expect(k.size).toBe(1)
    k = withCasesEdit(k, m.rows[0], 'it', 12, 3, p)
    expect(k.size).toBe(0)
  })
  it('refuses what is not a whole number ≥ 0, and any count on a row without a case size', () => {
    const m = cased()
    for (const bad of [-1, 1.5, 'abc', Number.NaN]) expect(withCasesEdit(none, m.rows[0], 'it', 12, bad, none).size).toBe(0)
    expect(withCasesEdit(none, m.rows[1], 'it', 12, 1, none).size).toBe(0)
  })
  it('a count the units cannot hold is kept, red, with the reason; enough units clear it; fewer units bring it back', () => {
    const m = cased()
    const k = withCasesEdit(none, m.rows[0], 'it', 12, 5, none)
    expect(casesOf(m.rows[0], 'it', 12, none, k)).toMatchObject({ sealed: 5, loose: null, typed: true, problem: CASE_COPY.exceeds([c(12, 5)], 51) })
    expect(casesOf(m.rows[0], 'it', 12, withEdit(none, m.rows[0], 'it', 60), k)).toMatchObject({ sealed: 5, loose: 0, problem: null })
    const three = withCasesEdit(none, m.rows[0], 'it', 12, 3, none)
    expect(casesOf(m.rows[0], 'it', 12, withEdit(none, m.rows[0], 'it', 30), three).problem).toBe(CASE_COPY.exceeds([c(12, 3)], 30))
  })
  it('0 always fits', () => {
    const m = cased()
    expect(casesOf(m.rows[0], 'it', 12, withEdit(none, m.rows[0], 'it', 0), withCasesEdit(none, m.rows[0], 'it', 12, 0, none))).toMatchObject({ sealed: 0, loose: 0, problem: null })
  })
})

describe('cases — one change per cell, refusals on the right cell', () => {
  it('units and cases of one cell travel together; a case-only count has no value; Apply counts cells', () => {
    const m = cased()
    const p = withEdit(none, m.rows[1], 'it', 12)
    let k = withCasesEdit(none, m.rows[0], 'it', 12, 3, p)
    expect(changesOf(p, k)).toEqual([{ productId: 'p2', locationId: 'it', value: 12, expected: 9 }, { productId: 'p1', locationId: 'it', cases: [c(12, 3)] }])
    expect(pendingCellCount(p, k)).toBe(2)
    const both = withEdit(p, m.rows[0], 'it', 60)
    k = withCasesEdit(none, m.rows[0], 'it', 12, 5, both)
    expect(changesOf(both, k)).toEqual([{ productId: 'p2', locationId: 'it', value: 12, expected: 9 }, { productId: 'p1', locationId: 'it', value: 60, expected: 51, cases: [c(12, 5)] }])
    expect(pendingCellCount(both, k)).toBe(2)
  })
  it('after an Apply only the refused cells keep their typed counts', () => {
    const m = twoSizes()
    let k = withCasesEdit(none, m.rows[0], 'it', 12, 1, none)
    k = withCasesEdit(k, m.rows[0], 'it', 6, 2, none)
    k = withCasesEdit(k, m.rows[1], 'it', 12, 0, none)
    expect([...keepCasesOf(k, new Set(['q1:it'])).keys()].sort()).toEqual([casesKey('q1', 'it', 12), casesKey('q1', 'it', 6)].sort())
    expect(keepCasesOf(k, new Set()).size).toBe(0)
  })
  it('a refusal turns red the cell it concerns', () => {
    expect(refusedColumn({ productId: 'p', locationId: 'l', cases: [c(12, 3)] }, 'NO_LOCATION')).toBe('cases')
    expect(refusedColumn({ productId: 'p', locationId: 'l', value: 3 }, 'CASES_EXCEED_UNITS')).toBe('onhand')
    expect(refusedColumn({ productId: 'p', locationId: 'l', value: 3, cases: [c(12, 9)] }, 'CASES_EXCEED_UNITS')).toBe('cases')
    expect(refusedColumn({ productId: 'p', locationId: 'l', value: 3, cases: [c(12, 9)] }, 'INVALID_VALUE')).toBe('onhand')
  })
})

describe('cases — the totals row: Σ sealed + Σ loose ("12 + 9")', () => {
  const family = () => buildMatrixModel(LOCS, [
    { id: 'v1', sku: 'V1', name: 'V1', thumbnailUrl: null, caseSizes: [12], stockLevels: [it_(51, [c(12, 4)])] },
    { id: 'v2', sku: 'V2', name: 'V2', thumbnailUrl: null, caseSizes: [12], stockLevels: [it_(50, [c(12, 4)])] },
    { id: 'v3', sku: 'V3', name: 'V3', thumbnailUrl: null, caseSizes: [12], stockLevels: [it_(52, [c(12, 4)])] },
    { id: 'v4', sku: 'V4', name: 'V4', thumbnailUrl: null, caseSizes: [], stockLevels: [it_(100)] },
  ])
  it('adds the rows with a case size only; FBA has none', () => {
    const t = totalsOf(family(), none)
    expect(t.cases.it).toEqual({ sealed: [c(12, 12)], loose: 9 })
    expect(CASE_COPY.split(t.cases.it!.sealed, t.cases.it!.loose)).toBe('12 + 9')
    expect(t.cases.fba).toBeNull()
    expect(totalsOf(model(), none).cases.it).toBeNull()
  })
  it('follows the pending numbers: the preview, and a typed count — never more cases than the units hold', () => {
    const m = family()
    const p = withEdit(none, m.rows[0], 'it', 47)
    expect(totalsOf(m, p).cases.it).toEqual({ sealed: [c(12, 11)], loose: 17 })
    const k = withCasesEdit(none, m.rows[1], 'it', 12, 9, none)
    expect(totalsOf(m, none, k).cases.it).toEqual({ sealed: [c(12, 12)], loose: 9 })
  })
})

describe('live: which stock events re-read the editor', () => {
  const ids = new Set(['p1', 'p2'])
  it('a stock or case change of a shown product, from elsewhere', () => {
    expect(concernsEditor({ type: 'inventory.stock_changed', id: 'p1', meta: { source: 'sse', subtype: 'cases' } }, ids)).toBe(true)
    expect(concernsEditor({ type: 'stock.adjusted', meta: { productId: 'p2', source: 'matrix' } }, ids)).toBe(true)
  })
  it('not its own Apply, not another product, not an FBA plan, not an event with no product', () => {
    expect(concernsEditor({ type: 'stock.adjusted', meta: { productId: 'p1', source: 'products-next-inventory-editor' } }, ids)).toBe(false)
    expect(concernsEditor({ type: 'inventory.stock_changed', id: 'zz' }, ids)).toBe(false)
    expect(concernsEditor({ type: 'inventory.stock_changed', id: 'p1', meta: { subtype: 'fba-plan' } }, ids)).toBe(false)
    expect(concernsEditor({ type: 'stock.adjusted' }, ids)).toBe(false)
  })
})

describe('the count a person types in the stock window', () => {
  it('reads a whole number and nothing else', () => {
    expect(['0', ' 12 ', '1200', 7].map(countOf)).toEqual([0, 12, 1200, 7])
    expect(['', null, undefined, '1.200', '12,5', 'abc', '-3', 2.5, -1, Number.NaN].map(countOf)).toEqual(Array(10).fill(null))
  })
  it('a count that moves far says what it was', () => {
    expect([farFrom(11, 100), farFrom(11, 0), farFrom(1200, 120), farFrom(11, 110), farFrom(5000, 50000)]).toEqual([null, 'was 11', 'was 1,200', 'was 11', 'was 5,000'])
    expect([farFrom(11, 12), farFrom(11, 11), farFrom(0, 500), farFrom(0, 0)]).toEqual([null, null, null, null])
  })
  // The browser's number box dropped what it did not expect: "1.200" was 100 pieces, "12,5" was 125 and "abc" was 0 (2026-12-24).
  it('🔴 Redo brings the number back: the grid reads a cell again inside the same edit, before React draws', () => {
    // The grid keeps for Redo what the cell says right after its setter. Read from the last draw, that was the OLD number.
    const code = readFileSync(new URL('./InventoryGrid.tsx', import.meta.url), 'utf8')
    for (const [renewed, told] of [['pendingRef.current = withEdit(', "onEdit(p.data, loc.locationId, n, 'onhand')"], ['pendingCasesRef.current = withCasesEdit(', "onEdit(p.data, loc.locationId, n, 'cases', units)"]]) {
      expect(code.indexOf(renewed), renewed).toBeGreaterThan(0)
      expect(code.indexOf(renewed)).toBeLessThan(code.indexOf(told))
    }
  })
  it('🔴 the cells are text boxes: what was typed reaches the reader as it was typed', () => {
    const code = readFileSync(new URL('./InventoryGrid.tsx', import.meta.url), 'utf8')
    expect(code).not.toMatch(/cellEditor: 'agNumberCellEditor'/)
    expect(code).not.toMatch(/Number\(String\(/)
  })
})
