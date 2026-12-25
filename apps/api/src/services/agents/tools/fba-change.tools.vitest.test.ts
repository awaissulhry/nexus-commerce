/**
 * Claude tools for fulfilment, PR 5 — the FBA changes on real SQL (PGlite, production schema).
 *
 *   the dry run      writes nothing: every table holds the same rows after it
 *   the same change  as the page makes, with the person who approved as the actor (by e-mail, as the page)
 *   never            a rule switched on, a limit raised (also through "change"), FBA Auto on, a scale weight or a scan
 *                    made up, sealed cases opened by "save", an FBA quantity changed
 *   undo             the old state back, or a refusal that says why
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

// Each test compares every row of all 600 tables before and after a call, several times: 10 seconds are not enough on a busy machine.
vi.setConfig({ testTimeout: 60_000 })

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})

const s = vi.hoisted(() => ({ account: '' }))
vi.mock('../../../lib/amazon-sp-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/amazon-sp-client.js')>()),
  amazonAccount: vi.fn(async () => ({ id: s.account })),
}))

import { callTool, type UserPrincipal } from '../call-tool.js'
import { getTool } from '../tool-registry.js'
import { flushSupplyRechecks } from '../../supply/supply-change.service.js'
import { argumentsRefusal } from '../tool-arguments.js'
import type { ToolChange, ToolResult } from '../tool-types.js'
import { LOWERED_LIMITS } from './fba-change.tools.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
type Any = Record<string, any>
const MAIL = 'approver.login@example.test'
const ids = { user: '', main: '', fba: '', boots: '', cap: '', rule: '', plan: '', shipment: '', whole: '', proposal: '' }
const DAY = 86_400_000
const ctx = () => ({ userId: ids.user, isOwner: true, can: () => true, via: 'claude' as const })
async function call(name: string, raw: Any, mode: 'handler' | 'execute'): Promise<ToolResult> {
  const tool = getTool(name)!
  const args = tool.input.parse(raw) as Any
  return inside(() => tool[mode]!(args, ctx() as never))
}
const dry = async (name: string, raw: Any): Promise<Any> => { const out = await call(name, raw, 'handler'); expect(out.ok, out.error).toBe(true); return out.preview as Any }
const refused = async (name: string, raw: Any) => {
  const before = await everything()
  const out = [await call(name, raw, 'handler'), await call(name, raw, 'execute')]
  for (const o of out) expect(o.ok, JSON.stringify(o)).toBe(false)
  expect(await everything()).toEqual(before)
  return out[0].error!
}
/** As approved: the dry run (writes nothing), then the change. */
async function run(name: string, raw: Any): Promise<{ data: Any; change: ToolChange; preview: Any }> {
  const before = await everything()
  const preview = await dry(name, raw)
  expect(await everything()).toEqual(before)
  const out = await call(name, raw, 'execute')
  expect(out.ok, out.error).toBe(true)
  return { data: out.data as Any, change: out.change!, preview }
}
/** undo-change: what is there now is what the change left, then the inverse request runs. */
async function undo(name: string, change: ToolChange) {
  const contract = getTool(name)!.undo!
  expect(await inside(() => contract.current(change, ctx() as never))).toEqual(change.after)
  const request = await contract.request(change, ctx() as never)
  if ('refusal' in request) return request.refusal
  return run(request.tool, request.args as Any)
}
async function everything(): Promise<Record<string, string>> {
  // The supply recheck of an earlier step waits a few seconds: it runs now, not between two looks at the tables.
  await flushSupplyRechecks()
  const tables = (await database.db.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows
  const out: Record<string, string> = {}
  for (const { t } of tables) out[t] = (await database.db.query<{ h: string }>(`SELECT count(*)::text || ':' || coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS h FROM "${t}" x`)).rows[0].h
  return out
}
const db = () => database.client
const proposalOf = (id: string) => inside(() => db().fbaAutomationProposal.findUniqueOrThrow({ where: { id } })) as Promise<Any>
const ruleOf = (id: string) => inside(() => db().fbaAutomationRule.findUniqueOrThrow({ where: { id } })) as Promise<Any>
const line = (productId: string, sku: string, units: number) => ({ productId, sku, cases: [], looseUnits: units, units, snapshotId: null, skipped: false, proposedUnits: units })
let day = 0
const newProposal = (units = 12) => inside(async () => (await db().fbaAutomationProposal.create({ data: {
  ruleId: ids.rule, market: 'IT', fromLocationId: ids.main, runDay: new Date(Date.UTC(2026, 0, ++day)), lines: [line(ids.boots, 'TEST-BOOTS', units), line(ids.cap, 'TEST-CAP', 3)], units: units + 3, skus: 2, expiresAt: new Date(Date.now() + DAY),
} as never })).id)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const d = db()
    ids.user = (await d.userProfile.create({ data: { email: MAIL, displayName: 'Anna Rossi' } as never })).id
    const warehouse = await d.warehouse.create({ data: { code: 'TEST-MAIN', name: 'Main', addressLine1: 'Via Test 1', city: 'Testville', postalCode: '00000', country: 'IT', isDefault: true } })
    ids.main = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-MAIN', name: 'Main warehouse', warehouseId: warehouse.id } })).id
    ids.fba = (await d.stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'AMAZON-EU-FBA', name: 'Amazon FBA', servesMarketplaces: ['IT'] } })).id
    await d.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'TEST-MKT-IT' } as never })
    s.account = (await d.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'test', externalAccountId: 'TEST-SELLER', isActive: true } as never })).id
    const product = async (sku: string) => {
      const p = await d.product.create({ data: { sku, name: `Test ${sku}`, basePrice: '100.00', totalStock: 100, costPrice: '10' } as never })
      await d.stockLevel.create({ data: { productId: p.id, locationId: ids.main, quantity: 100, reserved: 0, available: 100 } })
      await d.stockLevel.create({ data: { productId: p.id, locationId: ids.fba, quantity: 7, reserved: 0, available: 7 } })
      return p.id
    }
    ids.boots = await product('TEST-BOOTS')
    ids.cap = await product('TEST-CAP')
    ids.rule = (await d.fbaAutomationRule.create({ data: { name: 'Italy nightly', level: 'PROPOSE', market: 'IT', fromLocationIds: [ids.main], trigger: { reorderPoint: true, unitsAtOrBelow: null, coverAtOrBelowDays: null }, limits: { sendUnits: 200 }, maxUnitsPerSku: 50, createdBy: 'auto' } as never })).id
    ids.plan = (await d.fbaInboundPlanV2.create({ data: { name: 'Test send', planId: 'wf-test', status: 'WAITING_FOR_CHOICE', currentStep: 'CONFIRM', source: 'matrix', marketplaceId: 'TEST-MKT-IT', sourceLocationId: ids.main, createdBy: MAIL, lines: { create: [{ productId: ids.boots, quantity: 20, msku: 'TEST-BOOTS' }] } } as never })).id
    const shipment = async (shipmentId: string, received: number) => (await d.fBAShipment.create({ data: { shipmentId, status: 'CLOSED', destinationFC: 'MXP5', planRowId: ids.plan, amazonShipmentId: `sh-${shipmentId}`, sourceLocationId: ids.main, shippedAt: new Date(Date.now() - 10 * DAY), amazonStatus: 'CLOSED', receivedSyncedAt: new Date(), items: { create: [{ productId: ids.boots, quantitySent: 20, quantityReceived: received, quantityShippedAmazon: 20, msku: 'TEST-BOOTS', receivedAt: new Date(Date.now() - 3 * DAY) }] } } as never })).id
    ids.shipment = await shipment('FBA15SHORT', 17)
    ids.whole = await shipment('FBA15WHOLE', 20)
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('decide-fba-proposal', () => {
  it('approve puts the units in the draft, as the page; undo takes them out and the proposal waits again', async () => {
    const id = await newProposal()
    const { data, change, preview } = await run('decide-fba-proposal', { action: 'Approve', proposalId: id })
    expect(preview).toMatchObject({ summary: expect.stringContaining('15 units of 2 SKUs'), lines: [{ sku: 'TEST-BOOTS', units: 12 }, { sku: 'TEST-CAP', units: 3 }] })
    expect(await proposalOf(id)).toMatchObject({ status: 'APPROVED', planId: data.planId, decidedBy: MAIL })
    expect(await inside(() => db().fbaInboundPlanV2.findUniqueOrThrow({ where: { id: data.planId }, select: { status: true, lines: { select: { quantity: true, reservationId: true }, orderBy: { quantity: 'asc' } } } })))
      .toEqual({ status: 'DRAFT', lines: [{ quantity: 3, reservationId: null }, { quantity: 12, reservationId: null }] })
    // A second proposal with the same SKUs: they stay as the draft has them.
    expect(await refused('decide-fba-proposal', { action: 'approve', proposalId: await newProposal() })).toContain('already in the open draft')
    expect((await undo('decide-fba-proposal', change) as Any).data).toMatchObject({ takenOut: ['TEST-BOOTS', 'TEST-CAP'] })
    expect((await proposalOf(id)).status).not.toBe('APPROVED')
  })

  it('edit and skip need a reason; edit has no undo; a decided proposal, an unknown SKU and the emergency stop are refused', async () => {
    const id = await newProposal()
    expect(await refused('decide-fba-proposal', { action: 'skip', proposalId: id })).toContain('reason is required')
    expect(await refused('decide-fba-proposal', { action: 'edit', proposalId: id, reason: 'x', lines: [{ productId: 'nope', units: 1 }] })).toContain('not on this proposal')
    const edit = await run('decide-fba-proposal', { action: 'edit', proposalId: id, reason: 'Fewer boots', lines: [{ productId: ids.boots, units: 5 }] })
    expect(edit.preview.changes).toEqual({ 'TEST-BOOTS': { from: 12, to: 5 } })
    expect((await proposalOf(id)).lines[0]).toMatchObject({ units: 5, proposedUnits: 12, editReason: 'Fewer boots' })
    expect(await undo('decide-fba-proposal', edit.change)).toContain('change it in Nexus')
    await inside(async () => (await import('../../fba-automation/settings.service.js')).saveFbaSettings({ fbaAutoKill: true }, { actor: 'x', userId: null, isOwner: true }))
    expect(await refused('decide-fba-proposal', { action: 'approve', proposalId: id })).toContain('emergency stop')
    await inside(async () => (await import('../../fba-automation/settings.service.js')).saveFbaSettings({ fbaAutoKill: false }, { actor: 'x', userId: null, isOwner: true }))
    await run('decide-fba-proposal', { action: 'skip', proposalId: id, reason: 'No caps', productIds: [ids.cap] })
    expect(await refused('decide-fba-proposal', { action: 'edit', proposalId: id, reason: 'x', lines: [{ productId: ids.cap, units: 9 }] })).toContain('was skipped')
    const skip = await run('decide-fba-proposal', { action: 'skip', proposalId: id, reason: 'Not this week' })
    expect(skip.data.status).toBe('SKIPPED')
    expect(await refused('decide-fba-proposal', { action: 'skip', proposalId: id, reason: 'again' })).toContain('SKIPPED')
  })
})

