import { describe, expect, it } from 'vitest'
import { FBA_CAPACITY_STANDARD, fbaCapacityFits, fbaCapacityLeft, fbaCapacityRows, m3Words, storageTypesOf, type FbaCapacityInput, type FbaCapacityLoad, type FbaCapacityProduct } from './fba-capacity.js'
import { checkFbaLimits } from './fba-limits.js'

// A helmet box: 40 × 30 × 25 cm = 0.03 m³ a unit, 1.6 kg.
const helmet: FbaCapacityProduct = { productId: 'h', sku: 'HELMET', unitCm: { lengthCm: 40, widthCm: 30, heightCm: 25 }, unitKg: 1.6 }
// A long box: 80 cm side → over the standard limits.
const rack: FbaCapacityProduct = { productId: 'r', sku: 'RACK', unitCm: { lengthCm: 80, widthCm: 20, heightCm: 20 }, unitKg: 4 }
const noSize: FbaCapacityProduct = { productId: 'n', sku: 'NOSIZE', unitCm: null, unitKg: 1 }
const month = (m3ByType: Record<string, number>, stale = false) => ({ month: '2026-12', m3ByType, staleDays: stale ? 40 : 2, stale })
const input = (over: Partial<FbaCapacityInput> = {}): FbaCapacityInput => ({
  market: 'IT', month: month({ STANDARD: 10 }), products: [helmet, rack, noSize],
  atAmazon: [{ productId: 'h', units: 100 }], booked: [{ label: 'plan …aaa', units: [{ productId: 'h', units: 50 }] }], ...over,
})
const send = (units: number, over: Partial<FbaCapacityLoad> = {}): FbaCapacityLoad => ({ label: 'the send', units: [{ productId: 'h', units }], ...over })

describe('fbaCapacityLeft', () => {
  it('left = typed − at Amazon (units × unit m³) − booked (units × unit m³)', () => {
    const left = fbaCapacityLeft(input())
    expect(left.types).toEqual([{ type: 'STANDARD', limitM3: 10, atAmazonM3: 3, bookedM3: 1.5, leftM3: 5.5, unknown: null }])
    expect(left.words).toBeNull()
  })
  it('booked uses the packed boxes\' outer m³ when every box is measured', () => {
    const left = fbaCapacityLeft(input({ booked: [{ label: 'plan …aaa', units: [{ productId: 'h', units: 50 }], boxes: [{ lengthCm: 60, widthCm: 50, heightCm: 50, count: 4, items: [{ productId: 'h', units: 12 }] }] }] }))
    expect(left.types[0]).toMatchObject({ bookedM3: 0.6, leftM3: 6.4 })
  })
  it('a box with one unmeasured side falls back to units', () => {
    const left = fbaCapacityLeft(input({ booked: [{ label: 'p', units: [{ productId: 'h', units: 50 }], boxes: [{ lengthCm: 60, widthCm: null, heightCm: 50, count: 4, items: [{ productId: 'h', units: 12 }] }] }] }))
    expect(left.types[0]).toMatchObject({ bookedM3: 1.5 })
  })
  it('a SKU at Amazon with no size makes every type it might be unknown', () => {
    const left = fbaCapacityLeft(input({ atAmazon: [{ productId: 'h', units: 100 }, { productId: 'n', units: 3 }] }))
    expect(left.types[0]).toMatchObject({ atAmazonM3: null, leftM3: null })
    expect(left.types[0].unknown).toMatch(/NOSIZE has no unit size/)
  })
  it('an oversize SKU at Amazon does not touch STANDARD', () => {
    const left = fbaCapacityLeft(input({ atAmazon: [{ productId: 'h', units: 100 }, { productId: 'r', units: 30 }], month: month({ STANDARD: 10, OVERSIZE: 2 }) }))
    expect(left.types.find((t) => t.type === 'STANDARD')).toMatchObject({ atAmazonM3: 3, leftM3: 5.5 })
    expect(left.types.find((t) => t.type === 'OVERSIZE')).toMatchObject({ atAmazonM3: null, leftM3: null })
  })
  it('a product carrying its storage type counts there', () => {
    const left = fbaCapacityLeft(input({ products: [helmet, { ...rack, storageType: 'OVERSIZE' }, noSize], atAmazon: [{ productId: 'r', units: 10 }], booked: [], month: month({ STANDARD: 10, OVERSIZE: 2 }) }))
    expect(left.types).toEqual([
      { type: 'STANDARD', limitM3: 10, atAmazonM3: 0, bookedM3: 0, leftM3: 10, unknown: null },
      { type: 'OVERSIZE', limitM3: 2, atAmazonM3: 0.32, bookedM3: 0, leftM3: 1.68, unknown: null },
    ])
  })
  it('no Amazon stock read → at Amazon unknown with the reason', () => {
    const left = fbaCapacityLeft(input({ atAmazon: null, atAmazonMissing: 'no FBA pool serves IT' }))
    expect(left.types[0]).toMatchObject({ atAmazonM3: null, leftM3: null, unknown: 'at Amazon: no FBA pool serves IT' })
  })
  it('no month typed / stale month', () => {
    expect(fbaCapacityLeft(input({ month: null }))).toMatchObject({ typed: false, types: [], words: expect.stringMatching(/No capacity typed for this month in IT/) })
    const stale = fbaCapacityLeft(input({ month: month({ STANDARD: 10 }, true) }))
    expect(stale.words).toMatch(/typed 40 d ago/)
    expect(stale.types[0]).toMatchObject({ atAmazonM3: 3, leftM3: null })
  })
})

