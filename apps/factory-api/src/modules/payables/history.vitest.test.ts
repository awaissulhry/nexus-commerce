import { describe, expect, it } from 'vitest'
import { inOrder } from './history'

/** The order of a history is its steps, not its clock (./history.ts). */
describe('a history in the order things happened', () => {
  const row = (recordId: string, name: string, step?: number) => ({ recordId, name, after: step === undefined ? {} : { step } })
  const of = (rows: readonly { recordId: string; name: string }[], recordId: string) => rows.filter((entry) => entry.recordId === recordId).map((entry) => entry.name)

  it('puts each record in the order of its steps, also when rows of others stand between them', () => {
    // As the clock says it: the press that began first was written last.
    const rows = inOrder([row('A', 'kept for the second', 3), row('B', 'one', 1), row('A', 'kept for the first', 1), row('B', 'two', 2), row('A', 'put back', 2)])
    expect(of(rows, 'A')).toEqual(['kept for the first', 'put back', 'kept for the second'])
    expect(of(rows, 'B')).toEqual(['one', 'two'])
  })

  it('leaves the ones without a step first, as they were written', () => {
    expect(of(inOrder([row('A', 'old one'), row('A', 'new', 3), row('A', 'old two')]), 'A')).toEqual(['old one', 'old two', 'new'])
  })
})
