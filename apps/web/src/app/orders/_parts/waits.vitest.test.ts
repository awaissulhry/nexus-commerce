import { describe, expect, it } from 'vitest'
import type { AskAnswer } from '../_window/acts'
import { afterShipped, releaseQuestion, shippedNotes, shippedTitle, tickableFirst } from './waits'

const line = (id: string, can = true) => ({ id, number: id.toUpperCase(), buyer: 'Marco P.', why: `On hold: ${id}`, can })
const asks = (over: Partial<AskAnswer> = {}): AskAnswer => ({ lines: [], go: [], closed: 0, stockKnown: true, ...over })

describe('"Release" for many', () => {
  it('🔴 no question when nothing waits for a person; else each order stands there with its reason', () => {
    expect(releaseQuestion(asks({ go: ['a'] }), ['a', 'b'])).toBeNull()
    expect(releaseQuestion(asks({ lines: [line('h')] }), ['h', 'b'])).toMatchObject({ title: 'Release 1 order?', lines: [{ id: 'h', why: 'On hold: h' }], rest: null })
  })
  it('🔴 "Leave them out" releases the others, and it is offered only when there is another one to release', () => {
    expect(releaseQuestion(asks({ lines: [line('h'), line('i')], go: ['a'] }), ['h', 'a', 'i', 'free'])).toMatchObject({ title: '2 of these orders wait for a person', rest: ['a', 'free'] })
    expect(releaseQuestion(asks({ lines: [line('h')], go: ['a'] }), ['h', 'a'])!.title).toBe('1 of these orders waits for a person')
  })
})

describe('"Mark shipped" for many', () => {
  it('the title counts what the press really marks', () => {
    expect([shippedTitle(47), shippedTitle(1), shippedTitle(0)]).toEqual(['Mark 47 orders as shipped?', 'Mark 1 order as shipped?', 'No order is picked'])
  })
  it('🔴 it says how many are left out, how many have left already, and that the stock could not be read; nothing of it when all can go', () => {
    expect(shippedNotes(asks({ go: ['a'] }))).toEqual([])
    expect(shippedNotes(asks({ lines: [line('h'), line('i')], closed: 1, stockKnown: false }))).toEqual([
      'The stock could not be read: look yourself if the goods are here.', '1 order has left already or is cancelled: nothing changes there.', '2 orders stay out. Tick one to mark it all the same.',
    ])
    expect(shippedNotes(asks({ lines: [line('h', false)] })), 'nobody can tick it').toEqual(['1 order cannot be marked now.'])
    expect(shippedNotes(asks({ lines: [line('h'), line('i', false)] }))).toEqual(['2 orders stay out. Tick one to mark it all the same. A grey one cannot be marked now.'])
    expect(tickableFirst([line('i', false), line('h')]).map((one) => one.id)).toEqual(['h', 'i'])
  })
  it('🔴 after the press: which orders were not marked and why, and which left without their pieces going out of the stock', () => {
    const name = (id: string) => ({ number: id.toUpperCase(), buyer: 'Marco P.' })
    expect(afterShipped({ updated: 2, refused: [], untaken: [] }, name)).toEqual([])
    expect(afterShipped({
      updated: 2, refused: [{ orderId: 'a', reason: 'This order is on hold.' }, { orderId: 'a', reason: 'Another parcel.' }],
      untaken: [{ orderId: 'b', sku: 'boots-43', units: 1 }, { orderId: 'b', sku: null, units: 2 }],
    }, name)).toEqual([
      { id: 'a', number: 'A', buyer: 'Marco P.', why: 'Not marked. This order is on hold. Another parcel.' },
      { id: 'b', number: 'B', buyer: 'Marco P.', why: 'Marked, but the stock did not go down: 1 × boots-43, 2 pieces. Nexus held none for it, so count them.' },
    ])
  })
})