describe('fbaCapacityFits', () => {
  const left = fbaCapacityLeft(input())
  it('fits: the send\'s m³ ≤ left', () => {
    expect(fbaCapacityFits(left, send(100), [helmet])).toEqual({ fits: true, needM3ByType: { STANDARD: 3 }, words: 'Fits the capacity left in IT 2026-12: STANDARD: the send needs 3.00 m³, 5.50 m³ left of 10.00 m³' })
  })
  it('does not fit', () => {
    const fit = fbaCapacityFits(left, send(200), [helmet])
    expect(fit.fits).toBe(false)
    expect(fit.words).toBe('Does not fit the capacity left in IT 2026-12: STANDARD: the send needs 6.00 m³, 5.50 m³ left of 10.00 m³')
  })
  it('the send\'s boxes count when measured', () => {
    expect(fbaCapacityFits(left, send(10, { boxes: [{ lengthCm: 100, widthCm: 100, heightCm: 60, count: 10, items: [{ productId: 'h', units: 1 }] }] }), [helmet]).fits).toBe(false)
  })
  it('unknown dims → null with the SKU named', () => {
    const fit = fbaCapacityFits(left, { label: 's', units: [{ productId: 'n', units: 2 }] }, [noSize])
    expect(fit).toMatchObject({ fits: null, words: expect.stringMatching(/NOSIZE has no unit size/) })
  })
  it('stale month → null', () => {
    expect(fbaCapacityFits(fbaCapacityLeft(input({ month: month({ STANDARD: 10 }, true) })), send(1), [helmet])).toMatchObject({ fits: null, words: expect.stringMatching(/older than 35 d/) })
  })
  it('no month → null', () => {
    expect(fbaCapacityFits(fbaCapacityLeft(input({ month: null })), send(1), [helmet]).fits).toBeNull()
  })
  it('a type the send needs is not typed → null', () => {
    const l = fbaCapacityLeft(input({ products: [helmet, { ...rack, storageType: 'OVERSIZE' }] }))
    expect(fbaCapacityFits(l, { label: 's', units: [{ productId: 'r', units: 1 }] }, [{ ...rack, storageType: 'OVERSIZE' }]))
      .toMatchObject({ fits: null, words: expect.stringMatching(/OVERSIZE is not typed for 2026-12 in IT: the send needs 0.03 m³/) })
  })
  it('an oversize product with no storage type → null, never STANDARD', () => {
    const fit = fbaCapacityFits(left, { label: 's', units: [{ productId: 'r', units: 1 }] }, [rack])
    expect(fit).toMatchObject({ fits: null, words: expect.stringMatching(/RACK is over the standard-size limits/) })
    expect(fit.needM3ByType).toEqual({})
  })
  it('APPAREL typed → a SKU with no storage type is not known', () => {
    const l = fbaCapacityLeft(input({ month: month({ STANDARD: 10, APPAREL: 5 }), atAmazon: [], booked: [] }))
    expect(fbaCapacityFits(l, send(1), [helmet])).toMatchObject({ fits: null, words: expect.stringMatching(/cannot tell STANDARD from APPAREL/) })
  })
  it('a known "no" wins over an unknown type', () => {
    const fit = fbaCapacityFits(left, { label: 's', units: [{ productId: 'h', units: 200 }, { productId: 'n', units: 1 }] }, [helmet, noSize])
    expect(fit.fits).toBe(false)
  })
})

