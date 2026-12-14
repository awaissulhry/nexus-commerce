import { describe, expect, it } from 'vitest'
import {
  FBA_BOX_RULES, FBA_CASE_PACK_MIN_BOXES, FBA_PALLET, buildCartons, cartonSummary, usableTemplate,
  type CartonSkuInput, type CartonTemplate,
} from './fba-cartons.js'
import { MIXED_BOX_DEFAULT } from './fba-send.js'

const T = (over: Partial<CartonTemplate> = {}): CartonTemplate => ({ unitsPerCase: 24, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.8, weightVerified: true, ...over })
const sku = (productId: string, units: number, over: Partial<CartonSkuInput> = {}): CartonSkuInput => ({
  productId, sku: productId.toUpperCase(), units, template: T(), unit: { lengthCm: 30, widthCm: 25, heightCm: 8 }, unitWeightKg: 0.6, ...over,
})

describe('buildCartons — whole cases first', () => {
  it('exact case multiples: whole cases only, no mixed box', () => {
    const plan = buildCartons([sku('a', 96)])
    expect(plan.totals).toMatchObject({ units: 96, boxes: 4, caseBoxes: 4, mixedBoxes: 0, kg: 59.2, unboxedUnits: 0 })
    expect(plan.boxes.map((b) => b.no)).toEqual([1, 2, 3, 4])
    expect(plan.boxes[0]).toMatchObject({ kind: 'case', lines: [{ productId: 'a', sku: 'A', units: 24 }], lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.8, heavy: false })
    expect(plan.skus[0]).toMatchObject({ wholeCases: 4, loose: 0, unboxed: 0 })
    expect(plan.totals.m3).toBeCloseTo(4 * 0.084, 3)
    expect(plan.problems).toEqual([])
  })

  it('leftovers go to a mixed box built by volume and kg (the F51 example: 4 + 3 loose in one box)', () => {
    const plan = buildCartons([
      sku('blk', 52, { template: T({ weightKg: 15.4 }) }),
      sku('hlm', 9, { template: T({ unitsPerCase: 6, lengthCm: 62, widthCm: 42, heightCm: 42, weightKg: 9.9 }), unit: { lengthCm: 30, widthCm: 25, heightCm: 22 }, unitWeightKg: 1.6 }),
    ])
    expect(plan.skus.map((s) => [s.sku, s.wholeCases, s.loose])).toEqual([['BLK', 2, 4], ['HLM', 1, 3]])
    expect(plan.totals).toMatchObject({ boxes: 4, caseBoxes: 3, mixedBoxes: 1, heavyBoxes: 2 })
    const mixed = plan.boxes[3]
    expect(mixed).toMatchObject({ no: 4, kind: 'mixed', declareAs: 'INDIVIDUAL', lengthCm: 60, widthCm: 40, heightCm: 40 })
    // Heaviest unit first: the helmets lead the box.
    expect(mixed.lines).toEqual([{ productId: 'hlm', sku: 'HLM', units: 3 }, { productId: 'blk', sku: 'BLK', units: 4 }])
    expect(mixed.weightKg).toBe(MIXED_BOX_DEFAULT.emptyKg + 3 * 1.6 + 4 * 0.6)
    expect(plan.totals.kg).toBe(2 * 15.4 + 9.9 + mixed.weightKg)
  })

  it('a loose unit without its own data takes the template share of the case', () => {
    const plan = buildCartons([sku('a', 25, { unit: null, unitWeightKg: null })])
    const mixed = plan.boxes.find((b) => b.kind === 'mixed')!
    expect(mixed.weightKg).toBe(Math.round((MIXED_BOX_DEFAULT.emptyKg + 14.8 / 24) * 100) / 100)
    expect(plan.problems).toEqual([])
  })

  it('mixed boxes close at 23 kg (empty box included) and split the rest', () => {
    const plan = buildCartons([sku('heavy', 30, { template: null, unit: { lengthCm: 10, widthCm: 10, heightCm: 10 }, unitWeightKg: 2 })])
    const mixed = plan.boxes.filter((b) => b.kind === 'mixed')
    // (23 − 1.2) / 2 = 10 units a box.
    expect(mixed.map((b) => b.lines[0].units)).toEqual([10, 10, 10])
    expect(mixed.every((b) => b.weightKg <= FBA_BOX_RULES.maxKg)).toBe(true)
    expect(mixed[0].weightKg).toBe(21.2)
    expect(mixed.every((b) => b.heavy)).toBe(true)
  })

  it('mixed boxes close at the fill share of the volume', () => {
    // 60 × 40 × 40 × 0.85 = 81 600 cm³; a 20 × 20 × 20 unit = 8 000 → 10 a box.
    const plan = buildCartons([sku('big', 25, { template: null, unit: { lengthCm: 20, widthCm: 20, heightCm: 20 }, unitWeightKg: 0.1 })])
    expect(plan.boxes.map((b) => b.lines[0].units)).toEqual([10, 10, 5])
  })

  it('packing groups never share a mixed box', () => {
    const plan = buildCartons([
      sku('a', 3, { template: null, packingGroupId: 'g1' }),
      sku('b', 3, { template: null, packingGroupId: 'g2' }),
    ])
    expect(plan.boxes.map((b) => [b.packingGroupId, b.lines.map((l) => l.productId)])).toEqual([['g1', ['a']], ['g2', ['b']]])
  })
})

