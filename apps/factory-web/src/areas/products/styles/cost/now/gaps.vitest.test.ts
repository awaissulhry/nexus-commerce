import { describe, expect, it } from 'vitest'
import { costGaps } from './gaps'

/** "5 inputs missing" named, each with its place. Made-up data. */
type View = Parameters<typeof costGaps>[0]
const missing = (code: string, over: object = {}) => ({ key: code, code, itemId: null, recordType: null, recordId: null, size: null, workCentreKind: null, message: '', ...over })
const labour = (quantity: string, cost: string | null, over: object = {}) => ({ category: 'LABOUR', source: 'ROUTING', sourceRecordId: 's-1', workCentreKind: 'CUTTING', size: null, uom: null, quantity, cost, ...over })
const step = (id: string, workCentreKind: string, standardMinutes: string, over: object = {}) => ({ id, workCentreKind, standardMinutes, subcontract: null, ...over })
const ROUTE = [step('s-1', 'CUTTING', '30'), step('s-2', 'SEWING', '420')]
const view = (gaps: object[], lines: object[] = [labour('30', '12')]) => ({ missing: gaps, lines }) as unknown as View
const names = { material: (id: string) => ({ 'i-1': 'Cowhide', 'i-2': 'Lining' })[id] ?? null, department: (kind: string) => `the ${kind.toLowerCase()} room`, step: (id: string) => ({ pattern: 'Pattern', cut: 'Cutting', patch: 'Patch & print' })[id] ?? null }

describe('what a cost does not know', () => {
  it('each material by its name with its own page; the departments in one line', () => {
    const gaps = costGaps(view([missing('MATERIAL_PRICE', { itemId: 'i-1' }), missing('MATERIAL_PRICE', { itemId: 'i-2' }), missing('LABOUR_RATE', { workCentreKind: 'CUTTING' }), missing('LABOUR_RATE', { workCentreKind: 'SEWING' })]), '50', ROUTE, names)
    expect(gaps.map(({ code, of, at, itemId }) => ({ code, of, at, itemId }))).toEqual([
      { code: 'MATERIAL_PRICE', of: ['Cowhide'], at: 'material', itemId: 'i-1' },
      { code: 'MATERIAL_PRICE', of: ['Lining'], at: 'material', itemId: 'i-2' },
      { code: 'LABOUR_RATE', of: ['the cutting room', 'the sewing room'], at: null, itemId: null },
    ])
  })
  it('of the size in view only', () => {
    expect(costGaps(view([missing('BOM_QUANTITY', { size: '52', itemId: 'i-1' })]), '50', ROUTE, names)).toEqual([])
    expect(costGaps(view([missing('BOM_QUANTITY', { size: '50', itemId: 'i-1' })]), '50', ROUTE, names)).toMatchObject([{ of: ['Cowhide'], at: 'materials' }])
  })
  it('the departments without a minute are named, also when the others have theirs', () => {
    const some = [step('s-1', 'CUTTING', '30'), step('s-2', 'SEWING', '0'), step('s-3', 'INSPECTION', '0')]
    expect(costGaps(view([]), '50', some, names)).toMatchObject([{ code: 'NO_MINUTES', of: ['the sewing room', 'the inspection room'], at: 'route' }])
    expect(costGaps(view([]), '50', ROUTE, names)).toEqual([])
  })
  it('a step is named by its own department: one kind of work has several', () => {
    const route = (pattern: string, cut: string, patch: string) => [step('pattern', 'CUTTING', pattern), step('cut', 'CUTTING', cut), step('patch', 'FINISHING', patch)]
    expect(costGaps(view([]), '50', route('0', '20', '15'), names)).toMatchObject([{ code: 'NO_MINUTES', of: ['Pattern'] }])
    expect(costGaps(view([]), '50', route('0', '20', '0'), names)).toMatchObject([{ of: ['Pattern', 'Patch & print'] }])
  })
  it('minutes that are typed are not asked for while an hour has no price: the server makes no line of work then', () => {
    const noRate = [missing('LABOUR_RATE', { workCentreKind: 'CUTTING' }), missing('LABOUR_RATE', { key: 'b', workCentreKind: 'SEWING' })]
    expect(costGaps(view(noRate, []), '50', ROUTE, names).map((gap) => gap.code)).toEqual(['LABOUR_RATE'])
    expect(costGaps(view(noRate, []), '50', [step('s-1', 'CUTTING', '0'), ROUTE[1]!], names)).toMatchObject([{ code: 'LABOUR_RATE' }, { code: 'NO_MINUTES', of: ['the cutting room'] }])
  })
  it('its own minutes in a size, a rate by the piece, or a step done outside need none', () => {
    const zero = [step('s-1', 'CUTTING', '0')]
    expect(costGaps(view([], [labour('12', '4', { size: '50' })]), '50', zero, names)).toEqual([])
    expect(costGaps(view([], [labour('1', '4', { source: 'PIECE_RATE', sourceRecordId: 'r-1' })]), '50', zero, names)).toEqual([])
    expect(costGaps(view([], []), '50', [step('s-1', 'CUTTING', '0', { subcontract: { supplier: {} } })], names)).toEqual([])
    expect(costGaps(view([missing('NO_ROUTING')], []), '50', [], names)).toMatchObject([{ code: 'NO_ROUTING', at: 'route' }])
  })
})
