import { describe, expect, it } from 'vitest'
import { OVERRIDE_TICK_CODES } from '../../core/overrides'
import { RELEASE_OVERRIDABLE } from '../release/gate'
import { fillRefusal, guessLike, matchColours, mayStayEmpty, NOTHING_STOPS, type LikeCandidate } from './rules'

describe('what may stay empty', () => {
  it('a tick passes each, the release lets each pass, and nothing the law asks is among them', () => {
    for (const code of NOTHING_STOPS) expect([OVERRIDE_TICK_CODES.includes(code), RELEASE_OVERRIDABLE.has(code)], code).toEqual([true, true])
    expect(['NO_LEATHER', 'NO_CE_CLASS', 'WASTAGE_OUT_OF_RANGE', 'MATERIAL_BLOCKED'].filter(mayStayEmpty)).toEqual([])
  })
})

describe('a draft filled from another product', () => {
  const draft = { status: 'DRAFT', revisions: [{ status: 'DRAFT' }], lines: 0, steps: 0, sameProduct: false, sameCompany: true }
  it('only an empty draft that was never in use, of the same company', () => {
    expect(fillRefusal(draft)).toBeNull()
    expect(fillRefusal({ ...draft, revisions: [] })).toBeNull()
    expect(fillRefusal({ ...draft, status: 'ACTIVE' })).toBe('NOT_DRAFT')
    expect(fillRefusal({ ...draft, revisions: [{ status: 'DRAFT' }, { status: 'RELEASED' }] })).toBe('NOT_DRAFT')
    expect(fillRefusal({ ...draft, steps: 1 })).toBe('HAS_PARTS')
    expect(fillRefusal({ ...draft, sameProduct: true })).toBe('SAME_PRODUCT')
    expect(fillRefusal({ ...draft, sameCompany: false })).toBe('OTHER_COMPANY')
  })

  it('its colours are matched by their words, then by the library’s colour; one onto one when each has one', () => {
    const colour = (id: string, name: string, colourId: string | null = null) => ({ id, name, colourId })
    expect([...matchColours([colour('s1', 'Nero'), colour('s2', 'Rosso', 'red')], [colour('o1', 'red', 'red'), colour('o2', 'NERO ')])]).toEqual([['s1', 'o2'], ['s2', 'o1']])
    expect([...matchColours([colour('s1', 'Black')], [colour('o1', 'As asked')])]).toEqual([['s1', 'o1']])
    expect(matchColours([colour('s1', 'Black'), colour('s2', 'Blue')], [colour('o1', 'As asked')]).size).toBe(0)
  })
})

describe('the app’s guess', () => {
  const product = (styleId: string, extra: Partial<LikeCandidate> = {}): LikeCandidate => ({ styleId, productType: 'SUIT', productTypeProfileId: null, orderedByCustomer: null, ordered: null, complete: true, ...extra })
  const design = { productType: 'SUIT', productTypeProfileId: 'race' }

  it('the same kind, with something to give; this customer’s last one before anybody’s', () => {
    expect(guessLike(design, [product('old', { ordered: '2027-01-01' }), product('theirs', { orderedByCustomer: '2026-05-01', ordered: '2026-05-01' }), product('glove', { productType: 'GLOVES', ordered: '2027-03-01' })])).toBe('theirs')
    expect(guessLike(design, [product('any', { ordered: '2027-01-01' }), product('race', { productTypeProfileId: 'race' })])).toBe('race')
    expect(guessLike(design, [product('empty', { complete: false, orderedByCustomer: '2027-03-01' }), product('full')])).toBe('full')
    expect(guessLike(design, [product('glove', { productType: 'GLOVES' })])).toBeNull()
  })
})