describe('set-fba-rule — Claude only lowers', () => {
  const limits = async (): Promise<Any> => (await inside(async () => (await import('../../fba-automation/auto-limits.service.js')).readLimits())).limits
  it('every limit of the business: one above what holds now is refused, one below is saved; a person raises it again', async () => {
    for (const key of LOWERED_LIMITS) {
      const now = (await limits())[key]
      expect(await refused('set-fba-rule', { action: 'limits', limits: { [key]: now + 1 } }), key).toContain('Claude only lowers a limit')
    }
    const now = await limits()
    const { change, preview } = await run('set-fba-rule', { action: 'limits', limits: { sendUnits: now.sendUnits - 1 } })
    expect(preview.changes).toEqual({ sendUnits: { from: now.sendUnits, to: now.sendUnits - 1 } })
    expect(await limits()).toEqual({ ...now, sendUnits: now.sendUnits - 1 })
    expect(await undo('set-fba-rule', change)).toContain('a person does that in Nexus')
    // A mix: one lower and one higher is refused whole.
    expect(await refused('set-fba-rule', { action: 'limits', limits: { sendUnits: 1, sendBoxes: now.sendBoxes + 1 } })).toContain('would raise')
  })

  it('a rule: its own limit cannot go up through "change", also not up to the business\'s; the other limits stay', async () => {
    for (const raise of [{ limits: { sendUnits: 201 } }, { maxUnitsPerSku: 51 }]) {
      expect(await refused('set-fba-rule', { action: 'change', ruleId: ids.rule, rule: raise })).toContain('Claude only lowers a limit')
    }
    const { preview } = await run('set-fba-rule', { action: 'change', ruleId: ids.rule, rule: { limits: { sendBoxes: 2 }, maxUnitsPerSku: 40 } })
    expect(preview.summary).toContain('Its level stays PROPOSE')
    expect(await ruleOf(ids.rule)).toMatchObject({ limits: { sendUnits: 200, sendBoxes: 2 }, maxUnitsPerSku: 40, level: 'PROPOSE' })
    expect(await refused('set-fba-rule', { action: 'change', ruleId: ids.rule, rule: { limits: { sendBoxes: 3 } } })).toContain('would raise')
  })

  it('the level, the own stock floor, FBA Auto, the emergency stop and an empty limit are no arguments at all', () => {
    const { input } = getTool('set-fba-rule')!
    const bad: Any[] = [
      { action: 'change', ruleId: 'r', rule: { level: 'AUTO' } }, { action: 'create', rule: { name: 'x', expectUpdatedAt: 'x' } },
      { action: 'limits', limits: { ownFloorDays: 1 } }, { action: 'limits', limits: { sendUnits: null } }, { action: 'change', ruleId: 'r', rule: { maxUnitsPerSku: null } },
      { action: 'settings', settings: { fbaAutoKill: false } }, { action: 'settings', settings: { safetyDays: null } }, { action: 'limits', limits: { sendUnits: '' } }, { action: 'settings', settings: { fbaAutoCapCents: 1 } }, { action: 'change', ruleId: 'r', rule: { limits: null } },
    ]
    // One level up Claude's door refuses a name the tool does not take.
    expect(argumentsRefusal(getTool('set-fba-rule')!, { action: 'change', ruleId: 'r', level: 'AUTO' }, getTool)).toContain('does not take the argument level')
    for (const args of bad) expect(input.safeParse(args).success, JSON.stringify(args)).toBe(false)
  })

  it('create makes it OFF; undo deletes it; a deleted rule does not come back; settings go and come back', async () => {
    const made = await run('set-fba-rule', { action: 'create', rule: { name: 'Boots to Italy', scope: 'SKU', market: 'it', from: ['TEST-MAIN'], productIds: [ids.boots] } })
    expect(await ruleOf(made.data.ruleId)).toMatchObject({ level: 'OFF', fromLocationIds: [ids.main], createdBy: MAIL })
    expect(await refused('set-fba-rule', { action: 'create', rule: { name: 'Boots to Italy', market: 'IT' } })).toContain('exists')
    expect(await refused('set-fba-rule', { action: 'create', rule: { name: 'Nowhere', market: 'IT', from: ['NOPE'] } })).toContain('NOPE')
    const renamed = await run('set-fba-rule', { action: 'change', ruleId: made.data.ruleId, rule: { name: 'Boots, Italy' } })
    await undo('set-fba-rule', renamed.change)
    expect((await ruleOf(made.data.ruleId)).name).toBe('Boots to Italy')
    const gone = await undo('set-fba-rule', made.change) as Any
    expect(gone.preview.warning).toContain('cannot be undone')
    expect((await ruleOf(made.data.ruleId)).deletedAt).not.toBeNull()
    expect(await undo('set-fba-rule', gone.change)).toContain('does not come back')
    const settings = await run('set-fba-rule', { action: 'settings', settings: { safetyDays: 3 } })
    const old = settings.preview.changes.safetyDays.from
    expect((await undo('set-fba-rule', settings.change) as Any).preview.changes).toEqual({ safetyDays: { from: 3, to: old } })
  })
})

