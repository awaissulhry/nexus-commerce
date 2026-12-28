import { describe, expect, it } from 'vitest'
import { isViewChipVisible, viewChipRows } from '@/design-system/grid/sheet/viewChips'
import { DOT_CHIP, dotChip, dotRowsPatch, openDotChip } from './dotRows'
import { failedReread, parseReadinessResponse, parseVerdict } from './readiness'
import type { ChannelOption, ScopeReadinessQuery } from './types'

const EBAY = { id: 'EBAY', label: 'eBay', markets: ['IT', 'DE'] } as unknown as ChannelOption
const show = { aliasId: null, rows: [{ productId: 'p7', fields: ['brand', 'size'] }, { productId: 'p9', fields: [] }] }
const words = { summary: '2 of 21 products blocked', headline: '2 of 21 products cannot go out.', details: [], items: [], more: 0, show }
const answer = (scopes: unknown[]): ScopeReadinessQuery => ({ status: 'ready', byScope: parseReadinessResponse({ scopes }), matrix: [], at: 1, coordinate: 'c' })

describe('"Show the row" is a filter of the sheet, made from the dot itself', () => {
  it('keys a row as its sheet does: the product on Shared, listing and product on a channel; a row without a field stays a row', () => {
    expect(viewChipRows(dotChip('EBAY', 'blocked', show).cells)).toEqual(['primary:p7', 'primary:p9'])
    expect(viewChipRows(dotChip('EBAY', 'blocked', { ...show, aliasId: 'al-2' }).cells)).toEqual(['al-2:p7', 'al-2:p9'])
    expect(viewChipRows(dotChip('master', 'warn', show).cells)).toEqual(['p7', 'p9'])
    expect(dotChip('EBAY', 'blocked', show)).toMatchObject({ id: DOT_CHIP, label: 'Blocked rows', tone: 'danger', count: { n: 2, unit: 'rows' } })
    expect(isViewChipVisible(dotChip('master', 'warn', show), DOT_CHIP)).toBe(true)
  })
  it('follows the dot: the open scope\'s rows, its own language\'s when the chosen one is not sold, none when it names none', () => {
    const readiness = answer([{ id: 'EBAY', pct: null, state: 'blocked', verdict: words }])
    expect(openDotChip(readiness, 'EBAY', ['it'], 'it')?.count).toEqual({ n: 2, unit: 'rows' })
    expect(openDotChip(answer([{ id: 'EBAY', pct: null, state: 'ready', verdict: { ...words, show: null } }]), 'EBAY', ['it'], 'it')).toBeNull()
    expect(openDotChip(answer([{ id: 'EBAY', pct: null, state: 'notComputed', languages: [{ language: 'de', pct: null, state: 'warn', verdict: words }] }]), 'EBAY', ['de'], 'it')).toMatchObject({ label: 'Rows with warnings' })
    expect(openDotChip({ status: 'loading' }, 'EBAY', ['it'], 'it')).toBeNull()
  })
  it('one address: that scope, its Information sheet, the filter — and nothing of the scope it leaves', () => {
    expect(dotRowsPatch({ scope: 'AMAZON', market: 'IT', locale: 'it' }, EBAY, 'it')).toEqual({ tab: undefined, scope: 'EBAY', market: 'IT', locale: 'it', locales: undefined,
      account: undefined, listing: undefined, rec: undefined, cell: undefined, chip: DOT_CHIP })
    // On the open scope only the view changes: its account and its listing stay.
    expect(dotRowsPatch({ scope: 'EBAY', market: 'IT', locale: 'it' }, EBAY, 'it')).toEqual({ tab: undefined, rec: undefined, cell: undefined, chip: DOT_CHIP })
    expect(dotRowsPatch({ scope: 'EBAY', market: 'IT', locale: 'it' }, null, null)).toMatchObject({ scope: undefined, account: undefined, chip: DOT_CHIP })
  })
})

describe('the words off the wire', () => {
  it('without the sentence there is no verdict; a part that is not what it should be is dropped', () => {
    expect([null, 'x', {}, { summary: '', headline: 'x' }, { summary: 'x' }].map(parseVerdict)).toEqual([undefined, undefined, undefined, undefined, undefined])
    expect(parseVerdict({ summary: 'Blocked', headline: 'This product cannot go out.', details: ['a', 3], items: [{ productId: 'p', text: 'Brand is empty.' }, { text: 'no product' }], more: -1, show: { aliasId: 4, rows: [{ productId: 'p', fields: ['brand', null] }, {}] } }))
      .toEqual({ summary: 'Blocked', headline: 'This product cannot go out.', details: ['a'], items: [{ productId: 'p', sku: '', field: '', label: '', text: 'Brand is empty.', imageUrl: null }], more: 0, show: { aliasId: null, rows: [{ productId: 'p', fields: ['brand'] }] } })
  })
  it('a failed re-read keeps the answer with its own time and the reason; another question gets the failure itself', () => {
    const before = answer([{ id: 'EBAY', pct: null, state: 'ready' }])
    expect(failedReread(before, 'c', 'Readiness request failed (502).')).toEqual({ ...before, refreshError: 'Readiness request failed (502).' })
    expect(failedReread(before, 'other', 'x')).toBeNull()
    expect(failedReread({ status: 'loading' }, 'c', 'x')).toBeNull()
  })
})
