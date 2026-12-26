import { describe, expect, it } from 'vitest'
import { leavesWords } from '../../_shared/leaves'
import { countedFrom, shownOnes, together } from './useEarns'

const one = (withTax: number, withoutTax: number, soldCents: number, held: 'off' | null = 'off') => ({ earns: held ? withTax : withoutTax, earnsTax: { withTax, withoutTax, held }, soldCents })
describe('what a sale of the picked products leaves for ads', () => {
  it('all together as the server adds them up, both numbers; a goal is counted from the lower one, whichever is in force', () => {
    expect(together({ all: one(0.45, 0.325, 400) })).toEqual({ first: 45, second: 32.5, firstIs: 'with_tax', safe: 32.5, held: 'off' })
    expect(together({ all: one(0.5, 0.4, 300, null) })).toMatchObject({ first: 40, second: 50, firstIs: 'without_tax', safe: 40, held: null })
  })
  it('the tax of one is not known: one number, and no goal is counted from it', () => expect(together({ all: { earns: 0.45, soldCents: 400 } })).toEqual({ first: 45, second: null, firstIs: 'with_tax', safe: null, held: 'no_rate' }))
  it('nothing sold, or hidden: nothing', () => { expect(together({})).toBeNull(); expect(together({ all: {} })).toBeNull(); expect(shownOnes({ a: { earnsTax: undefined } })).toEqual({}) })
  it('under the goals: what they are counted from, or why they are plain', () => {
    const say = (limits: ReturnType<typeof together>, o: object = {}) => countedFrom({ limits, goal: limits?.safe == null ? null : limits.safe / 100, state: 'ready', hidden: false, ...o }, 'You may not see margins', leavesWords)
    expect(say(together({ all: one(0.5, 0.4, 300) }))).toBe('A sale leaves 50% for ads. Without the tax: 40%. The goals are counted from 40%, the lower one.')
    expect(say(together({ all: { earns: 0.5, soldCents: 1 } }))).toBe('A sale leaves 50% for ads. The tax in the price is not taken off: Nexus does not know it. So these are plain numbers.')
    expect(say(null)).toContain('Give the product a cost'); expect(say(null, { hidden: true })).toBe('You may not see margins, so these are plain numbers.'); expect(say(null, { state: 'reading' })).toBe('Reading what a sale earns…')
  })
})
