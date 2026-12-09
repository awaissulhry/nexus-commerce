import { describe, expect, it, vi } from 'vitest'

import type { SheetColumn, StudioRow } from '@/app/products/[id]/edit/_studio/sheet/master/types'
import type { BulkRequest } from '@/app/products/[id]/edit/_studio/matrix/bulk/types'
import { BULK_EDIT_PERMISSION, BULK_NO_BASE_PRICE, BULK_PRICE_PERMISSION } from '@/app/products/[id]/edit/_studio/matrix/bulk/fields'
import {
  ABOVE_MAX, BELOW_MIN, CHANGED_SINCE, FOLLOWS_PRODUCT, FORMULA_LINE, NOTHING_TICKED, NOT_CONFIRMED, UNDO_IN_SHEET,
  answerKey, answerReason, catalogueBulkSource, editRows, nextBasePrice, resultSentence, variantName, type CatalogueBulkContext, type RunReport,
} from './catalogueBulkSource'

const col = (key: string, over: Partial<SheetColumn> = {}): SheetColumn => ({
  key, writeField: key, label: key === 'basePrice' ? 'Base price' : key === 'status' ? 'Status' : key === 'brand' ? 'Brand' : key,
  group: 'Core', kind: 'number', storage: 'column', scope: 'global', requiredBy: [], editable: true, ...over,
} as unknown as SheetColumn)
const COLUMNS = [
  col('basePrice', { scope: 'per_variant' }),
  col('minPrice', { scope: 'per_variant' }), col('maxPrice', { scope: 'per_variant' }),
  col('status', { kind: 'select', options: ['ACTIVE', 'DRAFT', 'INACTIVE'], optionLabels: { ACTIVE: 'Active', DRAFT: 'Draft', INACTIVE: 'Inactive' } }),
  col('brand', { kind: 'text' }),
]
const cell = (value: unknown, over: Record<string, unknown> = {}) => ({ value, source: 'own', inheritedFrom: null, inherited: false, ...over })
const row = (id: string, over: Partial<StudioRow> & { cells?: Record<string, unknown> } = {}): StudioRow => {
  const { cells = {}, ...rest } = over
  return {
    id, sku: id.toUpperCase(), name: null, parentId: null, isParent: false, status: 'ACTIVE', productType: 'COAT', version: 3, basePrice: null, childCount: 0,
    completeness: {} as never, axisValues: {},
    values: Object.fromEntries(Object.entries({ status: cell('ACTIVE'), brand: cell('XR Moto'), ...cells }).map(([k, v]) => [k, v && typeof v === 'object' && 'value' in (v as object) ? v : cell(v)])),
    ...rest,
  } as unknown as StudioRow
}

// A family (parent + 3 variants) and a standalone product.
const parent = row('p', { isParent: true, childCount: 3, cells: { basePrice: 0 } })
const a = row('a', { parentId: 'p', axisValues: { Color: 'Black', Size: 'M' }, cells: { basePrice: 189, brand: cell('XR Moto', { inherited: true, inheritedFrom: 'p' }) } })
const b = row('b', { parentId: 'p', axisValues: { Color: 'Black', Size: 'L' }, cells: { basePrice: 39.9 } })
const h = row('h', { parentId: 'p', axisValues: { Size: 'XL' }, cells: { basePrice: 459, maxPrice: 480 } })
const solo = row('s', { cells: { basePrice: 59 } })
const formula = row('f', { cells: { basePrice: cell(59, { formula: '=cost*2' }) } })
const PAGE = [parent, a, b, h, solo, formula]

const ok: RunReport = { cells: new Map(), sends: null }
const ctx = (over: Partial<CatalogueBulkContext> = {}): CatalogueBulkContext => ({
  ticked: [parent], pageRows: PAGE, columns: COLUMNS, currency: 'EUR', canEdit: true, canPrice: true, run: async () => ok, ...over,
})
const req = (over: Partial<BulkRequest>): BulkRequest => ({ field: 'basePrice', mode: 'raise', input: { percent: 5 }, coordinateKeys: [], ...over })

describe('the rows it opens on', () => {
  it('a ticked product brings every variant of it on the page, once, in the page order', () => {
    expect(editRows([b, parent], PAGE).map((r) => r.id)).toEqual(['p', 'a', 'b', 'h'])
    expect(editRows([solo], PAGE).map((r) => r.id)).toEqual(['s'])
  })
  it('names a variant by its axis values, as the Product cell does', () => {
    expect(variantName(a)).toBe('Black · M')
    expect(variantName(parent)).toBeNull()
  })
  it('says how many variants and what was ticked', () => {
    const s = catalogueBulkSource(ctx())
    expect(s.title).toBe('Edit 3 variants')
    expect(s.subtitle).toBe('1 product ticked on this page · Shared product')
    expect(catalogueBulkSource(ctx({ ticked: [a, b] })).subtitle).toBe('2 rows ticked on this page · Shared product')
  })
})

