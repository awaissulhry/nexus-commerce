import { describe, expect, it } from 'vitest'
import {
  boxLimitProblems, boxRanges, buildPackingPayload, contentUpdatePreview, isHeavyBox, planDifferences, plannedBoxesOf, unopenedPlanBoxes, wrongScanWords,
  type FbaPackedBoxFacts, type FbaPackingLine,
} from './fba-packing.js'
import type { FbaPackingSnapshot } from './fba-send.js'

const item = (productId: string, units: number, msku: string | null = productId.toUpperCase()) => ({ productId, sku: productId.toUpperCase(), msku, fnsku: `X00${productId}`, units })
const box = (boxNumber: number, over: Partial<FbaPackedBoxFacts> = {}): FbaPackedBoxFacts => ({
  boxNumber, packingGroupId: 'pg-1', contents: [item('jkt', 24)], lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.9,
  weightSource: 'SCALE', weightVerified: true, state: 'WEIGHED', packedAt: '2026-12-14T10:21:00.000Z', ...over,
})
const line = (productId: string, quantity: number, over: Partial<FbaPackingLine> = {}): FbaPackingLine => ({
  productId, sku: productId.toUpperCase(), msku: productId.toUpperCase(), quantity, prepOwner: 'SELLER', labelOwner: 'SELLER', ...over,
})
const groups = [{ packingGroupId: 'pg-1', items: [{ msku: 'JKT', quantity: 48 }] }]

describe('limits and words', () => {
  it('over 63.5 cm or 23 kg is refused with words; a one-unit box may be bigger; Heavy above 15 kg', () => {
    expect(boxLimitProblems({ boxNumber: 14, lengthCm: 64, widthCm: 42, heightCm: 42, weightKg: 9.9, units: 6 })).toEqual([
      { code: 'OVERSIZE', boxNumber: 14, words: 'Box 14: size 64 × 42 × 42 cm is over 63.5 cm a side: repack it into a smaller box' },
    ])
    expect(boxLimitProblems({ boxNumber: 5, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 23.4, units: 24 })[0]).toMatchObject({ code: 'OVERWEIGHT', words: 'Box 5: 23.4 kg is over 23 kg: split it into two boxes' })
    expect(boxLimitProblems({ boxNumber: 1, lengthCm: 90, widthCm: 40, heightCm: 35, weightKg: 30, units: 1 })).toEqual([])
    expect(boxLimitProblems({ boxNumber: 1, lengthCm: 63.5, widthCm: 40, heightCm: 35, weightKg: 23, units: 6 })).toEqual([])
    expect([isHeavyBox(15), isHeavyBox(15.01), isHeavyBox(null)]).toEqual([false, true, false])
  })

  it('numbers the plan boxes and says where a wrong scan belongs', () => {
    const packing: Pick<FbaPackingSnapshot, 'groups'> = { groups: [{ packingGroupId: 'pg-1', items: [], boxes: [
      { kind: 'case', packingGroupId: 'pg-1', quantity: 4, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.8, items: [{ productId: 'gry', msku: 'GRY', quantity: 24 }] },
      { kind: 'case', packingGroupId: 'pg-1', quantity: 2, lengthCm: 62, widthCm: 42, heightCm: 42, weightKg: 9.9, items: [{ productId: 'hlm', msku: 'HLM', quantity: 6 }] },
    ] }] }
    const planned = plannedBoxesOf(packing)
    expect(planned.map((b) => b.boxNumber)).toEqual([1, 2, 3, 4, 5, 6])
    expect(planned[4]).toMatchObject({ lengthCm: 62, weightKg: 9.9, packingGroupId: 'pg-1' })
    expect(wrongScanWords(5, 'gry', 'GALE-JKT-GRY-M', planned)).toBe('Not in box 5: GALE-JKT-GRY-M belongs in boxes 1–4')
    expect(wrongScanWords(5, 'hlm', 'XAVIA-HLM-WHT-M', planned)).toBeNull()
    expect(wrongScanWords(9, 'gry', 'GALE-JKT-GRY-M', planned)).toBeNull()
    expect(wrongScanWords(1, 'vest', 'AIREON-VEST', planned)).toBe('Not in box 1: the plan has no box for AIREON-VEST')
    expect(boxRanges([9, 1, 2, 3, 7])).toBe('1–3, 7, 9')
    expect(plannedBoxesOf(null)).toEqual([])
    // FB-21: only the boxes nobody opened, with the plan's contents and kg; a product off the plan's lines has no SKU
    const left = unopenedPlanBoxes(planned, new Set([1, 2, 3, 4, 5]), new Map())
    expect(left).toEqual([{
      boxNumber: 6, packingGroupId: 'pg-1', contents: [{ productId: 'hlm', sku: null, msku: 'HLM', units: 6 }], units: 6,
      planKg: 9.9, weighedKg: null, weightVerified: false, lengthCm: 62, widthCm: 42, heightCm: 42, state: null,
    }])
  })

  it('differences from the plan: > 5 % weight, a new Heavy, units short', () => {
    const planned = plannedBoxesOf({ groups: [{ packingGroupId: 'pg-1', items: [], boxes: [
      { kind: 'case', packingGroupId: 'pg-1', quantity: 2, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 15.4, items: [{ productId: 'jkt', msku: 'JKT', quantity: 24 }] },
    ] }] })
    const diffs = planDifferences([box(1, { weightKg: 16.9 }), box(2, { weightKg: 15.6, contents: [item('jkt', 23)] })], planned)
    expect(diffs.map((d) => d.words)).toEqual([
      'Box 1 weighed 16.9 kg (plan 15.4 kg, +1.5 kg)',
      'Box 2: 23 of 24 JKT',
    ])
    // A box the plan kept under 15 kg that weighs more gets the Heavy label.
    expect(planDifferences([box(1, { weightKg: 15.2 })], plannedBoxesOf({ groups: [{ packingGroupId: 'pg-1', items: [], boxes: [
      { kind: 'case', packingGroupId: 'pg-1', quantity: 1, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.8, items: [{ productId: 'jkt', msku: 'JKT', quantity: 24 }] },
    ] }] })).map((d) => d.kind)).toEqual(['HEAVY'])
  })
})

