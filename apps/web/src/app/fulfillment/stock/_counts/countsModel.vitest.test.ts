import { describe, expect, it } from 'vitest'
import { countCarriesLive,
  applyPreview, autoMix, bookedByCount, bookedByLine, booksNote, countName, countRow, countTiles, dueRows, familyOf, filterCounts,
  filterLines, findLine, lineRow, movementNote, newCountRefusal, parseCounted, parseCountsParams, refusalWords, serializeCountsParams, sinceCountWords, sizeLabel,
  tabCounts, leftOutWords, unsavedWords, type ApiCountSummary, type ApiLine, type CountMovement, type LiveLevel, countLines, lineCountWords,
} from './countsModel'

const NOW = new Date('2026-12-14T10:42:00').getTime()
const summary = (o: Partial<ApiCountSummary>): ApiCountSummary => ({
  id: 'c1', status: 'IN_PROGRESS', notes: 'auto-scheduled (A=4 B=5 C=3 D=0 U=0)', createdAt: '2026-12-14T08:40:00', startedAt: '2026-12-14T09:12:00',
  completedAt: null, cancelledAt: null, location: { id: 'L1', code: 'IT-MAIN', name: 'Main' }, totalItems: 12,
  itemTotals: { PENDING: 3, COUNTED: 3, RECONCILED: 5, IGNORED: 1 }, ...o,
})
const line = (o: Partial<ApiLine>): ApiLine => ({
  id: 'i1', productId: 'p1', variationId: null, sku: 'GALE-JKT-BLK-L', productName: 'GALE Touring Jacket', expectedQuantity: 9,
  countedQuantity: 8, status: 'COUNTED', countedAt: null, reconciledAt: null, notes: null, lots: [], ...o,
})

describe('counts list (S07)', () => {
  it('names the scheduler’s counts and reads their ABC mix', () => {
    expect(countName('auto-scheduled (A=4 B=5 C=3 D=0 U=0)')).toBe('Auto count (ABC)')
    expect(countName('  Shop shelf check ')).toBe('Shop shelf check')
    expect(countName(null)).toBe('Count')
    expect(autoMix('auto-scheduled (A=4 B=5 C=3 D=0 U=0)')).toBe('A 4 · B 5 · C 3')
    expect(autoMix('Shop shelf check')).toBeNull()
  })

  it('keeps the list state in the address, defaults left out, other keys kept', () => {
    const s = parseCountsParams('tab=open&q=main&location=IT-MAIN,IT-RICCIONE&started=7d&page=2&pageSize=25&product=X')
    expect(s).toEqual({ tab: 'open', q: 'main', location: ['IT-MAIN', 'IT-RICCIONE'], started: '7d', page: 2, pageSize: 25 })
    expect(serializeCountsParams(s, 'product=X')).toBe('product=X&tab=open&q=main&location=IT-MAIN%2CIT-RICCIONE&started=7d&page=2&pageSize=25')
    expect(serializeCountsParams(parseCountsParams('tab=nope&pageSize=7'))).toBe('')
  })

  it('counts the tabs and books net units per count from the ledger only where it was read', () => {
    const moves: CountMovement[] = [
      { id: 'm1', productId: 'p1', change: -1, createdAt: '2026-12-14T09:31:00', referenceType: 'CycleCount', referenceId: 'c1' },
      { id: 'm2', productId: 'p2', change: 2, createdAt: '2026-12-14T09:32:00', referenceType: 'CycleCount', referenceId: 'c1' },
      { id: 'm3', productId: 'p2', change: 5, createdAt: '2026-12-14T09:32:00', referenceType: 'StockTransfer', referenceId: 'c1' },
    ]
    const booked = bookedByCount(moves)
    expect(booked.get('c1')).toBe(1)
    const since = new Date('2026-12-01').getTime()
    const rows = [
      countRow(summary({}), NOW, booked, since),
      countRow(summary({ id: 'c2', status: 'DRAFT', notes: 'Shop shelf check', startedAt: null, itemTotals: { PENDING: 31 }, totalItems: 31 }), NOW, booked, since),
      countRow(summary({ id: 'c3', status: 'COMPLETED', createdAt: '2026-11-01T08:00:00', completedAt: '2026-11-02T17:40:00' }), NOW, booked, since),
      countRow(summary({ id: 'c4', status: 'CANCELLED', createdAt: '2026-11-20T08:00:00', cancelledAt: '2026-12-02T10:00:00', cancelledReason: 'started on the wrong shelf', itemTotals: { PENDING: 8 }, totalItems: 8 }), NOW, booked, since),
    ]
    expect(rows.map((r) => r.booked)).toEqual([1, 0, null, 0])
    expect(rows[0].lastStep).toBe('Started 09:12')
    expect(rows[1].lastStep).toBe('Made 08:40 · snapshot 08:40')
    expect(rows[3].lastStep).toBe('Cancelled 2 Dec 10:00: "started on the wrong shelf"')
    expect(tabCounts(rows)).toEqual({ all: 4, open: 2, completed: 1, cancelled: 1 })
    expect(filterCounts(rows, parseCountsParams('q=shelf'), NOW).map((r) => r.id)).toEqual(['c2'])
    expect(filterCounts(rows, parseCountsParams('started=7d'), NOW).map((r) => r.id)).toEqual(['c1', 'c2'])
    const tiles = countTiles(rows, NOW, -4)
    expect([tiles.inProgress.n, tiles.drafts.n, tiles.completed30.n, tiles.completed30.net]).toEqual([1, 1, 0, -4])
  })

  it('says how overdue each due product is against its ABC cadence', () => {
    const due = dueRows({ locationCode: 'IT-MAIN', cadenceDays: { A: 7, B: 30, C: 90, D: 180 }, count: 2, due: [
      { productId: 'p1', variationId: null, sku: 'A1', quantity: 1, abcClass: 'A', lastCountedAt: '2026-11-22T10:00:00' },
      { productId: 'p2', variationId: null, sku: 'N1', quantity: 3, abcClass: null, lastCountedAt: null },
    ] }, NOW)
    expect(due.map((d) => [d.everyDays, d.overdueDays])).toEqual([[7, 15], [90, null]])
  })
})