describe('set-case-sizes', () => {
  it('saves the full list and puts it back; a size with sealed cases needs open-cases; FBA quantities never move', async () => {
    const amazon = () => inside(() => db().stockLevel.findMany({ where: { locationId: ids.fba }, select: { quantity: true } }))
    const first = await run('set-case-sizes', { action: 'save', productIds: [ids.boots], sizes: [{ unitsPerCase: 6, weightKg: 4 }, { unitsPerCase: 12 }], prepOwner: 'seller', labelOwner: 'SELLER' })
    expect(first.preview.products).toEqual([{ sku: 'TEST-BOOTS', changes: {
      sizes: { from: [], to: [{ unitsPerCase: 12, lengthCm: null, widthCm: null, heightCm: null, weightKg: null }, { unitsPerCase: 6, lengthCm: null, widthCm: null, heightCm: null, weightKg: 4 }] },
      prepOwner: { from: null, to: 'SELLER' }, labelOwner: { from: null, to: 'SELLER' },
    } }])
    expect(await undo('set-case-sizes', first.change)).toContain('not set')
    const second = await run('set-case-sizes', { action: 'save', productIds: [ids.boots], sizes: [{ unitsPerCase: 12 }] })
    expect(second.preview.warnings).toEqual(['Case sizes not on the new list go away: TEST-BOOTS (6).'])
    await undo('set-case-sizes', second.change)
    const sizes = () => inside(() => db().productCaseSize.findMany({ where: { productId: ids.boots }, orderBy: { unitsPerCase: 'asc' }, select: { id: true, unitsPerCase: true } }))
    expect((await sizes()).map((s) => s.unitsPerCase)).toEqual([6, 12])
    await inside(async () => {
      const level = await db().stockLevel.findFirstOrThrow({ where: { productId: ids.boots, locationId: ids.main } })
      await db().stockCaseCount.create({ data: { stockLevelId: level.id, caseSizeId: (await db().productCaseSize.findFirstOrThrow({ where: { productId: ids.boots, unitsPerCase: 6 } })).id, cases: 2 } as never })
    })
    expect(await refused('set-case-sizes', { action: 'save', productIds: [ids.boots], sizes: [{ unitsPerCase: 12 }] })).toContain('TEST-BOOTS: 2 sealed cases of 6 at TEST-MAIN')
    const opened = await run('set-case-sizes', { action: 'open-cases', productIds: [ids.boots], sizes: [{ unitsPerCase: 12 }] })
    expect(opened.preview.opened).toEqual([{ sku: 'TEST-BOOTS', warehouse: 'TEST-MAIN', unitsPerCase: 6, cases: 2 }])
    expect(await refused('set-case-sizes', { action: 'open-cases', productIds: [ids.boots], sizes: [{ unitsPerCase: 24 }] })).toContain('use action save')
    expect(await amazon()).toEqual([{ quantity: 7 }, { quantity: 7 }])
    expect(getTool('set-case-sizes')!.trustCeilingFor!({ action: 'open-cases' })).toMatchObject({ level: 'ask' })
    expect(getTool('set-case-sizes')!.trustCeilingFor!({ action: 'save' })).toBeNull()
  })

  it('the template: one product, all five values', async () => {
    const template = { unitsPerCase: 10, lengthCm: 60, widthCm: 40, heightCm: 40, weightKg: 11 }
    expect(await refused('set-case-sizes', { action: 'template', productIds: [ids.cap, ids.boots], template })).toContain('one product')
    const set = await run('set-case-sizes', { action: 'template', productIds: [ids.cap], template })
    expect(set.preview.changes.template).toEqual({ from: null, to: template })
    const next = await run('set-case-sizes', { action: 'template', productIds: [ids.cap], template: { ...template, weightKg: 12 } })
    expect((await undo('set-case-sizes', next.change) as Any).preview.changes.template.to).toEqual(template)
  })
})