describe('Amazon case-pack rule: ≥ 5 identical boxes', () => {
  it('4 identical cases = individual units; 5 = a case pack; 5 + loose = individual', () => {
    const four = buildCartons([sku('a', 4 * 24)]).skus[0]
    const five = buildCartons([sku('a', 5 * 24)]).skus[0]
    const fivePlus = buildCartons([sku('a', 5 * 24 + 1)]).skus[0]
    expect(FBA_CASE_PACK_MIN_BOXES).toBe(5)
    expect([four.declareAs, four.optimisedSplit]).toEqual(['INDIVIDUAL', false])
    expect([five.declareAs, five.optimisedSplit]).toEqual(['CASE_PACK', true])
    expect([fivePlus.declareAs, fivePlus.optimisedSplit, fivePlus.loose]).toEqual(['INDIVIDUAL', true, 1])
    expect(buildCartons([sku('a', 5 * 24)]).boxes.every((b) => b.declareAs === 'CASE_PACK')).toBe(true)
    // Fewer than 5 is never a problem (a hint on the SKUs tab, F51), and the sealed cases are never opened.
    const plan = buildCartons([sku('a', 4 * 24)])
    expect(plan.problems).toEqual([])
    expect(plan.boxes.every((b) => b.kind === 'case')).toBe(true)
  })
})

describe('limits: 63.5 cm, 23 kg, Heavy > 15 kg', () => {
  it('63.5 cm is allowed, 63.6 cm is OVERSIZE (blocking)', () => {
    expect(buildCartons([sku('a', 24, { template: T({ lengthCm: 63.5 }) })]).problems).toEqual([])
    const plan = buildCartons([sku('a', 48, { template: T({ lengthCm: 63.6 }) })])
    expect(plan.problems).toEqual([{ code: 'OVERSIZE', productId: 'a', sku: 'A', boxNos: [1, 2], units: 0, scope: 'box', blocking: true }])
    expect(plan.totals.overLimitBoxes).toBe(2)
    expect(plan.boxes[0].overSide).toBe(true)
  })

  it('23 kg is allowed, 23.01 kg is OVERWEIGHT (blocking); a 1-unit case over a limit only warns', () => {
    expect(buildCartons([sku('a', 24, { template: T({ weightKg: 23 }) })]).problems).toEqual([])
    expect(buildCartons([sku('a', 24, { template: T({ weightKg: 23.01 }) })]).problems)
      .toEqual([{ code: 'OVERWEIGHT', productId: 'a', sku: 'A', boxNos: [1], units: 0, scope: 'box', blocking: true }])
    const single = buildCartons([sku('a', 1, { template: T({ unitsPerCase: 1, lengthCm: 70, weightKg: 26 }) })])
    expect(single.problems.map((p) => [p.code, p.blocking])).toEqual([['OVERSIZE', false], ['OVERWEIGHT', false]])
  })

  it('Heavy is strictly above 15 kg', () => {
    expect(buildCartons([sku('a', 24, { template: T({ weightKg: 15 }) })]).boxes[0].heavy).toBe(false)
    expect(buildCartons([sku('a', 24, { template: T({ weightKg: 15.01 }) })]).boxes[0].heavy).toBe(true)
  })

  it('a loose unit bigger or heavier than the mixed box is not boxed (blocking)', () => {
    const tall = buildCartons([sku('a', 2, { unit: { lengthCm: 70, widthCm: 10, heightCm: 10 } })])
    expect(tall.problems).toEqual([
      { code: 'OVERSIZE', productId: 'a', sku: 'A', boxNos: [], units: 2, scope: 'unit', blocking: true },
    ])
    expect(tall.totals.unboxedUnits).toBe(2)
    expect(tall.boxes).toEqual([])
    const heavy = buildCartons([sku('a', 1, { unitWeightKg: 22 })])
    expect(heavy.problems.map((p) => [p.code, p.units, p.blocking])).toEqual([['OVERWEIGHT', 1, true]])
  })
})

