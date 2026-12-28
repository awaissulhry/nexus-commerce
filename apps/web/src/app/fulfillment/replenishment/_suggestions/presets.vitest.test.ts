/** "Over cover" and "New SKUs" on Suggestions: which SKUs they list, the number on the button, and that nothing is offered to order for a SKU with too much stock. */
import { describe, expect, it } from 'vitest'
import type { SupplyStatus } from '@nexus/shared/supply-status'
import {
  PRESETS, PRESET_RULES, PRESET_SHORT, SORT_CHOICES, buildPage, filterRows, hasFilters, holdsTooMuch, newWords, piecesTooMany, presetCounts, sortsOf, suggestionsAddress, suggestionsCsv,
  suggestionsQuery, tiles, tooManyWords, withLevel, withLevels, withPreset, type SuggestionRow,
} from './suggestionsModel'

const status = (level: SupplyStatus['level']) => ({ level }) as SupplyStatus
const row = (sku: string, over: Partial<SuggestionRow> = {}): SuggestionRow => ({
  productId: `p-${sku}`, sku, name: sku, currentStock: 10, effectiveStock: 10, inboundWithinLeadTime: 0, totalOpenInbound: 0, unitsSold30d: 30, velocity: 1,
  forecastSource: 'FORECAST', daysOfStockLeft: 10, orderByInDays: 5, reorderPoint: 40, reorderQuantity: 48, urgency: 'HIGH', needsReorder: true,
  isManufactured: false, parentId: null, parentSku: null, parentName: null, thumbnailUrl: null, fulfillmentMethod: 'FBM', fbaStock: 0, fbmStock: 10,
  preferredSupplierId: 's1', supplierName: 'Shenzhen Ridewear Co.', leadTimeDays: 35, unitCostCents: 1000, unitCostCurrency: 'EUR', recommendationId: `rec-${sku}`, ...over,
})
const full = (sku: string, days: number, over: Partial<SuggestionRow> = {}) =>
  row(sku, { currentStock: days, effectiveStock: days, daysOfStockLeft: days, urgency: 'LOW', needsReorder: false, ...over })
const rows = [
  row('NEEDS'),
  row('NEEDS-NEW', { isNew: { firstSoldOn: '2026-12-14' } }),
  full('OK', 90, { supply: status('OK') }),
  full('OVER-150', 150, { supply: status('OVER') }),
  full('OVER-430', 430, { supply: status('OVER'), isNew: { firstSoldOn: null } }),
  // Much stock here, none at Amazon: the status says Critical, so it is not "too much".
  full('LOW-AT-AMAZON', 300, { supply: status('CRITICAL') }),
]
const at = (q: string) => suggestionsAddress(q)
const listed = (q: string) => filterRows(rows, at(q)).map(r => r.sku)

describe('Over cover', () => {
  it('lists the SKUs whose supply status is Over, though they wait for no order', () => {
    expect(listed('')).toEqual(['NEEDS', 'NEEDS-NEW'])
    expect(listed('preset=over-cover')).toEqual(['OVER-150', 'OVER-430'])
  })
  it('never a dismissed one, and never one that needs an order (a very long lead time)', () => {
    expect(filterRows([full('D', 200, { supply: status('OVER'), dismissed: { at: '2026-12-20T00:00:00Z', until: '2027-01-03T00:00:00Z' } })], at('preset=over-cover'))).toEqual([])
    expect(holdsTooMuch(full('SLOW-BOAT', 150, { needsReorder: true }))).toBe(false)
  })
  it('while the status is read: the same rule on its own cover (120 days is enough, 121 is too much); no sales = no speed = not judged', () => {
    expect([120, 121].map(d => holdsTooMuch(full('X', d)))).toEqual([false, true])
    expect(holdsTooMuch(full('NO-SALES', 0, { currentStock: 500, velocity: 0, daysOfStockLeft: null }))).toBe(false)
  })
  it('the most days stand first, and that order has its words in the Sort chip', () => {
    const s = at('preset=over-cover')
    expect(sortsOf(s)).toEqual(['cover.desc'])
    expect(SORT_CHOICES.some(c => c.value === 'cover.desc')).toBe(true)
    expect(buildPage(filterRows(rows, s), sortsOf(s), 1, 25, rows).skuIds.sort()).toEqual(['p-OVER-150', 'p-OVER-430'])
    expect(sortsOf(at('preset=over-cover&sorts=sku.asc'))).toEqual(['sku.asc'])
  })
  it('nothing to order: 0 in the file, no value to order, and how many pieces are too many', () => {
    const csv = suggestionsCsv([rows[4]]).split('\n').map(l => l.split(','))
    expect(csv[1][csv[0].indexOf('Suggested qty')]).toBe('0')
    expect(csv[1][csv[0].indexOf('Value (EUR)')]).toBe('0')
    expect(piecesTooMany(rows[4])).toBe(310)
    expect([tooManyWords(1310), tooManyWords(0)]).toEqual(['1,310 too many', 'too much at Amazon'])
    const value = tiles({ rows: filterRows(rows, at('preset=over-cover')), kpis: null, stockouts: null }).find(t => t.id === 'value')!
    expect([value.value, value.hint]).toEqual(['€0', '0 SKUs'])
  })
  it('a family of such sizes says how many', () => {
    const sizes = [full('J-M', 150, { parentId: 'j', supply: status('OVER') }), full('J-L', 200, { parentId: 'j', supply: status('OVER') })]
    const [first] = buildPage(sizes, ['cover.desc'], 1, 25, [...sizes, row('J-S', { parentId: 'j' })]).rows
    expect(first).toMatchObject({ kind: 'family', family: { needing: 0, orderQty: 0, tooMuch: 2, tooMany: 110, variations: 3 } })
  })
})

