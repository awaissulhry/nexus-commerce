import { describe, expect, it } from 'vitest'
import { basketsAtPrint, isSmallPartsType, MAX_BASKETS_AT_PRINT, tooManyBasketsWords, type PrintWorkOrderFacts } from './at-print'
import { MAX_BUNDLES_PER_MAKE } from '../bundles/rules'

/** owb- (order workflow, b2.3): one garment = one basket, made at "Print and start the work" behind the site's switch. */
const workOrder = (id: string, cells: Array<[string, number, number?]>, more: Partial<PrintWorkOrderFacts> = {}): PrintWorkOrderFacts => ({
  workOrderId: id,
  status: 'RELEASED',
  kind: 'SIZE_GRID',
  smallParts: false,
  cells: cells.map(([workOrderSizeId, quantity, activeBundles]) => ({ workOrderSizeId, quantity, activeBundles: activeBundles ?? 0 })),
  ...more,
})

describe('basketsAtPrint', () => {
  it('a 114-piece order makes 114 baskets of one garment each — over the cutting bench\'s 100', () => {
    const answer = basketsAtPrint({ switchOn: true, workOrders: [workOrder('wo-1', [['s48', 40], ['s50', 50], ['s52', 24]])] })
    expect(answer.ok).toBe(true)
    if (!answer.ok) return
    expect(answer.baskets).toHaveLength(114)
    expect(answer.baskets.length).toBeGreaterThan(MAX_BUNDLES_PER_MAKE)
    expect(answer.baskets.every((basket) => basket.quantity === 1 && basket.workOrderId === 'wo-1')).toBe(true)
    expect(answer.baskets.filter((basket) => basket.workOrderSizeId === 's50')).toHaveLength(50)
  })

  it('a small-parts line makes ONE basket with its pieces (per cell); a made-to-measure one is always one garment a basket', () => {
    expect(basketsAtPrint({ switchOn: true, workOrders: [workOrder('wo-gloves', [['one-size', 30]], { smallParts: true })] })).toEqual({ ok: true, baskets: [{ workOrderId: 'wo-gloves', workOrderSizeId: 'one-size', quantity: 30 }] })
    expect(basketsAtPrint({ switchOn: true, workOrders: [workOrder('wo-mtm', [['rider', 1]], { kind: 'MADE_TO_MEASURE', smallParts: true })] })).toEqual({ ok: true, baskets: [{ workOrderId: 'wo-mtm', workOrderSizeId: 'rider', quantity: 1 }] })
    expect(isSmallPartsType('GLOVES')).toBe(true)
    expect(isSmallPartsType('JACKET')).toBe(false)
    expect(isSmallPartsType(null)).toBe(false)
  })

  // owr-s5-2 step 5b (R6 C13; BASE owr-b-1 ProductTypeProfile.smallParts): a molded part — a product type profile marked small parts.
  it('owr-s5-2: a molded part (its profile marked small parts) is small parts: ONE basket per SIZE CELL, never one across two cells', () => {
    expect(isSmallPartsType('OTHER', true)).toBe(true)
    expect(isSmallPartsType('OTHER', false)).toBe(false)
    expect(isSmallPartsType('OTHER', null)).toBe(false)
    expect(isSmallPartsType('OTHER')).toBe(false)
    expect(isSmallPartsType(null, true)).toBe(true)
    // Gloves stay small parts whatever the profile says (the type's own rule).
    expect(isSmallPartsType('GLOVES', false)).toBe(true)
    const molded = workOrder('wo-molded', [['s', 20], ['m', 35], ['l', 0]], { smallParts: isSmallPartsType('OTHER', true) })
    expect(basketsAtPrint({ switchOn: true, workOrders: [molded] })).toEqual({
      ok: true,
      baskets: [
        { workOrderId: 'wo-molded', workOrderSizeId: 's', quantity: 20 },
        { workOrderId: 'wo-molded', workOrderSizeId: 'm', quantity: 35 },
      ],
    })
  })

  it('the switch off: nothing is made (the site\'s cutting makes the bundles, as today)', () => {
    expect(basketsAtPrint({ switchOn: false, workOrders: [workOrder('wo-1', [['s48', 2]])] })).toEqual({ ok: false, refusal: { code: 'SWITCH_OFF', workOrderId: null, workOrderSizeId: null, count: null, limit: null } })
  })

  it('refuses a work order not released, a cell that has its bundles, and a print over its own limit', () => {
    expect(basketsAtPrint({ switchOn: true, workOrders: [workOrder('wo-1', [['s48', 2]], { status: 'DRAFT' })] })).toMatchObject({ ok: false, refusal: { code: 'NOT_RELEASED', workOrderId: 'wo-1' } })
    expect(basketsAtPrint({ switchOn: true, workOrders: [workOrder('wo-1', [['s48', 2]], { status: 'ON_HOLD' })] })).toMatchObject({ ok: false, refusal: { code: 'NOT_RELEASED' } })
    expect(basketsAtPrint({ switchOn: true, workOrders: [workOrder('wo-1', [['s48', 2], ['s50', 3, 1]])] })).toMatchObject({ ok: false, refusal: { code: 'ALREADY_MADE', workOrderId: 'wo-1', workOrderSizeId: 's50' } })
    expect(basketsAtPrint({ switchOn: true, workOrders: [workOrder('wo-1', [['s48', MAX_BASKETS_AT_PRINT + 1]])] })).toEqual({ ok: false, refusal: { code: 'TOO_MANY', workOrderId: null, workOrderSizeId: null, count: MAX_BASKETS_AT_PRINT + 1, limit: MAX_BASKETS_AT_PRINT } })
    expect(basketsAtPrint({ switchOn: true, workOrders: [workOrder('wo-1', [['s48', MAX_BASKETS_AT_PRINT]], { status: 'IN_PROGRESS' })] }).ok).toBe(true)
    // owr-ov-b1 (BLOCKS B27): 2400 suits are one print now; the words of a larger one name a way out that helps.
    expect(MAX_BASKETS_AT_PRINT).toBeGreaterThanOrEqual(2400)
    expect(tooManyBasketsWords(MAX_BASKETS_AT_PRINT + 1)).toBe(`This print would make ${MAX_BASKETS_AT_PRINT + 1} baskets; one print makes at most ${MAX_BASKETS_AT_PRINT}. Turn baskets at print off for this site (its cutting then makes the baskets), or move some lines to another order, then print.`)
    expect(tooManyBasketsWords(MAX_BASKETS_AT_PRINT + 1)).not.toContain('Make the work orders in parts')
  })

  it('a cell of 0 makes nothing; the order of baskets is work order then cell', () => {
    const answer = basketsAtPrint({ switchOn: true, workOrders: [workOrder('wo-1', [['s48', 0], ['s50', 1]]), workOrder('wo-2', [['s52', 1]], { smallParts: true })] })
    expect(answer).toEqual({ ok: true, baskets: [{ workOrderId: 'wo-1', workOrderSizeId: 's50', quantity: 1 }, { workOrderId: 'wo-2', workOrderSizeId: 's52', quantity: 1 }] })
  })
})
