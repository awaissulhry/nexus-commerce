import { describe, expect, it } from 'vitest'
import { bomIssues } from '../bom/rules'
import { openThings } from '../new-product/open'
import { scopeProblems } from '../release/scope'
import { isToMeasureOnly, sizeFitsStyle, sizesToMake, TO_MEASURE_SIZE, toMeasureSize } from './to-measure'

const blk = { id: 'c1', code: 'BLK', status: 'ACTIVE' as const }
const whole = { colourwayIds: [], sizes: [] }

describe('a product that is only made to measure', () => {
  it('has no size range and needs none: its materials and its release do not ask one', () => {
    expect(isToMeasureOnly({ mtmAllowed: true, sizes: [] })).toBe(true)
    expect(isToMeasureOnly({ mtmAllowed: true, sizes: ['50'] })).toBe(false)
    const codes = (toMeasure: boolean) => bomIssues([], { sizes: [], baseSize: null, colourways: [blk], toMeasure }, new Map(), { plannedHideYieldPct: null }).blockers.map((issue) => issue.code)
    expect(codes(true)).toEqual(['NO_LINES'])
    expect(codes(false)).toEqual(['NO_LINES', 'NO_SIZE_RANGE'])
    expect(scopeProblems(whole, { colourways: [blk], sizes: [], toMeasure: true })).toEqual([])
    expect(scopeProblems(whole, { colourways: [blk], sizes: [] }).map((problem) => problem.code)).toEqual(['SCOPE_EMPTY'])
    // Without a colour there is still nothing to make.
    expect(scopeProblems(whole, { colourways: [], sizes: [], toMeasure: true }).map((problem) => problem.code)).toEqual(['SCOPE_EMPTY'])
  })

  it('its piece says "to measure" where a size stands, and that fits every product', () => {
    expect(toMeasureSize(null)).toBe(TO_MEASURE_SIZE)
    expect(toMeasureSize('52')).toBe('52')
    expect(sizeFitsStyle(TO_MEASURE_SIZE, { sizes: [] })).toBe(true)
    expect(sizeFitsStyle('52', { sizes: ['50'] })).toBe(false)
    expect(sizesToMake({ mtmAllowed: true, sizes: [] })).toEqual([TO_MEASURE_SIZE])
    expect(sizesToMake({ mtmAllowed: true, sizes: ['50'] })).toEqual(['50'])
  })
})

describe('what is still open names its place', () => {
  const facts = { released: false, certificateMissing: false, label: true, pictures: 1, priced: true, materials: 1, steps: 1 }
  const blockers = (...codes: string[]) => codes.map((code) => ({ code, message: code }))
  it('no size and no colour are two things of their own, and "nothing to make" is not said a third time', () => {
    expect(openThings({ ...facts, blockers: blockers('NO_SIZE_RANGE', 'NO_ACTIVE_COLOURWAY', 'SCOPE_EMPTY') }).map((thing) => thing.code)).toEqual(['SIZES', 'COLOURWAY', 'RELEASE'])
    expect(openThings({ ...facts, blockers: blockers('SCOPE_EMPTY') }).map((thing) => thing.code)).toEqual(['CHECK', 'RELEASE'])
  })
})
