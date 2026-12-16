/**
 * FBA v3 FB-4 — supply.status_changed: what publishes (a level or next-page change; an at-risk first sighting) and what
 * does not (no change, numbers only, a first sighting that is OK or Over), the kill switch, the per-business debounce
 * that reads ONE batch, and a failing recheck that never reaches its caller. FB-4b (O10a): the last state lives in
 * SupplyStatusLast — a recovery after the outbox pruned the risk event still says "back to OK", a first-seen OK is
 * remembered silently, an outbox event from before the table stands in once. Fakes for the status read, the outbox and
 * the table; the SQL and the stock-movement hook run on real PostgreSQL in supply-status-event-postgres.vitest.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupplyLevel, SupplyPage, SupplyStatus } from '@nexus/shared/supply-status'
import { withWorkspace, workspaceIdForQuery } from '../../lib/workspace-context.js'

vi.mock('../../db.js', () => ({ default: {} }))

const svc = await import('./supply-change.service.js')
type Payload = import('./supply-change.service.js').SupplyChangePayload
type Row = import('./supply-change.service.js').SupplyStatusLastWrite

const status = (productId: string, level: SupplyLevel, page: SupplyPage | null, words = 'Reorder 40', cover = 5): SupplyStatus => ({
  productId, sku: `SKU-${productId}`, name: null, level, rule: 'r',
  where: { which: 'OWN', own: null as never, fba: null },
  coverDays: { own: cover, fba: null },
  next: { words, page, href: null, waits: false, late: false },
  pipeline: null as never, ads: null,
} as SupplyStatus)

const biz = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] as string[] })
const inBiz = <T>(ws: string, work: () => T) => withWorkspace(biz(ws), work)

let outbox: Payload[]
/** The fake SupplyStatusLast. */
let table: Map<string, Row>
let saves: Row[][]
let current: Map<string, SupplyStatus>
/** Ended spells without an Amazon number, and when each fake row was written. */
let unread: Map<string, Date>
let written: Map<string, Date>
let reads: Array<{ ws: string; ids: readonly string[] | null }>

beforeEach(() => {
  outbox = []
  table = new Map()
  saves = []
  current = new Map()
  reads = []
  unread = new Map()
  written = new Map()
  delete process.env.NEXUS_DISABLE_SUPPLY_STATUS
  svc.setSupplyChangeDeps({
    readStatuses: async (ids) => {
      reads.push({ ws: workspaceIdForQuery(), ids })
      return (ids ?? [...current.keys()]).map((id) => current.get(id)).filter((s): s is SupplyStatus => !!s)
    },
    transaction: (work) => work({} as never),
    lock: async () => {},
    // Like the real read: the row first, else the newest outbox event (source outbox).
    readLast: async (_db, ids) => {
      const last = new Map<string, import('./supply-change.service.js').LastSupplyStatus>()
      outbox.forEach((p, i) => {
        if (ids.includes(p.productId)) last.set(p.productId, { level: p.to.level, nextPage: p.to.nextPage, source: 'outbox', eventId: `ev-${i}`, publishedAt: new Date(p.at) })
      })
      for (const id of ids) {
        const row = table.get(id)
        if (row) last.set(id, { level: row.level, nextPage: row.nextPage, source: 'row', eventId: row.eventId, publishedAt: row.publishedAt, updatedAt: written.get(id) ?? new Date(0) })
      }
      return last
    },
    readUnreadUntil: async () => unread,
    publish: async (_db, payload) => { outbox.push(payload); return `ev-${outbox.length - 1}` },
    saveLast: async (_db, rows) => { saves.push([...rows]); for (const r of rows) { table.set(r.productId, r); written.set(r.productId, new Date()) } },
  })
})
afterEach(async () => {
  vi.useRealTimers()
  await svc.flushSupplyRechecks()
  svc.setSupplyChangeDeps(null)
  delete process.env.NEXUS_DISABLE_SUPPLY_STATUS
})

