import { describe, expect, it } from 'vitest'
import type { Order } from '../../api'
import type { PrintPreview } from '../print/api'
import { missingRowsOf, saysWhatIsMissing } from './model'

const problem = (code: string, cls: 'LAW' | 'WARN' | 'STRUCTURE', params?: Record<string, string | number>): PrintPreview['problems'][number] => ({ code, class: cls, workOrderNumber: null, words: code, ...(params ? { params } : {}) })
const line = (seq: number, priceToFollow: boolean, closedShort = false) => ({ seq, priceToFollow, closedShort }) as unknown as Order['lines'][number]

describe('what an order lacks before the print', () => {
  it('says first what stops the print, each with the people whose job it is, and the same thing once', () => {
    const rows = missingRowsOf({ state: 'READY', problems: [problem('MATERIAL', 'WARN'), problem('CERTIFICATE', 'LAW'), problem('MATERIAL', 'WARN')] }, [])
    expect(rows.map((row) => [row.code, row.solver, row.stops, row.count])).toEqual([['CERTIFICATE', 'COMPLIANCE', true, 1], ['MATERIAL', 'WAREHOUSE', false, 2]])
  })
  it('keeps a problem with its own line as its own row', () => {
    expect(missingRowsOf({ state: 'READY', problems: [problem('SIZES_TO_FOLLOW', 'WARN', { line: 1, count: 2 }), problem('SIZES_TO_FOLLOW', 'WARN', { line: 2, count: 1 })] }, [])).toHaveLength(2)
  })
  it('names the lines whose price comes later, never as a stop, also when the print is not read', () => {
    expect(missingRowsOf(null, [line(1, false), line(2, true), line(3, true, true)])).toEqual([expect.objectContaining({ code: 'PRICE', solver: 'FINANCE', stops: false, names: ['2'], count: 1 })])
  })
  it('takes the names once a read brings them', () => {
    expect(missingRowsOf({ state: 'READY', problems: [problem('MATERIAL', 'WARN')] }, [], { materials: ['Seed leather', 'Seed lining'] })[0]?.names).toEqual(['Seed leather', 'Seed lining'])
  })
  it('says that there is no list of materials, never that nothing is missing', () => {
    expect(missingRowsOf({ state: 'READY', problems: [] }, [], { planned: false }).map((row) => row.code)).toEqual(['NO_MATERIAL_LIST'])
    expect(missingRowsOf({ state: 'READY', problems: [] }, [], { planned: true })).toEqual([])
  })
  it('is said only for a confirmed order that never printed', () => {
    expect(saysWhatIsMissing({ status: 'CONFIRMED', chain: { printedAt: null } } as unknown as Order)).toBe(true)
    expect(saysWhatIsMissing({ status: 'CONFIRMED', chain: { printedAt: '2026-01-01T00:00:00Z' } } as unknown as Order)).toBe(false)
    expect(saysWhatIsMissing({ status: 'IN_PRODUCTION', chain: { printedAt: null } } as unknown as Order)).toBe(false)
  })
})