describe('buildPackingPayload', () => {
  it('API (default): one Amazon box per real box with its items, prep and label owner per item', () => {
    const answer = buildPackingPayload({ mode: 'API', boxes: [box(2), box(1, { weightKg: 16.9 })], lines: [line('jkt', 48, { prepOwner: 'AMAZON' })], groups })
    expect(answer.mustFix).toEqual([])
    expect(answer.exceptions).toEqual([])
    expect(answer.heavyBoxes).toEqual([1])
    expect(answer).toMatchObject({ boxes: 2, units: 48, weightKg: 31.8, contentSource: 'BOX_CONTENT_PROVIDED' })
    expect(answer.payload).toEqual({ packageGroupings: [{ packingGroupId: 'pg-1', boxes: [
      { contentInformationSource: 'BOX_CONTENT_PROVIDED', dimensions: { unitOfMeasurement: 'CM', length: 60, width: 40, height: 35 }, weight: { unit: 'KG', value: 16.9 }, quantity: 1, items: [{ msku: 'JKT', quantity: 24, prepOwner: 'AMAZON', labelOwner: 'SELLER' }] },
      { contentInformationSource: 'BOX_CONTENT_PROVIDED', dimensions: { unitOfMeasurement: 'CM', length: 60, width: 40, height: 35 }, weight: { unit: 'KG', value: 14.9 }, quantity: 1, items: [{ msku: 'JKT', quantity: 24, prepOwner: 'AMAZON', labelOwner: 'SELLER' }] },
    ] }] })
  })

  it('BARCODE_2D: the same boxes with no items (the barcode carries them); MANUAL: MANUAL_PROCESS and the exception', () => {
    const twoD = buildPackingPayload({ mode: 'BARCODE_2D', boxes: [box(1), box(2)], lines: [line('jkt', 48)], groups })
    expect(twoD.payload!.packageGroupings[0].boxes.map((b) => [b.contentInformationSource, b.items])).toEqual([['BARCODE_2D', undefined], ['BARCODE_2D', undefined]])
    expect(twoD.exceptions).toEqual([])
    const manual = buildPackingPayload({ mode: 'MANUAL', boxes: [box(1), box(2)], lines: [line('jkt', 48)], groups })
    expect(manual.exceptions).toEqual(['MANUAL_BOX_COUNT'])
    expect(manual.payload!.packageGroupings[0].boxes[0]).toMatchObject({ contentInformationSource: 'MANUAL_PROCESS' })
    expect(manual.payload!.packageGroupings[0].boxes[0].items).toBeUndefined()
  })

  it('a typed or template weight is WEIGHT_UNVERIFIED with its SKUs and boxes', () => {
    const answer = buildPackingPayload({ mode: 'API', boxes: [box(1, { weightSource: 'TYPED', weightVerified: false }), box(2)], lines: [line('jkt', 48)], groups })
    expect(answer.exceptions).toEqual(['WEIGHT_UNVERIFIED'])
    expect(answer).toMatchObject({ unverifiedSkus: ['JKT'], unverifiedBoxes: [1] })
    expect(answer.payload).not.toBeNull()
  })

  it('must-fix blocks the payload: open, empty, no size, no weight, over a limit, no group, no MSKU, group mismatch, over the plan', () => {
    const answer = buildPackingPayload({
      mode: 'API',
      boxes: [
        box(1, { state: 'OPEN', packedAt: null }),
        box(2, { contents: [] }),
        box(3, { lengthCm: null, weightKg: null }),
        box(4, { lengthCm: 64, weightKg: 23.5, contents: [item('jkt', 30)] }),
        box(5, { packingGroupId: null, contents: [item('vest', 2, null)] }),
      ],
      lines: [line('jkt', 48)],
      groups: [...groups, { packingGroupId: 'pg-2', items: [] }],
    })
    expect(answer.payload).toBeNull()
    expect(answer.mustFix.map((p) => p.words)).toEqual([
      'Box 1 is still open: close it first',
      'Box 2 is empty',
      'Box 3 has no size',
      'Box 3 is not weighed',
      'Box 4: size 64 × 40 × 35 cm is over 63.5 cm a side: repack it into a smaller box',
      'Box 4: 23.5 kg is over 23 kg: split it into two boxes',
      'Box 5 has no packing group: Amazon split this plan into 2',
      'Box 5: VEST has no Amazon SKU in this market',
      "JKT: Amazon's packing group holds 48 units; the boxes hold 78",
      'JKT: 78 units packed; the plan sends 48',
    ])
    expect(buildPackingPayload({ mode: 'API', boxes: [], lines: [], groups: [] }).mustFix.map((p) => p.code)).toEqual(['NO_BOXES', 'NO_GROUP'])
  })
})

