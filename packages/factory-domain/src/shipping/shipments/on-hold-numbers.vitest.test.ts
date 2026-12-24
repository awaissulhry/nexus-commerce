import { describe, expect, it } from 'vitest'
import { waitsSince, type HoldMove } from './on-hold-numbers'

const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 8, minute))
/** One move a minute: "in" a garment of a return, "good", "scrap", "second", … */
const WAYS = {
  in: [null, 'hold', true],
  offShelf: ['finished', 'hold', true],
  good: ['hold', 'finished', false],
  scrap: ['hold', null, false],
  second: ['hold', 'shelf', false],
  secondGood: ['shelf', 'finished', false],
  secondOut: ['shelf', null, false],
  secondBack: ['shelf', 'hold', false],
  backByHand: ['finished', 'hold', false],
} as const
type Step = keyof typeof WAYS | `undo:${number}`
const story = (...steps: Step[]): HoldMove[] =>
  steps.map((step, index): HoldMove => {
    if (step.startsWith('undo:')) {
      const undone = Number(step.slice(5))
      const [from, to] = WAYS[steps[undone] as keyof typeof WAYS]
      return { id: `m${index}`, at: at(index), pieces: 1, from: to, to: from, ofReturn: false, reversalOfId: `m${undone}` }
    }
    const [from, to, ofReturn] = WAYS[step as keyof typeof WAYS]
    return { id: `m${index}`, at: at(index), pieces: 1, from, to, ofReturn, reversalOfId: null }
  })
/** The numbers that came with these steps: which of them wait at the end. */
const waiting = (steps: Step[], ...came: number[]) => came.map((index) => waitsSince(story(...steps))(at(index)))

describe('which numbers wait for Quality', () => {
  it('until Quality said "good", or it was scrapped', () => {
    expect(waiting(['in'], 0)).toEqual([true])
    expect(waiting(['in', 'good'], 0)).toEqual([false])
    expect(waiting(['offShelf', 'scrap'], 0)).toEqual([false])
  })

  it('two wait, one is good: nobody knows which, so both wait until the second is decided', () => {
    expect(waiting(['in', 'in', 'good'], 0, 1)).toEqual([true, true])
    expect(waiting(['in', 'in', 'good', 'scrap'], 0, 1)).toEqual([false, false])
  })

  it('what is over stays over: another one that comes later waits alone', () => {
    expect(waiting(['in', 'good', 'in'], 0, 2)).toEqual([false, true])
  })

  it('the word taken back never was; also when somebody puts it back by hand', () => {
    expect(waiting(['in', 'good', 'undo:1'], 0)).toEqual([true])
    expect(waiting(['in', 'good', 'backByHand'], 0)).toEqual([true])
    expect(waiting(['in', 'good', 'backByHand', 'good'], 0)).toEqual([false])
    // A row of a return says its own number: it opens none of the others again.
    expect(waiting(['in', 'good', 'offShelf'], 0, 2)).toEqual([false, true])
  })

  it('second quality is not "good": it waits on, alone, until it goes to the good ones or out', () => {
    expect(waiting(['in', 'second'], 0)).toEqual([true])
    expect(waiting(['in', 'second', 'in', 'good'], 0, 2)).toEqual([true, false])
    expect(waiting(['in', 'second', 'secondGood'], 0)).toEqual([false])
    expect(waiting(['in', 'second', 'secondOut'], 0)).toEqual([false])
    expect(waiting(['in', 'second', 'secondBack'], 0)).toEqual([true])
    expect(waiting(['in', 'second', 'secondBack', 'good'], 0)).toEqual([false])
    // Two came, one is good and one of second quality: which is which, nobody knows.
    expect(waiting(['in', 'in', 'good', 'second'], 0, 1)).toEqual([true, true])
  })

  it('a garment that never was on hold does not wait', () => {
    expect(waitsSince([])(at(0))).toBe(false)
  })
})
