import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COST_UNREAD, aliasEntries, applyRows, autoMapHeaders, buildRowsFromParsed, canRevert, changedSincePreview, columnFor, errorsCsv, errorsFirst,
  failureWords, filterPreview, NO_BRAND, previewBrands, previewCsv, followWords, headerOrigin, importLocations, jobRef, jobSettings, jobState, kindCounts,
  loadSavedMapping, mappingStore, needsLook, openUnresolved, parseMoneyCell, parseQuantityCell, progressWords, qtyFromText,
  retryRows, rowKind, rowTag, rowsForPreview, saveMapping, savedMappingNames, setColumn, speedWords, tierCounts, wizardSession,
  type ImportJob, type PreviewRow, type ResolvedRow,
} from './importModel'

const resolved = (over: Partial<ResolvedRow> = {}): ResolvedRow => ({
  raw: 'GAL-1', quantity: 5, productId: 'p1', productName: 'Gale', resolvedSku: 'GAL-1', tier: 'EXACT', candidates: [], ...over,
})
const preview = (over: Partial<PreviewRow> = {}): PreviewRow => ({
  ...resolved(),
  currentWarehouseQty: 9, wouldBeWarehouseQty: 12, currentChannelQty: null, wouldBeChannelQty: null,
  channelListings: [], warnings: [], error: null, _idx: 0, ...over,
})
const job = (over: Partial<ImportJob> = {}): ImportJob => ({
  id: 'clx0000000000abc123', filename: 'f.csv', fileKind: 'csv', locationCode: 'IT-MAIN', mode: 'SET', target: 'BOTH',
  totalRows: 3, succeeded: 2, failed: 1, skipped: 0, status: 'PARTIAL', appliedAt: null, createdAt: '2026-12-03T10:00:00Z', ...over,
})

class MemoryStore {
  data = new Map<string, string>()
  getItem(k: string) { return this.data.get(k) ?? null }
  setItem(k: string, v: string) { this.data.set(k, v) }
}

describe('map', () => {
  it('auto-maps SKU before name, Qty, Follow, Buffer and Unit cost', () => {
    const m = autoMapHeaders(['Name', 'seller-sku', 'Quantità', 'Follow', 'Buffer', 'Costo unitario'])
    expect(columnFor(m, 'identifier')).toBe('seller-sku')
    expect(columnFor(m, 'quantity')).toBe('Quantità')
    expect(columnFor(m, 'follow')).toBe('Follow')
    expect(columnFor(m, 'buffer')).toBe('Buffer')
    expect(columnFor(m, 'unitCost')).toBe('Costo unitario')
  })
  it('setColumn moves a field to one column only', () => {
    const m = setColumn({ a: 'quantity' }, 'quantity', 'b')
    expect(m).toEqual({ b: 'quantity' })
    expect(setColumn(m, 'quantity', '')).toEqual({})
  })
  it('names where a header comes from', () => {
    expect(headerOrigin('seller-sku')).toBe('Amazon header')
    expect(headerOrigin('Custom label')).toBe('eBay header')
    expect(headerOrigin('quantità')).toBe('Italian header')
    expect(headerOrigin('sku')).toBeNull()
  })
  it('reads quantities in Italian and English forms and refuses the rest', () => {
    expect(parseQuantityCell('1.234')).toEqual({ qty: 1234 })
    expect(parseQuantityCell('(5)')).toEqual({ qty: -5 })
    expect(parseQuantityCell('+3')).toEqual({ qty: 3 })
    expect(parseQuantityCell('1,5')).toEqual({ reason: 'not a whole number' })
    expect(parseQuantityCell('abc')).toEqual({ reason: 'not a number' })
    expect(parseQuantityCell('')).toEqual({ reason: 'empty quantity' })
  })
  it('reads a money cell with a comma decimal', () => {
    expect(parseMoneyCell('61,20')).toBe(61.2)
    // A thousand euros in Italian writing was stored as a cost of 1.23.
    expect(parseMoneyCell('1.234,56')).toBe(1234.56)
    expect(parseMoneyCell('€ 1,234.56')).toBe(1234.56)
    expect(parseMoneyCell('1.050')).toBeNaN()
    expect(parseMoneyCell('ask later')).toBeNaN()
    expect(parseMoneyCell('')).toBeUndefined()
  })
  it('builds rows with Follow, Buffer and Unit cost, and drops the bad ones with a reason', () => {
    const map = { sku: 'identifier', qty: 'quantity', f: 'follow', b: 'buffer', c: 'unitCost' }
    const built = buildRowsFromParsed([
      { sku: 'A', qty: '5', f: 'Follow', b: '2', c: '10,50' },
      { sku: '', qty: '3' },
      { sku: 'B', qty: 'x' },
      { sku: '', qty: '' },
    ], map)
    expect(built.rows).toEqual([{ raw: 'A', quantity: 5, follow: 'Follow', buffer: 2, unitCost: 10.5 }])
    expect(built.dropped.map((d) => d.reason)).toEqual(['empty identifier', 'not a number'])
  })
})