describe('contentUpdatePreview', () => {
  it('box by box against what Amazon placed: same, changed (size, weight, units), new and gone; SKU totals', () => {
    const placed = [
      { shipmentId: 'sh-1', boxId: 'FBA15K2XQ7RMU000002', lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.9, items: [{ msku: 'JKT', quantity: 24 }] },
      { shipmentId: 'sh-1', boxId: 'FBA15K2XQ7RMU000001', lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 15.4, items: [{ msku: 'JKT', quantity: 24 }] },
      { shipmentId: 'sh-2', boxId: 'FBA15K2XQ8TNU000001', lengthCm: 50, widthCm: 40, heightCm: 30, weightKg: 9.6, items: [{ msku: 'VEST', quantity: 24 }] },
    ]
    const preview = contentUpdatePreview([box(1, { weightKg: 16.9 }), box(2, { contents: [item('jkt', 20)] })], placed)
    expect(preview.rows).toEqual([
      { boxNumber: 1, amazonBoxId: 'FBA15K2XQ7RMU000001', shipmentId: 'sh-1', state: 'CHANGED', changes: ['Weight 15.4 kg → 16.9 kg'] },
      { boxNumber: 2, amazonBoxId: 'FBA15K2XQ7RMU000002', shipmentId: 'sh-1', state: 'CHANGED', changes: ['JKT 24 → 20'] },
      { boxNumber: null, amazonBoxId: 'FBA15K2XQ8TNU000001', shipmentId: 'sh-2', state: 'GONE', changes: ["Amazon's box FBA15K2XQ8TNU000001 has no packed box: it would be removed"] },
    ])
    expect(preview.skus).toEqual([{ msku: 'JKT', placed: 48, packed: 44, difference: -4 }, { msku: 'VEST', placed: 24, packed: 0, difference: -24 }])
    expect(preview.words).toBe('3 of 3 boxes differ from what Amazon placed: a content update would send them again')
    expect(contentUpdatePreview([box(1)], [{ ...placed[1], weightKg: 14.9 }]).rows[0].state).toBe('SAME')
    expect(contentUpdatePreview([box(1)], []).rows[0]).toMatchObject({ state: 'NEW' })
    expect(contentUpdatePreview([box(1)], []).words).toBe('Amazon has placed no boxes yet: nothing to compare')
  })
})