describe('fields: Prices › Base price, Product › Status, Brand — never fulfilment, B2B, stock', () => {
  it('lists exactly the three, Base price with "Then round to", Status and Brand under Product', () => {
    const s = catalogueBulkSource(ctx())
    expect(s.fields.map((f) => [f.id, f.group, f.perMarket])).toEqual([['basePrice', 'Prices', false], ['status', 'Product', false], ['brand', 'Product', false]])
    expect(s.fields[0]!.modes.map((m) => [m.label, m.rounds])).toEqual([
      ['Set to', ['none', '99', '90', 'whole']], ['Raise', ['none', '99', '90', 'whole']], ['Lower', ['none', '99', '90', 'whole']],
    ])
    expect(s.fields[1]!.description).toBe('Nexus only — does not stop selling')
  })
  it('holds in the Inbox order: no right, then nothing ticked', () => {
    expect(catalogueBulkSource(ctx({ canEdit: false, canPrice: false })).fields.map((f) => f.held)).toEqual([BULK_EDIT_PERMISSION, BULK_EDIT_PERMISSION, BULK_EDIT_PERMISSION])
    expect(catalogueBulkSource(ctx({ canPrice: false })).fields.map((f) => f.held)).toEqual([BULK_PRICE_PERMISSION, null, null])
    expect(catalogueBulkSource(ctx({ ticked: [] })).fields.map((f) => f.held)).toEqual([NOTHING_TICKED, NOTHING_TICKED, NOTHING_TICKED])
  })
  it('offers the Status column\'s own choices, in its words', () => {
    expect(catalogueBulkSource(ctx()).choicesFor('status', 'choose', [])).toEqual([
      { value: 'ACTIVE', label: 'Active' }, { value: 'DRAFT', label: 'Draft' }, { value: 'INACTIVE', label: 'Inactive' },
    ])
  })
})

describe('the rows now', () => {
  it('one line per variant in the Shared group, the family row has none for a per-variant price', () => {
    const lines = catalogueBulkSource(ctx()).current('basePrice', [])
    expect(lines.map((l) => [l.sku, l.name, l.where, l.now, l.next])).toEqual([
      ['A', 'Black · M', 'Shared', '€189.00', null], ['B', 'Black · L', 'Shared', '€39.90', null], ['H', 'XL', 'Shared', '€459.00', null],
    ])
  })
})

describe('preview: raise 5 % and round to .99', () => {
  it('works each price out in cents, rounds it, and skips what cannot change', async () => {
    const p = await catalogueBulkSource(ctx({ ticked: [parent, formula] })).preview(req({ input: { percent: 5, round: '99' } }))
    expect(p.lines.map((l) => [l.sku, l.now, l.next, l.skipped])).toEqual([
      ['A', '€189.00', '€197.99', null], // 198.45 → 197.99
      ['B', '€39.90', '€41.99', null], // 41.895 → 41.90 → 41.99
      ['H', '€459.00', null, ABOVE_MAX('€480.00')], // 481.95 → 481.99 > 480
      ['F', '€59.00', null, FORMULA_LINE],
    ])
    expect([p.changes, p.skipped]).toEqual([2, 2])
    expect(p.payload).toEqual([{ rowId: 'a', colId: 'basePrice', before: 189, after: 197.99 }, { rowId: 'b', colId: 'basePrice', before: 39.9, after: 41.99 }])
    expect(p.notices.map((n) => n.text)).toEqual(['Markets that follow the base price get it in about 30 seconds.'])
    expect(p.undoable).toBe(true)
  })
  it('the price math: set, raise and lower by % or amount, each rounding', () => {
    expect(nextBasePrice(10, 'set', { amount: 12.5 })).toBe(12.5)
    expect(nextBasePrice(1.005, 'raise', { percent: 0 })).toBe(1.01)
    expect(nextBasePrice(198.45, 'set', { amount: 198.45, round: '90' })).toBe(198.9)
    expect(nextBasePrice(198.3, 'set', { amount: 198.3, round: '90' })).toBe(197.9)
    expect(nextBasePrice(198.5, 'set', { amount: 198.5, round: 'whole' })).toBe(199)
    expect(nextBasePrice(100, 'lower', { delta: 2.5 })).toBe(97.5)
    expect(nextBasePrice(null, 'raise', { percent: 5 })).toBeNull()
  })
  it('refuses a price under the min, one not more than 0, one already there, and a raise with no base price', async () => {
    const low = row('l', { cells: { basePrice: 50, minPrice: 49 } })
    const none = row('n', { cells: { basePrice: 0 } })
    const same = row('m', { cells: { basePrice: 20 } })
    const s = catalogueBulkSource(ctx({ ticked: [low, none, same], pageRows: [low, none, same] }))
    expect((await s.preview(req({ mode: 'lower', input: { delta: 2 } }))).lines.map((l) => l.skipped)).toEqual([BELOW_MIN('€49.00'), BULK_NO_BASE_PRICE, null])
    expect((await s.preview(req({ mode: 'set', input: { amount: 20 } }))).lines.map((l) => l.skipped)).toEqual([BELOW_MIN('€49.00'), null, 'Already €20.00'])
    expect((await s.preview(req({ mode: 'lower', input: { delta: 60 } }))).lines[0]!.skipped).toBe('A price must be more than 0')
  })
  it('a drop of 30 % or more asks for the typed word; a smaller one does not', async () => {
    const s = catalogueBulkSource(ctx())
    expect((await s.preview(req({ mode: 'lower', input: { percent: 30 } }))).confirmWord).toBe('APPLY')
    expect((await s.preview(req({ mode: 'lower', input: { percent: 10 } }))).confirmWord).toBeNull()
  })
})

