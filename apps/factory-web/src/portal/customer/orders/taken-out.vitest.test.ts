import { describe, expect, it } from 'vitest'
import { orderRecordSchema, type OrderLine, type OrderRecord } from './api'
import { orderCountsOf, orderGridLinesOf } from '../../../lib/lines-grid/order/model'
import { orderRecord } from './design-data'
import { waitingLinesOf } from './line-waits'
import { portalLinesIn } from './lines/model'
import { countedLinesOf, shownLinesOf } from './model'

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
    expect(orderRecordSchema.parse(record).lines.at(-1)).toMatchObject({ takenOut: true, closedShort: { on: '2026-12-17' } })
    expect(shownLinesOf(record.lines)).toHaveLength(shownLinesOf(plain.lines).length + 1)
    expect(countedLinesOf(record.lines).map((line) => line.id)).toEqual(countedLinesOf(plain.lines).map((line) => line.id))
    // On the grid it stands in the fold "Taken out (1)", never among the lines that are counted.
    const read = (from: OrderRecord) => orderGridLinesOf({ lines: portalLinesIn(from, () => null), asks: [] })
    expect(orderCountsOf(read(record).rows)).toEqual(orderCountsOf(read(plain).rows))
    expect(read(plain).out).toEqual([])
    expect([...new Set(read(record).out.map((line) => `${line.row.lineId} ${line.row.state}`))]).toEqual([`${record.lines.at(-1)!.id} TAKEN_OUT`])
    expect(waitingLinesOf(record.lines)).toHaveLength(waitingLinesOf(plain.lines).length)
  })
})