describe('saved mappings', () => {
  it('saves by header signature, keeps 20, newest first', () => {
    const store = new MemoryStore()
    for (let i = 0; i < 22; i++) saveMapping([`h${i}`], { [`h${i}`]: 'identifier' }, `file${i}.csv`, store, 1000 + i)
    expect(loadSavedMapping(['h21'], store)).toEqual({ h21: 'identifier' })
    expect(loadSavedMapping(['h0'], store)).toBeNull()
    const names = savedMappingNames(store)
    expect(names).toHaveLength(20)
    expect(names[0].name).toBe('file21.csv')
  })
  it('survives no storage', () => {
    expect(loadSavedMapping(['a'], null)).toBeNull()
    expect(() => saveMapping(['a'], {}, null, null)).not.toThrow()
  })
})

describe('two businesses in one browser tab', () => {
  const memory = () => { const kept = new Map<string, string>(); return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } }
  const localStorage = memory(), sessionStorage = memory()
  const at = (business: string) => vi.stubGlobal('window', { location: { pathname: `/w/${business}/fulfillment/stock/import` }, localStorage, sessionStorage })
  afterEach(() => vi.unstubAllGlobals())

  it('a file that was read in one business never comes back in the next one', () => {
    at('business_a')
    wizardSession.keep('{"step":"MAP"}')
    at('business_b')
    expect(wizardSession.read()).toBeNull()
    wizardSession.drop()
    at('business_a')
    expect(wizardSession.read()).toBe('{"step":"MAP"}')
  })

  it('each business has its own column mappings; one from before is read by both', () => {
    localStorage.setItem('nexus.stockImport.mappings', JSON.stringify({ h: { colMap: { h: 'identifier' }, savedAt: 1, filename: 'old.csv' } }))
    at('business_a')
    expect(savedMappingNames(mappingStore)).toHaveLength(1)
    saveMapping(['x'], { x: 'identifier' }, 'a.csv', mappingStore, 2)
    expect(savedMappingNames(mappingStore)).toHaveLength(2)
    at('business_b')
    expect(savedMappingNames(mappingStore)).toHaveLength(1)
  })
})

describe('resolve', () => {
  const rows = [
    resolved(),
    resolved({ raw: 'x', tier: 'UNRESOLVED', productId: null, resolvedSku: null }),
    resolved({ raw: 'y', tier: 'FUZZY_NAME' }),
    resolved({ raw: 'z', tier: 'UNRESOLVED', productId: null, _skipped: true }),
    resolved({ raw: 'w', tier: 'UNRESOLVED', productId: null, _override: { productId: 'p9', sku: 'S9', name: 'N' } }),
  ]
  it('counts tiers; a picked product counts as exact, a skipped row apart', () => {
    const c = tierCounts(rows)
    expect(c.EXACT).toBe(2)
    expect(c.UNRESOLVED).toBe(1)
    expect(c.FUZZY_NAME).toBe(1)
    expect(c.skipped).toBe(1)
    expect(openUnresolved(rows)).toBe(1)
    expect(rows.filter(needsLook).map((r) => r.raw)).toEqual(['x', 'y'])
  })
  it('sends picks to the preview and drops skipped rows', () => {
    const out = rowsForPreview(rows)
    expect(out.map((r) => r.raw)).toEqual(['GAL-1', 'x', 'y', 'w'])
    expect(out.find((r) => r.raw === 'w')).toMatchObject({ productId: 'p9', resolvedSku: 'S9' })
  })
  it('saves fuzzy and picked matches as aliases unless unticked', () => {
    expect(aliasEntries(rows).map((a) => a.raw)).toEqual(['y', 'w'])
    expect(aliasEntries([{ ...rows[4], _saveAlias: false }])).toEqual([])
  })
})