describe('NO_TEMPLATE and WEIGHT_UNVERIFIED', () => {
  it('no template: the units go loose (a warning); no unit data either → not boxed (blocking)', () => {
    const loose = buildCartons([sku('a', 11, { template: null })])
    expect(loose.problems).toEqual([{ code: 'NO_TEMPLATE', productId: 'a', sku: 'A', boxNos: [], units: 0, scope: 'sku', blocking: false }])
    expect(loose.totals).toMatchObject({ boxes: 1, mixedBoxes: 1, unboxedUnits: 0 })
    const blind = buildCartons([sku('a', 11, { template: null, unitWeightKg: null })])
    expect(blind.problems).toEqual([{ code: 'NO_TEMPLATE', productId: 'a', sku: 'A', boxNos: [], units: 11, scope: 'sku', blocking: true }])
    expect(blind.skus[0].unboxed).toBe(11)
  })

  it('an incomplete template counts as none', () => {
    expect(usableTemplate(T({ heightCm: 0 }))).toBe(false)
    expect(usableTemplate(T({ unitsPerCase: 2.5 }))).toBe(false)
    expect(buildCartons([sku('a', 24, { template: T({ weightKg: Number.NaN }) })]).skus[0].unitsPerCase).toBeNull()
  })

  it('a template weight nobody weighed warns once per SKU, never blocks', () => {
    const plan = buildCartons([sku('a', 48, { template: T({ weightVerified: false }) })])
    expect(plan.problems).toEqual([{ code: 'WEIGHT_UNVERIFIED', productId: 'a', sku: 'A', boxNos: [1, 2], units: 0, scope: 'sku', blocking: false }])
    expect(plan.skus[0].weightVerified).toBe(false)
    expect(cartonSummary(plan)).toEqual({ boxes: 2, kg: 29.6, m3: 0.168, heavyBoxes: 0, pallets: 1, problems: ['WEIGHT_UNVERIFIED'], blocking: false })
  })

  it('0 units or a bad count builds nothing', () => {
    const plan = buildCartons([sku('a', 0), sku('b', -3), sku('c', 2.5)])
    expect(plan.boxes).toEqual([])
    expect(plan.pallets.count).toBe(0)
    expect(plan.problems).toEqual([])
  })
})

describe('pallets: 1200 × 800, ≤ 500 kg, ≤ 180 cm', () => {
  it('60 × 40 boxes stand 4 a layer; height counts the deck', () => {
    const plan = buildCartons([sku('a', 8 * 24, { template: T({ weightKg: 10 }) })])
    expect(plan.pallets.count).toBe(1)
    expect(plan.pallets.list[0]).toMatchObject({ boxNos: [1, 2, 3, 4, 5, 6, 7, 8], layers: 2, heightCm: 2 * 35 + FBA_PALLET.deckHeightCm, kg: 80 + FBA_PALLET.tareKg })
  })

  it('62 × 42 boxes turn to stand 2 a layer', () => {
    const plan = buildCartons([sku('h', 6 * 6, { template: T({ unitsPerCase: 6, lengthCm: 62, widthCm: 42, heightCm: 42, weightKg: 9.9 }) })])
    expect(plan.pallets.list[0].layers).toBe(3)
    expect(plan.pallets.list[0].heightCm).toBe(3 * 42 + 15)
  })

  it('height: the next layer that would pass 180 cm starts a new pallet', () => {
    // 35 cm layers: 15 + 4 × 35 = 155 fits, a fifth (190) does not → 16 boxes on pallet 1, 4 on pallet 2.
    const plan = buildCartons([sku('a', 20 * 24, { template: T({ weightKg: 5 }) })])
    expect(plan.pallets.list.map((p) => [p.boxNos.length, p.layers, p.heightCm])).toEqual([[16, 4, 155], [4, 1, 50]])
    expect(plan.pallets.list.every((p) => p.heightCm <= FBA_PALLET.maxHeightCm)).toBe(true)
  })

  it('weight: never above 500 kg including the pallet', () => {
    // 22 kg boxes: (500 − 22) / 22 = 21.7 → 21 boxes a pallet even though height leaves room for more layers.
    const plan = buildCartons([sku('a', 30, { template: T({ unitsPerCase: 1, lengthCm: 40, widthCm: 30, heightCm: 20, weightKg: 22 }) })])
    expect(plan.pallets.list.map((p) => p.boxNos.length)).toEqual([21, 9])
    expect(plan.pallets.list.every((p) => p.kg <= FBA_PALLET.maxKg)).toBe(true)
    expect(plan.pallets.list[0].kg).toBe(21 * 22 + 22)
    expect(plan.pallets.boxesOnPallets).toBe(30)
  })

  it('a box that fits no pallet is named, never stacked', () => {
    const plan = buildCartons([sku('a', 1, { template: T({ unitsPerCase: 1, lengthCm: 130, weightKg: 5 }) })])
    expect(plan.problems.find((p) => p.scope === 'pallet')).toEqual({ code: 'OVERSIZE', productId: null, sku: null, boxNos: [1], units: 0, scope: 'pallet', blocking: false })
    expect(plan.pallets.count).toBe(0)
  })
})
