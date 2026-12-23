import { describe, expect, it } from 'vitest'
import { UOMS } from './units'
import { UNIT_SHORT, unitShort } from './words'

describe('a unit as a person reads it', () => {
  it('every unit of the app has its words in both languages, and none of them is its code', () => {
    expect(Object.keys(UNIT_SHORT).sort()).toEqual([...UOMS].sort())
    for (const uom of UOMS) for (const locale of ['it', 'en'] as const) expect(unitShort(uom, locale), `${uom} ${locale}`).not.toBe(uom)
    expect([unitShort('PCS', 'en'), unitShort('PCS', 'it'), unitShort('FT2', 'it'), unitShort('HIDE', 'it'), unitShort('pcs', 'en')]).toEqual(['pcs', 'pz', 'ft²', 'pelli', 'pcs'])
  })
  it('the codes of an invoice line are the same units; one nobody knows stays as it was typed; none is nothing', () => {
    expect(['PZ', 'NR', 'PA', 'MT', 'MQ', 'KGM'].map((code) => unitShort(code, 'it'))).toEqual(['pz', 'pz', 'paia', 'm', 'm²', 'kg'])
    expect([unitShort(' Kit ', 'it'), unitShort('ore', 'en'), unitShort(null, 'it'), unitShort('', 'en'), unitShort('M2', 'ur')]).toEqual(['Kit', 'ore', '', '', 'm²'])
    // One of them, beside its number.
    expect([unitShort('PA', 'it', '1'), unitShort('HIDE', 'en', '1.0000'), unitShort('ROLL', 'it', '10'), unitShort('PCS', 'it', '1')]).toEqual(['paio', 'hide', 'rotoli', 'pz'])
  })
})
