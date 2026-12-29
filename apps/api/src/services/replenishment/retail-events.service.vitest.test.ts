/**
 * ISR v2 RP-4a / RP-4b — the Replenishment events editor and the upcoming-events read.
 *
 * The database client is an in-memory fake (`../../db.js` mocked): RetailEvent rows (with a price-action count),
 * products and stored recommendations. The audit writer is mocked to see who each write is attributed to.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Ev = {
  id: string; name: string; startDate: Date; endDate: Date; channel: string | null; marketplace: string | null
  productType: string | null; expectedLift: number; prepLeadTimeDays: number; description: string | null
  source: string | null; isActive: boolean; updatedAt: Date; priceActions: number
}
type Prod = { id: string; sku: string; name: string; productType: string | null; isParent: boolean; status: string }
type Rec = { productId: string; status: string; needsReorder: boolean; resultingPoId: string | null }

const s = vi.hoisted(() => ({
  events: [] as Ev[],
  products: [] as Prod[],
  recs: [] as Rec[],
  audits: [] as Array<{ userId: string | null; action: string; entityId: string }>,
  clock: 0,
  productQueries: 0,
}))

vi.mock('../audit-log.service.js', () => ({
  auditLogService: { write: vi.fn(async (r: { userId: string | null; action: string; entityId: string }) => { s.audits.push(r) }) },
}))

vi.mock('../../db.js', () => {
  const shape = (e: Ev) => ({ ...e, expectedLift: { toString: () => String(e.expectedLift), valueOf: () => e.expectedLift }, _count: { priceActions: e.priceActions } })
  const tick = () => new Date(Date.UTC(2026, 11, 14, 12, 0, s.clock++))
  const whereMatches = (e: Ev, w: Record<string, any>) =>
    (w.id === undefined || e.id === w.id) &&
    (w.updatedAt === undefined || e.updatedAt.getTime() === (w.updatedAt as Date).getTime()) &&
    (w.source === undefined || e.source === w.source) &&
    (w.priceActions === undefined || e.priceActions === 0) &&
    (w.isActive === undefined || e.isActive === w.isActive) &&
    (w.startDate?.lte === undefined || e.startDate <= w.startDate.lte) &&
    (w.endDate?.gte === undefined || e.endDate >= w.endDate.gte)
  const prodMatches = (p: Prod, w: Record<string, any>) =>
    p.isParent === w.isParent && p.status === w.status && (w.productType === undefined || p.productType === w.productType)
  const num = (v: any) => (v && typeof v === 'object' && 'toNumber' in v ? v.toNumber() : Number(v))
  return {
    default: {
      retailEvent: {
        findUnique: vi.fn(async ({ where }: any) => { const e = s.events.find((x) => x.id === where.id); return e ? shape(e) : null }),
        findMany: vi.fn(async ({ where }: any) =>
          s.events.filter((e) => whereMatches(e, where ?? {})).sort((a, b) => a.startDate.getTime() - b.startDate.getTime()).map(shape)),
        create: vi.fn(async ({ data }: any) => {
          const e: Ev = {
            id: `ev-${s.events.length + 1}`, name: data.name, startDate: data.startDate, endDate: data.endDate,
            channel: data.channel, marketplace: data.marketplace, productType: data.productType,
            expectedLift: data.expectedLift !== undefined ? num(data.expectedLift) : 1,
            prepLeadTimeDays: data.prepLeadTimeDays ?? 30, description: data.description, source: data.source,
            isActive: data.isActive, updatedAt: tick(), priceActions: 0,
          }
          s.events.push(e)
          return shape(e)
        }),
        updateMany: vi.fn(async ({ where, data }: any) => {
          const e = s.events.find((x) => whereMatches(x, where))
          if (!e) return { count: 0 }
          Object.assign(e, { ...data, ...(data.expectedLift !== undefined ? { expectedLift: num(data.expectedLift) } : {}), updatedAt: tick() })
          return { count: 1 }
        }),
        deleteMany: vi.fn(async ({ where }: any) => {
          const i = s.events.findIndex((x) => whereMatches(x, where))
          if (i < 0) return { count: 0 }
          s.events.splice(i, 1)
          return { count: 1 }
        }),
      },
      product: {
        count: vi.fn(async ({ where }: any) => { s.productQueries++; return s.products.filter((p) => prodMatches(p, where)).length }),
        findMany: vi.fn(async ({ where, take }: any) =>
          s.products.filter((p) => prodMatches(p, where)).sort((a, b) => a.sku.localeCompare(b.sku)).slice(0, take)
            .map((p) => ({ id: p.id, sku: p.sku, name: p.name }))),
      },
      replenishmentRecommendation: {
        findMany: vi.fn(async ({ where, distinct }: any) => {
          const hit = s.recs.filter((r) => {
            const p = s.products.find((x) => x.id === r.productId)
            return r.status === where.status && r.needsReorder === where.needsReorder && r.resultingPoId === where.resultingPoId && !!p && prodMatches(p, where.product)
          })
          const out = distinct?.includes('productId') ? [...new Map(hit.map((r) => [r.productId, r])).values()] : hit
          return out.map((r) => ({ productId: r.productId }))
        }),
      },
    },
  }
})

import {
  RetailEventEditError,
  createRetailEvent,
  deleteRetailEvent,
  listRetailEvents,
  listUpcomingEvents,
  readOnlyReason,
  updateRetailEvent,
} from './retail-events.service.js'

const ev = (over: Partial<Ev>): Ev => ({
  id: 'ev-x', name: 'Event', startDate: new Date('2027-01-10T00:00:00Z'), endDate: new Date('2027-01-12T00:00:00Z'),
  channel: null, marketplace: null, productType: null, expectedLift: 1.5, prepLeadTimeDays: 30, description: null,
  source: 'CUSTOM', isActive: true, updatedAt: new Date('2026-12-01T00:00:00Z'), priceActions: 0, ...over,
})

async function refused(p: Promise<unknown>): Promise<RetailEventEditError> {
  try { await p } catch (e) { if (e instanceof RetailEventEditError) return e; throw e }
  throw new Error('expected a refusal')
}

beforeEach(() => {
  s.events = []
  s.products = []
  s.recs = []
  s.audits = []
  s.clock = 0
  s.productQueries = 0
})

describe('which events this editor may change', () => {
  it('CUSTOM without price actions only', () => {
    expect(readOnlyReason({ source: 'CUSTOM', priceActionCount: 0 })).toBeNull()
    expect(readOnlyReason({ source: 'CUSTOM', priceActionCount: 1 })).toBe('PRICING')
    expect(readOnlyReason({ source: 'AUTOMATION', priceActionCount: 0 })).toBe('AUTOMATION')
    expect(readOnlyReason({ source: 'AMAZON_OFFICIAL', priceActionCount: 0 })).toBe('CALENDAR')
    expect(readOnlyReason({ source: null, priceActionCount: 0 })).toBe('CALENDAR')
  })
})

describe('create', () => {
  it('makes a CUSTOM event, attributes it to the session user and lists it as editable', async () => {
    const r = await createRetailEvent({ name: ' Saldi ', startDate: '2027-01-05', endDate: '2027-02-15', productType: 'jacket', expectedLift: 1.4, prepLeadTimeDays: 52 }, 'user-1')
    expect(r.event).toMatchObject({ name: 'Saldi', startDate: '2027-01-05', endDate: '2027-02-15', productType: 'jacket', expectedLift: 1.4, prepLeadTimeDays: 52, source: 'CUSTOM', editable: true, readOnlyReason: null })
    expect(s.audits).toEqual([expect.objectContaining({ userId: 'user-1', action: 'create', entityId: r.event.id })])
    expect((await listRetailEvents()).events.map((e) => e.id)).toEqual([r.event.id])
  })

  it.each([
    [{ startDate: '2027-01-05', endDate: '2027-01-06' }, /name/],
    [{ name: 'X', startDate: '2027-01-06', endDate: '2027-01-05' }, /on or after/],
    [{ name: 'X', startDate: '2027-02-30', endDate: '2027-03-01' }, /real date/],
    [{ name: 'X', startDate: '05/01/2027', endDate: '2027-03-01' }, /YYYY-MM-DD/],
    [{ name: 'X', startDate: '2027-01-05', endDate: '2027-01-06', expectedLift: 0 }, /above 0/],
    [{ name: 'X', startDate: '2027-01-05', endDate: '2027-01-06', expectedLift: -1.2 }, /above 0/],
    [{ name: 'X', startDate: '2027-01-05', endDate: '2027-01-06', expectedLift: '1.4' }, /above 0/],
    [{ name: 'X', startDate: '2027-01-05', endDate: '2027-01-06', prepLeadTimeDays: -1 }, /0 or more/],
    [{ name: 'X', startDate: '2027-01-05', endDate: '2027-01-06', prepLeadTimeDays: 2.5 }, /whole number/],
    [{ name: 'X', startDate: '2027-01-05', endDate: '2027-01-06', source: 'AUTOMATION' }, /Unknown field: source/],
  ])('refuses %j with 400', async (body, message) => {
    const e = await refused(createRetailEvent(body, 'user-1'))
    expect(e.status).toBe(400)
    expect(e.code).toBe('VALIDATION')
    expect(e.message).toMatch(message)
    expect(s.events).toHaveLength(0)
  })

  it('accepts a one-day event and prep days 0', async () => {
    const r = await createRetailEvent({ name: 'Flash', startDate: '2027-01-05', endDate: '2027-01-05', prepLeadTimeDays: 0 }, undefined)
    expect(r.event).toMatchObject({ prepLeadTimeDays: 0, expectedLift: 1 })
  })
})

describe('update and delete refuse events from Pricing, promotions and ads', () => {
  const cases: Array<[string, Partial<Ev>, string]> = [
    ['a Pricing promotion (price action)', { source: 'CUSTOM', priceActions: 1 }, 'PRICING'],
    ['an ads automation promo', { source: 'AUTOMATION', priceActions: 1 }, 'PRICING'],
    ['an ads automation event', { source: 'AUTOMATION' }, 'AUTOMATION'],
    ['a calendar seed', { source: 'AMAZON_OFFICIAL' }, 'CALENDAR'],
  ]
  // 🔴 Only an event with sale prices stands in Pricing: the link of the others led to a page that did not have them.
  it.each(cases)('%s → 409 EVENT_READ_ONLY; "Open in Pricing" only when Pricing has it', async (_label, over, reason) => {
    s.events = [ev({ id: 'ev-1', ...over })]
    const before = { ...s.events[0] }
    const u = await refused(updateRetailEvent('ev-1', { expectedLift: 3, expectedUpdatedAt: before.updatedAt.toISOString() }, 'user-1'))
    expect(u).toMatchObject({ status: 409, code: 'EVENT_READ_ONLY', extra: { readOnlyReason: reason } })
    expect([(u as { extra: { hint?: string } }).extra.hint, /Pricing/.test((u as Error).message)]).toEqual(reason === 'PRICING' ? ['Open in Pricing', true] : [undefined, false])
    const d = await refused(deleteRetailEvent('ev-1', undefined, 'user-1'))
    expect(d).toMatchObject({ status: 409, code: 'EVENT_READ_ONLY' })
    expect(s.events[0]).toEqual(before)
    expect(s.audits).toHaveLength(0)
  })
})

describe('update', () => {
  it('changes a custom event with the updatedAt it read, and audits before → after', async () => {
    s.events = [ev({ id: 'ev-1', prepLeadTimeDays: 30 })]
    const r = await updateRetailEvent('ev-1', { prepLeadTimeDays: 45, expectedLift: 1.8, expectedUpdatedAt: '2026-12-01T00:00:00.000Z' }, 'user-2')
    expect(r.event).toMatchObject({ prepLeadTimeDays: 45, expectedLift: 1.8, editable: true })
    expect(s.audits).toEqual([expect.objectContaining({ userId: 'user-2', action: 'update', entityId: 'ev-1' })])
  })

  it('a stale updatedAt → 409 STALE_EVENT with the current one, nothing written', async () => {
    s.events = [ev({ id: 'ev-1', updatedAt: new Date('2026-12-05T00:00:00Z') })]
    const e = await refused(updateRetailEvent('ev-1', { name: 'New', expectedUpdatedAt: '2026-12-01T00:00:00.000Z' }, 'user-1'))
    expect(e).toMatchObject({ status: 409, code: 'STALE_EVENT', extra: { currentUpdatedAt: '2026-12-05T00:00:00.000Z' } })
    expect(s.events[0].name).toBe('Event')
  })

  it('needs expectedUpdatedAt, refuses end before start after the merge, and unknown ids', async () => {
    s.events = [ev({ id: 'ev-1' })]
    expect(await refused(updateRetailEvent('ev-1', { name: 'X' }, 'u'))).toMatchObject({ status: 400, code: 'VALIDATION' })
    expect((await refused(updateRetailEvent('ev-1', { endDate: '2027-01-01', expectedUpdatedAt: '2026-12-01T00:00:00.000Z' }, 'u'))).message).toMatch(/on or after/)
    expect(await refused(updateRetailEvent('nope', { name: 'X', expectedUpdatedAt: '2026-12-01T00:00:00.000Z' }, 'u'))).toMatchObject({ status: 404 })
  })
})

describe('delete', () => {
  it('removes a custom event; a stale token refuses', async () => {
    s.events = [ev({ id: 'ev-1' }), ev({ id: 'ev-2' })]
    expect(await refused(deleteRetailEvent('ev-1', '2026-11-01T00:00:00.000Z', 'u'))).toMatchObject({ status: 409, code: 'STALE_EVENT' })
    expect(await deleteRetailEvent('ev-1', '2026-12-01T00:00:00.000Z', 'u')).toEqual({ ok: true, deleted: true, id: 'ev-1' })
    expect(await deleteRetailEvent('ev-2', undefined, 'u')).toMatchObject({ deleted: true })
    expect(s.events).toHaveLength(0)
    expect(s.audits.map((a) => a.action)).toEqual(['delete', 'delete'])
  })
})

describe('RP-4b — upcoming events carry the SKUs they lift and how many still need a PO', () => {
  const now = new Date('2026-12-14T09:00:00Z')
  beforeEach(() => {
    s.products = [
      ...Array.from({ length: 30 }, (_, i) => ({ id: `j${i}`, sku: `JKT-${String(i).padStart(2, '0')}`, name: `Jacket ${i}`, productType: 'jacket', isParent: false, status: 'ACTIVE' })),
      { id: 'jp', sku: 'JKT-PARENT', name: 'Jacket parent', productType: 'jacket', isParent: true, status: 'ACTIVE' },
      { id: 'jd', sku: 'JKT-DRAFT', name: 'Jacket draft', productType: 'jacket', isParent: false, status: 'DRAFT' },
      { id: 'g1', sku: 'GLV-1', name: 'Glove', productType: 'gloves', isParent: false, status: 'ACTIVE' },
    ]
    s.recs = [
      ...Array.from({ length: 9 }, (_, i) => ({ productId: `j${i}`, status: 'ACTIVE', needsReorder: true, resultingPoId: null })),
      { productId: 'j0', status: 'ACTIVE', needsReorder: true, resultingPoId: null }, // a 2nd ACTIVE row (other channel): still ONE product
      { productId: 'j20', status: 'ACTIVE', needsReorder: true, resultingPoId: 'po-1' }, // a PO is made already
      { productId: 'j21', status: 'ACTIVE', needsReorder: false, resultingPoId: null }, // no reorder needed
      { productId: 'j22', status: 'SUPERSEDED', needsReorder: true, resultingPoId: null }, // old reading
      { productId: 'jd', status: 'ACTIVE', needsReorder: true, resultingPoId: null }, // not a sellable SKU
      { productId: 'g1', status: 'ACTIVE', needsReorder: true, resultingPoId: null }, // other product type
    ]
  })

  it('jacket event: 30 SKUs, 25 listed, 9 still need a PO (products, not rows); banner fields unchanged', async () => {
    s.events = [ev({ id: 'bf', name: 'Saldi', productType: 'jacket', expectedLift: 1.4, prepLeadTimeDays: 30, startDate: new Date('2027-01-10T00:00:00Z'), endDate: new Date('2027-01-20T00:00:00Z') })]
    const { events } = await listUpcomingEvents(now)
    expect(events[0]).toMatchObject({
      id: 'bf', startDate: '2027-01-10', endDate: '2027-01-20', expectedLift: 1.4, prepLeadTimeDays: 30,
      prepDeadline: '2026-12-11', daysUntilStart: 27, daysUntilDeadline: -3,
      skuCount: 30, needPoCount: 9, editable: true,
    })
    expect(events[0].skus).toHaveLength(25)
    expect(events[0].skus[0]).toEqual({ productId: 'j0', sku: 'JKT-00', name: 'Jacket 0' })
  })

  it('an all-products event counts every sellable SKU; lift ≤ 1 lifts none; one lookup per scope', async () => {
    s.events = [
      ev({ id: 'all', productType: null, expectedLift: 2 }),
      ev({ id: 'flat', productType: 'jacket', expectedLift: 1 }),
      ev({ id: 'all2', productType: null, expectedLift: 3, source: 'CUSTOM', priceActions: 2 }),
    ]
    const { events } = await listUpcomingEvents(now)
    const by = Object.fromEntries(events.map((e) => [e.id, e]))
    expect(by.all).toMatchObject({ skuCount: 31, needPoCount: 10 })
    expect(by.flat).toMatchObject({ skuCount: 0, needPoCount: 0, skus: [] })
    expect(by.all2).toMatchObject({ skuCount: 31, editable: false, readOnlyReason: 'PRICING' })
    expect(s.productQueries).toBe(1)
  })
})
