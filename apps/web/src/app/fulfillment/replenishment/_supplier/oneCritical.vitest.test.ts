/**
 * D1 A: one word, one meaning. "Out or critical" is the supply status on every page: the strip's number is the same set of
 * SKUs as the suppliers' rows + the SKUs with no supplier + the made SKUs, also where the suggestion's own urgency differs.
 */
import { describe, expect, it } from 'vitest'
import type { SupplyLevel, SupplyStatus } from '@nexus/shared/supply-status'
import { flowSegments, type ReplFlowBody } from '../_shell/replFlow'
import { ladderCounts, outOrCritical } from '../_suggestions/supplyModel'
import { waitsForOrder } from '../_lib/dismissed'
import type { SuggestionRow } from '../_suggestions/suggestionsModel'
import { toMake } from './inHouseModel'
import { bySupplierAddress, bySupplierQuery, filterGroups, filterWords, supplierGroups, suppliersCsv, worstWords } from './supplierModel'

const status = (level: SupplyLevel) => ({ level, rule: `rule ${level}`, where: { fba: null } }) as unknown as SupplyStatus
const row = (sku: string, urgency: SuggestionRow['urgency'], level: SupplyLevel | null, over: Partial<SuggestionRow> = {}): SuggestionRow => ({
  productId: `p-${sku}`, sku, name: sku, currentStock: 10, daysOfStockLeft: 10, orderByInDays: 5, orderByDate: null, reorderQuantity: 24,
  urgency, needsReorder: true, isManufactured: false, preferredSupplierId: 's1', supplierName: 'Ridewear', unitCostCents: 1000,
  unitCostCurrency: 'EUR', velocity: 1, supply: level && status(level), ...over,
}) as unknown as SuggestionRow

const rows: SuggestionRow[] = [
  row('A-OUT', 'HIGH', 'OUT'),
  row('A-CRIT', 'MEDIUM', 'CRITICAL'),
  // The old score says Critical, the supply status does not: these made the rows say 26 and the strip 14.
  row('A-LOW', 'CRITICAL', 'LOW'),
  row('A-OK', 'CRITICAL', 'OK'),
  row('B-LOW', 'CRITICAL', 'LOW', { preferredSupplierId: 's2', orderByInDays: 0 }),
  // Not judged: the suggestion's own Critical, or nothing to sell.
  row('B-NONE', 'CRITICAL', null, { preferredSupplierId: 's3' }),
  row('B-ZERO', 'HIGH', null, { preferredSupplierId: 's3', currentStock: 0 }),
  row('ORPHAN', 'LOW', 'OUT', { preferredSupplierId: null }),
  row('MADE', 'LOW', 'CRITICAL', { isManufactured: true, preferredSupplierId: null }),
  row('HELD', 'CRITICAL', 'OUT', { dismissed: { at: '2026-12-14T08:00:00.000Z', until: '2026-12-28T08:00:00.000Z' } }),
  row('FINE', 'LOW', 'CRITICAL', { needsReorder: false }),
]

describe('out or critical is one set of SKUs', () => {
  const groups = supplierGroups({ rows })
  const skus = (list: readonly SuggestionRow[]) => list.filter(outOrCritical).map(r => r.sku).sort()

  it('suppliers + no supplier + made = the strip = the Suggestions bar, a dismissed SKU in none', () => {
    const strip = skus(rows.filter(waitsForOrder))
    expect(strip).toEqual(['A-CRIT', 'A-OUT', 'B-NONE', 'B-ZERO', 'MADE', 'ORPHAN'])
    expect([...groups.flatMap(g => skus(g.lines.map(l => l.row))), ...skus(toMake(rows, []).map(m => m.row))].sort()).toEqual(strip)
    const counted = groups.reduce((n, g) => n + g.levels.OUT + g.levels.CRITICAL, 0)
    expect(counted + skus(toMake(rows, []).map(m => m.row)).length).toBe(strip.length)
    expect(ladderCounts(rows.filter(waitsForOrder)).atRisk).toBe(strip.length)
  })

  it('the rows say it, sort by it and filter by it', () => {
    expect(groups.map(g => [g.key, g.worst])).toEqual([['s1', 'OUT'], ['s3', 'OUT'], ['s2', 'LOW'], ['none', 'OUT']])
    expect(groups[0]!.lines.map(l => l.row.sku)).toEqual(['A-OUT', 'A-CRIT', 'A-LOW', 'A-OK'])
    expect(groups.map(worstWords)).toEqual(['4 SKUs · 2 out or critical', '2 SKUs · 2 out or critical', '1 SKU · 1 low', '1 SKU · 1 out or critical'])
    const at = (q: string) => filterGroups(groups, bySupplierAddress(q)).map(g => g.key)
    expect(at('supply=CRITICAL')).toEqual(['s1', 's3'])
    expect(at('supply=LOW')).toEqual(['s1', 's2'])
    // An old link: its Critical held the SKUs with nothing to sell too.
    expect(at('urgency=CRITICAL')).toEqual(['s1', 's3', 'none'])
    expect(bySupplierQuery(bySupplierAddress('urgency=critical,high'))).toBe('supply=OUT%2CCRITICAL%2CLOW')
    expect(filterWords(bySupplierAddress('supply=OUT,CRITICAL'))).toBe('Supply status: Out, Critical')
  })

  it('the CSV says it too', () => {
    const [head, ...lines] = suppliersCsv(groups).split('\n')
    expect(head!.split(',')[3]).toBe('Supply status')
    expect(lines.slice(0, 4).map(l => l.split(',')[3])).toEqual(['Out', 'Critical', 'Low', 'OK'])
  })

  it('made in house sorts by it', () => {
    const made = (sku: string, u: SuggestionRow['urgency'], l: SupplyLevel) => row(sku, u, l, { isManufactured: true })
    expect(toMake([made('M1', 'CRITICAL', 'LOW'), made('M2', 'LOW', 'OUT')], []).map(m => m.row.sku)).toEqual(['M2', 'M1'])
  })

  it('the strip says what its number counts', () => {
    const money = { count: 0, eurCents: 0, foreignCount: 0 }
    const f: ReplFlowBody = {
      toDecide: { count: 46, critical: 14, suppliers: 4 }, drafts: money, sent: { ...money, late: 0 }, onTheWay: { count: 0, nextExpectedAt: null },
      received7d: { count: 0 }, workOrders: { count: 0 }, dismissed14d: { count: 0 }, readAt: '2026-12-15T20:00:00.000Z',
    }
    expect(flowSegments(f)[0]!.sub).toBe('14 out or critical')
  })
})