describe('preview: Status and Brand', () => {
  it('sets a status in the column\'s words, skipping rows already at it', async () => {
    const draft = row('d', { cells: { status: 'DRAFT' } })
    const p = await catalogueBulkSource(ctx({ ticked: [solo, draft], pageRows: [solo, draft] })).preview(req({ field: 'status', mode: 'choose', input: { choice: 'DRAFT' } }))
    expect(p.lines.map((l) => [l.sku, l.now, l.next, l.skipped])).toEqual([['S', 'Active', 'Draft', null], ['D', 'Draft', null, 'Already Draft']])
    expect(p.notices).toEqual([])
  })
  it('a variant that takes its brand from its product follows the product when both change', async () => {
    const p = await catalogueBulkSource(ctx()).preview(req({ field: 'brand', mode: 'choose', input: { text: 'Nova' } }))
    expect(p.lines.map((l) => [l.sku, l.next, l.skipped])).toEqual([
      ['P', 'Nova', null], ['A', null, FOLLOWS_PRODUCT('Brand')], ['B', 'Nova', null], ['H', 'Nova', null],
    ])
  })
})

describe('apply: one operation, each cell\'s own answer', () => {
  it('writes the previewed changes once, and lists a cell another writer moved as changed since you opened this', async () => {
    const run = vi.fn(async (_changes: unknown): Promise<RunReport> => ({
      cells: new Map([
        [answerKey('a', 'basePrice'), { state: 'saved' as const }],
        [answerKey('b', 'basePrice'), { state: 'refused' as const, reason: 'Changed elsewhere: now 44.00. Try again to replace it.' }],
      ]),
      sends: { queued: 3, held: 1, refused: 0, listings: 3, markets: 2 },
    }))
    const gate = vi.fn(async () => undefined)
    const s = catalogueBulkSource(ctx({ run, gate }))
    const preview = await s.preview(req({ input: { percent: 5, round: '99' } }))
    const r = await s.apply(preview)
    expect(gate).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]![0]).toEqual(preview.payload)
    expect(r.lines!.map((l) => [l.sku, l.skipped])).toEqual([['A', null], ['B', `${CHANGED_SINCE}: now 44.00`], ['H', ABOVE_MAX('€480.00')]])
    expect([r.applied, r.skipped, r.tone]).toEqual([1, 2, 'warning'])
    expect(r.sentence).toBe(`Saved 1 base price · 2 skipped. Sends to 3 live listings on 2 markets in about 30 seconds. 1 held · 0 refused. ${UNDO_IN_SHEET}`)
    expect(r.undo).toBeNull()
  })
  it('a gate that refuses (over the cap, cancelled) writes nothing', async () => {
    const run = vi.fn(async () => ok)
    const s = catalogueBulkSource(ctx({ run, gate: async () => { throw new Error('over the cap') } }))
    await expect(s.apply(await s.preview(req({})))).rejects.toThrow('over the cap')
    expect(run).not.toHaveBeenCalled()
  })
  it('a cell with no answer says so', async () => {
    const s = catalogueBulkSource(ctx({ run: async () => ({ cells: new Map([[answerKey('a', 'basePrice'), { state: 'unknown' as const }]]), sends: null }) }))
    const r = await s.apply(await s.preview(req({})))
    expect(r.lines!.find((l) => l.sku === 'A')!.skipped).toBe(NOT_CONFIRMED)
  })
  it('reads the cells fresh at each preview (a save landed while the window was open)', async () => {
    let rows = PAGE
    const s = catalogueBulkSource(ctx({ live: () => ({ pageRows: rows, columns: COLUMNS }) }))
    rows = PAGE.map((r) => (r.id === 'a' ? row('a', { parentId: 'p', axisValues: { Color: 'Black', Size: 'M' }, cells: { basePrice: 199.99 } }) : r))
    expect(s.current('basePrice', [])[0]!.now).toBe('€199.99')
  })
})

describe('words', () => {
  it('the stamp refusal in this window\'s words; any other reason as the cell says it', () => {
    expect(answerReason('Changed elsewhere. Refresh to see the stored value.')).toBe(CHANGED_SINCE)
    expect(answerReason('Changed elsewhere: now “Brand X”. Try again to replace it.')).toBe(`${CHANGED_SINCE}: now “Brand X”`)
    expect(answerReason('Outside the product bounds')).toBe('Outside the product bounds')
  })
  it('says nothing was saved, and no send, when nothing saved', () => {
    expect(resultSentence('status', 0, 3, null)).toBe('Nothing was saved · 3 skipped.')
  })
})
