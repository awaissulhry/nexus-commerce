import { describe, expect, it } from 'vitest'
import { materialSaidOf } from './material'

describe('one sentence about the material of an order', () => {
  it('names what is short; without names it says "some"; never "no list" beside either', () => {
    expect(materialSaidOf({ codes: ['MATERIAL', 'MATERIAL'], missing: 2, planned: true })).toEqual({ kind: 'SHORT', count: 2 })
    expect(materialSaidOf({ codes: ['MATERIAL'], missing: null, planned: null })).toEqual({ kind: 'SOME' })
    expect(materialSaidOf({ codes: ['MATERIAL'], missing: 0, planned: false })).toEqual({ kind: 'SOME' })
  })
  it('says once that there is no list', () => {
    expect(materialSaidOf({ codes: [], missing: 0, planned: false })).toEqual({ kind: 'NO_LIST' })
    expect(materialSaidOf({ codes: ['NO_LINES'], missing: 0, planned: false })).toBeNull()
    expect(materialSaidOf({ codes: ['CERTIFICATE'], missing: 0, planned: true })).toBeNull()
  })
})
