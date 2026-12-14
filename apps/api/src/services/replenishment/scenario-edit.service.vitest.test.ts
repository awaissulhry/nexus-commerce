/**
 * ISR v2 RP-4d — scenario edit with typed params. Prisma is an in-memory fake (one Scenario table).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Sc = { id: string; name: string; description: string | null; kind: string; params: Record<string, unknown>; horizonDays: number; isSaved: boolean; updatedAt: Date }

const s = vi.hoisted(() => ({ rows: [] as Sc[], audits: [] as Array<{ userId: string | null; action: string }>, clock: 0 }))

vi.mock('../audit-log.service.js', () => ({
  auditLogService: { write: vi.fn(async (r: { userId: string | null; action: string }) => { s.audits.push(r) }) },
}))
vi.mock('../../db.js', () => ({
  default: {
    scenario: {
      findUnique: vi.fn(async ({ where }: any) => { const r = s.rows.find((x) => x.id === where.id); return r ? structuredClone(r) : null }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const r = s.rows.find((x) => x.id === where.id && (!where.updatedAt || x.updatedAt.getTime() === where.updatedAt.getTime()))
        if (!r) return { count: 0 }
        Object.assign(r, data, { updatedAt: new Date(Date.UTC(2026, 11, 14, 12, 0, ++s.clock)) })
        return { count: 1 }
      }),
    },
  },
}))

import { ScenarioEditError, updateScenario } from './scenario-edit.service.js'

async function refused(p: Promise<unknown>): Promise<ScenarioEditError> {
  try { await p } catch (e) { if (e instanceof ScenarioEditError) return e; throw e }
  throw new Error('expected a refusal')
}

beforeEach(() => {
  s.audits = []
  s.clock = 0
  s.rows = [
    { id: 'promo', name: 'Promo', description: null, kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 50, legacyKey: 'kept' }, horizonDays: 90, isSaved: true, updatedAt: new Date('2026-12-01T00:00:00Z') },
    { id: 'lt', name: 'Port strike', description: null, kind: 'LEAD_TIME_DISRUPTION', params: { extraDays: 14 }, horizonDays: 90, isSaved: true, updatedAt: new Date('2026-12-01T00:00:00Z') },
    { id: 'swap', name: 'Swap', description: null, kind: 'SUPPLIER_SWAP', params: { targetSupplierId: 'sup-1' }, horizonDays: 90, isSaved: false, updatedAt: new Date('2026-12-01T00:00:00Z') },
  ]
})

describe('PATCH scenario — typed params', () => {
  it('merges typed params for the kind, null removes a key, untouched stored keys stay', async () => {
    const r = await updateScenario('promo', { name: 'Black Friday +80%', params: { upliftPct: 80, fromDate: '2027-11-20', toDate: '2027-11-30', skuFilter: ['JKT-*'] } }, 'user-1')
    expect(r.scenario.params).toEqual({ upliftPct: 80, legacyKey: 'kept', fromDate: '2027-11-20', toDate: '2027-11-30', skuFilter: ['JKT-*'] })
    expect(r.scenario.name).toBe('Black Friday +80%')
    await updateScenario('promo', { params: { skuFilter: null } }, 'user-1')
    expect(s.rows[0].params).not.toHaveProperty('skuFilter')
    expect(s.audits.map((a) => a.userId)).toEqual(['user-1', 'user-1'])
  })

  it.each([
    ['promo', { params: { extraDays: 3 } }, /Unknown param for PROMOTIONAL_UPLIFT: extraDays/],
    ['lt', { params: { upliftPct: 10 } }, /Unknown param for LEAD_TIME_DISRUPTION: upliftPct/],
    ['swap', { params: { foo: 1 } }, /Unknown param/],
    ['promo', { kind: 'SUPPLIER_SWAP' }, /Unknown field: kind/],
    ['promo', { createdBy: 'someone' }, /Unknown field: createdBy/],
    ['promo', { params: { upliftPct: '80' } }, /upliftPct must be a number/],
    ['promo', { params: { upliftPct: -150 } }, /upliftPct must be a number/],
    ['lt', { params: { extraDays: 2.5 } }, /extraDays must be a whole number/],
    ['lt', { params: { extraDays: -1 } }, /extraDays must be a whole number/],
    ['lt', { params: { supplierId: '' } }, /supplierId must be an id/],
    ['swap', { params: { targetSupplierId: 42 } }, /targetSupplierId must be an id/],
    ['promo', { params: { fromDate: '2027-13-01' } }, /fromDate/],
    ['promo', { params: { fromDate: '2027-12-01', toDate: '2027-11-01' } }, /toDate must be on or after/],
    ['promo', { params: { skuFilter: 'JKT-*' } }, /skuFilter must be a list/],
    ['promo', { params: [] }, /params must be an object/],
    ['promo', { horizonDays: 0 }, /horizonDays/],
    ['promo', { isSaved: 'yes' }, /isSaved/],
    ['promo', { name: '  ' }, /name must not be empty/],
  ])('%s %j → 400', async (id, body, message) => {
    const before = structuredClone(s.rows)
    const e = await refused(updateScenario(id, body, 'user-1'))
    expect(e.status).toBe(400)
    expect(e.code).toBe('VALIDATION')
    expect(e.message).toMatch(message)
    expect(s.rows).toEqual(before)
  })

  it('a window whose end moves before its stored start is refused', async () => {
    await updateScenario('lt', { params: { fromDate: '2027-03-01' } }, 'u')
    expect((await refused(updateScenario('lt', { params: { toDate: '2027-02-01' } }, 'u'))).message).toMatch(/toDate must be on or after/)
  })

  it('stale expectedUpdatedAt → 409 STALE_SCENARIO; unknown id → 404', async () => {
    expect(await refused(updateScenario('promo', { name: 'X', expectedUpdatedAt: '2026-11-01T00:00:00.000Z' }, 'u')))
      .toMatchObject({ status: 409, code: 'STALE_SCENARIO', extra: { currentUpdatedAt: '2026-12-01T00:00:00.000Z' } })
    expect(s.rows[0].name).toBe('Promo')
    expect(await refused(updateScenario('nope', { name: 'X' }, 'u'))).toMatchObject({ status: 404 })
    const ok = await updateScenario('promo', { name: 'X', expectedUpdatedAt: '2026-12-01T00:00:00.000Z' }, 'u')
    expect(ok.scenario.name).toBe('X')
  })
})
