import { describe, expect, it } from 'vitest'
import { pageCodesOf, pageLineOf } from './page-code'

const nameOf = (code: string) => `B-${code.split('-')[2]}`
const suits = { id: 'wo-1', number: 'WO-2026-03942', cells: [{ id: 'c-21', salesOrderLineId: 'suit-21' }, { id: 'c-7', salesOrderLineId: 'suit-7' }] }
const jackets = { id: 'wo-2', number: 'WO-2026-05120', cells: [{ id: 'c-50', salesOrderLineId: 'jackets' }, { id: 'c-52', salesOrderLineId: 'jackets' }] }
const LINES = [{ id: 'suit-21', seq: 10 }, { id: 'suit-7', seq: 20 }, { id: 'jackets', seq: 30 }]

describe('the code of a printed page', () => {
  it("two suits of one work order: each page carries its own basket's code", () => {
    const codes = pageCodesOf({ lines: LINES, workOrders: [suits], baskets: [{ code: 'BN-7K-0001J2-M', workOrderSizeId: 'c-21' }, { code: 'BN-7K-0001J3-A', workOrderSizeId: 'c-7' }], nameOf })
    expect(codes.get('suit-21')).toEqual({ code: 'BN-7K-0001J2-M', words: 'B-0001J2' })
    expect(codes.get('suit-7')).toEqual({ code: 'BN-7K-0001J3-A', words: 'B-0001J3' })
    expect(codes.has('jackets')).toBe(false)
  })

  it('several baskets: the work order, with the line where the work order makes other lines too', () => {
    const baskets = ['c-50', 'c-50', 'c-52'].map((workOrderSizeId, index) => ({ code: `BN-7K-00020${index}-X`, workOrderSizeId }))
    expect(pageCodesOf({ lines: LINES, workOrders: [suits, jackets], baskets, nameOf }).get('jackets')).toEqual({ code: 'WO-2026-05120', words: 'WO-2026-05120' })
    const shared = { ...jackets, cells: [...jackets.cells, { id: 'c-g', salesOrderLineId: 'suit-7' }] }
    const code = pageCodesOf({ lines: LINES, workOrders: [shared], baskets, nameOf }).get('jackets')!.code
    expect(code).toBe('WO-2026-05120-30')
    expect(pageLineOf(code)).toEqual({ workOrderNumber: 'WO-2026-05120', seq: 30 })
  })

  it('no basket at the print: the work order, as before', () => {
    const codes = pageCodesOf({ lines: LINES, workOrders: [suits], baskets: [], nameOf })
    expect([codes.get('suit-21')?.code, codes.get('suit-7')?.code]).toEqual(['WO-2026-03942', 'WO-2026-03942'])
    expect(pageLineOf('WO')).toBeNull()
  })
})
