import { describe, expect, it } from 'vitest'
import { elsewhereWords, labelledOf, labelledThen, labelsOwed, leftBare, notesTakenBack, openFailures, owedAmong, owedWhere, saysItIsOnIt, type LabelTally } from './owed'

const tally = (extra: Partial<LabelTally> = {}): LabelTally => ({ printed: 0, again: [], failed: [], elsewhere: 0, missing: 0, then: 0, log: [], ...extra })
const owed = (released: number, extra: Partial<LabelTally> = {}) => labelsOwed(released, labelledOf(tally(extra)))

describe('labels still to print', () => {
  it('a garment released without its label is owed one, until it is printed or has one from elsewhere', () => {
    expect(owed(3, { printed: 1 })).toBe(2)
    expect(owed(3, { printed: 3 })).toBe(0)
    expect(owed(3, { printed: 1, elsewhere: 2 })).toBe(0)
    // Taken back: owed again.
    expect(owed(3, { printed: 1, elsewhere: 2, missing: 2 })).toBe(2)
    expect(owed(1, { printed: 4 })).toBe(0)
  })

  it('a print that failed is no label; a later print again makes up for it, an earlier one does not', () => {
    const failed = [{ id: 'job-1', at: 20, quantity: 3 }]
    expect(labelledOf(tally({ printed: 5, failed }))).toBe(2)
    expect(labelledOf(tally({ printed: 5, failed, again: [{ at: 10, quantity: 3 }] }))).toBe(2)
    expect(labelledOf(tally({ printed: 5, failed, again: [{ at: 30, quantity: 2 }] }))).toBe(4)
    // One print again never makes up for two failures.
    expect(openFailures({ failed: [{ id: 'a', at: 20, quantity: 1 }, { id: 'b', at: 21, quantity: 1 }], again: [{ at: 30, quantity: 1 }] })).toEqual([{ id: 'b', at: 21, quantity: 1 }])
    expect(labelledOf(tally({ printed: 1, failed }))).toBe(0)
  })

  it('a failure is paid once: after the new print the job counts no more, whatever is printed or sent again later', () => {
    const failed = [{ id: 'job-1', at: 20, quantity: 3 }]
    expect(labelledOf(tally({ printed: 3, failed }))).toBe(0)
    // "Print now": three new ones, and the log says that the first three were none. The job is not among the open ones any more.
    const paid = { printed: 6, missing: 3 }
    expect(labelledOf(tally(paid))).toBe(3)
    expect(labelledOf(tally({ ...paid, again: [{ at: 40, quantity: 1 }] }))).toBe(3)
  })

  describe('from the moment labels are counted here', () => {
    it('what was released before is never owed one, with or without a label; what is released after it is', () => {
      const bare = labelledThen({ released: 40, releasedThen: 40, printed: 0 })
      expect([owed(40, { then: bare }), owed(42, { then: bare }), owed(42, { then: bare, printed: 2 })]).toEqual([0, 2, 0])
      // Gone long ago: nothing is said of it.
      const gone = leftBare({ tally: tally({ then: bare }), released: [{ at: 1, quantity: 40 }], left: [{ at: 2, quantity: 40 }] })
      expect(owedWhere({ released: 40, labelled: labelledOf(tally({ then: bare })), gone: 40, leftBare: gone })).toEqual({ here: 0, left: 0 })
    })

    it('the labels of the old garments do not pay for the new ones', () => {
      const labelled = labelledThen({ released: 10, releasedThen: 10, printed: 10 })
      expect([owed(10, { then: labelled }), owed(20, { then: labelled })]).toEqual([0, 10])
      const some = labelledThen({ released: 4, releasedThen: 4, printed: 1 })
      expect(owed(10, { then: some })).toBe(6)
    })

    it('labels printed ahead count for the garments released after it: no spare one is printed', () => {
      const ahead = labelledThen({ released: 4, releasedThen: 4, printed: 6 })
      expect([owed(4, { then: ahead }), owed(6, { then: ahead }), owed(10, { then: ahead })]).toEqual([0, 0, 4])
    })

    it('an old garment taken back later does not lower what the new ones are owed', () => {
      for (const printed of [10, 0]) {
        const then = labelledThen({ released: 7, releasedThen: 10, printed })
        expect(owed(7 + 10, { then }), `${printed} printed`).toBe(10)
      }
    })
  })

  it('says how many are here and how many left without; of one shipment it asks as many as may be without', () => {
    const cell = (printed: number, gone: number, later: { readonly printed?: number; readonly elsewhere?: number } = {}) => {
      const log = [{ at: 20, quantity: printed }, { at: 40, quantity: (later.printed ?? 0) + (later.elsewhere ?? 0) }]
      const own = tally({ printed: printed + (later.printed ?? 0), elsewhere: later.elsewhere ?? 0, log })
      return owedWhere({ released: 10, labelled: labelledOf(own), gone, leftBare: leftBare({ tally: own, released: [{ at: 10, quantity: 10 }], left: gone > 0 ? [{ at: 30, quantity: gone }] : [] }) })
    }
    expect(cell(8, 0)).toEqual({ here: 2, left: 0 })
    // Those with a label are taken to leave first.
    expect(cell(8, 4)).toEqual({ here: 2, left: 0 })
    expect(cell(8, 9)).toEqual({ here: 1, left: 1 })
    expect(cell(10, 10)).toEqual({ here: 0, left: 0 })
    // Four left bare, six labels are printed for the six that are here: the four are not forgotten, and nobody prints four spare ones.
    expect(cell(0, 4)).toEqual({ here: 6, left: 4 })
    expect(cell(0, 4, { printed: 6 })).toEqual({ here: 0, left: 4 })
    // Somebody says that the four had one from elsewhere.
    expect(cell(0, 4, { printed: 6, elsewhere: 4 })).toEqual({ here: 0, left: 0 })
    // A print that failed was on none of them.
    const failed = tally({ printed: 4, log: [{ at: 20, quantity: 4 }], failed: [{ id: 'job', at: 21, quantity: 4 }] })
    expect(leftBare({ tally: failed, released: [{ at: 10, quantity: 10 }], left: [{ at: 30, quantity: 4 }] })).toBe(4)
    expect([owedAmong(2, 1), owedAmong(2, 5), owedAmong(0, 5)]).toEqual([1, 2, 0])
  })

  it('garments taken back take their "from elsewhere" with them: the word of their own release, then what was said later; never another release\'s', () => {
    const own = { id: 'own', quantity: 3, by: 'THIS' as const }
    const other = { id: 'other', quantity: 5, by: 'OTHER' as const }
    const cards = [{ id: 'card-1', quantity: 2, by: 'CARD' as const }, { id: 'card-2', quantity: 1, by: 'CARD' as const }]
    expect(notesTakenBack([other, own], 2)).toEqual([{ id: 'own', quantity: 2 }])
    expect(notesTakenBack([other, own, ...cards], 5)).toEqual([{ id: 'own', quantity: 3 }, { id: 'card-2', quantity: 1 }, { id: 'card-1', quantity: 1 }])
    expect(notesTakenBack([other], 5)).toEqual([])
    expect(notesTakenBack([], 5)).toEqual([])
  })

  it('only the words "it is on the garment already" say so; every other reason leaves the label owed', () => {
    expect(saysItIsOnIt('The label is on the garment already.')).toBe(true)
    expect([elsewhereWords('It was sewn in before.', 'it'), elsewhereWords('The label is on the garment already.', 'it'), elsewhereWords('From the old stock', 'it')]).toEqual(['È stata cucita prima.', "L'etichetta è già sul capo.", 'From the old stock'])
    for (const reason of ['The label goes on before it leaves.', 'No printer today', '', null, undefined]) expect(saysItIsOnIt(reason)).toBe(false)
  })
})
