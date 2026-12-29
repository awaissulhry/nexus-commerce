import { describe, expect, it } from 'vitest'

import { bulkFormulaOffer } from './bulkFormulaOffer'

const facts = { selected: 2, listings: 1, ready: true, canEdit: true }

describe('Apply formula to selected products…', () => {
  it('runs on ticked rows of one listing, and says how many', () => {
    expect(bulkFormulaOffer(facts)).toEqual({ disabled: false, description: 'One formula for the 2 ticked rows, with a preview' })
    expect(bulkFormulaOffer({ ...facts, selected: 1 }).description).toContain('the ticked row,')
  })
  it('is never grey without its reason', () => {
    for (const over of [{ selected: 0 }, { listings: 2 }, { ready: false }, { canEdit: false }]) {
      const offer = bulkFormulaOffer({ ...facts, ...over })
      expect(offer.disabled).toBe(true)
      expect(offer.description).toMatch(/\.$/)
    }
    expect(bulkFormulaOffer({ ...facts, selected: 0 }).description).toBe('Tick one or more rows first.')
  })
})
