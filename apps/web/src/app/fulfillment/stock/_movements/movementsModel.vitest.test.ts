import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MOVEMENTS_PARAMS, REASON_GROUPS, apiReasons, asOfMatches, asOfRows, clearedMovements, cursorStep, daysBefore,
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

  it('says a system job is the System and shortens long references', () => {
    expect(movementRow({ ...base, actor: 'reservation-sweep', notes: null }).by).toBe('System')
    expect(referenceWords({ orderId: '402-8812345-1102231', referenceId: 'x' })).toBe('402-8812345-11…')
    expect(referenceWords({ referenceType: 'TRANSFER', referenceId: 'TR-0042' })).toBe('transfer TR-0042')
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
    expect(asOfMatches(rows[1], 'bet')).toBe(true)
    expect(asOfMatches(rows[1], 'zzz')).toBe(false)
  })

  it('words for a range and a day count back', () => {
    expect(rangeWords('2026-12-01', '2026-12-14')).toBe('1–14 Dec')
    expect(rangeWords('2026-11-20', '2026-12-14')).toBe('20 Nov – 14 Dec')
    expect(rangeWords('', '')).toBe('')
    expect(daysBefore('2026-12-14', 90)).toBe('2026-09-15')
  })
})