describe('storage type and words', () => {
  it('standard = Amazon EU standard size (45 × 34 × 26 cm, 12 kg, longest to longest); weight matters', () => {
    expect(FBA_CAPACITY_STANDARD).toEqual({ sidesCm: [45, 34, 26], maxKg: 12 })
    const typed = new Set(['STANDARD'] as const)
    expect(storageTypesOf(helmet, typed).types).toEqual(['STANDARD'])
    expect(storageTypesOf({ ...helmet, unitKg: 13 }, typed).types).not.toContain('STANDARD')
    // Sides are sorted before the compare: 26 × 45 × 34 fits; 50 cm long or 30 cm on the short side does not.
    expect(storageTypesOf({ ...helmet, unitKg: 1, unitCm: { lengthCm: 26, widthCm: 45, heightCm: 34 } }, typed).types).toEqual(['STANDARD'])
    expect(storageTypesOf({ ...helmet, unitKg: 1, unitCm: { lengthCm: 50, widthCm: 20, heightCm: 10 } }, typed).types).not.toContain('STANDARD')
    expect(storageTypesOf({ ...helmet, unitKg: 1, unitCm: { lengthCm: 40, widthCm: 30, heightCm: 30 } }, typed)).toMatchObject({ why: expect.stringContaining('45 × 34 × 26 cm, 12 kg') })
    expect(storageTypesOf({ ...helmet, unitKg: null }, typed)).toMatchObject({ why: 'HELMET has no unit weight' })
  })
  it('m³ with 2 decimals', () => {
    expect(m3Words(1.236)).toBe('1.24 m³')
    expect(m3Words(0)).toBe('0.00 m³')
  })
  it('the limit check carries the unknown words (NEEDS_PERSON) and the fit (PASS / STOP)', () => {
    const limits = { sendEurCents: 100_000, monthEurCents: 1_000_000, sendUnits: 10_000, skuUnits: 10_000, ownFloorDays: 0, dataMaxHours: 24 } as never
    const run = (capacity: { fits: boolean | null; words?: string } | null) => checkFbaLimits({ units: 1, skus: [{ sku: 'H', units: 1, ownDaysAfter: 99 }] } as never, limits, 0, { capacity }).checks.find((c) => c.code === 'CAPACITY')
    expect(run({ fits: null, words: 'NOSIZE has no unit size' })).toMatchObject({ pass: null, words: 'NOSIZE has no unit size' })
    expect(run({ fits: false, words: 'no' })).toMatchObject({ pass: false, words: 'no' })
    expect(run(null)).toMatchObject({ pass: null, words: 'Capacity left this month not known yet' })
  })
})

describe('fbaCapacityRows (FB-21)', () => {
  const rows = (units: FbaCapacityLoad['units'], over: Partial<FbaCapacityInput> = {}) => fbaCapacityRows(fbaCapacityLeft(input(over)), { label: 'the send', units }, [helmet, rack, noSize])
  it('the send\'s m³ beside what is left', () => {
    expect(rows([{ productId: 'h', units: 20 }])).toEqual([{ type: 'STANDARD', needM3: 0.6, limitM3: 10, atAmazonM3: 3, bookedM3: 1.5, leftM3: 5.5, unknown: null }])
  })
  it('a SKU of the send with no size: the need is null with the reason, never a part of it', () => {
    expect(rows([{ productId: 'h', units: 20 }, { productId: 'n', units: 1 }])[0]).toMatchObject({ needM3: null, leftM3: 5.5, unknown: expect.stringMatching(/^the send: NOSIZE has no unit size/) })
  })
  it('no capacity typed: the type the send needs, with no limit', () => {
    expect(rows([{ productId: 'h', units: 20 }], { month: null })).toEqual([{ type: 'STANDARD', needM3: 0.6, limitM3: null, atAmazonM3: null, bookedM3: null, leftM3: null, unknown: null }])
  })
})