describe('count session (S07a, S07P)', () => {
  const live = new Map<string, LiveLevel>([['p1', { quantity: 9 }], ['p2', { quantity: 1 }]])

  it('books counted − on hand NOW, never counted − the snapshot (ST-1 §6.3)', () => {
    const a = lineRow(line({}), 'IN_PROGRESS', live, null)
    expect([a.atStart, a.now, a.counted, a.books, a.canApply]).toEqual([9, 9, 8, -1, true])
    const b = lineRow(line({ id: 'i2', productId: 'p2', sku: 'GALE-JKT-BLK-M', expectedQuantity: 2, countedQuantity: 1 }), 'IN_PROGRESS', live, null)
    expect([b.drift, b.books]).toEqual([-1, 0])
    expect(booksNote(b, '2026-12-14T08:40:00')).toBe('start said −1; 1 fewer since 08:40')
    const unread = lineRow(line({}), 'IN_PROGRESS', null, null)
    expect([unread.now, unread.books]).toEqual([null, null])
    expect(applyPreview([a, b, unread])).toMatchObject({ net: -1, differ: 1, match: 1, notReady: 1 })
  })

  it('never offers to book an older number than the one typed last: failed, waiting or on its way, the line is left out and it says so', () => {
    const none = { draft: null, saving: false, failed: null }
    expect(unsavedWords(none)).toBeNull()
    expect(unsavedWords({ ...none, failed: 'no answer', draft: '8' })).toMatch(/not saved\. Save it again/)
    expect(unsavedWords({ ...none, saving: true })).toMatch(/not saved yet/)
    expect(unsavedWords({ ...none, draft: '8' })).toMatch(/not saved yet/) // no signal: it waits on the page
    const row = lineRow(line({ countedQuantity: 10, onHandNow: 9 }), 'IN_PROGRESS', null, null)
    expect(applyPreview([{ ...row, unsaved: null }])).toMatchObject({ net: 1, unsaved: 0 })
    expect(applyPreview([{ ...row, unsaved: 'Its new number is not saved yet.' }])).toMatchObject({ lines: [], net: 0, notReady: 0, unsaved: 1 })
    expect([leftOutWords(0), leftOutWords(1), leftOutWords(3)]).toEqual(['', '1 line is left out: its new number is not saved.', '3 lines are left out: their new numbers are not saved.'])
  })

  it('keeps what came or left since the line was counted: counted 10, 3 leave, the shelf becomes 7 and nothing is booked', () => {
    const sold = lineRow(line({ countedQuantity: 10, onHandNow: 7, movedSinceCounted: -3 }), 'IN_PROGRESS', null, null)
    expect([sold.now, sold.after, sold.books, booksNote(sold, '2026-12-14T08:40:00')]).toEqual([7, 7, 0, '3 left since you counted'])
    const came = lineRow(line({ id: 'i2', countedQuantity: 8, onHandNow: 14, movedSinceCounted: 5 }), 'IN_PROGRESS', null, null)
    expect([came.after, came.books, sinceCountWords(came.movedSince)]).toEqual([13, -1, '5 came since you counted'])
    const preview = applyPreview([sold, came])
    expect(preview).toMatchObject({ net: -1, differ: 1, match: 1 })
    expect(movementNote(preview.lines[1], 9)).toBe('counted=8 moved since=+5 on hand=14 (snapshot=9)')
    // More left than was counted: the server stops at 0, so does the page. An applied line says nothing about later.
    expect(lineRow(line({ countedQuantity: 2, onHandNow: 5, movedSinceCounted: -5 }), 'IN_PROGRESS', null, null)).toMatchObject({ after: 0, books: -5 })
    expect(lineRow(line({ status: 'RECONCILED', countedQuantity: 8, onHandNow: 5, movedSinceCounted: -3 }), 'IN_PROGRESS', null, null).movedSince).toBe(0)
    expect(sinceCountWords(0)).toBeNull()
  })

  it('takes counts only while the count runs, and applies only counted lines', () => {
    expect(lineRow(line({ status: 'PENDING', countedQuantity: null }), 'IN_PROGRESS', live, null)).toMatchObject({ editable: true, canApply: false, canIgnore: true })
    expect(lineRow(line({ status: 'RECONCILED' }), 'IN_PROGRESS', live, null)).toMatchObject({ editable: false, canApply: false, canIgnore: false })
    expect(lineRow(line({}), 'DRAFT', live, null)).toMatchObject({ editable: false, canApply: false })
    const booked = bookedByLine([{ id: 'm1', productId: 'p1', change: -1, createdAt: '2026-12-14T09:31:00', referenceType: 'CycleCount', referenceId: 'c1' }], 'c1')
    expect(lineRow(line({ status: 'RECONCILED' }), 'IN_PROGRESS', live, booked).booked).toEqual({ change: -1, at: '2026-12-14T09:31:00', movementId: 'm1' })
  })

  it('SK-4a: the count read\'s own on hand now and booking win over the side reads; names ride on the due read', () => {
    const own = lineRow(line({ onHandNow: 6, thumbnailUrl: 'x.jpg', productName: 'Gale' }), 'IN_PROGRESS', live, null)
    expect([own.now, own.drift, own.books, own.title, own.thumbnailUrl]).toEqual([6, -3, 2, 'Gale', 'x.jpg'])
    expect(lineRow(line({ onHandNow: 6 }), 'IN_PROGRESS', null, null).now).toBe(6)
    const at = { change: -2, at: '2026-12-14T09:31:00', movementId: 'm9' }
    expect(lineRow(line({ status: 'RECONCILED', onHandNow: 6, booked: at }), 'IN_PROGRESS', null, null).booked).toEqual(at)
    expect(lineRow(line({ status: 'RECONCILED', onHandNow: 6, booked: null }), 'IN_PROGRESS', null, null).booked).toBeNull()
    expect(countCarriesLive({ bookedNet: 0 })).toBe(true)
    expect(countCarriesLive({})).toBe(false)
    const due = dueRows({ locationCode: 'IT-MAIN', cadenceDays: { A: 7, B: 30, C: 90, D: 180 }, count: 1, due: [
      { productId: 'p1', variationId: null, sku: 'A1', quantity: 1, abcClass: 'A', lastCountedAt: null, name: 'Gale', thumbnailUrl: 'g.jpg' },
    ] }, NOW)
    expect(due[0]).toMatchObject({ name: 'Gale', thumbnailUrl: 'g.jpg' })
  })

  it('filters lines, jumps on an exact SKU only, and reads a typed count', () => {
    const rows = [lineRow(line({}), 'IN_PROGRESS', live, null), lineRow(line({ id: 'i2', productId: 'p2', sku: 'GALE-JKT-BLK-M', expectedQuantity: 1, countedQuantity: 1 }), 'IN_PROGRESS', live, null)]
    expect(filterLines(rows, null, true).map((r) => r.id)).toEqual(['i1'])
    expect(findLine(rows, ' gale-jkt-blk-m ')?.id).toBe('i2')
    expect(findLine(rows, 'GALE-JKT')).toBeNull()
    expect([parseCounted('8'), parseCounted(' 0 '), parseCounted('-1'), parseCounted('2.5'), parseCounted('')]).toEqual([8, 0, null, null, null])
  })

  it('groups a size family by the SKU without its last part', () => {
    const rows = [{ sku: 'GALE-JKT-BLK-S' }, { sku: 'GALE-JKT-BLK-L' }, { sku: 'XAVIA-HLM-WHT-M' }]
    expect(familyOf(rows, 'GALE-JKT-BLK-L').map((r) => r.sku)).toEqual(['GALE-JKT-BLK-S', 'GALE-JKT-BLK-L'])
    expect(familyOf(rows, 'XAVIA-HLM-WHT-M').map((r) => r.sku)).toEqual(['XAVIA-HLM-WHT-M'])
    expect(sizeLabel('GALE-JKT-BLK-XXL')).toBe('XXL')
  })

  it('says a refusal in the server’s words and what was not done', () => {
    expect(refusalWords('Apply', { ok: false, status: 409, code: 'CYCLE_COUNT_CONFLICT', error: 'Can only reconcile COUNTED items (got RECONCILED)' }))
      .toBe('Can only reconcile COUNTED items (got RECONCILED). Nothing was saved.')
    expect(refusalWords('Apply', { ok: false, status: 0, code: null, error: null })).toMatch(/may or may not have happened/)
    expect(newCountRefusal('IT-RICCIONE', { ok: false, status: 409, code: null, error: 'No stock levels at location IT-RICCIONE; nothing to count.' }))
      .toBe('IT-RICCIONE has no stock levels to count: receive or move stock there first. Nothing was saved.')
  })
})

