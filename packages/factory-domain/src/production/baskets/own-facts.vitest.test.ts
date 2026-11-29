import { describe, expect, it } from 'vitest'
import { basketOwnFacts, type OwnColumnOnRecord } from './own-facts'

// owb-fl-lm13 (look row 4; P/oplus.js custSays, lcHas): the line's own columns as the worker's basket shows them. Made-up columns.
const SIZING: OwnColumnOnRecord = { id: 'c-sizing', name: 'Sizing', kind: 'CHOICE' }
const REMAKE: OwnColumnOnRecord = { id: 'c-remake', name: 'Remake', kind: 'YES_NO' }
const COMMENT: OwnColumnOnRecord = { id: 'c-comment', name: 'Comment', kind: 'TEXT' }
const RIDER: OwnColumnOnRecord = { id: 'c-rider', name: 'Rider number', kind: 'NUMBER' }
const NEEDED: OwnColumnOnRecord = { id: 'c-needed', name: 'Needed by', kind: 'DATE' }
const v = (value: string | number | boolean | null) => ({ value })

describe("the basket line's own facts (owb-fl-lm13, look row 4)", () => {
  it("the prototype's basket: Made to measure · Remake · the customer's comment, in the order's column order", () => {
    const facts = basketOwnFacts([SIZING, REMAKE, COMMENT], { 'c-sizing': v('Made to measure'), 'c-remake': v(true), 'c-comment': v('Rider 19 wants the collar 1 cm lower.') })
    expect(facts).toEqual([
      { columnId: 'c-sizing', name: 'Sizing', kind: 'CHOICE', value: 'Made to measure' },
      { columnId: 'c-remake', name: 'Remake', kind: 'YES_NO', value: 'yes' },
      { columnId: 'c-comment', name: 'Comment', kind: 'TEXT', value: 'Rider 19 wants the collar 1 cm lower.' },
    ])
  })

  it('a No, an empty text and a cleared value are no fact (P lcHas)', () => {
    expect(basketOwnFacts([SIZING, REMAKE, COMMENT], { 'c-sizing': v(null), 'c-remake': v(false), 'c-comment': v('   ') })).toEqual([])
  })

  it('a number stays its text (never money); a date its day', () => {
    expect(basketOwnFacts([RIDER, NEEDED], { 'c-rider': v('19.5'), 'c-needed': v('2026-12-04') })).toEqual([
      { columnId: 'c-rider', name: 'Rider number', kind: 'NUMBER', value: '19.5' },
      { columnId: 'c-needed', name: 'Needed by', kind: 'DATE', value: '2026-12-04' },
    ])
    expect(basketOwnFacts([RIDER], { 'c-rider': v(7) })[0]?.value).toBe('7')
  })

  it('a value of a column the order does not use is not shown; no line values: nothing', () => {
    expect(basketOwnFacts([SIZING], { 'c-sizing': v('Standard size'), 'c-remake': v(true) }).map((fact) => fact.columnId)).toEqual(['c-sizing'])
    expect(basketOwnFacts([SIZING, REMAKE], undefined)).toEqual([])
    expect(basketOwnFacts([], { 'c-remake': v(true) })).toEqual([])
  })
})