describe('an Amazon number that was not read', () => {
  const blind = (s: SupplyStatus): SupplyStatus => ({ ...s, where: { ...s.where, fbaNotRead: 'Amazon number not read: two seller SKUs' } })
  const row = (id: string, level: SupplyLevel) => { table.set(id, { productId: id, level, nextPage: level === 'OK' ? null : 'outbound', eventId: 'ev-old', publishedAt: new Date(1) }); written.set(id, new Date(1)) }
  const check = (...list: SupplyStatus[]) => { current = new Map(list.map((s) => [s.productId, s])); return inBiz('ws', () => svc.recheckSupplyNow(null, 'recompute')) }

  it('neither starts nor closes anything: no event and no row, whatever the last level was', async () => {
    row('out', 'OUT'); row('fine', 'OK')
    expect(await check(blind(status('out', 'OK', null)), blind(status('fine', 'OK', null)), blind(status('new', 'OK', null)))).toBe(0)
    expect(outbox).toEqual([])
    expect([table.get('out')!.level, table.get('fine')!.level, table.has('new')]).toEqual(['OUT', 'OK', false])
  })

  it('our own stock still alerts when it gets worse, and only then', async () => {
    row('drop', 'OK'); row('better', 'OUT')
    expect(await check(blind(status('drop', 'CRITICAL', 'replenishment')), blind(status('better', 'LOW', 'replenishment')))).toBe(1)
    expect(outbox).toEqual([expect.objectContaining({ productId: 'drop', from: expect.objectContaining({ level: 'OK' }), to: expect.objectContaining({ level: 'CRITICAL' }) })])
  })

  it('readable again: 18 SKUs at Out at once are first levels (from = null: no alert), the next change is a real one', async () => {
    const ids = Array.from({ length: 18 }, (_, i) => `s${i}`)
    for (const id of ids) { row(id, 'OK'); unread.set(id, new Date(1000)) }
    expect(await check(...ids.map((id) => status(id, 'OUT', 'outbound')))).toBe(18)
    expect(outbox.filter((p) => p.from !== null)).toEqual([])
    outbox = []
    expect(await check(status('s0', 'LOW', 'outbound'))).toBe(1)
    expect(outbox[0]).toMatchObject({ from: { level: 'OUT' }, to: { level: 'LOW' } })
  })

  it('readable again at the same level: the row is written once more (its event kept), so the next drop is a real change', async () => {
    row('same', 'OK'); unread.set('same', new Date(1000))
    expect(await check(status('same', 'OK', null))).toBe(0)
    expect(table.get('same')).toMatchObject({ level: 'OK', eventId: 'ev-old', publishedAt: new Date(1) })
    expect(await check(status('same', 'OUT', 'outbound'))).toBe(1)
    expect(outbox[0]).toMatchObject({ from: { level: 'OK' }, to: { level: 'OUT' } })
  })
})

const seed = (s: SupplyStatus) => outbox.push({ productId: s.productId, sku: s.sku, from: null, to: { level: s.level, nextPage: s.next.page, nextWords: s.next.words }, cause: 'movement', at: new Date().toISOString() })

