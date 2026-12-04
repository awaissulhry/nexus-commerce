import { describe, expect, it } from 'vitest'
import { isRowWarning, splitRowIssues, type RowIssue } from './importer'

/** owr-b-67 (BLOCKS.md A7): an importer's check may WARN (overridable, with a code) instead of refusing a row. */
describe('owr-b-67: row warnings on the import platform', () => {
  const warning: RowIssue = { column: 'customerPo', code: 'ORDER_PO_USED', overridable: true, message: "SEED-C1's order PO-7 is SO-0012 already." }
  const refusal: RowIssue = { column: 'season', message: 'Season FW26 is closed: name an open season.' }

  it('a warning needs both: overridable and a code (UPPER_SNAKE)', () => {
    expect(isRowWarning(warning)).toBe(true)
    expect(isRowWarning(refusal)).toBe(false)
    expect(isRowWarning({ message: 'x', overridable: true })).toBe(false)
    expect(isRowWarning({ message: 'x', code: 'ORDER_PO_USED' })).toBe(false)
    expect(isRowWarning({ message: 'x', code: 'order po used', overridable: true })).toBe(false)
    expect(isRowWarning({ message: 'x', code: 'ORDER_PO_USED', overridable: false })).toBe(false)
  })

  it('splits a row\'s issues: what refuses it and what only warns', () => {
    expect(splitRowIssues([warning])).toEqual({ hard: [], warnings: [warning] })
    expect(splitRowIssues([refusal, warning])).toEqual({ hard: [refusal], warnings: [warning] })
    expect(splitRowIssues([])).toEqual({ hard: [], warnings: [] })
  })
})
