import { describe, expect, it } from 'vitest'
import { orderRecordSchema, type OrderLine, type OrderRecord } from './api'
import { orderRecord, orderWords } from './design-data'
import { waitingLinesOf } from './line-waits'
import { countedLinesOf, shownLinesOf } from './model'
import { lineGroupsOf, linesAnswerOf } from './overview/look'

/**
 * s2-lines-tabs (Owner round 2026-12-17, R6): a line a change of the order took out stays on the Lines tab and counts in no number the
 * customer reads (pieces, lines, what still waits), as the line deleted before. Made-up data only.
 */

const takenOut = (base: OrderLine): OrderLine => ({ ...base, id: '0190f0e2-1910-7000-8000-000000000298', seq: 9, netAmount: 0, vatAmount: 0, closedShort: { quantity: base.quantity, on: '2026-12-17' }, takenOut: true })
const withTakenOut = (): OrderRecord => {
  const record = orderRecord()
  return { ...record, lines: [...record.lines, takenOut(record.lines[0]!)] }
}

describe('a line a change took out, on the customer\'s order', () => {
  it('is read and shown, and counts in no number', () => {
    const plain = orderRecord()
    const record = withTakenOut()
    const words = orderWords('en')
    expect(orderRecordSchema.parse(record).lines.at(-1)).toMatchObject({ takenOut: true, closedShort: { on: '2026-12-17' } })
    expect(shownLinesOf(record.lines)).toHaveLength(shownLinesOf(plain.lines).length + 1)
    expect(countedLinesOf(record.lines).map((line) => line.id)).toEqual(countedLinesOf(plain.lines).map((line) => line.id))
    expect(linesAnswerOf(record, words)).toEqual(linesAnswerOf(plain, words))
    const pieces = (from: OrderRecord) => lineGroupsOf(from.lines, words).reduce((sum, group) => sum + group.pieces, 0)
    expect(pieces(record)).toBe(pieces(plain))
    expect(waitingLinesOf(record.lines)).toHaveLength(waitingLinesOf(plain.lines).length)
  })
})
