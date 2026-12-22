import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readOrder } from './read-order'

/**
 * Fix round 21 Dec (FR-5, R3 F3; the same root as FLR-04) — the basket page's reads keep their order: each read takes a turn when it starts,
 * and only the latest turn may write its answer. An older read that lands after a newer one never draws the older basket again.
 */
describe('fix round 21 Dec (FR-5) — an older read never writes over a newer one', () => {
  /** Reads that land when the test says, each writing its answer only when its turn is still the latest (as BasketPage's read). */
  function page() {
    const order = readOrder()
    const drawn: string[] = []
    const start = (answer: string) => {
      const turn = order.begin()
      return () => {
        if (turn.latest()) drawn.push(answer)
      }
    }
    return { start, drawn }
  }

  it('one read: it writes', () => {
    const the = page()
    the.start('read 1')()
    expect(the.drawn).toEqual(['read 1'])
  })

  it('two reads that land in order: the older one is dropped once the newer one started, the newer one writes', () => {
    const the = page()
    const first = the.start('Told')
    const second = the.start('Solved')
    first()
    second()
    expect(the.drawn).toEqual(['Solved'])
  })

  it('the older read lands AFTER the newer one: it writes nothing (the card stays "Solved")', () => {
    const the = page()
    const first = the.start('Told')
    const second = the.start('Solved')
    second()
    first()
    expect(the.drawn).toEqual(['Solved'])
  })

  it('a read started after an answer landed writes again (turns go on)', () => {
    const the = page()
    the.start('read 1')()
    the.start('read 2')()
    expect(the.drawn).toEqual(['read 1', 'read 2'])
  })

  it('a renewing (quiet) read pushes no other aside until it writes; an older read never writes over it', () => {
    const order = readOrder()
    const asked = order.begin()
    order.begin(true) // it fails: it never asks for its turn
    expect(asked.latest()).toBe(true)
    const older = order.begin()
    const renewed = order.begin(true)
    expect(renewed.latest()).toBe(true)
    expect(older.latest()).toBe(false)
    const late = order.begin(true)
    order.begin()
    expect(late.latest()).toBe(false)
  })

  it('each page has its own turns', () => {
    const one = readOrder()
    const two = readOrder()
    const mine = one.begin()
    two.begin()
    expect(mine.latest()).toBe(true)
  })

  it('the basket page takes a turn when a read starts and writes nothing when a newer one started meanwhile', () => {
    const page = readFileSync(new URL('./BasketPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('const reads = useRef(readOrder())')
    expect(page).toContain('const turn = reads.current.begin(quiet)')
    expect(page).toMatch(/const answer = await fetchBasket\(api, code, asScan\)\n( +if \(quiet && !answer\.ok [^\n]*\) return\n)? +if \(!turn\.latest\(\)\) return\n/)
  })
})
