import { describe, expect, it } from 'vitest'
import { costGaps } from './gaps'

/** "5 inputs missing" named, each with its place. Made-up data. */
type View = Parameters<typeof costGaps>[0]
const missing = (code: string, over: object = {}) => ({ key: code, code, itemId: null, recordType: null, recordId: null, size: null, workCentreKind: null, message: '', ...over })
const labour = (quantity: string, cost: string | null, over: object = {}) => ({ category: 'LABOUR', size: null, uom: null, quantity, cost, ...over })
const view = (gaps: object[], lines: object[] = [labour('30', '12')]) => ({ missing: gaps, lines }) as unknown as View
const names = { material: (id: string) => ({ 'i-1': 'Cowhide', 'i-2': 'Lining' })[id] ?? null, department: (kind: string) => `the ${kind.toLowerCase()} room` }

describe('what a cost does not know', () => {
  it('each material by its name with its own page; the departments in one line', () => {
    const gaps = costGaps(view([missing('MATERIAL_PRICE', { itemId: 'i-1' }), missing('MATERIAL_PRICE', { itemId: 'i-2' }), missing('LABOUR_RATE', { workCentreKind: 'CUTTING' }), missing('LABOUR_RATE', { workCentreKind: 'SEWING' })]), '50', 2, names)
    expect(gaps.map(({ code, of, at, itemId }) => ({ code, of, at, itemId }))).toEqual([
      { code: 'MATERIAL_PRICE', of: ['Cowhide'], at: 'material', itemId: 'i-1' },
      { code: 'MATERIAL_PRICE', of: ['Lining'], at: 'material', itemId: 'i-2' },
      { code: 'LABOUR_RATE', of: ['the cutting room', 'the sewing room'], at: null, itemId: null },
    ])
  })
  it('of the size in view only', () => {
    expect(costGaps(view([missing('BOM_QUANTITY', { size: '52', itemId: 'i-1' })]), '50', 2, names)).toEqual([])
    expect(costGaps(view([missing('BOM_QUANTITY', { size: '50', itemId: 'i-1' })]), '50', 2, names)).toMatchObject([{ of: ['Cowhide'], at: 'materials' }])
  })
  it('a route without a minute is no known cost; paid by the piece, done outside, or no route at all is another matter', () => {
    expect(costGaps(view([], [labour('0', '0')]), '50', 2, names)).toMatchObject([{ code: 'NO_MINUTES', at: 'route' }])
    expect(costGaps(view([], []), '50', 2, names)).toMatchObject([{ code: 'NO_MINUTES' }])
    expect(costGaps(view([], [labour('0', '4')]), '50', 2, names)).toEqual([])
    expect(costGaps(view([], [{ category: 'SUBCONTRACT', size: null, uom: null, quantity: '1', cost: '9' }]), '50', 1, names)).toEqual([])
    expect(costGaps(view([missing('NO_ROUTING')], []), '50', 0, names)).toMatchObject([{ code: 'NO_ROUTING', at: 'route' }])
    expect(costGaps(view([]), '50', 2, names)).toEqual([])
  })
})
