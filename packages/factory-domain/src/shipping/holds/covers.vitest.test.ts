import { describe, expect, it } from 'vitest'
import { countOf, coversFrom, goesAlong, joined, minus, newPieces, NOTHING_COVERED, people, piecesOf, plus, putOn, saidYes, splitOff, takenOff, waitedElsewhere, yesEnds, type Covers } from './covers'

const AT = '2026-12-01T10:00:00.000Z'
const LATER = '2026-12-01T11:00:00.000Z'
const YES = { by: 'fiona', checkId: 'check-1' }
/** Ten shirts and two coats that Anna planned, with Fiona's yes. */
const said = (pieces: Covers['pieces'] = { shirt: 10, coat: 2 }): Covers => saidYes({ ...NOTHING_COVERED, since: ['anna'], putAt: AT }, pieces, YES)

describe('what a yes to held goods covers', () => {
  it('counts pieces by order line and size', () => {
    expect(piecesOf([{ salesOrderLineId: 'l1', size: 'M', quantity: 2 }, { salesOrderLineId: 'l1', size: 'L', quantity: 1 }, { salesOrderLineId: 'l1', size: 'M', quantity: 3 }])).toEqual({ 'l1|M': 5, 'l1|L': 1 })
    expect([plus({ a: 1 }, { a: 2, b: 1 }), minus({ a: 3, b: 1 }, { a: 1, b: 4 }), countOf({ a: 3, b: 1 })]).toEqual([{ a: 3, b: 1 }, { a: 2 }, 4])
    expect(people(['a', null, 'b'], ['a', 'c'])).toEqual(['b', 'a', 'c'])
  })

  it('says WHICH pieces, not how many: old ones that go off never make place for new ones', () => {
    const yes = said()
    const added = putOn(yes, { boots: 2 }, ['rosa'], LATER)
    expect(newPieces({ shirt: 10, coat: 2, boots: 2 }, added)).toEqual({ boots: 2 })
    // Two shirts off: as many as were added, and the boots still wait.
    const fewer = takenOff(added, { shirt: 8, coat: 2, boots: 2 }, { shirt: 2 })
    expect([newPieces({ shirt: 8, coat: 2, boots: 2 }, fewer), fewer.since]).toEqual([{ boots: 2 }, ['rosa']])
    // The boots off: nothing waits, and Rosa asks for nothing any more.
    const off = takenOff(fewer, { shirt: 8, coat: 2 }, { boots: 2 })
    expect([newPieces({ shirt: 8, coat: 2 }, off), off.since, off.yes]).toEqual([{}, [], YES])
    // The same shirts again go; one more than the list has does not.
    expect(newPieces({ shirt: 10, coat: 2 }, off)).toEqual({})
    expect(newPieces({ shirt: 11, coat: 2 }, off)).toEqual({ shirt: 1 })
  })

  it('what a package was waiting for goes along; a piece that goes in the place of another is not the old one', () => {
    // The package was waiting for one coat when Fiona said yes: that one goes along, once; a second one is new.
    const yes = saidYes({ ...NOTHING_COVERED, since: ['anna'], putAt: AT }, { shirt: 10, coat: 2 }, YES, { coat: 1 })
    const one = putOn(yes, { coat: 1 }, ['anna'], LATER, 'WAITED')
    expect([newPieces({ shirt: 10, coat: 3 }, one), one.waits, one.since]).toEqual([{}, {}, []])
    const two = putOn(one, { coat: 1 }, ['anna'], LATER, 'WAITED')
    expect([newPieces({ shirt: 10, coat: 4 }, two), two.since]).toEqual([{ coat: 1 }, ['anna']])
    // Nobody waited for boots when it was said, whatever the package says now.
    expect(newPieces({ shirt: 10, coat: 2, boots: 1 }, putOn(yes, { boots: 1 }, ['anna'], LATER, 'WAITED'))).toEqual({ boots: 1 })
    expect(waitedElsewhere(yes, { coat: 1 }).waits).toEqual({})
    expect(waitedElsewhere(yes, { boots: 1 })).toBe(yes)
    const out = takenOff(yes, { shirt: 10, coat: 1 }, { coat: 1 }, true)
    expect(newPieces({ shirt: 10, coat: 2 }, out)).toEqual({ coat: 1 })
    expect(putOn(NOTHING_COVERED, { coat: 1 }, ['anna'], AT, 'WAITED')).toEqual(NOTHING_COVERED)
    // New ones that go off again were never on the list: the same goods in their place are new too.
    const added = putOn(yes, { boots: 2 }, ['rosa'], LATER)
    expect(takenOff(added, { shirt: 10, coat: 2 }, { boots: 2 }, true).pieces).toEqual(added.pieces)
    // Of eleven shirts one was new: that one goes first.
    expect(takenOff(putOn(yes, { shirt: 1 }, ['rosa'], LATER), { shirt: 10, coat: 2 }, { shirt: 1 }, true)).toMatchObject({ pieces: { shirt: 10, coat: 2 }, since: [] })
  })

  it('whoever put pieces there stands on the asking side until a yes covers them, and again when that yes ends', () => {
    const start: Covers = { ...NOTHING_COVERED, since: ['anna'], putAt: AT }
    const both = putOn(start, { shirt: 500 }, ['rosa'], LATER)
    expect([both.since, both.putAt]).toEqual([['anna', 'rosa'], LATER])
    const yes = saidYes(both, { shirt: 501 }, YES)
    expect([yes.since, yes.before]).toEqual([[], ['anna', 'rosa']])
    const more = putOn(yes, { coat: 1 }, ['otto'], LATER)
    expect(more.since).toEqual(['otto'])
    expect(yesEnds(more, LATER)).toEqual({ yes: null, pieces: {}, since: ['anna', 'rosa', 'otto'], before: [], putAt: LATER, waits: {}, no: null })
  })

  it('a split shares the yes: it covers no piece twice, and the ones it does not cover wait where they are', () => {
    // Ten were said yes to, five more came: fifteen shirts.
    const more = putOn(said({ shirt: 10 }), { shirt: 5 }, ['rosa'], LATER)
    const { from, covered } = goesAlong(more, { shirt: 10 }, { shirt: 5 })
    expect([newPieces({ shirt: 10 }, from), from.since, covered]).toEqual([{}, [], {}])
    const part = splitOff(more, { shirt: 5 }, covered)
    expect([newPieces({ shirt: 5 }, part), part.since]).toEqual([{ shirt: 5 }, ['rosa']])
    // Without anything new the part goes on the same yes, and what stays can not grow back over it.
    const plain = goesAlong(said({ shirt: 10 }), { shirt: 6 }, { shirt: 4 })
    expect([newPieces({ shirt: 4 }, splitOff(said({ shirt: 10 }), { shirt: 4 }, plain.covered)), newPieces({ shirt: 10 }, plain.from)]).toEqual([{}, { shirt: 4 }])
  })

  it('pieces put onto another shipment bring their own yes along, or wait there; and who put them, and who moved them, ask', () => {
    const target = said()
    const own = joined(target, said({ boots: 3 }), { boots: 3 }, { boots: 3 }, 'mover', LATER)
    expect([newPieces({ shirt: 10, coat: 2, boots: 3 }, own), own.since]).toEqual([{}, []])
    const none = joined(target, { ...NOTHING_COVERED, since: ['paul'], putAt: AT }, { boots: 3 }, {}, 'mover', LATER)
    expect([newPieces({ shirt: 10, coat: 2, boots: 3 }, none), none.since]).toEqual([{ boots: 3 }, ['paul', 'mover']])
    // Onto goods without a yes: they wait with them, whatever was said about them before.
    const waits = joined({ ...NOTHING_COVERED, since: ['anna'], putAt: AT }, said({ boots: 3 }), { boots: 3 }, { boots: 3 }, 'mover', LATER)
    expect([waits.yes, waits.since]).toEqual([null, ['anna', 'mover']])
  })

  it('a no that stands on pieces goes along with them until somebody says yes', () => {
    const no: Covers = { ...NOTHING_COVERED, since: ['anna', 'rosa'], putAt: AT, no: 'task-1' }
    expect(splitOff(no, { shirt: 9 }, {})).toEqual(no)
    expect(joined({ ...NOTHING_COVERED, since: ['paul'], putAt: AT }, no, { shirt: 9 }, {}, 'mover', LATER)).toMatchObject({ no: 'task-1', since: ['anna', 'rosa', 'paul', 'mover'] })
    expect(saidYes(no, { shirt: 9 }, YES).no).toBeNull()
  })

  it('is read back as it was written, and anything else is nothing', () => {
    const state = putOn(said(), { boots: 1 }, ['rosa'], LATER)
    expect(coversFrom(JSON.parse(JSON.stringify(state)))).toEqual(state)
    expect([coversFrom(null), coversFrom('x'), coversFrom({})]).toEqual([null, null, NOTHING_COVERED])
  })
})
