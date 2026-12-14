/**
 * ISR v2 RP-2 — reorder settings: typed fields, the updatedAt stale check (409 STALE_RULE), one audit row per save,
 * bulk rows saved on their own, safetyStockDays refused, and the manifest mapping of the new paths.
 * The database client is an in-memory fake; `updateMany` applies its WHERE the way PostgreSQL does.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Rule = {
  id: string; productId: string; minStock: number | null; reorderPoint: number | null; reorderQuantity: number | null
  preferredSupplierId: string | null; isManufactured: boolean; isActive: boolean; autoTriggerEnabled: boolean
  notes: string | null; updatedAt: Date
}
const s = vi.hoisted(() => ({
  rules: [] as Rule[],
  products: ['p1', 'p2', 'p3'],
  suppliers: ['sup-a'],
  audits: [] as Array<Record<string, unknown>>,
  clock: 1_000,
}))

vi.mock('../../db.js', () => {
  const pick = (r: Rule | undefined) => (r ? { ...r } : null)
  return {
    default: {
      product: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (s.products.includes(where.id) ? { id: where.id, sku: `SKU-${where.id}`, name: 'Jacket' } : null)) },
      supplier: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (s.suppliers.includes(where.id) ? { id: where.id } : null)) },
      replenishmentRule: {
        findUnique: vi.fn(async ({ where }: { where: { workspace_productId: { productId: string } } }) =>
          pick(s.rules.find((r) => r.productId === where.workspace_productId.productId))),
        create: vi.fn(async ({ data }: { data: Partial<Rule> & { productId: string } }) => {
          if (s.rules.some((r) => r.productId === data.productId)) throw Object.assign(new Error('unique'), { code: 'P2002' })
          const r: Rule = {
            id: `rule-${data.productId}`, minStock: null, reorderPoint: null, reorderQuantity: null, preferredSupplierId: null,
            isManufactured: false, isActive: true, autoTriggerEnabled: true, notes: null, ...data, updatedAt: new Date(++s.clock),
          } as Rule
          s.rules.push(r)
          return { ...r }
        }),
        updateMany: vi.fn(async ({ where, data }: { where: { id: string; updatedAt: Date }; data: Partial<Rule> }) => {
          const r = s.rules.find((x) => x.id === where.id && x.updatedAt.getTime() === where.updatedAt.getTime())
          if (!r) return { count: 0 }
          Object.assign(r, data, { updatedAt: new Date(++s.clock) })
          return { count: 1 }
        }),
        findMany: vi.fn(async () => s.rules.map((r) => ({ ...r }))),
      },
    },
  }
})
vi.mock('@nexus/database/workspace-context', () => ({ workspaceKey: (x: unknown) => x, workspaceIdForQuery: () => 'ws' }))
vi.mock('../audit-log.service.js', () => ({ auditLogService: { write: vi.fn(async (row: Record<string, unknown>) => { s.audits.push(row) }) } }))

import { parseRulePatch, readRule, saveRule, saveRules, RuleError } from './rules.service.js'

beforeEach(() => {
  s.rules = []
  s.audits = []
  s.clock = 1_000
})

const errOf = async (p: Promise<unknown>) => {
  try { await p } catch (e) { return e as RuleError }
  throw new Error('expected a RuleError')
}

describe('parseRulePatch — RP-2a / 2d', () => {
  it('takes the eight settings, typed', () => {
    expect(parseRulePatch({ reorderPoint: 12, reorderQuantity: null, isActive: false, notes: '', preferredSupplierId: 'sup-a' }))
      .toEqual({ reorderPoint: 12, reorderQuantity: null, isActive: false, notes: null, preferredSupplierId: 'sup-a' })
  })
  it('refuses safetyStockDays (Owner N4) and any other key', () => {
    expect(() => parseRulePatch({ safetyStockDays: 7 })).toThrow(/worked out/)
    expect(() => parseRulePatch({ leadTime: 7 })).toThrowError(expect.objectContaining({ code: 'UNKNOWN_FIELD' }))
  })
  it('refuses bad values and an empty change', () => {
    for (const bad of [{ reorderPoint: -1 }, { reorderPoint: 1.5 }, { minStock: '3' }, { isActive: 'yes' }, { notes: 'x'.repeat(2001) }]) {
      expect(() => parseRulePatch(bad)).toThrowError(expect.objectContaining({ code: 'BAD_VALUE' }))
    }
    expect(() => parseRulePatch({})).toThrowError(expect.objectContaining({ code: 'NOTHING_TO_SAVE' }))
  })
})

describe('saveRule — RP-2a / 2b / 2e', () => {
  it('first save (token null) creates the rule and writes one audit row by the signed-in person', async () => {
    const r = await saveRule({ productId: 'p1', patch: { reorderPoint: 10, reorderQuantity: 40 }, expectedUpdatedAt: null, actor: 'user-1', source: 'page' })
    expect(r.changed).toEqual(['reorderPoint', 'reorderQuantity'])
    expect(s.rules[0]).toMatchObject({ productId: 'p1', reorderPoint: 10, reorderQuantity: 40 })
    expect(s.audits).toEqual([expect.objectContaining({
      userId: 'user-1', entityType: 'ReplenishmentRule', action: 'reorder-settings-save',
      before: { reorderPoint: null, reorderQuantity: null }, after: { reorderPoint: 10, reorderQuantity: 40 },
      metadata: expect.objectContaining({ productId: 'p1', source: 'page', created: true }),
    })])
  })

  it('a save with the current token wins; a second save with the old token gets 409 STALE_RULE and what is stored', async () => {
    const first = await saveRule({ productId: 'p1', patch: { reorderPoint: 10 }, expectedUpdatedAt: null, actor: null, source: 'page' })
    const token = first.rule.updatedAt!
    await saveRule({ productId: 'p1', patch: { reorderPoint: 20 }, expectedUpdatedAt: token, actor: 'a', source: 'page' })
    const e = await errOf(saveRule({ productId: 'p1', patch: { reorderPoint: 30 }, expectedUpdatedAt: token, actor: 'b', source: 'page' }))
    expect(e.statusCode).toBe(409)
    expect(e.code).toBe('STALE_RULE')
    expect((e.details.current as { reorderPoint: number }).reorderPoint).toBe(20)
    expect(s.rules[0]!.reorderPoint).toBe(20)
  })

  it('token null while a rule exists (someone made it meanwhile) → 409', async () => {
    await saveRule({ productId: 'p1', patch: { reorderPoint: 10 }, expectedUpdatedAt: null, actor: null, source: 'page' })
    const e = await errOf(saveRule({ productId: 'p1', patch: { reorderPoint: 5 }, expectedUpdatedAt: null, actor: null, source: 'page' }))
    expect(e.code).toBe('STALE_RULE')
  })

  it('a change of nothing writes nothing and no audit row', async () => {
    const first = await saveRule({ productId: 'p1', patch: { isActive: false }, expectedUpdatedAt: null, actor: null, source: 'page' })
    s.audits = []
    const again = await saveRule({ productId: 'p1', patch: { isActive: false }, expectedUpdatedAt: first.rule.updatedAt, actor: null, source: 'page' })
    expect(again.changed).toEqual([])
    expect(s.audits).toEqual([])
  })

  it('"Use as reorder qty" (Insights) saves through the same path, marked as such', async () => {
    await saveRule({ productId: 'p2', patch: { reorderQuantity: 120 }, expectedUpdatedAt: null, actor: 'u', source: 'insights-eoq' })
    expect(s.audits[0]!.metadata).toMatchObject({ source: 'insights-eoq' })
  })

  it('unknown product → 404; unknown supplier → 400', async () => {
    expect((await errOf(saveRule({ productId: 'nope', patch: { reorderPoint: 1 }, expectedUpdatedAt: null, actor: null, source: 'page' }))).statusCode).toBe(404)
    expect((await errOf(saveRule({ productId: 'p1', patch: { preferredSupplierId: 'ghost' }, expectedUpdatedAt: null, actor: null, source: 'page' }))).code).toBe('SUPPLIER_NOT_FOUND')
  })

  it('readRule answers the defaults (token null) when no rule is stored', async () => {
    expect(await readRule('p3')).toMatchObject({ id: null, isActive: true, autoTriggerEnabled: true, updatedAt: null, sku: 'SKU-p3' })
  })
})

describe('saveRules (bulk PUT) — RP-2a', () => {
  it('each row on its own: a stale or bad row is listed, the others save', async () => {
    await saveRule({ productId: 'p2', patch: { reorderPoint: 1 }, expectedUpdatedAt: null, actor: null, source: 'page' })
    const r = await saveRules({
      rows: [
        { productId: 'p1', expectedUpdatedAt: null, reorderPoint: 5 },
        { productId: 'p2', expectedUpdatedAt: null, reorderPoint: 6 },
        { productId: 'p3', expectedUpdatedAt: null, safetyStockDays: 3 },
        { productId: 'p3', reorderPoint: 2 },
      ],
      actor: 'user-1',
    })
    expect(r.saved.map((x) => x.productId)).toEqual(['p1'])
    expect(r.notSaved.map((x) => [x.productId, x.code])).toEqual([
      ['p2', 'STALE_RULE'], ['p3', 'UNKNOWN_FIELD'], ['p3', 'EXPECTED_UPDATED_AT_REQUIRED'],
    ])
    expect(s.audits.at(-1)).toMatchObject({ metadata: expect.objectContaining({ source: 'bulk' }) })
  })
})

describe('permissions — RP-2', () => {
  it('reading needs replenishment view, saving needs replenishment run', async () => {
    const { permissionForRoute } = await import('../../lib/auth/permissions-manifest.js')
    expect(permissionForRoute('GET', '/api/fulfillment/replenishment/rules/:productId')).toBe(permissionForRoute('GET', '/api/fulfillment/replenishment'))
    expect(permissionForRoute('PUT', '/api/fulfillment/replenishment/rules')).toBe(permissionForRoute('POST', '/api/fulfillment/replenishment/bulk-draft-po'))
    expect(permissionForRoute('PUT', '/api/fulfillment/replenishment/rules/:productId')).toMatch(/replenishment/)
  })
})