describe('set-fba-boxes', () => {
  it('kept as typed and never as scanned; changed, closed and put back; never over the send\'s units', async () => {
    const box = async (n: number) => inside(() => db().fbaPackedBox.findFirstOrThrow({ where: { planId: ids.plan, boxNumber: n } })) as Promise<Any>
    const open = await run('set-fba-boxes', { action: 'open', planId: ids.plan, contents: [{ productId: ids.boots, units: 8 }], weightKg: 9.5 })
    expect(open.data).toMatchObject({ boxNumber: 1, units: 8, weightKg: 9.5, weightSource: 'TYPED' })
    const stored = await box(1)
    expect(stored).toMatchObject({ packedBy: MAIL, weightVerified: false })
    expect(JSON.stringify(stored.contents)).not.toMatch(/SCAN/i)
    expect(await undo('set-fba-boxes', open.change)).toContain('stays in the list')
    expect(await refused('set-fba-boxes', { action: 'change', planId: ids.plan, boxNumber: 1, contents: [{ productId: ids.boots, units: 21 }] })).toContain('at most 20')
    const change = await run('set-fba-boxes', { action: 'change', planId: ids.plan, boxNumber: 1, contents: [{ productId: ids.boots, units: 10 }] })
    expect(change.preview.changes).toEqual({ contents: { from: { 'TEST-BOOTS': 8 }, to: { 'TEST-BOOTS': 10 } } })
    await undo('set-fba-boxes', change.change)
    const close = await run('set-fba-boxes', { action: 'close', planId: ids.plan, boxNumber: 1 })
    expect((await box(1)).packedAt).not.toBeNull()
    expect(await refused('set-fba-boxes', { action: 'change', planId: ids.plan, boxNumber: 1, contents: [] })).toContain('reopen it')
    await undo('set-fba-boxes', close.change)
    expect((await box(1)).packedAt).toBeNull()
  })

  it('a scale weight is never overwritten by a typed one; another person\'s open box is refused', async () => {
    await inside(() => db().fbaPackedBox.updateMany({ where: { planId: ids.plan, boxNumber: 1 }, data: { weightVerified: true, weightSource: 'SCALE', scaleProofId: 'test-scale-photo' } as never }))
    expect(await refused('set-fba-boxes', { action: 'change', planId: ids.plan, boxNumber: 1, weightKg: 8 })).toContain('weighed on a scale')
    await inside(() => db().fbaPackedBox.updateMany({ where: { planId: ids.plan, boxNumber: 1 }, data: { packedBy: 'other.login@example.test' } as never }))
    const out = await call('set-fba-boxes', { action: 'change', planId: ids.plan, boxNumber: 1, contents: [{ productId: ids.boots, units: 9 }] }, 'execute')
    expect(out.ok).toBe(false)
    expect(out.error).not.toContain('other.login@example.test')
  })
})