describe('preview', () => {
  it('sorts rows into change, unchanged, skipped and error', () => {
    expect(rowKind(preview(), 'WAREHOUSE')).toBe('change')
    expect(rowKind(preview({ wouldBeWarehouseQty: 9 }), 'WAREHOUSE')).toBe('unchanged')
    expect(rowKind(preview({ productId: null }), 'WAREHOUSE')).toBe('skipped')
    expect(rowKind(preview({ error: 'x' }), 'WAREHOUSE')).toBe('error')
    expect(rowKind(preview({ _qtyEmpty: true }), 'WAREHOUSE')).toBe('error')
    expect(rowKind(preview(), 'CHANNEL')).toBe('unchanged')
    expect(rowKind(preview({ channelListings: [{ id: 'l', channel: 'AMAZON', marketplace: 'IT', current: 1, wouldBe: 2, clamped: false }] }), 'CHANNEL')).toBe('change')
  })
  it('tags a cleared Qty as "Qty empty"', () => {
    expect(rowTag(preview({ _qtyEmpty: true }), 'BOTH')).toEqual({ words: 'Qty empty', tone: 'danger' })
  })
  it('counts, filters and puts errors first', () => {
    const rows = [preview({ _idx: 0 }), preview({ _idx: 1, error: 'bad', raw: 'ZZ' }), preview({ _idx: 2, productId: null })]
    expect(kindCounts(rows, 'WAREHOUSE')).toEqual({ change: 1, unchanged: 0, skipped: 1, error: 1 })
    expect(errorsFirst(rows, 'WAREHOUSE').map((r) => r._idx)).toEqual([1, 0, 2])
    expect(filterPreview(rows, 'WAREHOUSE', 'zz', null).map((r) => r._idx)).toEqual([1])
    expect(filterPreview(rows, 'WAREHOUSE', '', 'skipped').map((r) => r._idx)).toEqual([2])
    // 🔴 Brand was held back: "the brand is not shown here yet".
    const branded = rows.map((r, i) => ({ ...r, brand: ['Zeta', 'Aireon', null][i] ?? null }))
    expect(filterPreview(branded, 'WAREHOUSE', '', null, ['Zeta', NO_BRAND]).map((r) => r._idx)).toEqual(branded.filter((r) => r.brand !== 'Aireon').map((r) => r._idx))
    expect(previewBrands(branded).map((b) => b.value)).toEqual(['Aireon', 'Zeta', NO_BRAND])
    expect(previewCsv(branded.slice(0, 1), 'WAREHOUSE').split(/\r?\n/)[0]).toContain('product,brand,quantity')
  })
  it('a cleared Qty is empty, never 0', () => {
    expect(qtyFromText('')).toEqual({ empty: true })
    expect(qtyFromText(' -4 ')).toEqual({ qty: -4 })
    expect(qtyFromText('1.5')).toBeNull()
  })
  it('follow words', () => {
    expect(followWords('Follow')).toEqual({ words: 'Yes', known: true })
    expect(followWords('Pinned')).toEqual({ words: 'No · pinned', known: true })
    expect(followWords('maybe')).toEqual({ words: 'maybe', known: false })
    expect(followWords('')).toBeNull()
  })
})

