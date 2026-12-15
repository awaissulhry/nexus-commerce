import { describe, expect, it } from 'vitest'

import { boxOptions, boxSizeCheck, boxSizeForm, chosenBox, readBoxSizes } from './boxSizesModel'

/** FW-29 — the Box select of the Cartons step (board F51 "Our box M · 55 × 40 × 40 cm"). */
const M = { id: 'm', name: 'Our box M', lengthCm: 55, widthCm: 40, heightCm: 40, emptyKg: 0.9, maxKg: 23, version: 2 }
const S = { ...M, id: 's', name: 'Our box S', lengthCm: 35, version: 1 }
const own = { lengthCm: 60, widthCm: 40, heightCm: 40, emptyKg: 1.2, maxKg: 23 }

describe('the Box select', () => {
  it('a draft box that is one of the sizes shows it; another one is listed first as the draft’s own', () => {
    expect(chosenBox([S, M], { ...own, lengthCm: 55, emptyKg: 0.9 })).toBe('m')
    expect(boxOptions([S, M], M).map((o) => o.label)).toEqual(['Our box S · 35 × 40 × 40 cm', 'Our box M · 55 × 40 × 40 cm'])
    expect(chosenBox([M], own)).toBe('draft')
    expect(boxOptions([M], own)[0]).toEqual({ value: 'draft', label: 'This draft’s box · 60 × 40 × 40 cm' })
    // The same sides with another empty weight is another box.
    expect(chosenBox([M], { ...M, emptyKg: 1.2 })).toBe('draft')
  })
  it('reads the list, or says the server’s sentence', () => {
    expect(readBoxSizes(200, { sizes: [M] })).toEqual({ ok: true, sizes: [M] })
    expect(readBoxSizes(403, { error: 'No permission' })).toEqual({ ok: false, message: 'No permission' })
  })
})

describe('the dialog', () => {
  it('a new size starts from the draft’s box with no name; a comma is a decimal point', () => {
    expect(boxSizeForm(null, own)).toEqual({ name: '', lengthCm: '60', widthCm: '40', heightCm: '40', emptyKg: '1.2', maxKg: '23' })
    expect(boxSizeCheck({ ...boxSizeForm(M, own), lengthCm: '55,5' }).body).toEqual({ name: 'Our box M', lengthCm: 55.5, widthCm: 40, heightCm: 40, emptyKg: 0.9, maxKg: 23 })
  })
  it('names every wrong field: no name, over 63.5 cm, over 23 kg, empty heavier than full', () => {
    expect(boxSizeCheck({ name: ' ', lengthCm: '64', widthCm: '', heightCm: '40', emptyKg: '-1', maxKg: '24' })).toEqual({
      errors: { name: 'Give the box a name', lengthCm: 'Above 0, at most 63.5 cm', widthCm: 'Above 0, at most 63.5 cm', emptyKg: '0 or more, below 23 kg', maxKg: 'Above 0, at most 23 kg' }, body: null,
    })
    expect(boxSizeCheck({ ...boxSizeForm(M, own), emptyKg: '5', maxKg: '4' }).errors).toEqual({ maxKg: 'More than the empty box' })
  })
})
