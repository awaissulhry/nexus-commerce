import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MOVEMENTS_PARAMS, REASON_GROUPS, apiReasons, asOfFile, asOfMatches, asOfRows, byOptions, byParam, clearedMovements, cursorStep, daysBefore, daysQuery, documentLines, inOutDays, linesQuery, otherLinesWords,
  exportQuery, movementFiltersOn, movementRow, movementsQuery, parseMovementsParams, rangeWords, referenceWords,
  serializeMovementsParams, subReason, type ApiMovement,
} from './movementsModel'

const LEDGER_REASONS = [
  'ORDER_PLACED', 'ORDER_CANCELLED', 'ORDER_REFUNDED', 'RETURN_RECEIVED', 'RETURN_RESTOCKED', 'INBOUND_RECEIVED', 'SUPPLIER_DELIVERY',
  'MANUFACTURING_OUTPUT', 'FBA_TRANSFER_OUT', 'FBA_TRANSFER_IN', 'MANUAL_ADJUSTMENT', 'INVENTORY_COUNT', 'WRITE_OFF',
  'RESERVATION_RELEASED', 'SYNC_RECONCILIATION', 'RESERVATION_CREATED', 'RESERVATION_CONSUMED', 'TRANSFER_OUT', 'TRANSFER_IN',
  'PARENT_PRODUCT_CLEANUP', 'STOCKLEVEL_BACKFILL', 'CHANNEL_STOCK_RECONCILIATION', 'TRANSIT_LOST',
]

describe('movements address', () => {
  it('reads every key and writes back only what differs from the defaults', () => {
    const s = parseMovementsParams('q=gale&sku=GALE-JKT-BLK-L&reason=writeoff,count&location=IT-MAIN&from=2026-12-01&to=2026-12-14&page=2&pageSize=100&product=X')
    expect(s).toMatchObject({ q: 'gale', sku: 'GALE-JKT-BLK-L', reason: ['count', 'writeoff'], location: 'IT-MAIN', from: '2026-12-01', to: '2026-12-14', page: 2, pageSize: 100 })
    expect(serializeMovementsParams(DEFAULT_MOVEMENTS_PARAMS)).toBe('')
    // The window's key stays.
    expect(serializeMovementsParams(s, 'product=X&page=9')).toBe('product=X&q=gale&sku=GALE-JKT-BLK-L&reason=count%2Cwriteoff&location=IT-MAIN&from=2026-12-01&to=2026-12-14&page=2&pageSize=100')
  })

  it('reads the Overview "FBA changes" door (?reason=fba) and a ledger name as its group; drops nonsense', () => {
    expect(parseMovementsParams('reason=fba').reason).toEqual(['fba'])
    expect(parseMovementsParams('reason=WRITE_OFF,nope').reason).toEqual(['writeoff'])
    expect(parseMovementsParams('from=2026-02-30&asOf=junk&pageSize=7').from).toBe('')
    expect(parseMovementsParams('asOf=junk').asOf).toBe('')
    expect(parseMovementsParams('pageSize=7').pageSize).toBe(50)
  })

  it('as of a date: ?asOf= with ?fba=1 and ?gaps=1', () => {
    const s = parseMovementsParams('asOf=2026-11-30&fba=1&gaps=1')
    expect([s.asOf, s.fba, s.gaps]).toEqual(['2026-11-30', true, true])
    expect(serializeMovementsParams(s)).toBe('asOf=2026-11-30&fba=1&gaps=1')
  })

  it('counts and clears the filters (the view and paging stay)', () => {
    const s = parseMovementsParams('q=a&sku=b&reason=count&location=X&from=2026-12-01&pageSize=25&page=3')
    expect(movementFiltersOn(s)).toBe(5)
    expect(clearedMovements(s)).toMatchObject({ q: '', sku: '', reason: [], location: '', from: '', to: '', page: 1, pageSize: 25 })
  })
})

describe('reason groups', () => {
  it('put every ledger reason in exactly one group', () => {
    const all = REASON_GROUPS.flatMap((g) => g.reasons)
    expect([...all].sort()).toEqual([...LEDGER_REASONS].sort())
  })
  it('send the ledger names of the picked groups', () => {
    expect(apiReasons(['writeoff', 'fba'])).toEqual(['WRITE_OFF', 'SYNC_RECONCILIATION'])
  })
})