describe('supply.status_changed — what publishes', () => {
  it('publishes once on a level change, from the last event to the new status', async () => {
    seed(status('a', 'OK', null, 'Nothing to do'))
    current.set('a', status('a', 'LOW', 'replenishment', 'Reorder 40 from Acme'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'movement'))).toBe(1)
    expect(outbox.at(-1)).toMatchObject({
      productId: 'a', sku: 'SKU-a', cause: 'movement',
      from: { level: 'OK', nextPage: null }, to: { level: 'LOW', nextPage: 'replenishment', nextWords: 'Reorder 40 from Acme' },
    })
  })

  it('publishes when only the next page changes (same level)', async () => {
    seed(status('a', 'LOW', 'replenishment'))
    current.set('a', status('a', 'LOW', 'inbound', 'Inbound PO-1 lands Friday'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'receive'))).toBe(1)
    expect(outbox.at(-1)!.from).toEqual({ level: 'LOW', nextPage: 'replenishment' })
  })

  it('publishes nothing when level and next page are the same', async () => {
    seed(status('a', 'CRITICAL', 'outbound'))
    current.set('a', status('a', 'CRITICAL', 'outbound'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'movement'))).toBe(0)
    expect(outbox).toHaveLength(1)
  })

  it('publishes nothing when only the numbers (cover, units, the words) change', async () => {
    seed(status('a', 'LOW', 'replenishment', 'Reorder 40', 9))
    current.set('a', status('a', 'LOW', 'replenishment', 'Reorder 55', 3))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'recompute'))).toBe(0)
  })

  it('first seen (no last event) and OK or Over: silent', async () => {
    current.set('ok', status('ok', 'OK', null, 'Nothing to do'))
    current.set('over', status('over', 'OVER', 'stock', 'Slow mover'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['ok', 'over'], 'recompute'))).toBe(0)
    expect(outbox).toHaveLength(0)
  })

  it('first seen and at risk (Critical): one event with from = null', async () => {
    current.set('c', status('c', 'CRITICAL', 'outbound', 'Send 30 to Amazon'))
    current.set('ok', status('ok', 'OK', null, 'Nothing to do'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(null, 'recompute'))).toBe(1)
    expect(outbox).toEqual([expect.objectContaining({ productId: 'c', from: null, to: { level: 'CRITICAL', nextPage: 'outbound', nextWords: 'Send 30 to Amazon' }, cause: 'recompute' })])
  })

  it('supplyChangeFor: Out and Low first seen publish, Over → OK publishes, OK → OK does not', () => {
    const at = new Date('2026-12-14T10:00:00Z')
    expect(svc.supplyChangeFor(status('a', 'OUT', 'replenishment'), null, 'movement', at)?.from).toBeNull()
    expect(svc.supplyChangeFor(status('a', 'LOW', 'replenishment'), undefined, 'movement', at)).not.toBeNull()
    expect(svc.supplyChangeFor(status('a', 'OK', null), { level: 'OVER', nextPage: 'stock' }, 'movement', at)?.to.level).toBe('OK')
    expect(svc.supplyChangeFor(status('a', 'OK', null), { level: 'OK', nextPage: null }, 'movement', at)).toBeNull()
  })
})

describe('supply.status_changed — SupplyStatusLast (FB-4b, O10a)', () => {
  const remember = (id: string, level: SupplyLevel, nextPage: SupplyPage | null, eventId: string | null = 'ev-old') =>
    table.set(id, { productId: id, level, nextPage, eventId, publishedAt: eventId ? new Date('2026-12-01T08:00:00Z') : null })

  it('a risk longer than the outbox retention that recovers publishes Back to OK (from CRITICAL, no outbox row left)', async () => {
    remember('a', 'CRITICAL', 'outbound') // published 13 days ago; the outbox pruned it
    current.set('a', status('a', 'OK', null, 'Nothing to do'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'receive'))).toBe(1)
    expect(outbox).toEqual([expect.objectContaining({ productId: 'a', from: { level: 'CRITICAL', nextPage: 'outbound' }, to: expect.objectContaining({ level: 'OK', nextPage: null }) })])
    expect(table.get('a')).toMatchObject({ level: 'OK', nextPage: null, eventId: 'ev-0' })
    expect(table.get('a')!.publishedAt).toBeInstanceOf(Date)
  })

  it('a risk longer than the retention that stays at risk publishes nothing again (no from = null repeat)', async () => {
    remember('a', 'LOW', 'replenishment')
    current.set('a', status('a', 'LOW', 'replenishment', 'Reorder 12'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'recompute'))).toBe(0)
    expect(outbox).toHaveLength(0)
  })

  it('redelivery (the same trigger twice) publishes once; the second check writes nothing', async () => {
    remember('a', 'OK', null)
    current.set('a', status('a', 'OUT', 'replenishment', 'Reorder 40'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'movement'))).toBe(1)
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'movement'))).toBe(0)
    expect(outbox).toHaveLength(1)
    expect(saves.at(-1)).toEqual([])
  })

  it('first seen at OK writes a silent row (no event id); a later drop to Low publishes from OK', async () => {
    current.set('a', status('a', 'OK', null, 'Nothing to do'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'recompute'))).toBe(0)
    expect(table.get('a')).toEqual({ productId: 'a', level: 'OK', nextPage: null, eventId: null, publishedAt: null })
    current.set('a', status('a', 'LOW', 'replenishment', 'Reorder 40'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'movement'))).toBe(1)
    expect(outbox[0]!.from).toEqual({ level: 'OK', nextPage: null })
  })

  it('backfill: no row but an outbox event from before the table — the event stands in once and becomes the row', async () => {
    seed(status('a', 'CRITICAL', 'outbound'))
    current.set('a', status('a', 'CRITICAL', 'outbound'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'recompute'))).toBe(0)
    expect(table.get('a')).toMatchObject({ level: 'CRITICAL', nextPage: 'outbound', eventId: 'ev-0' })
    outbox.length = 0 // pruned
    current.set('a', status('a', 'OK', null, 'Nothing to do'))
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'movement'))).toBe(1)
    expect(outbox[0]!.from).toEqual({ level: 'CRITICAL', nextPage: 'outbound' })
  })

  it('every SKU of one transaction is saved in ONE write, after its publishes', async () => {
    current.set('c', status('c', 'CRITICAL', 'outbound'))
    current.set('ok', status('ok', 'OK', null))
    await inBiz('ws1', () => svc.recheckSupplyNow(null, 'recompute'))
    expect(saves).toHaveLength(1)
    expect(saves[0]!.map((r) => [r.productId, r.eventId])).toEqual([['c', 'ev-0'], ['ok', null]])
  })
})

