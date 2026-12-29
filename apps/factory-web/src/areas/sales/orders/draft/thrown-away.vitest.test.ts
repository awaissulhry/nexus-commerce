import { describe, expect, it } from 'vitest'
import { mayReadPlaces } from '../record/overview/use-mockup-pages'
import { isThrownAway, throwAway } from './thrown-away'

describe('the page asks the server nothing that it cannot have', () => {
  it('a draft that this tab throws away is not read again: from the press on, and as before where the server says no', async () => {
    let answer: (value: string) => void = () => undefined
    const going = throwAway('draft-1', () => new Promise<string>((resolve) => { answer = resolve }))
    // The change is told to the open page before the press has its answer.
    expect(isThrownAway('draft-1')).toBe(true)
    answer('gone')
    expect([await going, isThrownAway('draft-1'), isThrownAway('draft-2')]).toEqual(['gone', true, false])
    await expect(throwAway('draft-2', () => Promise.reject(new Error('it has more now')))).rejects.toThrow('it has more now')
    expect(isThrownAway('draft-2')).toBe(false)
  })
  it('where the scan code stands is asked by who prints and by a designer; Finance or a reader of orders asks nothing', () => {
    expect(mayReadPlaces(['orders.view', 'production.print.start'])).toBe(true)
    expect(mayReadPlaces(['orders.view.own'])).toBe(true)
    expect(mayReadPlaces(['orders.view', 'invoices.view', 'money.price'])).toBe(false)
  })
})
