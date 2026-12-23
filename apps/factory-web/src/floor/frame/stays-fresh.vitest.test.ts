import { describe, expect, it } from 'vitest'
import { renewGate } from '../basket/page/renew'
import { FRESH_EVERY_MS } from './stays-fresh'

/** The page of the final inspection reads itself again (./stays-fresh.ts); its gate is the basket page's own. */
describe('an open page that others change', () => {
  it('reads every half minute', () => {
    expect(FRESH_EVERY_MS).toBe(30_000)
  })

  it('never under the hands of the person: while a step asks them something it waits, and reads once when they are done', () => {
    let held = true
    let reads = 0
    const gate = renewGate({ held: () => held, read: () => (reads += 1) })
    gate.ask()
    gate.ask()
    expect(reads).toBe(0)
    held = false
    gate.settle()
    gate.settle()
    expect(reads).toBe(1)
  })
})