describe('update-fba-claim', () => {
  it('draft, change, file and close, each on the version read; nothing to claim is refused', async () => {
    expect(await refused('update-fba-claim', { action: 'draft', shipmentId: ids.whole })).toContain('nothing to claim')
    expect(await refused('update-fba-claim', { action: 'file', shipmentId: ids.shipment, caseId: '12345678' })).toContain('draft it first')
    const draft = await run('update-fba-claim', { action: 'draft', shipmentId: ids.shipment })
    expect(draft.preview).toMatchObject({ summary: expect.stringContaining('3 units are missing'), lines: [{ sku: 'TEST-BOOTS', sent: 20, received: 17, missing: 3 }] })
    expect(await refused('update-fba-claim', { action: 'change', shipmentId: ids.shipment, caseId: '12345678' })).toContain('not for change')
    const change = await run('update-fba-claim', { action: 'change', shipmentId: ids.shipment, note: 'Weighed twice', expectedCents: 4_141 })
    expect(change.preview.changes).toMatchObject({ note: { to: 'Weighed twice' }, expectedCents: { to: 4_141 } })
    expect((await run('update-fba-claim', { action: 'file', shipmentId: ids.shipment, caseId: '12345678' })).data).toMatchObject({ status: 'FILED', caseId: '12345678' })
    expect(await refused('update-fba-claim', { action: 'close', shipmentId: ids.shipment, outcome: 'REJECTED', reimbursedCents: 5 })).toContain('leave reimbursedCents out')
    expect((await run('update-fba-claim', { action: 'close', shipmentId: ids.shipment, outcome: 'RESOLVED', reimbursedCents: 4_141 })).data.status).toBe('RESOLVED')
  })

  it('a person without the fees right sees no amount of a claim or a limit', async () => {
    const who: UserPrincipal = { kind: 'user', userId: ids.user, label: 'FBA test', permissions: { isOwner: false, permissions: new Set(Object.values(FEATURES)) }, workspace: business, via: 'claude' }
    const limit = await callTool(who, 'set-fba-rule', { action: 'limits', limits: { sendEurCents: 1 } })
    expect(limit.visible?.ok, limit.visible?.error).toBe(true)
    expect(JSON.stringify(limit.visible)).not.toContain('sendEurCents')
  })
})

describe('plan-fba-shipment — the parts PR 5 added', () => {
  it('a delete shows the draft, deletes it and has no undo; only planId, only a draft', async () => {
    const approved = await run('decide-fba-proposal', { action: 'approve', proposalId: await newProposal() })
    const planId = approved.data.planId
    expect(await refused('plan-fba-shipment', { action: 'delete' })).toContain('planId is required')
    expect(await refused('plan-fba-shipment', { action: 'delete', planId: ids.plan })).toContain('only a draft')
    const gone = await run('plan-fba-shipment', { action: 'delete', planId })
    expect(gone.preview).toMatchObject({ totals: { skus: 2, units: 15 }, warning: 'A deleted draft does not come back.' })
    expect(await inside(() => db().fbaInboundPlanV2.count({ where: { id: planId } }))).toBe(0)
    expect(await undo('plan-fba-shipment', gone.change)).toContain('does not come back')
    expect(getTool('plan-fba-shipment')!.trustCeilingFor!({ action: 'delete' })).toMatchObject({ level: 'ask' })
  })
})
