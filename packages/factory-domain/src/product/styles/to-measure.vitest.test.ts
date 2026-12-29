import { describe, expect, it } from 'vitest'
import { bomIssues } from '../bom/rules'
import { openThings, papersOpen } from '../new-product/open'
import { scopeProblems } from '../release/scope'
import { amendmentProblems, type AmendableLine } from '../../sales/amendments/amendments'
import { sizeInWords } from '../../documents/abroad'
import { sizesText } from '../../sales/quotes/document'
import { sizeProblems } from '../sizes/rules'
import { rangeProblems } from './rules'
import { isToMeasureOnly, sizeFitsStyle, sizeOnPaper, sizeSaid, sizesToMake, sizeTimes, TO_MEASURE_SIZE, toMeasureSize } from './to-measure'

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
  it('nobody said yet if it protects its rider: the first thing, once, for who writes the draft, also of a product in use', () => {
    const open = openThings({ ...facts, protectionSaid: false, blockers: blockers('PROTECTION_NOT_SAID', 'NO_SIZE_RANGE') })
    expect(open.map((thing) => thing.code)).toEqual(['PROTECTION', 'SIZES', 'RELEASE'])
    expect(open[0]).toMatchObject({ stops: 'LAW', solver: 'DRAFT' })
    expect(openThings({ ...facts, released: true, protectionSaid: false, blockers: [] }).map((thing) => thing.code)).toEqual(['PROTECTION'])
    expect(openThings({ ...facts, released: true, blockers: [] })).toEqual([])
  })

  it('the papers a finished garment waits for are said while the product is set up, after what stops the print and before what stops nothing', () => {
    expect(papersOpen(['CERTIFICATE', 'USER_INFORMATION', 'DECLARATION_OF_CONFORMITY'])).toEqual(['DECLARATION', 'LEAFLET'])
    const open = openThings({ ...facts, released: true, label: false, pictures: 0, blockers: [], papers: ['DECLARATION', 'LEAFLET'] })
    expect(open.map((thing) => thing.code)).toEqual(['LABEL', 'DECLARATION', 'LEAFLET', 'PICTURE'])
    expect(open.find((thing) => thing.code === 'LEAFLET')).toMatchObject({ stops: 'LEAVES', solver: 'PAPER' })
  })
})

describe('one garment made to measure is one person’s', () => {
  const line = (sizes: AmendableLine['sizes']): AmendableLine => ({ id: 'line-1', seq: 10, kind: 'SIZE_GRID', closedShort: false, sizes, inWorkOrders: new Map() })
  const typed = (pieces: number, had: AmendableLine['sizes'], putBack = false) =>
    amendmentProblems({ status: 'CONFIRMED', reason: null, current: [line(had)], lines: [{ id: 'line-1', sizes: [{ size: 'MTM', quantity: pieces }] }], putBack }).map((issue) => issue.path)
  it('a line takes one of it; an older line may keep what it has, never more; a change put back goes back to what was', () => {
    expect([typed(1, [{ size: '50', quantity: 1 }]), typed(3, [{ size: '50', quantity: 3 }]), typed(3, [])]).toEqual([[], ['body/lines/0/sizes'], ['body/lines/0/sizes']])
    expect([typed(3, [{ size: 'MTM', quantity: 3 }]), typed(2, [{ size: 'MTM', quantity: 3 }]), typed(4, [{ size: 'MTM', quantity: 3 }])]).toEqual([[], [], ['body/lines/0/sizes']])
    expect(typed(3, [{ size: 'MTM', quantity: 1 }], true)).toEqual([])
  })
  it('its word is no size: no chart and no range takes it', () => {
    const size = (code: string) => sizeProblems({ code, label: null, bodyMeasures: null } as never).map((issue) => issue.path)
    expect([size('52'), size('MTM')]).toEqual([[], ['code']])
    const scale = [{ code: '52', status: 'ACTIVE' }, { code: 'MTM', status: 'ACTIVE' }] as never
    expect([rangeProblems(['52'], scale), rangeProblems(['52', 'MTM'], scale).map((issue) => issue.path), rangeProblems(['MTM'], scale, ['MTM'])]).toEqual([[], ['sizes/1'], []])
  })
})

describe('a size on paper', () => {
  it('as the product has it; made to measure in the language of the paper, never our short word', () => {
    expect([sizeOnPaper('52', 'it'), sizeOnPaper(TO_MEASURE_SIZE, 'it'), sizeOnPaper(TO_MEASURE_SIZE, 'en')]).toEqual(['52', 'su misura', 'made to measure'])
    expect([sizeSaid('taglia', '52', 'it'), sizeSaid('taglia', TO_MEASURE_SIZE, 'it'), sizeSaid('size', TO_MEASURE_SIZE, 'en')]).toEqual(['taglia 52', 'su misura', 'made to measure'])
    expect([sizeTimes('52', 3, 'it'), sizeTimes(TO_MEASURE_SIZE, 1, 'en')]).toEqual(['52×3', 'made to measure × 1'])
    expect([sizeInWords({ size: TO_MEASURE_SIZE }, 'it'), sizeInWords({ size: '52' }, 'en')]).toEqual(['su misura', 'size 52'])
    expect(sizesText([{ size: '52', quantity: 2, unitPrice: null }, { size: TO_MEASURE_SIZE, quantity: 1, unitPrice: null }], 'EUR', 'it')).toBe('52×2 · su misura × 1')
  })
})
