import { describe, expect, it } from 'vitest'
import { materialSaidOf, materialSolverOf, onlyItsCheck, restComesOn } from './material'

describe('one sentence about the material of an order', () => {
  it('names what is short; without names it says "some"; never "no list" beside either', () => {
    expect(materialSaidOf({ codes: ['MATERIAL', 'MATERIAL'], missing: 2, planned: true })).toEqual({ kind: 'SHORT', count: 2 })
    expect(materialSaidOf({ codes: ['MATERIAL'], missing: null, planned: null })).toEqual({ kind: 'SOME' })
    expect(materialSaidOf({ codes: ['MATERIAL'], missing: 0, planned: false })).toEqual({ kind: 'SOME' })
  })
  it('says once that there is no list', () => {
    expect(materialSaidOf({ codes: [], missing: 0, planned: false })).toEqual({ kind: 'NO_LIST' })
    expect(materialSaidOf({ codes: ['NO_LINES'], missing: 0, planned: false })).toBeNull()
    expect(materialSaidOf({ codes: ['CERTIFICATE'], missing: 0, planned: true })).toBeNull()
  })
})

describe('who solves a material that is short', () => {
  it('is Quality only when all that is short lies here and waits for its check', () => {
    const waits = { missing: '14.0286', waits: '14.0286' }
    expect(onlyItsCheck(waits)).toBe(true)
    expect(materialSolverOf([waits])).toBe('QUALITY')
    // A part of it, or another material, is still to come: the warehouse, as before.
    expect(materialSolverOf([{ missing: '14.0286', waits: '9.0000' }])).toBe('WAREHOUSE')
    expect(materialSolverOf([waits, { missing: '2.0000', waits: '0.0000' }])).toBe('WAREHOUSE')
    expect([materialSolverOf([]), onlyItsCheck({ missing: '0.0000', waits: '0' })]).toEqual(['WAREHOUSE', false])
  })
  it('the rest has the day of what is on its way, never a draft’s that nobody needs any more', () => {
    const sent = { day: '2026-12-28', draft: false }
    const row = { comesOn: null, arrivals: [{ day: '2027-02-01', draft: true }, sent] }
    expect(restComesOn(row, { waits: '4.0000', open: false })).toBe('2026-12-28')
    // Something is still to buy, or its day is not known: no day.
    expect(restComesOn(row, { waits: '4.0000', open: true })).toBeNull()
    expect(restComesOn({ comesOn: null, arrivals: [sent, { day: null, draft: false }] }, { waits: '4.0000', open: false })).toBeNull()
    expect(restComesOn({ comesOn: null, arrivals: [] }, { waits: '4.0000', open: false })).toBeNull()
    // Nothing waits here: the plan's own day.
    expect(restComesOn({ comesOn: '2026-12-30', arrivals: [sent] }, { waits: '0.0000', open: false })).toBe('2026-12-30')
  })
})