describe('New SKUs', () => {
  it('lists the new ones among those to decide; More shows the others too', () => {
    expect(listed('preset=new-skus')).toEqual(['NEEDS-NEW'])
    expect(listed('preset=new-skus&more=all')).toEqual(['NEEDS-NEW', 'OVER-430'])
  })
  it('the rule on the page names More only while it helps', () => {
    expect(PRESET_RULES['new-skus'](30, false)).toMatch(/^First sold in the last 30 days, .* More › Also SKUs that need nothing shows the rest\.$/)
    expect(PRESET_RULES['new-skus'](30, true)).toMatch(/too low\.$/)
    // In the line of the bar on a computer: "54 with stock for more than 120 days", "4 to decide, first sold or added in the last 30 days".
    expect([PRESET_SHORT['over-cover'], PRESET_SHORT['new-skus'](30)].every((words) => words.length < 60)).toBe(true)
  })
  it('its tag says since when', () => {
    expect(newWords({ firstSoldOn: '2026-12-14' })).toBe('First sold 14 Dec. The speed counts 30 days, so it can be too low.')
    expect(newWords({ firstSoldOn: null })).toBe('Not sold yet.')
  })
})

describe('the number on a preset = the SKUs its press lists', () => {
  const known = { over: true, isNew: true }
  it.each(['', 'supply=LOW', 'preset=out-of-stock', 'preset=over-cover', 'supplier=s1&more=all'])('from "%s"', (q) => {
    const s = at(q)
    const counts = presetCounts(rows, s, [], known)
    for (const p of PRESETS) expect(counts[p], p).toBe(filterRows(rows, withPreset({ ...s, preset: null }, p)).length)
  })
  it('not known = no number, never 0', () => {
    expect(presetCounts(rows, at(''), [], { over: false, isNew: false })).toMatchObject({ 'over-cover': null, 'new-skus': null, 'no-supplier': 0 })
  })
})

describe('the press and the address', () => {
  it('stands in the address, comes back from it, and a second press takes it off', () => {
    for (const p of ['over-cover', 'new-skus'] as const) {
      const on = withPreset(at(''), p)
      expect(suggestionsQuery(on)).toBe(`preset=${p}`)
      expect(suggestionsAddress(suggestionsQuery(on))).toEqual(on)
      expect(hasFilters(on)).toBe(true)
      expect(suggestionsQuery(withPreset(on, p))).toBe('')
    }
  })
  it('Over cover takes the pressed tile off (nothing is Over and nearly out); another preset keeps it', () => {
    expect(suggestionsQuery(withPreset(at('filter=COVER_UNDER_7&supply=LOW'), 'over-cover'))).toBe('preset=over-cover')
    expect(suggestionsQuery(withPreset(at('filter=COVER_UNDER_7'), 'no-supplier'))).toBe('filter=COVER_UNDER_7&preset=no-supplier')
  })
  it('the part "Over" of the bar opens the same list; another part leaves it', () => {
    const over = withLevel(at('supply=LOW'), 'OVER')
    expect([over.preset, over.supply]).toEqual(['over-cover', []])
    expect(withLevel(over, 'OVER').preset).toBeNull()
    const low = withLevel(over, 'LOW')
    expect([low.preset, low.supply]).toEqual([null, ['LOW']])
    expect(withLevel(at('more=all'), 'OVER')).toMatchObject({ preset: null, supply: ['OVER'] })
    expect(withLevel(at('preset=no-supplier'), 'LOW').preset).toBe('no-supplier')
  })
  it('the Supply status filter does the same: Over alone is the list of too much stock, every level is no filter', () => {
    const kept = (s: ReturnType<typeof at>) => suggestionsQuery(s)
    expect(kept(withLevels(at(''), ['OVER']))).toBe('preset=over-cover')
    expect(kept(withLevels(at('supply=LOW'), ['LOW', 'OVER']))).toBe('preset=over-cover')
    expect(kept(withLevels(at('preset=over-cover'), []))).toBe('')
    expect(kept(withLevels(at('preset=over-cover'), ['OVER', 'LOW']))).toBe('supply=LOW')
    expect(kept(withLevels(at(''), ['OUT', 'CRITICAL', 'LOW', 'OK', 'OVER']))).toBe('')
    expect(kept(withLevels(at('more=all'), ['OVER', 'OK']))).toBe('supply=OK%2COVER&more=all')
  })
})
