import { describe, expect, it } from 'vitest'
import { NUMBERS_AT_ONCE, numbersAtStart, readOnGarment, stillReady } from './numbers'

const number = (id: string, looked?: boolean) => ({ id, serial: `SN-${id}`, ...(looked === undefined ? {} : { looked }) })

describe('the numbers a release starts with', () => {
  it('are none when more of them are there than may go: one was scrapped after its number was printed, and nobody wrote which', () => {
    const three = { releasable: 2, readySerials: [number('a', true), number('b', true), number('c', true)] }
    expect([numbersAtStart(three), readOnGarment(three)]).toEqual([[], true])
    expect([numbersAtStart({ ...three, releasable: 3 }), readOnGarment({ ...three, releasable: 3 })]).toEqual([['a', 'b', 'c'], false])
  })

  it('are of the garments somebody looked at; one nobody is sure of waits for a person', () => {
    const mixed = { releasable: 2, readySerials: [number('a', false), number('b', true)] }
    expect([numbersAtStart(mixed), readOnGarment(mixed)]).toEqual([['b'], true])
    expect(numbersAtStart({ releasable: 2, readySerials: [number('a', false)] })).toEqual([])
    expect(numbersAtStart({ releasable: 1, readySerials: [number('a')] })).toEqual(['a'])
  })

  it('are never more than one release names', () => {
    const many = Array.from({ length: NUMBERS_AT_ONCE + 20 }, (_, index) => number(String(index), true))
    expect(numbersAtStart({ releasable: many.length, readySerials: many })).toHaveLength(NUMBERS_AT_ONCE)
  })

  it('lose the ones that are gone when the list is read again', () => {
    expect(stillReady(['a', 'b'], [number('b', true), number('c', true)])).toEqual(['b'])
  })
})
