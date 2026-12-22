import { describe, expect, it } from 'vitest'
import { elsewhereWords, labelledOf, labelsOwed, notPrinted, owedAmong, owedWhere, saysItIsOnIt, type LabelTally } from './owed'

const tally = (extra: Partial<LabelTally> = {}): LabelTally => ({ printed: 0, again: [], failed: [], elsewhere: 0, missing: 0, ...extra })

describe('labels still to print', () => {
  it('a garment released without its label is owed one, until it is printed or has one from elsewhere', () => {
    expect(labelsOwed(3, labelledOf(tally({ printed: 1 })))).toBe(2)
    expect(labelsOwed(3, labelledOf(tally({ printed: 3 })))).toBe(0)
    expect(labelsOwed(3, labelledOf(tally({ printed: 1, elsewhere: 2 })))).toBe(0)
    // Taken back: owed again.
    expect(labelsOwed(3, labelledOf(tally({ printed: 1, elsewhere: 2, missing: 2 })))).toBe(2)
    expect(labelsOwed(1, labelledOf(tally({ printed: 4 })))).toBe(0)
  })

  it('a print that failed is no label; a later print again makes up for it, an earlier one does not', () => {
    const failed = [{ at: 20, quantity: 3 }]
    expect(labelledOf(tally({ printed: 5, failed }))).toBe(2)
    expect(labelledOf(tally({ printed: 5, failed, again: [{ at: 10, quantity: 3 }] }))).toBe(2)
    expect(labelledOf(tally({ printed: 5, failed, again: [{ at: 30, quantity: 2 }] }))).toBe(4)
    // One print again never makes up for two failures.
    expect(notPrinted({ failed: [{ at: 20, quantity: 1 }, { at: 21, quantity: 1 }], again: [{ at: 30, quantity: 1 }] })).toBe(1)
    expect(labelledOf(tally({ printed: 1, failed }))).toBe(0)
  })

  it('says how many are here and how many left without; of one shipment it asks as many as may be without', () => {
    expect(owedWhere({ released: 5, labelled: 3, left: 0 })).toEqual({ here: 2, left: 0 })
    expect(owedWhere({ released: 5, labelled: 3, left: 4 })).toEqual({ here: 1, left: 1 })
    expect(owedWhere({ released: 5, labelled: 5, left: 5 })).toEqual({ here: 0, left: 0 })
    expect([owedAmong(2, 1), owedAmong(2, 5), owedAmong(0, 5)]).toEqual([1, 2, 0])
  })

  it('only the words "it is on the garment already" say so; every other reason leaves the label owed', () => {
    expect(saysItIsOnIt('The label is on the garment already.')).toBe(true)
    expect([elsewhereWords('It was sewn in before.', 'it'), elsewhereWords('The label is on the garment already.', 'it'), elsewhereWords('From the old stock', 'it')]).toEqual(['È stata cucita prima.', "L'etichetta è già sul capo.", 'From the old stock'])
    for (const reason of ['The label goes on before it leaves.', 'No printer today', '', null, undefined]) expect(saysItIsOnIt(reason)).toBe(false)
  })
})