describe('supply.status_changed — kill switch', () => {
  it('NEXUS_DISABLE_SUPPLY_STATUS=1: nothing is collected, read or published', async () => {
    process.env.NEXUS_DISABLE_SUPPLY_STATUS = '1'
    current.set('c', status('c', 'OUT', 'replenishment'))
    inBiz('ws1', () => svc.recheckSupply(['c'], 'movement'))
    await svc.flushSupplyRechecks()
    expect(await inBiz('ws1', () => svc.recheckSupplyNow(null, 'recompute'))).toBe(0)
    expect(reads).toHaveLength(0)
    expect(outbox).toHaveLength(0)
  })
})

describe('supply.status_changed — debounce', () => {
  it('collects ids per business for RECHECK_DEBOUNCE_MS, then reads each business ONCE; a specific cause beats movement', async () => {
    vi.useFakeTimers()
    for (const id of ['a', 'b']) current.set(id, status(id, 'OUT', 'replenishment', 'Reorder 10'))
    current.set('x', status('x', 'LOW', 'replenishment'))
    inBiz('ws1', () => svc.recheckSupply(['a'], 'movement'))
    inBiz('ws1', () => svc.recheckSupply(['b', 'a', null, undefined], 'receive'))
    inBiz('ws1', () => svc.recheckSupply(['a'], 'movement'))
    inBiz('ws2', () => svc.recheckSupply(['x'], 'amazon_inventory'))

    await vi.advanceTimersByTimeAsync(svc.RECHECK_DEBOUNCE_MS - 1)
    expect(reads).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    await svc.flushSupplyRechecks()

    expect(reads).toHaveLength(2)
    expect(reads.find((r) => r.ws === 'ws1')!.ids).toEqual(['a', 'b'])
    expect(reads.find((r) => r.ws === 'ws2')!.ids).toEqual(['x'])
    const cause = Object.fromEntries(outbox.map((p) => [p.productId, p.cause]))
    expect(cause).toEqual({ a: 'receive', b: 'receive', x: 'amazon_inventory' })

    // The next change after the batch starts a new window; nothing is read twice for the same window.
    inBiz('ws1', () => svc.recheckSupply(['a'], 'movement'))
    await vi.advanceTimersByTimeAsync(svc.RECHECK_DEBOUNCE_MS)
    await svc.flushSupplyRechecks()
    expect(reads).toHaveLength(3)
    expect(outbox).toHaveLength(3) // a is still OUT / replenishment: no second event
  })
})

describe('supply.status_changed — a failing recheck never breaks its caller', () => {
  it('a status read that throws is logged; the batch resolves and nothing is published', async () => {
    svc.setSupplyChangeDeps({ readStatuses: async () => { throw new Error('replenishment read failed') } })
    expect(() => inBiz('ws1', () => svc.recheckSupply(['a'], 'movement'))).not.toThrow()
    await expect(svc.flushSupplyRechecks()).resolves.toBeUndefined()
    await expect(inBiz('ws1', () => svc.recheckSupplyNow(['a'], 'movement'))).resolves.toBe(0)
  })

  it('no business in context (profiles on): recheckSupply does not throw', () => {
    const before = process.env.NEXUS_WORKSPACES_ENABLED
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    try {
      expect(() => svc.recheckSupply(['a'], 'movement')).not.toThrow()
    } finally {
      if (before === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
      else process.env.NEXUS_WORKSPACES_ENABLED = before
    }
  })
})