describe('reads', () => {
  it('a product filter wins over the search; the location goes as its id', () => {
    const s = parseMovementsParams('q=jacket&sku=GALE-JKT&reason=count&from=2026-12-01')
    expect(movementsQuery(s, 'loc1', 50, 'c1')).toBe('q=GALE-JKT&reason=INVENTORY_COUNT&locationId=loc1&from=2026-12-01&limit=50&cursor=c1')
    expect(exportQuery(s, null)).toBe('q=GALE-JKT&reason=INVENTORY_COUNT&from=2026-12-01')
  })

  it('by person: one choice per name the By column writes, sent as the names are stored; an unknown one finds nothing', () => {
    const answer = { people: [{ actor: 'cmabcdefghijklmnopqrstuvw', actorName: 'Anna Test' }, { actor: 'anna@example.test', actorName: 'Anna Test' }, { actor: 'system:orders', actorName: null }, { actor: 'cycle-count-cron', actorName: null }, { actor: null, actorName: null }], amazon: true }
    const options = byOptions(answer, ['Bruno'])
    expect(options.map((o) => o.label)).toEqual(['Anna Test', 'Bruno', 'Amazon', 'System'])
    expect(byParam(options, ['Anna Test'])).toBe('cmabcdefghijklmnopqrstuvw,anna@example.test')
    expect(byParam(options, ['System', 'Amazon'])).toBe('amazon,system:orders,cycle-count-cron,-')
    expect(byParam(options, ['Bruno'])).toBe('__none__')
    expect(byParam(options, [])).toBeNull()
    const s = parseMovementsParams('by=Anna Test,System&from=2026-12-01&to=2026-12-01&reason=count')
    expect([s.by, movementFiltersOn(s), clearedMovements(s).by]).toEqual([['Anna Test', 'System'], 3, []])
    expect(parseMovementsParams(serializeMovementsParams(s))).toEqual(s)
    expect(exportQuery(s, null, 'a,b')).toBe('reason=INVENTORY_COUNT&actor=a%2Cb&from=2026-12-01&to=2026-12-01')
    // The chart keeps the filters and leaves the picked day out.
    expect(daysQuery(s, 'loc1', 'a')).toBe('reason=INVENTORY_COUNT&locationId=loc1&actor=a')
  })

  it('in and out per day: the words of a day, the parts and the sums', () => {
    const v = inOutDays([{ day: '2026-12-08', in: 1200, out: 3 }, { day: '2026-12-09', in: 0, out: 0 }])
    expect(v.bars[0]).toEqual({ id: '2026-12-08', value: 1203, parts: { in: 1200, out: 3 }, label: '8 Dec: 1,200 in, 3 out' })
    expect([v.in, v.out]).toEqual([1200, 3])
  })

  it('finds the cursor of a page, or the nearest one to walk from', () => {
    const known = new Map<number, string | null>([[0, null], [50, 'c50'], [100, 'c100']])
    expect(cursorStep(known, 50)).toEqual({ ready: true, cursor: 'c50' })
    expect(cursorStep(known, 1250)).toEqual({ ready: false, from: 100, cursor: 'c100', step: 500 })
    expect(cursorStep(known, 150)).toEqual({ ready: false, from: 100, cursor: 'c100', step: 50 })
  })
})

describe('rows', () => {
  const base: ApiMovement = {
    id: 'm1', productId: 'p1', change: -1, balanceAfter: 17, reason: 'MANUAL_ADJUSTMENT', actor: 'marco@x.it', notes: '[INTERNAL_USE] Shop display',
    createdAt: '2026-12-14T09:40:00Z', location: { id: 'l1', code: 'IT-MAIN', type: 'WAREHOUSE' }, bin: { id: 'b', code: 'D-07-3' },
    product: { id: 'p1', sku: 'AIREON-VEST-YEL-L', name: 'AIREON Hi-Vis Vest · Yellow · L' }, lot: null,
  }

  it('names the Italian fiscal sub-reason and keeps the note without its prefix', () => {
    const r = movementRow(base, 'UTC')
    expect(r).toMatchObject({ when: '14 Dec 09:40', where: 'IT-MAIN · D-07-3', changeWords: '−1', after: 17, reason: 'Adjustment', sub: 'Internal use · Italian fiscal', fiscal: true, note: 'Shop display', by: 'marco@x.it', fba: false })
    expect(subReason('[DESTRUCTION] Faulty batch')).toEqual({ sub: 'Destruction · Italian fiscal', fiscal: true, note: 'Faulty batch' })
    expect(subReason('[DAMAGE]')).toEqual({ sub: 'Damage', fiscal: false, note: null })
    expect(subReason('plain words')).toEqual({ sub: null, fiscal: false, note: 'plain words' })
  })

  it('shows an Amazon FBA read apart: "FBA read", by Amazon', () => {
    const r = movementRow({ ...base, reason: 'SYNC_RECONCILIATION', actor: 'fba-sync', notes: null, location: { id: 'f', code: 'Amazon FBA · DE', type: 'AMAZON_FBA' }, bin: null })
    expect([r.fba, r.reason, r.by, r.where]).toEqual([true, 'FBA read', 'Amazon', 'Amazon FBA · DE'])
  })

  it('says a system job is the System and names the reference in full', () => {
    expect(movementRow({ ...base, actor: 'reservation-sweep', notes: null }).by).toBe('System')
    expect(referenceWords({ orderId: '402-8812345-1102231', referenceId: 'x' })).toBe('402-8812345-1102231')
    expect(referenceWords({ referenceType: 'TRANSFER', referenceId: 'TR-0042' })).toBe('TR-0042')
    expect(referenceWords({})).toBe('—')
  })
})

