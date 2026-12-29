import { describe, expect, it } from 'vitest'
import { fieldSave } from './fieldSaves'

describe('what a field of the drawer says about its save', () => {
  it('says why the sheet refused a value that the drawer handed over', () => {
    expect(fieldSave({ state: 'refused', reason: 'Use a number.', at: 1 }, { state: 'pending' })).toEqual({ state: 'refused', message: 'Use a number.' })
  })
  it('says that nobody knows when no answer came', () => {
    expect(fieldSave({ state: 'unknown', at: 1 }, undefined)).toMatchObject({ state: 'refused', message: expect.stringContaining('No answer came') })
  })
  it('keeps its own answer while the sheet has none', () => {
    expect(fieldSave(undefined, { state: 'refused', message: 'That row is no longer on the sheet.' })).toEqual({ state: 'refused', message: 'That row is no longer on the sheet.' })
  })
})