describe('apply', () => {
  const rows = [
    preview({ follow: 'Pinned', buffer: 2, unitCost: 10.5 }),
    preview({ _idx: 1, raw: 'B', _qtyEmpty: true, quantity: 0 }),
    preview({ _idx: 2, raw: 'C', error: 'bad' }),
  ]
  it('sends Follow, Buffer, Unit cost and the preview base', () => {
    expect(applyRows(rows, false)[0]).toMatchObject({ follow: 'Pinned', buffer: 2, unitCost: 10.5, currentWarehouseQty: 9 })
  })
  it('a unit cost that could not be read stops its row: the units never go in without the cost the file names', () => {
    // NaN from the file; `null` once the row went to the server and back as JSON.
    for (const unitCost of [Number.NaN, null as unknown as number]) {
      const row = preview({ unitCost, wouldBeWarehouseQty: 12 })
      expect(rowKind(row, 'WAREHOUSE')).toBe('error')
      const [sent] = applyRows([row], false)
      expect(sent.error).toBe(COST_UNREAD)
      expect(sent).not.toHaveProperty('unitCost')
      expect(applyRows([row], true)).toEqual([])
      expect(errorsCsv([row])).toContain(COST_UNREAD)
    }
  })
  it('sends a cleared Qty as an error row, never as 0', () => {
    const sent = applyRows(rows, false)[1]
    expect(sent.error).toMatch(/^Qty empty/)
  })
  it('Skip the errors leaves them out', () => {
    expect(applyRows(rows, true).map((r) => r.raw)).toEqual(['GAL-1'])
  })
})

describe('done and history', () => {
  const changed = 'CHANGED_SINCE_PREVIEW: on hand is 7 now, the preview saw 9 (a sale or a receipt since). Nothing was written for this product: preview again.'
  it('says "changed since the preview" in words and counts it', () => {
    expect(failureWords(changed)).toBe('Changed since the preview: on hand is 7 now, the preview saw 9 (a sale or a receipt since). Nothing was written: preview again.')
    expect(changedSincePreview([{ sku: 'a', raw: 'a', applied: false, error: changed }, { sku: 'b', raw: 'b', applied: true }])).toBe(1)
    expect(failureWords('')).toBe('Not applied')
  })
  it('retries only the failed rows with numbers, keeping what the file said', () => {
    const out = retryRows(
      [{ sku: 'A', raw: 'A', applied: false, error: 'x', quantity: 4, channel: 'AMAZON' }, { sku: 'B', raw: 'B', applied: true, quantity: 1 }],
      [{ raw: 'A', quantity: 4, follow: 'Follow', buffer: 1 }],
    )
    expect(out).toEqual([{ raw: 'A', quantity: 4, follow: 'Follow', buffer: 1, channel: 'AMAZON' }])
  })
  it('takes the job’s own settings, or none when they are unknown', () => {
    expect(jobSettings(job())).toEqual({ mode: 'SET', target: 'BOTH', locationCode: 'IT-MAIN' })
    expect(jobSettings(job({ mode: 'OTHER' }))).toBeNull()
  })
  it('job words', () => {
    expect(jobRef('clx0000000000abc123')).toBe('#abc123')
    expect(jobState(job())).toEqual({ words: 'Partial', tone: 'warning' })
    expect(jobState(job({ revertedByJobId: 'r1' }), '2026-12-03T10:00:00Z', () => '3 Dec').words).toBe('Reverted 3 Dec')
    expect(canRevert(job())).toBe(true)
    expect(canRevert(job({ revertedByJobId: 'r1' }))).toBe(false)
    expect(canRevert(job({ succeeded: 0 }))).toBe(false)
    expect(progressWords({ processed: 132, total: 176, succeeded: 130, failed: 2 })).toBe('130 applied · 2 failed · 44 to go')
    expect(speedWords({ rowsPerSec: 38, etaSeconds: 1 })).toBe('38 rows/s · about 1 s left')
  })
  it('never offers an Amazon FBA location', () => {
    const locs = importLocations([
      { id: '1', code: 'IT-MAIN', name: 'Main', type: 'WAREHOUSE', isActive: true },
      { id: '2', code: 'FBA-EU', name: 'FBA', type: 'AMAZON_FBA', isActive: true },
      { id: '3', code: 'OLD', name: 'Old', type: 'WAREHOUSE', isActive: false },
    ])
    expect(locs.map((l) => l.code)).toEqual(['IT-MAIN'])
  })
  it('puts own warehouses first, so the default is never a channel mirror', () => {
    const locs = importLocations([
      { id: '1', code: 'SHOP-RICCIONE', name: 'Shop', type: 'SHOPIFY_LOCATION', isActive: true },
      { id: '2', code: 'IT-MAIN', name: 'Main', type: 'WAREHOUSE', isActive: true },
    ])
    expect(locs.map((l) => l.code)).toEqual(['IT-MAIN', 'SHOP-RICCIONE'])
  })
})
