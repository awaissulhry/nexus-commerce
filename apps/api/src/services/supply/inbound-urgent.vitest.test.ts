/**
 * FB-3c (X07) — urgent SKUs on Inbound › Arrivals: the shipment's tag, the urgent sort, the levels read (off / failed
 * never break the list), the sort over every shipment (not one page) and the late · urgent count.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  read: vi.fn(),
  disabled: vi.fn(() => false),
  findMany: vi.fn(),
  count: vi.fn(),
}))
vi.mock('./supply-status.service.js', () => ({
  readSupplyStatuses: h.read,
  supplyStatusDisabled: h.disabled,
  SUPPLY_DISABLED_WORDS: 'The supply status is switched off on this server.',
}))
vi.mock('../../db.js', () => ({ default: { inboundShipment: { findMany: h.findMany, count: h.count } } }))

import { compareUrgent, lateUrgentCount, readUrgentLevels, urgentOf, urgentPageIds, URGENT_SORT_MAX, type UrgentSku } from './inbound-urgent.js'

const levels = new Map<string, UrgentSku>([
  ['p-out-b', { productId: 'p-out-b', sku: 'B-OUT', level: 'OUT' }],
  ['p-out-a', { productId: 'p-out-a', sku: 'A-OUT', level: 'OUT' }],
  ['p-crit', { productId: 'p-crit', sku: 'C-CRIT', level: 'CRITICAL' }],
])
const day = (d: number) => new Date(Date.UTC(2026, 11, d))

beforeEach(() => {
  vi.clearAllMocks()
  h.disabled.mockReturnValue(false)
})

describe('urgentOf', () => {
  it('counts each urgent SKU once, Out first then by SKU; other and missing products are ignored', () => {
    const u = urgentOf([{ productId: 'p-crit' }, { productId: 'p-out-b' }, { productId: 'p-out-a' }, { productId: 'p-out-a' }, { productId: 'p-ok' }, { productId: null }], levels)
    expect(u).toEqual({
      out: 2, critical: 1,
      skus: [
        { productId: 'p-out-a', sku: 'A-OUT', level: 'OUT' },
        { productId: 'p-out-b', sku: 'B-OUT', level: 'OUT' },
        { productId: 'p-crit', sku: 'C-CRIT', level: 'CRITICAL' },
      ],
    })
  })
  it('a shipment with no urgent SKU reads 0 / 0', () => {
    expect(urgentOf([{ productId: 'p-ok' }], levels)).toEqual({ out: 0, critical: 0, skus: [] })
  })
})

describe('compareUrgent', () => {
  const row = (id: string, out: number, critical: number, eta: Date | null, created = day(1)) => ({
    id, expectedAt: eta, createdAt: created, urgent: { out, critical, skus: [] },
  })
  it('Out count, then Critical count, then ETA soonest (none last), then newest', () => {
    const rows = [
      row('no-eta', 0, 0, null),
      row('late-eta', 0, 0, day(20)),
      row('crit', 0, 1, day(25)),
      row('out1', 1, 0, day(30)),
      row('out2', 2, 0, day(30)),
      row('soon', 0, 0, day(18)),
      row('soon-newer', 0, 0, day(18), day(2)),
    ]
    expect(rows.sort(compareUrgent).map((r) => r.id)).toEqual(['out2', 'out1', 'crit', 'soon-newer', 'soon', 'late-eta', 'no-eta'])
  })
})

describe('readUrgentLevels', () => {
  it('keeps only Out and Critical SKUs (combined own OR Amazon level)', async () => {
    h.read.mockResolvedValue({ statuses: [
      { productId: 'a', sku: 'A', level: 'OUT' }, { productId: 'b', sku: 'B', level: 'CRITICAL' },
      { productId: 'c', sku: 'C', level: 'LOW' }, { productId: 'd', sku: 'D', level: 'OK' }, { productId: 'e', sku: 'E', level: 'OVER' },
    ] })
    const r = await readUrgentLevels()
    expect(r.note).toBeNull()
    expect([...r.levels.keys()]).toEqual(['a', 'b'])
  })
  it('supply status switched off → no levels, note OFF, no read', async () => {
    h.disabled.mockReturnValue(true)
    const r = await readUrgentLevels()
    expect(r).toEqual({ levels: new Map(), note: { state: 'OFF', words: 'The supply status is switched off on this server.' } })
    expect(h.read).not.toHaveBeenCalled()
  })
  it('a failed supply read never throws: note FAILED with the reason', async () => {
    h.read.mockRejectedValue(new Error('boom'))
    const r = await readUrgentLevels()
    expect(r.levels.size).toBe(0)
    expect(r.note).toEqual({ state: 'FAILED', words: 'The supply status could not be read: boom' })
  })
})

describe('urgentPageIds', () => {
  const ship = (id: string, productIds: string[], eta: Date | null) => ({ id, expectedAt: eta, createdAt: day(1), items: productIds.map((productId) => ({ productId })) })
  it('ranks every matching shipment, then cuts the page (page 2 holds the less urgent ones)', async () => {
    h.findMany.mockResolvedValue([
      ship('calm', ['p-ok'], day(16)), ship('crit', ['p-crit'], day(30)), ship('two-out', ['p-out-a', 'p-out-b'], day(31)), ship('one-out', ['p-out-a'], day(17)),
    ])
    expect(await urgentPageIds({ deletedAt: null }, levels, 1, 2)).toEqual({ ids: ['two-out', 'one-out'], total: 4 })
    expect(await urgentPageIds({ deletedAt: null }, levels, 2, 2)).toEqual({ ids: ['crit', 'calm'], total: 4 })
    expect(h.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { deletedAt: null }, take: URGENT_SORT_MAX + 1 }))
  })
  it('more shipments than the cap → null (the list keeps its own order)', async () => {
    h.findMany.mockResolvedValue(Array.from({ length: URGENT_SORT_MAX + 1 }, (_, i) => ship(`s${i}`, [], null)))
    expect(await urgentPageIds({}, levels, 1, 50)).toBeNull()
  })
})

describe('lateUrgentCount', () => {
  const late = { expectedAt: { lt: day(15) } }
  it('counts late shipments with an urgent line SKU', async () => {
    h.read.mockResolvedValue({ statuses: [{ productId: 'a', sku: 'A', level: 'OUT' }] })
    h.count.mockResolvedValue(1)
    expect(await lateUrgentCount(late)).toBe(1)
    expect(h.count).toHaveBeenCalledWith({ where: { AND: [{ deletedAt: null }, late, { items: { some: { productId: { in: ['a'] } } } }] } })
  })
  it('no urgent SKU anywhere → 0 without a count', async () => {
    h.read.mockResolvedValue({ statuses: [{ productId: 'a', sku: 'A', level: 'OK' }] })
    expect(await lateUrgentCount(late)).toBe(0)
    expect(h.count).not.toHaveBeenCalled()
  })
  it('supply status off → null (the tile shows no urgent part)', async () => {
    h.disabled.mockReturnValue(true)
    expect(await lateUrgentCount(late)).toBeNull()
  })
})