describe('a count opens its lines in the list', () => {
  const summary = { id: 'c1', status: 'COMPLETED', notes: 'Shelf A', createdAt: '2026-12-14T08:00:00', startedAt: null, completedAt: '2026-12-14T09:00:00', cancelledAt: null, location: { id: 'l1', code: 'IT-MAIN', name: 'Main' } }
  const item = (i: number, over: Partial<ApiLine> = {}): ApiLine => ({
    id: `i${i}`, productId: `p${i}`, variationId: null, sku: `SKU-${i}`, productName: `Product ${i}`, expectedQuantity: 5, countedQuantity: 4, status: 'RECONCILED', countedAt: null, reconciledAt: null, notes: null, onHandNow: 4, ...over,
  })
  const open = (items: ApiLine[]) => countLines(countRow({ ...summary, totalItems: items.length, itemTotals: {} }, Date.parse('2026-12-14T10:00:00'), null, null), { ...summary, items })

  it('a line keeps its own state and what it booked; each has a row id of its own', () => {
    const rows = open([item(1, { booked: { change: -1, at: '2026-12-14T09:00:00', movementId: 'm1' } }), item(2, { status: 'PENDING', countedQuantity: null }), item(3, { status: 'IGNORED', notes: 'Damaged box' })])
    expect(rows.map((r) => [r.id, r.name, r.statusWords, r.booked, r.lastStep])).toEqual([
      ['c1~i1', 'Product 1', 'Applied', -1, ''], ['c1~i2', 'Product 2', 'Open', 0, ''], ['c1~i3', 'Product 3', 'Ignored', 0, 'Damaged box'],
    ])
    expect(rows.map((r) => r.line && lineCountWords(r.line))).toEqual(['At start 5 · counted 4', 'At start 5 · not counted', 'At start 5 · counted 4'])
  })

  it('shows 50 lines, then one row that names the rest', () => {
    expect(open(Array.from({ length: 50 }, (_, i) => item(i)))).toHaveLength(50)
    const rows = open(Array.from({ length: 53 }, (_, i) => item(i)))
    expect(rows).toHaveLength(51)
    expect(rows[50]).toMatchObject({ id: 'c1~more', name: '3 more lines', more: 3 })
  })
})
