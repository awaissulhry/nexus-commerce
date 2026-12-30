import { describe, expect, it } from 'vitest'
import { wayDays } from './way'

const here = (seq: number, department: number | null) => ({ seq, department, outsideDays: null })

describe('how long the making takes', () => {
  it('one working day for each department from Cutting on; the pattern needs no material', () => {
    expect(wayDays([here(10, 1), here(20, 2), here(30, 4), here(40, 6)])).toEqual({ work: 3, outside: 0 })
  })
  it('steps of one department one after another are one day; coming back to it is another', () => {
    expect(wayDays([here(30, 4), here(10, 2), here(20, 4), here(40, 3), here(50, 4)])).toEqual({ work: 4, outside: 0 })
  })
  it('a workshop takes its own days', () => {
    expect(wayDays([here(10, 2), { seq: 20, department: null, outsideDays: 5 }, here(30, 6)])).toEqual({ work: 2, outside: 5 })
  })
  it('no way, or no department known: nothing is taken off', () => {
    expect(wayDays([])).toEqual({ work: 0, outside: 0 })
    expect(wayDays([here(10, null)])).toEqual({ work: 0, outside: 0 })
  })
})
