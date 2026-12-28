import { describe, expect, it } from 'vitest'
import { askFirstAsk, lateAsks, startsWithoutTick, ticksAfterPress, waitForYou } from './askFirst'

const why = 'The buyer wants size 43, not 42'
const rows = [{ id: 'a' }, { id: 'b', askFirst: why }, { id: 'c' }, { id: 'd', askFirst: 'Check this buyer before you ship' }]
const ids = (set: Set<string> | null) => (set ? [...set].sort() : null)
const all = new Set(['a', 'b', 'c', 'd'])

describe('the ticks of a list in which an order may wait for a person first', () => {
  it('🔴 the box in the head leaves such a row out; pressed again it takes every tick away', () => {
    expect(ids(ticksAfterPress(rows, new Set(), all, true))).toEqual(['a', 'c'])
    expect(ids(ticksAfterPress(rows, new Set(['a', 'c']), all, true))).toEqual([])
  })
  it('the phone shows a part of the list: the box in its head looks at the cards it can tick', () => {
    const more = [...rows, { id: 'e' }, { id: 'f' }]
    expect(ids(ticksAfterPress(more, new Set(['a', 'c']), new Set(['a', 'b', 'c']), true))).toEqual([])
  })
  it('a row that a person ticked by hand stays ticked beside the others', () => {
    expect(ticksAfterPress(rows, new Set(), new Set(['b']), false), 'one press on its own box is the person’s yes').toBeNull()
    expect(ids(ticksAfterPress(rows, new Set(['b']), all, true))).toEqual(['a', 'b', 'c'])
  })
  it('🔴 a range (Shift+click) leaves them out too: nobody pressed their box', () => {
    expect(ids(ticksAfterPress(rows, new Set(['a']), new Set(['a', 'b', 'c']), false))).toEqual(['a', 'c'])
    expect(ids(ticksAfterPress(rows, new Set(['b']), all, false)), 'the one ticked by hand before stays').toEqual(['a', 'b', 'c'])
  })
  it('a list without such a row, and every press that takes ticks away, stay as they were pressed', () => {
    const free = [{ id: 'a' }, { id: 'c' }]
    expect(ticksAfterPress(free, new Set(), new Set(['a', 'c']), true)).toBeNull()
    expect(ticksAfterPress(rows, all, new Set(), true)).toBeNull()
    expect(ticksAfterPress(rows, all, new Set(['a', 'c', 'd']), false)).toBeNull()
  })
  it('🔴 a reason that comes after the tick takes the tick away; one that was there when the person ticked does not', () => {
    expect(lateAsks(rows, new Set(['a', 'b', 'd']), new Set(['d']))).toEqual(['b'])
    expect(lateAsks(rows, new Set(['a']), new Set())).toEqual([])
  })
})

describe('the words', () => {
  it('says how many more wait, and nothing when none does', () => {
    expect([waitForYou(3), waitForYou(1), waitForYou(0)]).toEqual(['3 more wait for you first', '1 more waits for you first', null])
  })
  it('🔴 a label for an order that waits, or that nobody paid, starts without its tick', () => {
    expect([{ notPaid: true as const }, { askFirst: why }, {}, undefined].map(startsWithoutTick)).toEqual([true, true, false, false])
  })
  it('one parcel in the hands: one question, with the order and every reason in it', () => {
    expect(askFirstAsk('#4471', why)).toEqual({ level: 'confirm', title: 'Look at order #4471 first', consequences: [`${why}.`], confirmLabel: 'Print the label' })
    expect(askFirstAsk('#4471', why, true).consequences).toHaveLength(2)
  })
})
