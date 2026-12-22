import { describe, expect, it } from 'vitest'
import { giveRows, materialKey, urgentFirst } from './give'

const black = materialKey('leather', 'black')
const zip = materialKey('zip', null)

describe('what the warehouse gives: the work that waits, and what is short', () => {
  it('counts only what is still needed, never a thing given in full or more', () => {
    const rows = giveRows([{ workOrderId: 'w1', needs: [{ key: black, planned: '26', given: '26' }, { key: zip, planned: '24', given: '10' }] }], new Map([[zip, '100']]))
    expect(rows).toEqual([{ workOrderId: 'w1', things: 1, short: [] }])
    expect(giveRows([{ workOrderId: 'w1', needs: [{ key: zip, planned: '24', given: '30' }] }], new Map())).toEqual([])
  })

  it('the first work in the list gets the stock; the next one reads what is missing for it', () => {
    const rows = giveRows(
      [
        { workOrderId: 'first', needs: [{ key: zip, planned: '24', given: '0' }] },
        { workOrderId: 'second', needs: [{ key: zip, planned: '10', given: '0' }, { key: black, planned: '5', given: '0' }] },
      ],
      new Map([[zip, '30'], [black, '5']]),
    )
    expect(rows).toEqual([
      { workOrderId: 'first', things: 1, short: [] },
      { workOrderId: 'second', things: 2, short: [{ key: zip, missing: '4.0000', there: '6.0000' }] },
    ])
  })

  it('no stock at all: all of it is missing', () => {
    expect(giveRows([{ workOrderId: 'w', needs: [{ key: zip, planned: '3', given: '0' }] }], new Map())).toEqual([{ workOrderId: 'w', things: 1, short: [{ key: zip, missing: '3.0000', there: '0.0000' }] }])
  })

  it("a customer's own leather is for their work alone, and goes before ours", () => {
    const own = materialKey('leather', 'black', 'brand-a')
    const work = [{ workOrderId: 'b', needs: [{ key: black, ownKey: materialKey('leather', 'black', 'brand-b'), planned: '10', given: '0' }] }, { workOrderId: 'a', needs: [{ key: black, ownKey: own, planned: '10', given: '0' }] }]
    expect(giveRows(work, new Map([[own, '10'], [black, '4']]))).toEqual([{ workOrderId: 'b', things: 1, short: [{ key: black, missing: '6.0000', there: '4.0000' }] }, { workOrderId: 'a', things: 1, short: [] }])
  })

  it('what waits longest or is due first stands first; work of which nothing is here stands last', () => {
    const row = (workOrderId: string, things: number, none: boolean) => ({ workOrderId, things, short: none ? Array.from({ length: things }, (_, at) => ({ key: `k${at}`, missing: '1.0000', there: '0.0000' })) : [] })
    expect(urgentFirst([row('nothing', 2, true), row('a', 1, false), row('b', 3, false)]).map((entry) => entry.workOrderId)).toEqual(['a', 'b', 'nothing'])
  })
})

describe('what is reserved', () => {
  it('stays for its own work, also behind a more urgent one', () => {
    const work = [
      { workOrderId: 'first', needs: [{ key: 'zip', planned: '10', given: '0' }] },
      { workOrderId: 'second', needs: [{ key: 'zip', planned: '10', given: '4', reserved: '20' }] },
    ]
    expect(giveRows(work, new Map([['zip', '9']]))).toEqual([
      { workOrderId: 'first', things: 1, short: [{ key: 'zip', missing: '7.0000', there: '3.0000' }] },
      { workOrderId: 'second', things: 1, short: [] },
    ])
  })
})