describe('as of a date', () => {
  it('joins then and now; a product gone since reads 0 now; worked back stays marked', () => {
    const rows = asOfRows(
      [{ productId: 'a', sku: 'A', name: 'Alpha', onHand: 11, exact: true }, { productId: 'b', sku: 'B', name: 'Beta', onHand: 8, exact: false }],
      [{ productId: 'a', sku: 'A', name: 'Alpha', onHand: 13, exact: true }],
    )
    expect(rows.map((r) => [r.sku, r.then, r.now, r.since, r.exact])).toEqual([['A', 11, 13, 2, true], ['B', 8, 0, -8, false]])
    expect(asOfRows([{ productId: 'a', sku: 'A', name: 'Alpha', onHand: 1, exact: true }], null)[0].now).toBeNull()
    // The file: one line per product, the day in the head; Amazon only when the person asked for it.
    const line = (amazon: boolean) => asOfFile('2026-12-31', amazon).map((c) => [c.header, c.value(asOfRows([{ productId: 'a', sku: 'A', name: 'Alpha', onHand: 1, exact: false }], null)[0])])
    expect(line(false)).toEqual([['SKU', 'A'], ['Product', 'Alpha'], ['On hand (own) at the end of 2026-12-31', 1], ['On hand (own) now', ''], ['Since', ''], ['The movements add up', 'no']])
    expect(line(true).map(([head]) => head)).toContain('At Amazon at the end of 2026-12-31')
    expect(asOfMatches(rows[1], 'bet')).toBe(true)
    expect(asOfMatches(rows[1], 'zzz')).toBe(false)
  })

  it('one line per own warehouse, on that day or now; the lines add up to the product', () => {
    const at = (locationId: string, code: string, onHand: number) => ({ locationId, code, name: code, onHand })
    const [r] = asOfRows(
      [{ productId: 'a', sku: 'A', name: 'Alpha', onHand: 11, exact: true, locations: [at('m', 'IT-MAIN', 8), at('r', 'IT-RICCIONE', 3)] }],
      [{ productId: 'a', sku: 'A', name: 'Alpha', onHand: 13, exact: true, locations: [at('m', 'IT-MAIN', 10), at('s', 'IT-SHOP', 3)] }],
    )
    expect(r.places.map((p) => [p.sku, p.then, p.now, p.since])).toEqual([['IT-MAIN', 8, 10, 2], ['IT-RICCIONE', 3, 0, -3], ['IT-SHOP', 0, 3, 3]])
    expect(r.places.reduce((t, p) => t + p.then, 0)).toBe(r.then)
    expect(r.places.reduce((t, p) => t + (p.now ?? 0), 0)).toBe(r.now)
  })

  it('words for a range and a day count back', () => {
    expect(rangeWords('2026-12-01', '2026-12-14')).toBe('1–14 Dec')
    expect(rangeWords('2026-11-20', '2026-12-14')).toBe('20 Nov – 14 Dec')
    expect(rangeWords('2026-12-08', '2026-12-08'), 'a day picked in the chart').toBe('8 Dec')
    expect(rangeWords('', '')).toBe('')
    expect(daysBefore('2026-12-14', 90)).toBe('2026-09-15')
  })
})

describe('a document and its other lines', () => {
  const m = (id: string, over: Partial<ApiMovement> = {}): ApiMovement => ({
    id, productId: `p-${id}`, change: -1, balanceAfter: 4, reason: 'TRANSFER_OUT', referenceType: 'StockTransfer', referenceId: 't1', referenceLabel: 'TR-0042',
    createdAt: '2026-12-14T10:00:00Z', product: { id: `p-${id}`, sku: `SKU-${id}`, name: id }, document: { key: 'StockTransfer:t1', others: 2 }, ...over,
  })
  it('the address, the list and the export narrow to one document; clearing drops it', () => {
    const s = parseMovementsParams('document=StockTransfer:t1')
    expect(s.document).toBe('StockTransfer:t1')
    expect(serializeMovementsParams(s)).toBe('document=StockTransfer%3At1')
    expect(movementsQuery(s, null, 50, null)).toBe('document=StockTransfer%3At1&limit=50')
    expect(exportQuery(s, null)).toBe('document=StockTransfer%3At1')
    expect(movementFiltersOn(s)).toBe(1)
    expect(clearedMovements(s).document).toBe('')
  })
  it('a row knows its document; a movement alone, or an older API, has none', () => {
    expect(movementRow(m('a'))).toMatchObject({ document: 'StockTransfer:t1', others: 2, movementId: 'a' })
    expect(movementRow(m('b', { document: null }))).toMatchObject({ document: null, others: 0 })
    expect(movementRow(m('c', { document: undefined }))).toMatchObject({ document: null, others: 0 })
  })
  it('the lines leave out the row itself and never share its row id', () => {
    const parent = movementRow(m('a'))
    const lines = documentLines(parent, [m('a'), m('b'), m('c')], (p, id) => `${p}~${id}`)
    expect(lines.map((l) => [l.id, l.movementId, l.sku])).toEqual([['a~b', 'b', 'SKU-b'], ['a~c', 'c', 'SKU-c']])
    expect(linesQuery('StockTransfer:t1')).toBe('document=StockTransfer%3At1&limit=500')
    expect([otherLinesWords(1), otherLinesWords(1200)]).toEqual(['1 other line', '1,200 other lines'])
  })
})
