/**
 * FBA v3 FB-4 — supply.status_changed: what publishes (a level or next-page change; an at-risk first sighting) and what
 * does not (no change, numbers only, a first sighting that is OK or Over), the kill switch, the per-business debounce
 * that reads ONE batch, and a failing recheck that never reaches its caller. Fakes for the status read and the outbox;
 * the outbox SQL and the stock-movement hook run on real PostgreSQL in supply-status-event-postgres.vitest.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupplyLevel, SupplyPage, SupplyStatus } from '@nexus/shared/supply-status'
import { withWorkspace, workspaceIdForQuery } from '../../lib/workspace-context.js'

vi.mock('../../db.js', () => ({ default: {} }))

const svc = await import('./supply-change.service.js')
type Payload = import('./supply-change.service.js').SupplyChangePayload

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
let current: Map<string, SupplyStatus>
let reads: Array<{ ws: string; ids: readonly string[] | null }>

beforeEach(() => {
  outbox = []
  current = new Map()
  reads = []
  delete process.env.NEXUS_DISABLE_SUPPLY_STATUS
  svc.setSupplyChangeDeps({
    readStatuses: async (ids) => {
      reads.push({ ws: workspaceIdForQuery(), ids })
      return (ids ?? [...current.keys()]).map((id) => current.get(id)).filter((s): s is SupplyStatus => !!s)
    },
    transaction: (work) => work({} as never),
    lock: async () => {},
    readLast: async (_db, ids) => {
      const last = new Map<string, { level: SupplyLevel; nextPage: SupplyPage | null }>()
      for (const p of outbox) if (ids.includes(p.productId)) last.set(p.productId, { level: p.to.level, nextPage: p.to.nextPage })
      return last
    },
    publish: async (_db, payload) => { outbox.push(payload) },
  })
})
afterEach(async () => {
  vi.useRealTimers()
  await svc.flushSupplyRechecks()
  svc.setSupplyChangeDeps(null)
  delete process.env.NEXUS_DISABLE_SUPPLY_STATUS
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
