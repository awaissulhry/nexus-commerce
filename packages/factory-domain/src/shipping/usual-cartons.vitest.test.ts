import { describe, expect, it } from 'vitest'
import { packagingTypeProblems } from './packaging/rules'
import { boxesInUse, isUsualCarton, missingCartons, USUAL_CARTONS } from './usual-cartons'

/** The boxes a packing bench starts with. */
const made = USUAL_CARTONS.map((carton) => ({ ...carton, kind: 'CARTON', name: carton.name.en, active: true }))

describe('the usual cartons', () => {
  it('fit a jacket, a suit and five suits, each a packaging type the list takes', () => {
    expect(USUAL_CARTONS.map((carton) => carton.id)).toEqual(['JACKET', 'SUIT', 'FIVE_SUITS'])
    for (const { id, name, ...values } of USUAL_CARTONS) for (const language of ['en', 'it'] as const) expect(packagingTypeProblems('CARTON', { ...values, name: name[language], palletKind: null, costPerUnit: null, costCurrency: null }), id).toEqual([])
  })
  it('are made only for a company with no carton or box in use, and never twice', () => {
    expect(missingCartons([], 'en')).toHaveLength(3)
    expect(missingCartons([{ kind: 'POLYBAG', name: 'Bag', active: true }], 'en')).toHaveLength(3)
    expect(missingCartons([{ kind: 'BOX', name: 'Our box', active: true }], 'en')).toEqual([])
    expect(missingCartons(made, 'en')).toEqual([])
    // One switched off keeps its name: it is not made again.
    expect(missingCartons([{ kind: 'CARTON', name: 'Box for 1 suit', active: false }], 'en').map((carton) => carton.id)).toEqual(['JACKET', 'FIVE_SUITS'])
    expect([boxesInUse(made), boxesInUse(made.map((row) => ({ ...row, active: false })))]).toEqual([3, 0])
  })
  it('stay "usual" until somebody changes one', () => {
    expect(made.every(isUsualCarton)).toBe(true)
    expect(isUsualCarton({ ...made[0]!, innerLengthCm: '45.00', tareKg: '0.3000' })).toBe(true)
    expect(isUsualCarton({ ...made[0]!, maxWeightKg: '6' })).toBe(false)
    expect(isUsualCarton({ ...made[0]!, name: 'Our jacket box' })).toBe(false)
    expect(isUsualCarton({ ...made[0]!, tareKg: null })).toBe(false)
  })
})
