import { describe, expect, it } from 'vitest'
import { stillToBill } from './rules'

const line = (id: string, orderLineId: string, quantity: string) => ({ id, orderLineId, quantity })

describe('what came and nobody billed yet', () => {
  it('is all of it while no invoice is there', () => {
    expect([...stillToBill([line('r1', 'o1', '100'), line('r2', 'o2', '5')], new Map())]).toEqual([['r1', '100.0000'], ['r2', '5.0000']])
  })
  it('an invoice bills what came first: the second delivery of the same order still waits for its own', () => {
    const came = [line('r1', 'o1', '100'), line('r2', 'o1', '60')]
    expect([...stillToBill(came, new Map([['o1', '100']]))]).toEqual([['r2', '60.0000']])
    expect([...stillToBill(came, new Map([['o1', '120.5']]))]).toEqual([['r2', '39.5000']])
    // Billed more than came: nothing is left, and never less than nothing.
    expect(stillToBill(came, new Map([['o1', '500']])).size).toBe(0)
  })
})
