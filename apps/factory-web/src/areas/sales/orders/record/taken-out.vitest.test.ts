import { describe, expect, it } from 'vitest'
import { order } from '../_demo/fixtures'
import { orderLineSchema, type Order } from '../api'
import { linesNotInProduction } from '../model'
import { orderPiecesOf } from './overview/facts'
import { linesProgressOf } from './overview/lines-progress'
import { byLineOf } from './production/by-line'

/**
 * s2-lines-tabs (Owner round 2026-12-17, R6): a line a change of the order took out stays on the office's Lines tab ("Put it back") and
 * counts in no number of the record, as the line deleted before. Made-up data only.
 */
describe('a line a change took out, on the office\'s order', () => {
  it('counts in no piece, no progress row, no date row and no "not in production"', () => {
    const plain = order('CONFIRMED')
    const first = plain.lines[0]!
    const record: Order = { ...plain, lines: [...plain.lines, { ...first, id: '0190f0e2-1910-7000-8000-000000000297', seq: 90, takenOut: true, closedShort: { quantity: first.quantity, at: null, byId: null, reason: 'Made up', reasonCode: null } }] }
    expect(orderLineSchema.parse(record.lines.at(-1))).toMatchObject({ takenOut: true })
    expect(orderPiecesOf(record)).toBe(orderPiecesOf(plain))
    expect(linesProgressOf(record.lines, [])).toEqual(linesProgressOf(plain.lines, []))
    expect(linesNotInProduction(record)).toBe(linesNotInProduction(plain))
    expect(byLineOf(record, null, false)).toEqual(byLineOf(plain, null, false))
  })
})
