/**
 * Claude tools for fulfilment, PR 8 — reordering, through the one door (call-tool.ts) on real SQL (PGlite, production schema):
 * set-reorder-settings, set-retail-event and run-supply-scenario. Each: the preview, the run a person's yes starts, its undo,
 * what is refused, and who decides.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))

import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'
import { getTool } from '../tool-registry.js'
import type { ToolChange } from '../tool-types.js'

const USER = 'test-user-pr8'
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const principal = (permissions: string[]): UserPrincipal => ({ kind: 'user', userId: USER, label: 'PR 8 test', permissions: { isOwner: false, permissions: new Set(permissions) }, workspace: business, via: 'claude' })
const everything = principal([...Object.values(FEATURES), ...Object.values(FIELDS)])
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
type Args = Record<string, unknown>
type Out = { ok: boolean; error?: string; preview?: any; data?: any; change?: ToolChange }
const ask = async (tool: string, args: Args, who = everything) => (await callTool(who, tool, args)).raw as Out
const execute = async (tool: string, args: Args, approvedPreview: unknown) => (await executeTool(everything, tool, args, { approvedPreview })).raw as Out
async function run(tool: string, args: Args) {
  const asked = await ask(tool, args)
  expect(asked.ok, asked.error).toBe(true)
  const done = await execute(tool, args, asked.preview)
  expect(done.ok, done.error).toBe(true)
  return { asked, done, change: done.change! }
}
async function refused(tool: string, args: Args, who = everything) {
  const asked = await ask(tool, args, who)
  expect(asked.ok, JSON.stringify(asked.preview)).toBe(false)
  return asked.error!
}
async function undoOf(tool: string, change: ToolChange) {
  const definition = getTool(tool)!
  expect(await inside(async () => definition.undo!.current(change))).toEqual(change.after)
  return definition.undo!.request(change)
}
async function undo(tool: string, change: ToolChange) {
  const request = await undoOf(tool, change)
  if ('refusal' in request) throw new Error(request.refusal)
  return run(request.tool, request.args)
}
import { personLocked } from '../person-locks.js'

const ids = { jacket: '', boots: '', supplier: '', other: '', calendar: '', sale: '' }
const db = () => database.client
const rule = (productId: string) => inside(async () => db().replenishmentRule.findFirst({ where: { productId } }))
const version = async (productId: string) => (await rule(productId))?.updatedAt.toISOString() ?? null
const orders = () => inside(async () => db().purchaseOrder.count())

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    for (const [key, sku] of [['jacket', 'PR8-JACKET'], ['boots', 'PR8-BOOTS']] as const) ids[key] = (await db().product.create({ data: { sku, name: sku, basePrice: '10.00', productType: key === 'jacket' ? 'JACKET' : 'BOOT', status: 'ACTIVE' } })).id
    ids.supplier = (await db().supplier.create({ data: { name: 'Leather Co' } })).id
    ids.other = (await db().supplier.create({ data: { name: 'No Link Co' } })).id
    await db().supplierProduct.create({ data: { supplierId: ids.supplier, productId: ids.jacket, costCents: 4000 } })
    const day = { startDate: new Date('2026-12-20'), endDate: new Date('2026-12-21') }
    ids.calendar = (await db().retailEvent.create({ data: { name: 'Black Friday', ...day, source: 'INDUSTRY_CAL' } })).id
    ids.sale = (await db().retailEvent.create({ data: { name: 'Priced sale', ...day, source: 'CUSTOM', priceActions: { create: [{ action: 'PERCENT_OFF', value: 10 }] } } as never })).id
    await db().replenishmentRecommendation.create({ data: { productId: ids.jacket, sku: 'PR8-JACKET', urgency: 'HIGH', status: 'ACTIVE', needsReorder: true, reorderQuantity: 10, reorderPoint: 20, velocity: 2, velocitySource: 'TRAILING', leadTimeDays: 10, leadTimeSource: 'FALLBACK', safetyDays: 5, effectiveStock: 5, totalAvailable: 5, inboundWithinLeadTime: 0, unitCostCents: 4000 } as never })
  })
}, 180_000)
afterAll(async () => { await database?.close() }, 30_000)

describe('set-reorder-settings', () => {
  it('the low level: saved, shown from and to, and put back; it follows the switch', async () => {
    const args = { action: 'low-level', items: [{ productId: ids.jacket, version: null, minStock: 4 }] }
    expect(personLocked('set-reorder-settings', args)).toBe(false)
    const { asked, change } = await run('set-reorder-settings', args)
    expect(asked.preview.products).toEqual([{ productId: ids.jacket, sku: 'PR8-JACKET', version: null, changes: { minStock: { from: null, to: 4 } } }])
    expect(await rule(ids.jacket)).toMatchObject({ minStock: 4, reorderPoint: null, autoTriggerEnabled: true })
    await undo('set-reorder-settings', change)
    expect((await rule(ids.jacket))!.minStock).toBeNull()
  })

  it('reorder point, units and supplier: a person always decides; the undo waits for a person too', async () => {
    const args = { action: 'reorder', items: [{ productId: ids.jacket, reorderPoint: 30, reorderQuantity: 60, supplierId: ids.supplier }] }
    expect(personLocked('set-reorder-settings', args)).toBe(true)
    const before = await orders()
    const { asked, change } = await run('set-reorder-settings', args)
    expect(asked.preview.products[0].changes).toEqual({ reorderPoint: { from: null, to: 30 }, reorderQuantity: { from: null, to: 60 }, supplier: { from: null, to: 'Leather Co' } })
    expect(asked.preview.summary).toContain('can then buy more')
    expect(await rule(ids.jacket)).toMatchObject({ reorderPoint: 30, reorderQuantity: 60, preferredSupplierId: ids.supplier })
    const back = await undoOf('set-reorder-settings', change)
    expect('args' in back && personLocked('set-reorder-settings', back.args)).toBe(true)
    await undo('set-reorder-settings', change)
    expect(await rule(ids.jacket)).toMatchObject({ reorderPoint: null, reorderQuantity: null, preferredSupplierId: null })
    expect(await orders()).toBe(before)
  })

  it('the low-level action cannot carry a reorder point in, and no action takes the automatic order switch', async () => {
    expect(await refused('set-reorder-settings', { action: 'low-level', items: [{ productId: ids.jacket, minStock: 4, reorderPoint: 90 }] })).toContain('reorderPoint needs the other action')
    expect(await refused('set-reorder-settings', { action: 'reorder', items: [{ productId: ids.jacket, minStock: 4 }] })).toContain('minStock needs the other action')
    for (const key of ['autoTriggerEnabled', 'isActive', 'isManufactured', 'safetyStockDays']) {
      await expect(ask('set-reorder-settings', { action: 'reorder', items: [{ productId: ids.jacket, reorderPoint: 9, [key]: true }] }), key).rejects.toThrow()
    }
  })

  it('refused: an old version, a supplier that does not supply it, the same product twice, nothing new', async () => {
    await run('set-reorder-settings', { action: 'low-level', items: [{ productId: ids.boots, minStock: 1 }] })
    expect(await refused('set-reorder-settings', { action: 'low-level', items: [{ productId: ids.boots, version: null, minStock: 2 }] })).toContain('changed since you read them')
    expect((await ask('set-reorder-settings', { action: 'low-level', items: [{ productId: ids.boots, version: await version(ids.boots), minStock: 2 }] })).ok).toBe(true)
    expect(await refused('set-reorder-settings', { action: 'reorder', items: [{ productId: ids.jacket, supplierId: ids.other }] })).toContain('No Link Co does not supply PR8-JACKET')
    expect(await refused('set-reorder-settings', { action: 'reorder', items: [{ productId: ids.jacket, supplierId: 'nope' }] })).toBe('Supplier not found')
    expect(await refused('set-reorder-settings', { action: 'low-level', items: [{ productId: ids.boots, minStock: 2 }, { productId: ids.boots, minStock: 3 }] })).toContain('named twice')
    expect(await refused('set-reorder-settings', { action: 'low-level', items: [{ productId: ids.boots, minStock: 1 }] })).toContain('Nothing to change')
    expect(await refused('set-reorder-settings', { action: 'low-level', items: [{ productId: 'nope', minStock: 1 }] })).toBe('Product not found')
  })

  it('a save in between stops the run: the approved numbers are not written over it', async () => {
    const args = { action: 'low-level', items: [{ productId: ids.boots, minStock: 8 }] }
    const asked = await ask('set-reorder-settings', args)
    await inside(async () => db().replenishmentRule.updateMany({ where: { productId: ids.boots }, data: { minStock: 5 } }))
    const done = await execute('set-reorder-settings', args, asked.preview)
    expect(done).toMatchObject({ ok: false, error: expect.stringContaining('changed since you approved it') })
    expect((await rule(ids.boots))!.minStock).toBe(5)
  })
})

describe('set-retail-event', () => {
  const event = (id: string) => inside(async () => db().retailEvent.findUnique({ where: { id } }))
  const made = { action: 'create', name: 'Winter sale', startDate: '2026-12-20', endDate: '2026-12-22', expectedLift: 2.5, productType: 'JACKET' }

  it('create, change and delete, each with its undo; a person always decides', async () => {
    for (const action of ['create', 'change', 'delete']) expect(personLocked('set-retail-event', { action })).toBe(true)
    const { asked, done, change } = await run('set-retail-event', made)
    expect(asked.preview.summary).toContain('2.5 times the normal sales of 1 product,')
    const eventId = done.data.eventId as string
    expect(await event(eventId)).toMatchObject({ name: 'Winter sale', source: 'CUSTOM', productType: 'JACKET', isActive: true, prepLeadTimeDays: 30 })

    const edited = await run('set-retail-event', { action: 'change', eventId, expectedLift: 4, isActive: false, channel: 'ebay' })
    expect(edited.asked.preview.changes).toEqual({ channel: { from: null, to: 'EBAY' }, expectedLift: { from: 2.5, to: 4 }, isActive: { from: true, to: false } })
    await undo('set-retail-event', edited.change)
    const back = (await event(eventId))!
    expect([Number(back.expectedLift), back.isActive, back.channel]).toEqual([2.5, true, null])

    const gone = await run('set-retail-event', { action: 'delete', eventId })
    expect(gone.asked.preview.summary).toContain('deleted for good')
    expect(await event(eventId)).toBeNull()
    const again = await undo('set-retail-event', gone.change)
    expect(again.done.data.eventId).not.toBe(eventId)
    expect(await event(again.done.data.eventId)).toMatchObject({ name: 'Winter sale', productType: 'JACKET' })

    await run('set-retail-event', { action: 'delete', eventId: again.done.data.eventId })
    const request = getTool('set-retail-event')!.undo!.request(change)
    expect(request).toEqual({ tool: 'set-retail-event', args: { action: 'delete', eventId } })
  })

  it('refused: events that are not own, wrong days, fields of another action, an old version', async () => {
    expect(await refused('set-retail-event', { action: 'change', eventId: ids.calendar, expectedLift: 3 })).toContain('it is a calendar event')
    expect(await refused('set-retail-event', { action: 'delete', eventId: ids.sale })).toContain('it sets sale prices')
    expect(await event(ids.sale)).not.toBeNull()
    expect(await refused('set-retail-event', { ...made, endDate: '2026-12-01' })).toContain('on or after startDate')
    expect(await refused('set-retail-event', { ...made, endDate: '2026-12-40' })).toContain('not a real date')
    expect(await refused('set-retail-event', { action: 'create', name: 'X', startDate: '2026-12-20', endDate: '2026-12-21' })).toContain('needs expectedLift')
    expect(await refused('set-retail-event', { action: 'delete', eventId: ids.calendar, name: 'X' })).toContain('not for delete')
    expect(await refused('set-retail-event', { action: 'delete', eventId: 'nope' })).toBe('Event not found')
    const { done } = await run('set-retail-event', made)
    expect(await refused('set-retail-event', { action: 'change', eventId: done.data.eventId, version: '2026-01-01T00:00:00.000Z', name: 'Y' })).toContain('changed since you read it')
  })

  it('a change in between stops an approved delete', async () => {
    const { done } = await run('set-retail-event', { ...made, name: 'Spring' })
    const args = { action: 'delete', eventId: done.data.eventId }
    const asked = await ask('set-retail-event', args)
    await inside(async () => db().retailEvent.update({ where: { id: args.eventId }, data: { name: 'Spring, edited' } }))
    expect((await execute('set-retail-event', args, asked.preview)).error).toContain('changed since you approved it')
    expect(await event(args.eventId)).not.toBeNull()
  })
})

describe('run-supply-scenario', () => {
  it('make, run and change; no suggestion, setting or order moves; only the change has an undo', async () => {
    const real = () => inside(async () => [await db().replenishmentRecommendation.findMany(), await db().replenishmentRule.findMany(), await db().purchaseOrder.count()])
    const before = await real()
    const { done, change } = await run('run-supply-scenario', { action: 'create', kind: 'promotional_uplift', name: 'Twice', params: { upliftPct: 100 } })
    const scenarioId = done.data.scenarioId as string
    const row = () => inside(async () => db().scenario.findUnique({ where: { id: scenarioId }, include: { runs: true } }))
    expect(await row()).toMatchObject({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100 }, horizonDays: 90, isSaved: true, runs: [] })
    expect(await undoOf('run-supply-scenario', change)).toHaveProperty('refusal')

    const ran = await run('run-supply-scenario', { action: 'run', scenarioId })
    expect(ran.done.data.summary).toMatchObject({ recsAffected: 1 })
    expect((await row())!.runs).toMatchObject([{ id: ran.done.data.runId, status: 'SUCCESS' }])

    const edited = await run('run-supply-scenario', { action: 'change', scenarioId, horizonDays: 30, params: { upliftPct: 50, fromDate: '2026-12-20' } })
    expect(edited.asked.preview.changes).toEqual({ horizonDays: { from: 90, to: 30 }, upliftPct: { from: 100, to: 50 }, fromDate: { from: null, to: '2026-12-20' } })
    await undo('run-supply-scenario', edited.change)
    expect(await row()).toMatchObject({ horizonDays: 90, params: { upliftPct: 100 } })
    expect((await row())!.params).not.toHaveProperty('fromDate')
    const cleared = await run('run-supply-scenario', { action: 'change', scenarioId, params: { fromDate: '2026-12-20' } })
    const away = await run('run-supply-scenario', { action: 'change', scenarioId, params: { fromDate: null } })
    expect(away.asked.preview.changes).toEqual({ fromDate: { from: '2026-12-20', to: null } })
    expect(cleared.done.ok).toBe(true)
    expect(await real()).toEqual(before)
  })

  it('the cost of a run shows only to a person who may see costs', async () => {
    const { done } = await run('run-supply-scenario', { action: 'create', kind: 'PROMOTIONAL_UPLIFT', name: 'Costs', params: { upliftPct: 100 } })
    const args = { action: 'run', scenarioId: done.data.scenarioId }
    const noMoney = principal(Object.values(FEATURES))
    const seen = async (who: UserPrincipal) => JSON.stringify((await executeTool(who, 'run-supply-scenario', args, { approvedPreview: (await ask('run-supply-scenario', args)).preview })).visible)
    expect(await seen(everything)).toContain('totalCostDeltaCents')
    expect(await seen(noMoney)).not.toContain('totalCostDeltaCents')
  })

  it('refused: a param of another kind, nothing asked, an unknown supplier or what-if, the wrong fields', async () => {
    const base = { action: 'create', name: 'X' }
    expect(await refused('run-supply-scenario', { ...base, kind: 'SUPPLIER_SWAP', params: { upliftPct: 5 } })).toContain('Unknown param for SUPPLIER_SWAP')
    expect(await refused('run-supply-scenario', { ...base, kind: 'SUPPLIER_SWAP', params: {} })).toContain('needs params.targetSupplierId')
    expect(await refused('run-supply-scenario', { ...base, kind: 'SUPPLIER_SWAP', params: { targetSupplierId: 'nope' } })).toBe('Supplier not found')
    expect(await refused('run-supply-scenario', { action: 'run', scenarioId: 'nope' })).toBe('Scenario not found')
    expect(await refused('run-supply-scenario', { action: 'run', scenarioId: 'nope', name: 'X' })).toContain('not for run')
  })
})

describe('who may ask', () => {
  it('only a person who may run replenishment', async () => {
    const reader = principal([FEATURES.aiRun, FEATURES.replenishmentView])
    for (const [tool, args] of [['set-reorder-settings', { action: 'low-level', items: [{ productId: ids.jacket, minStock: 1 }] }], ['set-retail-event', { action: 'delete', eventId: ids.calendar }], ['run-supply-scenario', { action: 'run', scenarioId: 'x' }]] as const) {
      await expect(ask(tool, args as Args, reader), tool).rejects.toThrow()
    }
  })
})
