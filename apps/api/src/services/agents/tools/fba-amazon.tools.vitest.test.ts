/**
 * Claude tools for fulfilment, PR 9 — FBA at Amazon, on real SQL (PGlite, production schema), the real job and the fake
 * Amazon. No live call is possible: the transport is the fake one, and `fetch` is watched.
 *
 *   the whole way   draft → Amazon → real boxes → booking at the exact price → labels → shipped; every dry run writes nothing
 *   price           another price, currency or option, or an unreadable price, books nothing; also between the approval and the job
 *   fee above 0     only the Owner's approval
 *   twice           the same boxes never go again; an unclear answer is read at Amazon first
 *   pallets         refused; FBA Auto is no argument; no FBA quantity moves
 *   the switch      "Claude's changes need no approval" never runs one
 *   other business  finds nothing
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import type { FbaPlanOptions, FbaPlanStepEntry } from '@nexus/shared/fba-send'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    publicationBatchQueue: queue, agentPlanQueue: queue, fbaInboundQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
const s = vi.hoisted(() => ({ account: '' }))
vi.mock('../../../lib/amazon-sp-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/amazon-sp-client.js')>()),
  amazonAccount: vi.fn(async () => ({ id: s.account })),
}))
vi.mock('../../stock-movement.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../stock-movement.service.js')>()),
  recascadeProduct: vi.fn(async () => ({ ok: true })),
}))
// The job runs only where the test runs it.
vi.mock('../../fba-inbound/dispatch.js', async (importOriginal) => ({ ...(await importOriginal<object>()), dispatchFbaPlan: vi.fn(async () => 'inline') }))

import { setInboundTransportForTests } from '../../../clients/amazon-fba-inbound-v2.client.js'
import { FakeAmazon } from '../../fba-inbound/fake-amazon.js'
import { runFbaPlanWith } from '../../fba-inbound/runner.js'
import { acceptDifference, changeBox, listBoxes, openBox } from '../../fba-inbound/packing.service.js'
import { readPlan } from '../../fba-inbound/contract.js'
import { readBooking } from '../../fba-inbound/booking.service.js'
import { autoConfirmChoice, cancelPlan, confirmChoice, retryPlan } from '../../fba-inbound/send.service.js'
import { addToDraft, sendDraft } from '../../fba-inbound/draft.service.js'
import { runToolForClaude, type McpPrincipal } from '../../mcp/mcp-tool-call.js'
import { setNoApproval } from '../claude-trust.service.js'
import { getTool } from '../tool-registry.js'
import { flushSupplyRechecks } from '../../supply/supply-change.service.js'
import type { ToolResult } from '../tool-types.js'
import { FBA_AMAZON_TOOLS } from './fba-amazon.tools.js'

type Any = Record<string, any>
const B = 'pr9_bravo'
const business = (workspaceId = LEGACY_WORKSPACE_ID) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] })
const inside = <T>(work: () => Promise<T>, workspaceId?: string) => withWorkspace(business(workspaceId), work)
const db = () => database.client
const ids = { user: '', main: '', fba: '', a: '', b: '' }
const marco = { actor: 'marco@example.test', userId: 'u-marco' }
const MAIL = 'approver@example.test'
const fetchSpy = vi.spyOn(globalThis, 'fetch')
let fake: FakeAmazon

const ctx = (over: Any = {}) => ({ userId: ids.user, isOwner: false, can: () => true, via: 'claude' as const, ...over })
async function call(name: string, raw: Any, mode: 'handler' | 'execute', over: Any = {}, workspaceId?: string): Promise<ToolResult> {
  const tool = getTool(name)!
  return inside(() => tool[mode]!(tool.input.parse(raw) as Any, ctx(over) as never), workspaceId)
}
async function everything(): Promise<Record<string, string>> {
  // The supply recheck of an earlier step waits a few seconds: it runs now, not between two looks at the tables.
  await flushSupplyRechecks()
  const tables = (await database.db.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows
  const out: Record<string, string> = {}
  for (const { t } of tables) out[t] = (await database.db.query<{ h: string }>(`SELECT coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS h FROM "${t}" x`)).rows[0].h
  return out
}
/** The dry run: it writes nothing here and asks Amazon for nothing. */
async function dry(name: string, raw: Any): Promise<Any> {
  const before = await everything()
  const asked = fake.requests.length
  const out = await call(name, raw, 'handler')
  expect(out.ok, out.error).toBe(true)
  expect(await everything()).toEqual(before)
  expect(fake.requests.length).toBe(asked)
  return out.preview as Any
}
/** A person approved exactly this preview. */
const approve = (name: string, raw: Any, preview: Any, over: Any = {}) => call(name, raw, 'execute', { approvedPreview: preview, approvedByPerson: true, ...over })
async function run(name: string, raw: Any, over: Any = {}) {
  const preview = await dry(name, raw)
  const out = await approve(name, raw, preview, over)
  expect(out.ok, out.error).toBe(true)
  return { preview, data: out.data as Any, change: out.change! }
}
async function refused(name: string, raw: Any): Promise<string> {
  const before = await everything()
  const out = await call(name, raw, 'handler')
  expect(out.ok, JSON.stringify(out)).toBe(false)
  expect(await everything()).toEqual(before)
  return out.error!
}
const job = (planId: string) => inside(() => runFbaPlanWith(planId, { sleep: async () => {}, syncInventory: async () => {} }))
const planOf = (id: string) => inside(() => db().fbaInboundPlanV2.findFirstOrThrow({ where: { id } }))
const stepsOf = async (id: string) => ((await planOf(id)).steps ?? []) as unknown as FbaPlanStepEntry[]
const level = (productId: string, locationId = ids.main) => inside(() => db().stockLevel.findFirstOrThrow({ where: { productId, locationId }, select: { quantity: true, reserved: true } }))
const bookings = () => ['confirmPlacementOption', 'confirmTransportationOptions'].flatMap((op) => fake.calls(op))

async function draft(): Promise<string> {
  const { planId } = await inside(() => addToDraft({ from: 'T9-MAIN', market: 'IT', lines: [{ productId: ids.a, cases: [], looseUnits: 4 }, { productId: ids.b, cases: [], looseUnits: 2 }] } as never, marco, 'claude'))
  return planId
}
/** A send that waits for a choice, with Amazon's own carrier among the options. */
async function waiting(script: Any = { partnered: true }): Promise<string> {
  fake.script = script
  const planId = await draft()
  await run('send-fba-shipment', { action: 'send', planId })
  expect((await job(planId)).status).toBe('WAITING_FOR_CHOICE')
  return planId
}
async function optionsOf(planId: string, placement = 0) {
  const options = (await planOf(planId)).options as unknown as FbaPlanOptions
  const p = options.placements[placement]
  const args = (solution: string, more: Any = {}) => ({
    action: 'book', planId, placementOptionId: p.placementOptionId,
    shipments: p.shipments.map((x) => ({ shipmentId: x.shipmentId, transportationOptionId: x.transport.find((t) => t.shippingSolution === solution)!.transportationOptionId, ...(solution === 'USE_YOUR_OWN_CARRIER' ? { deliveryWindowOptionId: x.deliveryWindows[0].deliveryWindowOptionId } : {}), ...more })),
  })
  return { p, get partnered() { return args('AMAZON_PARTNERED_CARRIER') }, get own() { return args('USE_YOUR_OWN_CARRIER') } }
}
const atAmazon = async (planId: string) => fake.plans.get((await planOf(planId)).planId!)! as unknown as { placementOptions: Any[]; shipments: Map<string, Any> }
async function repriced(planId: string, change: (quote: Any) => void) {
  for (const sh of (await atAmazon(planId)).shipments.values()) for (const t of sh.transportOptions) if (t.quote) change(t.quote)
}
async function pack(planId: string, source: 'SCALE' | 'TYPED' = 'SCALE', kg = 5) {
  let box = await inside(() => openBox(planId, {}, marco))
  for (const [code, units] of [['T9-A', 4], ['T9-B', 2]] as const) box = await inside(() => changeBox(planId, box.id, { version: box.version, scan: { code, units } }, marco))
  box = await inside(() => changeBox(planId, box.id, { version: box.version, weight: { kg, source } }, marco))
  await inside(() => changeBox(planId, box.id, { version: box.version, close: true }, marco))
  const view = await inside(() => listBoxes(planId))
  expect(view.boxes).toHaveLength(1)
  for (const d of view.differences) {
    const { version } = await inside(() => db().fbaPackedBox.findFirstOrThrow({ where: { id: d.boxId } }))
    await inside(() => acceptDifference(planId, d.boxId, { version, kind: d.kind, words: d.words }, marco))
  }
}

/** Amazon with one answer changed: `on` returns an answer, or nothing to let the fake one answer. */
function amazonWith(on: (operation: string, request: Any) => Any | undefined): void {
  const base = fake.transport
  setInboundTransportForTests({ kind: 'fake', download: (url: string) => base.download(url), send: async (r: Any) => on(r.operation.replace('fbaInbound.', ''), r) ?? base.send(r as never) } as never)
}
/** The first `operation` gets no answer; Amazon has not worked on it yet: `late()` lets it do so. */
function silentOnce(operation: string): { late: () => Promise<unknown>; sends: () => number } {
  let held: Any | null = null
  let sends = 0
  amazonWith((op, r) => {
    if (op !== operation || ++sends > 1) return undefined
    held = r
    return { status: 0, text: 'no answer' }
  })
  return { late: () => fake.transport.send(held as never) as Promise<unknown>, sends: () => sends }
}
/** The first `operation` gets no answer and comes through only when the second one goes, after the wait: Amazon refuses that. */
function lateThenNo(operation: string, how: 'REFUSED' | 'FAILED'): { sends: () => number; blind: boolean } {
  const no = [{ code: 'X', message: 'It is confirmed already.' }]
  const amazon = { sends: () => sends, blind: false }
  let held: Any | null = null
  let sends = 0
  amazonWith((op, r) => {
    if (amazon.blind && sends > 1 && ['getShipment', 'listPlacementOptions'].includes(op)) return { status: 0, text: 'no answer' }
    if (op !== operation) return undefined
    if (++sends === 1) { held = r; return { status: 0, text: 'no answer' } }
    if (sends > 2) return undefined
    return Promise.resolve(fake.transport.send(held as never)).then(() => {
      if (how === 'REFUSED') return { status: 400, text: JSON.stringify({ errors: no }) }
      fake.script.fail = { [operation]: no }
      return fake.transport.send(r as never)
    })
  })
  return amazon
}
const nextLook = (id: string) => inside(() => db().fbaInboundPlanV2.update({ where: { id }, data: { nextCheckAt: null } }))
/** Six minutes pass for the plan's step log. */
async function later(id: string): Promise<void> {
  const steps = (await stepsOf(id)).map((e) => ({ ...e, startedAt: new Date(Date.parse(e.startedAt) - 6 * 60_000).toISOString() }))
  await inside(() => db().fbaInboundPlanV2.update({ where: { id }, data: { steps: steps as never, nextCheckAt: null } }))
}
async function approved(): Promise<string> {
  const planId = await waiting()
  await run('confirm-fba-placement', (await optionsOf(planId)).partnered)
  return planId
}
const pageCancel = (id: string) => inside(() => cancelPlan(id, marco))
const again = (id: string) => inside(() => retryPlan(id, marco))
const sentOnce = async (id: string, call: string) => (await stepsOf(id)).filter((e) => e.call === call)

beforeAll(async () => {
  vi.stubEnv('NEXUS_ISSUER_NAME', '')
  vi.stubEnv('NEXUS_ISSUER_PHONE', '')
  vi.stubEnv('NEXUS_OAUTH_ISSUER', 'https://web.example.test')
  vi.stubEnv('NEXUS_AI_KILL_SWITCH', '')
  database = await formulaDatabase()
  const d = db()
  ids.user = (await d.userProfile.create({ data: { email: MAIL, status: 'active', displayName: 'Ada Approver' } })).id
  await d.workspace.create({ data: { id: B, name: 'Bravo', createdByUserId: ids.user, creationKey: randomUUID() } })
  await inside(async () => {
    const warehouse = (await d.warehouse.create({ data: { code: 'T9-MAIN', name: 'Main', addressLine1: 'Via Test 1', city: 'Testville', postalCode: '00000', country: 'IT', isDefault: true } })).id
    ids.main = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'T9-MAIN', name: 'Main', warehouseId: warehouse } })).id
    ids.fba = (await d.stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'T9-FBA', name: 'Amazon' } })).id
    await d.brandSettings.create({ data: { companyName: 'Test Company', contactPhone: '+39 000 000' } })
    s.account = (await d.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 't9', externalAccountId: 'T9-SELLER', isActive: true } as never })).id
    await d.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'APJ6JRA9NG5V4' } as never })
    const product = async (sku: string) => {
      const p = await d.product.create({ data: { sku, name: sku, basePrice: '10.00', fnsku: `X00${sku}`, weightValue: '0.5', weightUnit: 'kg', dimLength: '20', dimWidth: '15', dimHeight: '10', dimUnit: 'cm' } as never })
      await d.stockLevel.create({ data: { productId: p.id, locationId: ids.main, quantity: 400, reserved: 0, available: 400 } })
      await d.stockLevel.create({ data: { productId: p.id, locationId: ids.fba, quantity: 7, reserved: 0, available: 7 } })
      await d.productPackage.create({ data: { productId: p.id, fbaPrepOwner: 'SELLER', fbaLabelOwner: 'SELLER' } })
      await d.channelListing.create({ data: { productId: p.id, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: s.account, aliasKey: '', listingStatus: 'ACTIVE', isPublished: true, fulfillmentMethod: 'FBA' } as never })
      return p.id
    }
    ids.a = await product('T9-A')
    ids.b = await product('T9-B')
  })
}, 180_000)
beforeEach(() => {
  fake = new FakeAmazon()
  setInboundTransportForTests(fake.transport)
  vi.stubEnv('NEXUS_ENABLE_FBA_INBOUND_SEND', '1')
})
afterAll(async () => {
  setInboundTransportForTests(null)
  vi.unstubAllEnvs()
  expect(fetchSpy).not.toHaveBeenCalled()
  await database?.close()
})

describe('the whole way, each step approved by a person', { timeout: 120_000 }, () => {
  it('draft → Amazon → real boxes → booked at the exact price → shipped; own stock goes down, the FBA number never moves', async () => {
    const stock = await level(ids.a)
    const planId = await waiting()
    expect((await level(ids.a)).reserved).toBe(stock.reserved + 4)

    await pack(planId)
    const boxes = await run('send-fba-shipment', { action: 'boxes', planId })
    expect(boxes.preview).toMatchObject({ boxes: { count: 1, units: 6, weightKg: 5 }, atAmazon: expect.stringContaining('never go twice'), cost: expect.any(String), takenBack: expect.any(String) })
    expect((await job(planId)).status).toBe('WAITING_FOR_CHOICE')

    const { partnered } = await optionsOf(planId)
    const booked = await run('confirm-fba-placement', partnered)
    const { carrierCents, feeCents, totalCents, currency } = booked.preview.price
    expect({ feeCents, currency, sum: carrierCents + feeCents }).toEqual({ feeCents: 0, currency: 'EUR', sum: totalCents })
    expect(booked.preview.summary).toContain((totalCents / 100).toFixed(2))
    expect(booked.preview).toMatchObject({ atAmazon: expect.stringContaining('final'), cost: expect.stringContaining('exactly'), takenBack: expect.stringContaining('voided'), voidableUntil: expect.any(String) })
    expect(await planOf(planId)).toMatchObject({ status: 'CONFIRMING', confirmedBy: ids.user, choice: { agreed: { carrierCents, feeCents: 0, currency: 'EUR' } } })
    expect((await job(planId)).status).toBe('READY_TO_SHIP')
    expect(fake.calls('confirmPlacementOption')).toHaveLength(1)
    expect(fake.calls('confirmTransportationOptions')).toHaveLength(1)

    const shipment = await inside(() => db().fBAShipment.findFirstOrThrow({ where: { planRowId: planId } }))
    const before = await level(ids.a)
    const raw = { action: 'shipped', shipmentId: shipment.id }
    const shipped = await run('ship-fba-shipment', raw)
    expect(shipped.preview).toMatchObject({ lines: expect.arrayContaining([{ sku: 'T9-A', units: 4 }, { sku: 'T9-B', units: 2 }]), ownStock: expect.arrayContaining([{ sku: 'T9-A', from: before.quantity, to: before.quantity - 4 }]), takenBack: expect.stringMatching(/^No\./) })
    expect(await level(ids.a)).toEqual({ quantity: before.quantity - 4, reserved: before.reserved - 4 })
    expect((await level(ids.a, ids.fba)).quantity).toBe(7)
    // Again: refused, and the stock stays.
    expect((await approve('ship-fba-shipment', raw, shipped.preview)).error).toMatch(/shipped already/)
    expect((await level(ids.a)).quantity).toBe(before.quantity - 4)
    expect(await refused('send-fba-shipment', { action: 'cancel', planId })).toMatch(/cannot be cancelled/)
  })

  it('a sent draft: the undo asks for a cancel; the cancel frees the units', async () => {
    const held = (await level(ids.a)).reserved
    const planId = await draft()
    const sent = await run('send-fba-shipment', { action: 'send', planId })
    expect(sent.preview.lines).toEqual(expect.arrayContaining([expect.objectContaining({ sku: 'T9-A', units: 4 })]))
    expect((await planOf(planId)).createdBy ?? '').not.toBe('')
    const undo = getTool('send-fba-shipment')!.undo!
    expect(await inside(() => undo.current(sent.change, ctx() as never))).toEqual(sent.change.after)
    const request = await undo.request(sent.change, ctx() as never) as Any
    expect(request).toEqual({ tool: 'send-fba-shipment', args: { action: 'cancel', planId } })
    const cancelled = await run(request.tool, request.args)
    expect(undo.request(cancelled.change, ctx() as never)).toMatchObject({ refusal: expect.any(String) })
    expect((await level(ids.a)).reserved).toBe(held)
  })
})

describe('the price', { timeout: 120_000 }, () => {
  const cases: Array<[string, (q: Any) => void]> = [
    ['another price', (q) => { q.cost.amount += 0.01 }],
    ['a lower price', (q) => { q.cost.amount -= 1 }],
    ['another currency', (q) => { q.cost.code = 'GBP' }],
    ['an ended quote', (q) => { q.expiration = new Date(Date.now() - 1000).toISOString() }],
  ]
  it('another price, currency or an ended quote at the run: nothing is booked', async () => {
    const planId = await waiting()
    const { partnered } = await optionsOf(planId)
    const preview = await dry('confirm-fba-placement', partnered)
    for (const [what, change] of cases) {
      const kept = [...(await atAmazon(planId)).shipments.values()].map((x) => structuredClone(x.transportOptions))
      await repriced(planId, change)
      const out = await approve('confirm-fba-placement', partnered, preview)
      expect(out.ok, what).toBe(false)
      expect(out.error, what).toMatch(/Nothing was booked/)
      ;[...(await atAmazon(planId)).shipments.values()].forEach((x, i) => { x.transportOptions = kept[i] })
    }
    // The option is gone; Amazon cannot be read.
    for (const x of (await atAmazon(planId)).shipments.values()) x.transportOptions = []
    expect((await approve('confirm-fba-placement', partnered, preview)).error).toMatch(/Nothing was booked/)
    fake.script.reject = { listPlacementOptions: 'no answer', listTransportationOptions: 'no answer' }
    expect((await approve('confirm-fba-placement', partnered, preview)).ok).toBe(false)
    expect(await planOf(planId)).toMatchObject({ status: 'WAITING_FOR_CHOICE', confirmedBy: null })
    expect(bookings()).toEqual([])
  })

  it('an approval of another price, or no approval at all, books nothing', async () => {
    const planId = await waiting()
    const { partnered } = await optionsOf(planId)
    const preview = await dry('confirm-fba-placement', partnered)
    expect((await approve('confirm-fba-placement', partnered, { ...preview, price: { ...preview.price, carrierCents: 1, totalCents: 1 } })).ok).toBe(false)
    expect((await call('confirm-fba-placement', partnered, 'execute')).error).toMatch(/only after a person approved/)
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
  })

  it('a price that changes after the approved run and before the job: Amazon gets no booking, and the send waits again', async () => {
    const planId = await waiting()
    const { partnered } = await optionsOf(planId)
    await run('confirm-fba-placement', partnered)
    await repriced(planId, (q) => { q.cost.amount += 5 })
    expect((await job(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect((await planOf(planId)).lastError).toMatch(/Nothing was booked/)
    expect((await inside(() => readPlan(planId)))?.message).toMatch(/Nothing was booked/)
    expect(bookings()).toEqual([])
  })

  it('a fee above 0: a person who is not the Owner cannot book it, the Owner can', async () => {
    const planId = await waiting()
    const raw = await optionsOf(planId)
    const fee = [{ type: 'FEE', target: 'Placement Services', description: 'Placement fee', value: { code: 'EUR', amount: 3 } }]
    const amazon = await atAmazon(planId)
    amazon.placementOptions.find((o) => o.placementOptionId === raw.p.placementOptionId)!.fees = fee
    const { options } = await planOf(planId) as Any
    options.placements[0].fees = [{ type: 'FEE', target: 'Placement Services', description: 'Placement fee', value: { amount: 3, currency: 'EUR' } }]
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { options } }))
    const preview = await dry('confirm-fba-placement', raw.partnered)
    // The booking itself asks again, under the plan's lock: the fee, and the exact price.
    const { action: _a, planId: _p, ...choice } = raw.partnered
    const { carrierCents, feeCents, currency } = preview.price
    const book = (agreed: Any, isOwner: boolean) => inside(() => confirmChoice(planId, choice as never, { ...marco, isOwner }, { agreed }))
    await expect(book({ carrierCents, feeCents, currency }, false)).rejects.toThrow(/only the Owner/i)
    await expect(book({ carrierCents: carrierCents - 1, feeCents, currency }, true)).rejects.toThrow(/not the approved/)
    await expect(book({ carrierCents, feeCents, currency: 'GBP' }, true)).rejects.toThrow(/not the approved/)
    expect(preview).toMatchObject({ price: { feeCents: 300 }, warnings: [expect.stringContaining('only the Owner')] })
    expect((await approve('confirm-fba-placement', raw.partnered, preview)).error).toMatch(/only the Owner can approve/)
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect((await approve('confirm-fba-placement', raw.partnered, preview, { isOwner: true })).ok).toBe(true)
    expect((await planOf(planId)).status).toBe('CONFIRMING')
  })

  it('your own carrier: Amazon books none, the typed price is shown as typed', async () => {
    const planId = await waiting({})
    const { own } = await optionsOf(planId)
    const preview = await dry('confirm-fba-placement', own)
    expect(preview.warnings.join(' ')).toMatch(/Amazon books no carrier/)
    expect(preview.price).toMatchObject({ feeCents: 0 })
    expect((await approve('confirm-fba-placement', own, preview)).ok).toBe(true)
    expect((await job(planId)).status).toBe('READY_TO_SHIP')
    const shipments = await inside(() => db().fBAShipment.findMany({ where: { planRowId: planId } }))
    expect(await refused('ship-fba-shipment', { action: 'shipped', shipmentId: shipments[0].id })).toMatch(/tracking/i)
  })

  it('a booked carrier is voided with the money shown; cancel points to the void', async () => {
    const planId = await waiting()
    const { partnered } = await optionsOf(planId)
    const booked = await run('confirm-fba-placement', partnered)
    expect((await job(planId)).status).toBe('READY_TO_SHIP')
    expect(await refused('send-fba-shipment', { action: 'cancel', planId })).toMatch(/action void/)
    const voided = await run('confirm-fba-placement', { action: 'void', planId })
    expect(voided.preview.refund).toMatchObject({ refundCents: booked.preview.price.carrierCents, currency: 'EUR', voidableUntil: expect.any(String) })
    expect(['CANCELLING', 'CANCELLED']).toContain((await planOf(planId)).status)
  })
})

describe('the same boxes never go twice', { timeout: 120_000 }, () => {
  it('packed exactly as Amazon has them: nothing goes, the options stay, the boxes read as sent', async () => {
    const planId = await waiting()
    await pack(planId, 'SCALE', 4.2)
    const first = fake.calls('setPackingInformation').length
    const { preview } = await run('send-fba-shipment', { action: 'boxes', planId })
    expect(preview.atAmazon).toMatch(/^Nothing goes/)
    expect(fake.calls('setPackingInformation')).toHaveLength(first)
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect((await planOf(planId)).nextCheckAt).toBeNull()
    expect((await inside(() => listBoxes(planId))).boxes[0].state).toBe('SENT')
    expect(await refused('send-fba-shipment', { action: 'boxes', planId })).toMatch(/already has exactly/)
  })

  it('sent boxes are refused; an approval that runs twice sends once', async () => {
    const planId = await waiting()
    await pack(planId)
    const first = fake.calls('setPackingInformation').length
    const { preview } = await run('send-fba-shipment', { action: 'boxes', planId })
    expect(fake.calls('setPackingInformation')).toHaveLength(first + 1)
    expect((await approve('send-fba-shipment', { action: 'boxes', planId }, preview)).ok).toBe(false)
    await job(planId)
    expect((await approve('send-fba-shipment', { action: 'boxes', planId }, preview)).ok).toBe(false)
    await refused('send-fba-shipment', { action: 'boxes', planId })
    expect(fake.calls('setPackingInformation')).toHaveLength(first + 1)
  })

  it('no clear answer: nothing can be booked, and the next try reads Amazon and does not send again', async () => {
    const planId = await waiting()
    await pack(planId)
    const first = fake.calls('setPackingInformation').length
    const raw = { action: 'boxes', planId }
    fake.script.crashAfter = ['setPackingInformation']
    const preview = await dry('send-fba-shipment', raw)
    await approve('send-fba-shipment', raw, preview).catch(() => undefined)
    expect(fake.calls('setPackingInformation')).toHaveLength(first + 1)
    const { partnered } = await optionsOf(planId)
    expect(await refused('confirm-fba-placement', partnered)).toMatch(/no clear answer/)

    const again = await dry('send-fba-shipment', raw)
    expect(again.warnings.join(' ')).toMatch(/reads Amazon first/)
    const read = fake.calls('listInboundPlanBoxes').length
    await approve('send-fba-shipment', raw, again)
    expect(fake.calls('listInboundPlanBoxes').length).toBeGreaterThan(read)
    expect(fake.calls('setPackingInformation')).toHaveLength(first + 1)
    expect((await stepsOf(planId)).filter((e) => e.call === 'setPackingInformation' && e.unclear)).toEqual([])
  })

  it('the job: no clear answer to the planned boxes, so it reads Amazon and does not send again', async () => {
    fake.script = { partnered: true, crashAfter: ['setPackingInformation'] }
    const planId = await draft()
    await run('send-fba-shipment', { action: 'send', planId })
    await job(planId).catch(() => undefined)
    expect(fake.calls('setPackingInformation')).toHaveLength(1)
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { nextCheckAt: null } }))
    expect((await job(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect(fake.calls('listInboundPlanBoxes').length).toBeGreaterThan(0)
    expect(fake.calls('setPackingInformation')).toHaveLength(1)
  })

  it('typed weights go only when the person says so', async () => {
    const planId = await waiting()
    await pack(planId, 'TYPED')
    await refused('send-fba-shipment', { action: 'boxes', planId })
    const preview = await dry('send-fba-shipment', { action: 'boxes', planId, accept: ['WEIGHT_UNVERIFIED'] })
    expect(preview.warnings.join(' ')).toMatch(/typed/)
  })
})

describe('what is never possible', { timeout: 120_000 }, () => {
  it('pallets are refused; Auto, a pallet label and a manual count are no arguments', async () => {
    const planId = await waiting({ partnered: true, freight: true })
    const { partnered } = await optionsOf(planId)
    expect(await refused('confirm-fba-placement', partnered)).toMatch(/pallets/)
    for (const tool of FBA_AMAZON_TOOLS) expect(Object.keys((tool.input as unknown as { shape: Any }).shape).join(' ')).not.toMatch(/auto|quantity/i)
    expect(getTool('ship-fba-shipment')!.input.safeParse({ action: 'labels', planId, kinds: ['PALLET'] }).success).toBe(false)
    expect(getTool('send-fba-shipment')!.input.safeParse({ action: 'boxes', planId, accept: ['MANUAL_COUNT'] }).success).toBe(false)
  })

  it('writes to Amazon off: no boxes and no booking', async () => {
    const planId = await waiting()
    const { partnered } = await optionsOf(planId)
    vi.stubEnv('NEXUS_ENABLE_FBA_INBOUND_SEND', '')
    expect(await refused('confirm-fba-placement', partnered)).toMatch(/switched off/)
    expect(await refused('send-fba-shipment', { action: 'boxes', planId })).toMatch(/switched off/)
  })

  it('the other business finds neither the send nor the shipment', async () => {
    const planId = await waiting()
    const { partnered } = await optionsOf(planId)
    const status = (await planOf(planId)).status
    for (const [name, raw] of [['send-fba-shipment', { action: 'cancel', planId }], ['confirm-fba-placement', partnered], ['confirm-fba-placement', { action: 'void', planId }], ['ship-fba-shipment', { action: 'labels', planId }]] as Array<[string, Any]>) {
      for (const mode of ['handler', 'execute'] as const) {
        const out = await call(name, raw, mode, { isOwner: true, approvedPreview: {} }, B)
        expect(out.ok, name).toBe(false)
        expect(out.error, name).toMatch(/not found/i)
      }
    }
    expect((await planOf(planId)).status).toBe(status)
  })

  it('"Claude\'s changes need no approval" on: each one still waits for a person', async () => {
    const planId = await waiting()
    const { partnered } = await optionsOf(planId)
    const name = (await db().workspace.findUniqueOrThrow({ where: { id: LEGACY_WORKSPACE_ID } })).name
    const role = await db().role.create({ data: { key: 'T9_ROLE', name: 'T9', description: 'test', isSystem: false, permissions: [...Object.values(FEATURES), ...Object.values(FIELDS)] as string[] } })
    await db().userRole.create({ data: { userId: ids.user, roleId: role.id } })
    const member = await db().workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: ids.user, status: 'active' } })
    await db().workspaceMemberRole.create({ data: { membershipId: member.id, roleId: role.id } })
    const claude = {
      kind: 'user', userId: ids.user, label: 'Ada', permissions: { isOwner: true, permissions: new Set([...Object.values(FEATURES), ...Object.values(FIELDS)]) },
      workspace: business(), business: { id: LEGACY_WORKSPACE_ID, name }, via: 'claude', oauthGrantId: 'grant-t9', scopes: ['nexus.read', 'nexus.write', 'nexus.run'],
    } as unknown as McpPrincipal
    expect(await inside(() => setNoApproval({ userId: ids.user, label: 'Ada', canManage: true }, { noApproval: true }))).toMatchObject({ ok: true })
    for (const [tool, raw] of [['confirm-fba-placement', partnered], ['send-fba-shipment', { action: 'cancel', planId }]] as Array<[string, Any]>) {
      const result = await runToolForClaude(claude, getTool(tool)!, { ...raw, business: name })
      const answer = JSON.parse((result.content as Array<{ text: string }>).map((b) => b.text).join(''))
      expect(answer, JSON.stringify(answer).slice(0, 600)).toMatchObject({ status: 'waiting_for_approval' })
      expect(await inside(() => db().agentApproval.findUniqueOrThrow({ where: { id: answer.approvalId } }))).toMatchObject({ status: 'pending', decisionVia: null, decidedByUserId: null })
    }
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect(bookings()).toEqual([])
  })
})

describe('no clear answer from Amazon', { timeout: 120_000 }, () => {
  it.each([403, 404])('boxes sent, their status read answers %i, "Try again": the same boxes do not go twice', async (status) => {
    fake.script = { partnered: true }
    let sent = false
    let hit = false
    amazonWith((op) => {
      if (op === 'setPackingInformation') sent = true
      if (op !== 'getInboundOperationStatus' || !sent || hit) return undefined
      hit = true
      return { status, text: JSON.stringify({ errors: [{ code: 'X', message: 'no' }] }) }
    })
    const planId = await draft()
    await run('send-fba-shipment', { action: 'send', planId })
    expect(await job(planId)).toMatchObject({ status: 'FAILED', step: 'BOXES' })
    await run('send-fba-shipment', { action: 'retry', planId })
    expect((await job(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect(fake.calls('setPackingInformation')).toHaveLength(1)
  })

  it('placement, and the price moves: never "Nothing was booked"; when Amazon took it late the job goes on from there', async () => {
    const planId = await approved()
    const amazon = silentOnce('confirmPlacementOption')
    await job(planId)
    await repriced(planId, (quote) => { quote.cost.amount += 5 })
    await nextLook(planId)
    await job(planId)
    expect(await planOf(planId)).toMatchObject({ status: 'CONFIRMING', lastError: expect.stringContaining('not known yet') })
    expect((await inside(() => readPlan(planId)))!.message).toContain('not known yet')
    expect(await refused('send-fba-shipment', { action: 'cancel', planId })).toContain('not known yet')
    await expect(pageCancel(planId)).rejects.toThrow(/not known yet/)
    expect((await planOf(planId)).status).toBe('CONFIRMING')
    await amazon.late()
    await nextLook(planId)
    await job(planId)
    // Amazon has the placement; the carrier is not sent at another price.
    expect(amazon.sends()).toBe(1)
    expect(fake.calls('confirmTransportationOptions')).toHaveLength(0)
    expect(await planOf(planId)).toMatchObject({ status: 'FAILED', lastError: expect.stringContaining('Amazon already has the placement') })
  })

  it.each([
    ['confirmPlacementOption', { status: 0, text: 'no answer' }], ['confirmPlacementOption', { status: 503, text: '{}' }],
    ['confirmTransportationOptions', { status: 0, text: 'no answer' }], ['confirmTransportationOptions', { status: 503, text: '{}' }],
  ] as const)('%s never answers (%o): 60 minutes of job runs send it once, the send is FAILED, "Try again" sends one more, a cancel goes', async (operation, answer) => {
    const planId = await approved()
    let sends = 0
    amazonWith((op) => (op === operation ? (sends++, answer) : undefined))
    const hour = async () => {
      for (let m = 0; m < 60; m += 2) {
        const steps = (await stepsOf(planId)).map((e) => ({ ...e, startedAt: new Date(Date.parse(e.startedAt) - 2 * 60_000).toISOString() }))
        await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { steps: steps as never, nextCheckAt: null } }))
        await job(planId)
      }
    }
    await job(planId)
    await hour()
    expect(sends).toBe(1)
    const failed = await planOf(planId)
    expect(failed).toMatchObject({ status: 'FAILED', currentStep: 'CONFIRM', lastError: expect.stringMatching(/no clear answer.*does not have this booking now.*Try again, or cancel/) })
    if (operation === 'confirmTransportationOptions') expect(failed.lastError).toContain('Amazon has the placement')
    expect((await again(planId)).status).toBe('CONFIRMING')
    await job(planId)
    await hour()
    expect(sends).toBe(2)
    expect((await planOf(planId)).status).toBe('FAILED')
    expect((await pageCancel(planId)).status).toBe('CANCELLING')
    await job(planId)
    expect((await planOf(planId)).status).toBe('CANCELLED')
  })

  it('placement, not at Amazon after the wait, and the price moved: "Try again" books nothing, the plan goes back', async () => {
    const planId = await approved()
    const amazon = silentOnce('confirmPlacementOption')
    await job(planId)
    await repriced(planId, (quote) => { quote.cost.amount += 5 })
    await later(planId)
    await job(planId)
    expect((await planOf(planId)).status).toBe('FAILED')
    await again(planId)
    await job(planId)
    expect(amazon.sends()).toBe(1)
    expect(await planOf(planId)).toMatchObject({ status: 'WAITING_FOR_CHOICE', lastError: expect.stringContaining('Nothing was booked') })
  })

  it('Amazon asks to wait (429), so nothing reached it: the confirm goes again by itself', async () => {
    const planId = await approved()
    let sends = 0
    amazonWith((op) => (op === 'confirmTransportationOptions' && ++sends <= 2 ? { status: 429, text: JSON.stringify({ errors: [{ code: 'QuotaExceeded', message: 'slow down' }] }) } : undefined))
    for (let n = 0; n < 4 && (await planOf(planId)).status !== 'READY_TO_SHIP'; n++) { await nextLook(planId); await job(planId) }
    expect((await planOf(planId)).status).toBe('READY_TO_SHIP')
    expect((await sentOnce(planId, 'confirmTransportationOptions')).map((e) => e.result)).toEqual(['SUCCESS'])
  })

  it('carrier not at Amazon after the wait, then booked very late: a cancel shows the void and its money, never "free"', async () => {
    const planId = await approved()
    const amazon = silentOnce('confirmTransportationOptions')
    await job(planId)
    await later(planId)
    await job(planId)
    expect((await planOf(planId)).status).toBe('FAILED')
    expect((await inside(() => readBooking(planId))).words).toContain('no clear answer')
    await amazon.late()
    expect((await dry('send-fba-shipment', { action: 'cancel', planId })).cost).toContain('Not known')
    await expect(pageCancel(planId)).rejects.toThrow(/Amazon did book the carrier.*Void now/)
    expect(fake.calls('cancelInboundPlan')).toHaveLength(0)
    expect(await planOf(planId)).toMatchObject({ status: 'FAILED', lastError: expect.stringMatching(/did book the carrier.*Void now/) })
    expect(await inside(() => readBooking(planId))).toMatchObject({ booked: true, voidable: true, unknown: false })
    expect(await refused('send-fba-shipment', { action: 'cancel', planId })).toMatch(/void/i)
    // "Try again" goes on to the labels: nothing is booked again.
    await again(planId)
    await job(planId)
    expect((await planOf(planId)).status).toBe('READY_TO_SHIP')
    expect(amazon.sends()).toBe(1)
  })

  it('the job reads "not there", and a cancel finds the booking before the job writes: the plan never says "no carrier is booked"', async () => {
    const planId = await approved()
    const silent = silentOnce('confirmTransportationOptions')
    await job(planId)
    await later(planId)
    let cancel: Error | null = null
    let reads = 0
    // The first read is the shipment's row, the second is the question "is the carrier there?".
    amazonWith((op, r) => (op !== 'getShipment' || ++reads !== 2 ? undefined : (async () => {
      const notThere = await fake.transport.send(r as never)
      await silent.late()
      cancel = await pageCancel(planId).then(() => null, (e) => e)
      return notThere
    })()))
    await job(planId)
    expect(cancel).toMatchObject({ message: expect.stringMatching(/Amazon did book the carrier/) })
    const plan = await planOf(planId)
    expect(plan.lastError ?? '').not.toContain('no carrier is booked')
    expect((await sentOnce(planId, 'confirmTransportationOptions')).map((e) => e.result)).toEqual(['SUCCESS'])
    expect(plan.status).toBe('READY_TO_SHIP')
    expect(fake.calls('cancelInboundPlan')).toHaveLength(0)
  })

  it('carrier not at Amazon after the wait, and Amazon cannot be read: the cancel goes; its price was "not known"', async () => {
    const planId = await approved()
    let blind = false
    amazonWith((op) => (op === 'confirmTransportationOptions' || (blind && op === 'getShipment') ? { status: 0, text: 'no answer' } : undefined))
    await job(planId)
    await later(planId)
    await job(planId)
    blind = true
    const cancel = await run('send-fba-shipment', { action: 'cancel', planId })
    expect(cancel.preview.cost).toMatch(/Not known.*cannot be read, the cancel goes and a booked carrier may cost money/)
    expect((await planOf(planId)).status).toBe('CANCELLING')
  })

  it('a cancel approved as "costs nothing" does not run when a booking went out since', async () => {
    const planId = await waiting()
    const seen = await dry('send-fba-shipment', { action: 'cancel', planId })
    expect(seen.cost).toBe('Cancelling costs nothing.')
    // The same status and units as in the approved preview: only the cost tells.
    const steps = await stepsOf(planId)
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { steps: [...steps, {
      step: 'CONFIRM', call: 'confirmPlacementOption', operationId: null, shipmentId: null, startedAt: new Date(Date.now() - 6 * 60_000).toISOString(), finishedAt: null, result: null, problems: [], note: 'placement x', unclear: true,
    }] as never } }))
    const out = await approve('send-fba-shipment', { action: 'cancel', planId }, seen)
    expect(out.ok).toBe(false)
    expect(out.error).toMatch(/cost|changed/i)
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
  })

  it('the carrier has no clear answer and the next read is refused: "not known yet" comes first, then Amazon\'s words', async () => {
    const planId = await approved()
    let sends = 0
    amazonWith((op) => {
      if (op === 'confirmTransportationOptions') { sends++; return { status: 0, text: 'no answer' } }
      return sends && op === 'getShipment' ? { status: 403, text: JSON.stringify({ errors: [{ code: 'X', message: 'No access.' }] }) } : undefined
    })
    await job(planId)
    await nextLook(planId)
    await job(planId)
    expect(await planOf(planId)).toMatchObject({ status: 'FAILED', lastError: expect.stringMatching(/^It is not known yet if Amazon booked this send.*No access\.$/) })
    await expect(pageCancel(planId)).rejects.toThrow(/not known yet/)
    expect(sends).toBe(1)
  })

  it('carrier, and its quote ends: never "not booked"; booked late = a void with its money, not a free cancel', async () => {
    const planId = await approved()
    const amazon = silentOnce('confirmTransportationOptions')
    await job(planId)
    await repriced(planId, (quote) => { quote.expiration = '2020-01-01T00:00Z' })
    await nextLook(planId)
    await job(planId)
    expect(await planOf(planId)).toMatchObject({ status: 'CONFIRMING', lastError: expect.stringContaining('not known yet') })
    expect((await inside(() => readBooking(planId))).words).toContain('not known yet')
    await expect(pageCancel(planId)).rejects.toThrow(/not known yet/)
    await amazon.late()
    // After the wait the page's cancel reads Amazon first: it is booked, so nothing is cancelled.
    await later(planId)
    await expect(pageCancel(planId)).rejects.toThrow(/Amazon did book the carrier.*Void now/)
    expect((await planOf(planId)).status).toBe('CONFIRMING')
    expect(fake.calls('cancelInboundPlan')).toHaveLength(0)
    await job(planId)
    expect((await planOf(planId)).status).toBe('READY_TO_SHIP')
    expect(amazon.sends()).toBe(1)
    expect(await inside(() => readBooking(planId))).toMatchObject({ booked: true, unknown: false })
    expect(await refused('send-fba-shipment', { action: 'cancel', planId })).toMatch(/void/i)
  })

  it('carrier, not at Amazon after the wait: a person can cancel', async () => {
    const planId = await approved()
    silentOnce('confirmTransportationOptions')
    await job(planId)
    await later(planId)
    expect((await dry('send-fba-shipment', { action: 'cancel', planId })).cost).toContain('Not known')
    expect((await pageCancel(planId)).status).toBe('CANCELLING')
    await job(planId)
    expect((await planOf(planId)).status).toBe('CANCELLED')
  })

  it.each([
    ['confirmPlacementOption', 'REFUSED'], ['confirmPlacementOption', 'FAILED'], ['confirmTransportationOptions', 'REFUSED'], ['confirmTransportationOptions', 'FAILED'],
  ] as const)('%s comes through only after the wait and Amazon says no to the second (%s): it is booked', async (operation, how) => {
    const planId = await approved()
    const amazon = lateThenNo(operation, how)
    await job(planId)
    await later(planId)
    await job(planId)
    await again(planId)
    await job(planId)
    expect(amazon.sends()).toBe(2)
    expect(await planOf(planId)).toMatchObject({ status: 'READY_TO_SHIP', lastError: null })
    expect(await inside(() => readBooking(planId))).toMatchObject({ booked: true, unknown: false })
    expect(await refused('send-fba-shipment', { action: 'cancel', planId })).toMatch(/void/i)
  })

  it('carrier: Amazon says no to the second and cannot be read: not known yet, no free cancel; read later, it is booked', async () => {
    const planId = await approved()
    const amazon = lateThenNo('confirmTransportationOptions', 'REFUSED')
    amazon.blind = true
    await job(planId)
    await later(planId)
    await job(planId)
    await again(planId)
    await job(planId)
    expect(amazon.sends()).toBe(2)
    expect(await planOf(planId)).toMatchObject({ status: 'CONFIRMING', lastError: expect.stringContaining('not known yet') })
    expect((await inside(() => readBooking(planId))).unknown).toBe(true)
    await expect(pageCancel(planId)).rejects.toThrow(/not known yet/)
    amazon.blind = false
    await nextLook(planId)
    await job(planId)
    expect((await planOf(planId)).status).toBe('READY_TO_SHIP')
    expect(amazon.sends()).toBe(2)
  })

  it('carrier: Amazon says no to the second and does not have it: the send failed, with Amazon\'s words, and a person can cancel', async () => {
    const planId = await approved()
    let sends = 0
    amazonWith((op) => (op !== 'confirmTransportationOptions' ? undefined : ++sends === 1 ? { status: 0, text: 'no answer' } : { status: 400, text: JSON.stringify({ errors: [{ code: 'X', message: 'No such carrier.' }] }) }))
    await job(planId)
    await later(planId)
    await job(planId)
    await again(planId)
    await job(planId)
    expect(await planOf(planId)).toMatchObject({ status: 'FAILED', currentStep: 'CONFIRM', lastError: 'No such carrier.' })
    expect((await stepsOf(planId)).filter((e) => e.call === 'confirmTransportationOptions').map((e) => e.result)).toEqual(['FAILED', 'FAILED'])
    expect((await pageCancel(planId)).status).toBe('CANCELLING')
  })

  it('carrier taken, its status read refused: not known yet, then kept as booked', async () => {
    const planId = await approved()
    let sent = false
    let blind = true
    amazonWith((op) => {
      if (op === 'confirmTransportationOptions') sent = true
      if (!sent || !blind || !['getInboundOperationStatus', 'getShipment'].includes(op)) return undefined
      return { status: 403, text: JSON.stringify({ errors: [{ code: 'X', message: 'no' }] }) }
    })
    await job(planId)
    expect((await planOf(planId)).status).toBe('CONFIRMING')
    blind = false
    await nextLook(planId)
    await job(planId)
    expect((await planOf(planId)).status).toBe('READY_TO_SHIP')
    expect(fake.calls('confirmTransportationOptions')).toHaveLength(1)
  })
})

describe('an Amazon fee is the Owner\'s, at every door', { timeout: 120_000 }, () => {
  const feeOf = async (planId: string, fee: Any) => {
    const options = (await planOf(planId)).options as unknown as Any
    for (const p of options.placements) p.fees = fee ? [fee] : []
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { options } }))
  }
  const FEE = { type: 'FEE', target: 'Placement Services', description: null, value: { amount: 3, currency: 'EUR' } }
  const choiceOf = async (planId: string) => {
    const { action: _a, planId: _p, ...choice } = (await optionsOf(planId)).partnered
    return choice as never
  }
  const owner = { ...marco, isOwner: true }

  it('the page: not the Owner + fee = refused; a fee that cannot be read = refused; the Owner = booked', async () => {
    const planId = await waiting()
    const choice = await choiceOf(planId)
    for (const fee of [FEE, { ...FEE, value: null }]) {
      await feeOf(planId, fee)
      await expect(inside(() => confirmChoice(planId, choice, marco))).rejects.toThrow(/only the Owner/)
      expect(Object.values((await inside(() => readPlan(planId)))!.ownerFees!)[0]).toContain('only the Owner')
    }
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect((await inside(() => confirmChoice(planId, choice, owner))).status).toBe('CONFIRMING')
  })

  it('the page: Amazon\'s carrier for one shipment and your own for another = refused', async () => {
    const planId = await waiting()
    const placement = ((await planOf(planId)).options as unknown as Any).placements.find((p: Any) => p.shipments.length > 1)
    expect(placement).toBeTruthy()
    const pick = (solution: (i: number) => string) => ({ placementOptionId: placement.placementOptionId, shipments: placement.shipments.map((x: Any, i: number) => ({
      shipmentId: x.shipmentId, transportationOptionId: x.transport.find((t: Any) => t.shippingSolution === solution(i)).transportationOptionId, deliveryWindowOptionId: x.deliveryWindows[0]?.deliveryWindowOptionId ?? null })) }) as never
    await expect(inside(() => confirmChoice(planId, pick((i) => (i ? 'USE_YOUR_OWN_CARRIER' : 'AMAZON_PARTNERED_CARRIER')), owner))).rejects.toThrow(/for every shipment, or your own for every shipment/)
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect((await inside(() => confirmChoice(planId, pick(() => 'USE_YOUR_OWN_CARRIER'), owner))).status).toBe('CONFIRMING')
  })

  it('the page: not the Owner + fee 0 = booked', async () => {
    const planId = await waiting()
    await feeOf(planId, { ...FEE, value: { amount: 0, currency: 'EUR' } })
    expect((await inside(() => readPlan(planId)))!.ownerFees).toEqual({})
    expect((await inside(async () => confirmChoice(planId, await choiceOf(planId), marco))).status).toBe('CONFIRMING')
  })

  it('"Try again" of a failed booking asks the same', async () => {
    const planId = await waiting()
    await feeOf(planId, FEE)
    const choice = await choiceOf(planId)
    await inside(() => confirmChoice(planId, choice, owner))
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { status: 'FAILED', currentStep: 'CONFIRM' } }))
    await expect(inside(() => retryPlan(planId, marco))).rejects.toThrow(/only the Owner/)
    expect((await inside(() => retryPlan(planId, owner))).status).toBe('CONFIRMING')
  })

  it('Auto never accepts a fee, also with a PASS decision', async () => {
    const planId = await waiting()
    const { id } = await inside(() => db().fbaSendDecision.create({ data: { planRowId: planId, ruleId: 'r', level: 'AUTO', verdict: 'PASS', checks: [], decidedAt: new Date(), decidedBy: 'auto' } as never }))
    const choice = await choiceOf(planId)
    for (const fee of [FEE, { ...FEE, value: null }]) {
      await feeOf(planId, fee)
      await expect(inside(() => autoConfirmChoice(planId, choice, id))).rejects.toThrow(/only the Owner/)
    }
    await feeOf(planId, null)
    expect((await inside(() => autoConfirmChoice(planId, choice, id))).status).toBe('CONFIRMING')
  })
})

describe('a way to pack with an Amazon fee is the Owner\'s', { timeout: 120_000 }, () => {
  const owner = { ...marco, isOwner: true }
  const confirms = () => fake.calls('confirmPackingOption').map((r: Any) => /packingOptions\/([^/]+)\/confirmation/.exec(r.path)![1])
  const offeredAt = async (planId: string) => (await atAmazon(planId) as Any).packingOptions as Any[]
  const viewOf = (planId: string) => inside(() => readPlan(planId)).then((v) => v!)
  const packingOf = async (planId: string) => (await planOf(planId)).packing as Any
  const accept = (planId: string, packingFee: Any, who: Any = owner) => inside(() => retryPlan(planId, who, { packingFee }))
  const priceOf = async (planId: string) => (await packingOf(planId)).feeStop.offered as Any
  /** A send whose ways to pack are these. */
  async function sent(packingOptions: Any[]): Promise<string> {
    const planId = await queued(packingOptions)
    await job(planId)
    return planId
  }
  async function queued(packingOptions: Any[]): Promise<string> {
    fake.script = { partnered: true, packingOptions }
    const planId = await draft()
    await inside(() => sendDraft(planId, null, marco))
    return planId
  }
  /** Amazon's list, with every offered way changed. */
  const listed = (change: (option: Any) => void) => amazonWith((op, r) => (op !== 'listPackingOptions' ? undefined : (async () => {
    const answer = await fake.transport.send(r as never) as Any
    const body = JSON.parse(answer.text)
    body.packingOptions.filter((o: Any) => o.status === 'OFFERED').forEach(change)
    return { ...answer, text: JSON.stringify(body) }
  })()))
  /** While the job waits for the first answer of `operation`, `meanwhile` happens; then it gets that old answer. */
  function holding(operation: string, meanwhile: () => Promise<unknown>): void {
    let held = false
    amazonWith((op, r) => (op !== operation || held ? undefined : (held = true, (async () => {
      const old = await fake.transport.send(r as never)
      await meanwhile()
      return old
    })())))
  }
  const PAID = [{ groups: 1, fee: 20 }, { groups: 2, fee: 12.5 }, { groups: 1, fee: 12.5 }]
  const stopped = (over: Any = {}) => ({ status: 'FAILED', currentStep: 'PACK', ...over })

  it('a free way with more groups beats a paid one with fewer; a discount as big as the fee is free', async () => {
    const planId = await sent([{ groups: 1, fee: 12.5 }, { groups: 2, fee: 0 }])
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect(confirms()).toEqual([(await offeredAt(planId))[1].packingOptionId])
    const other = await sent([{ groups: 2, fee: 0 }, { groups: 1, fee: 5, discount: 5 }])
    expect(confirms().at(-1)).toBe((await offeredAt(other))[1].packingOptionId)
  })

  it('only paid ways: nothing goes, the send stops and names the cheapest with the fewest groups', async () => {
    const planId = await sent(PAID)
    expect(confirms()).toEqual([])
    const plan = await planOf(planId)
    expect(plan).toMatchObject(stopped({ lastError: 'Amazon has no free way to pack this send: the cheapest costs €12.50. Only the Owner accepts it. Nothing is booked.' }))
    expect((await stepsOf(planId)).at(-1)).toMatchObject({ step: 'PACK', call: null, result: 'FAILED', problems: [{ code: 'PACKING_FEE', severity: 'WARNING' }] })
    const offered = { packingOptionId: (await offeredAt(planId))[2].packingOptionId, feeCents: 1250, currency: 'EUR' }
    expect(plan.packing).toEqual({ packingOptionId: '', fees: [], groups: [], sentAt: null, feeStop: { offered } })
    expect(await viewOf(planId)).toMatchObject({ packingFee: { offered }, can: { retry: false, cancel: true } })
    expect((await pageCancel(planId)).status).toBe('CANCELLING')
  })

  it('a fee without an amount is never free: with a clear price that one, else there is nothing to accept', async () => {
    const planId = await sent([{ groups: 1, fee: null }])
    expect(confirms()).toEqual([])
    expect(await planOf(planId)).toMatchObject(stopped({ lastError: expect.stringMatching(/no clear price in one currency.*nothing to accept/) }))
    expect(await viewOf(planId)).toMatchObject({ packingFee: { offered: null }, can: { retry: false, cancel: true } })
    await expect(accept(planId, { packingOptionId: (await offeredAt(planId))[0].packingOptionId, feeCents: 0, currency: 'EUR' })).rejects.toThrow(/Nothing was accepted/)
    const mixed = await sent([{ groups: 1, fee: null }, { groups: 2, fee: 9 }])
    expect((await priceOf(mixed)).feeCents).toBe(900)
    expect(confirms()).toEqual([])
  })

  it('another currency: 0 is free, and a price is named and accepted in that currency only; two currencies cannot be compared', async () => {
    const free = await sent([{ groups: 1, fee: 5, currency: 'GBP' }, { groups: 2, fee: 0, currency: 'GBP' }])
    expect(confirms()).toEqual([(await offeredAt(free))[1].packingOptionId])
    const planId = await sent([{ groups: 1, fee: 5, currency: 'GBP' }])
    const price = await priceOf(planId)
    expect(price).toEqual({ packingOptionId: (await offeredAt(planId))[0].packingOptionId, feeCents: 500, currency: 'GBP' })
    expect((await planOf(planId)).lastError).toContain('the cheapest costs GBP 5.00.')
    await expect(accept(planId, { ...price, currency: 'EUR' })).rejects.toThrow(/GBP 5\.00 now.*Nothing was accepted/)
    await accept(planId, price)
    const audit = await inside(() => db().auditLog.findFirstOrThrow({ where: { entityId: planId, action: 'fba_packing_fee_accepted' } }))
    expect(JSON.stringify(audit)).toContain('GBP')
    // The same number in another currency is another price.
    ;(await offeredAt(planId))[0].fees[0].value.code = 'EUR'
    fake.script.packingOptions = [{ groups: 1, fee: 5 }]
    await job(planId)
    expect(confirms()).toHaveLength(1)
    expect(await priceOf(planId)).toMatchObject({ feeCents: 500, currency: 'EUR' })
    const two = await sent([{ groups: 1, fee: 5, currency: 'GBP' }, { groups: 1, fee: 12.5 }])
    expect(await packingOf(two)).toMatchObject({ feeStop: { offered: null } })
    expect(confirms()).toHaveLength(1)
  })

  it.each([
    ['missing', (o: Any) => { delete o.fees }, false], ['null', (o: Any) => { o.fees = null }, false],
    ['empty', (o: Any) => { o.fees = [] }, true], ['empty, and no discounts list', (o: Any) => { o.fees = []; delete o.discounts }, true],
  ])('a fee list that is %s', async (_name, change, isFree) => {
    const planId = await queued([{ groups: 1, fee: 0 }])
    listed(change)
    await job(planId)
    expect(confirms()).toHaveLength(isFree ? 1 : 0)
    if (isFree) expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    else expect(await viewOf(planId)).toMatchObject({ status: 'FAILED', packingFee: { offered: null } })
  })

  it('a discount is a discount, whatever type Amazon writes on it: a way that costs nothing does not show its fee twice', async () => {
    const planId = await queued([{ groups: 1, fee: 12.5, discount: 12.5 }])
    listed((o) => { o.discounts[0].type = 'FEE' })
    await job(planId)
    expect(confirms()).toHaveLength(1)
    expect((await viewOf(planId)).costs.packing).toBe(0)
  })

  it('the price and FAILED go in one write: no moment has the one without the other', async () => {
    const planId = await queued(PAID)
    await database.db.exec(`
      CREATE FUNCTION fee_stop_alone() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW."packing" ? 'feeStop' AND NOT (NEW."packing"->'feeStop' ? 'accepted') AND (NEW."status" <> 'FAILED' OR NEW."currentStep" <> 'PACK' OR NEW."lastError" IS NULL)
        THEN RAISE EXCEPTION 'a packing fee without FAILED'; END IF;
        RETURN NEW; END $$;
      CREATE TRIGGER fee_stop_alone BEFORE UPDATE ON "FbaInboundPlanV2" FOR EACH ROW EXECUTE FUNCTION fee_stop_alone();`)
    try {
      await job(planId)
    } finally {
      await database.db.exec('DROP TRIGGER fee_stop_alone ON "FbaInboundPlanV2"; DROP FUNCTION fee_stop_alone();')
    }
    expect(await planOf(planId)).toMatchObject(stopped({ lastError: expect.stringContaining('€12.50') }))
    expect((await stepsOf(planId)).at(-1)).toMatchObject({ step: 'PACK', result: 'FAILED', problems: [{ code: 'PACKING_FEE' }] })
  })

  it.each(['stopped again', 'accepted again'])('an old run still has the old price; meanwhile the price changed and the send was %s: the old run writes nothing over it', async (how) => {
    const planId = await sent([{ groups: 1, fee: 12.5 }])
    await accept(planId, await priceOf(planId))
    let meanwhile: Any = null
    holding('listPackingGroupItems', async () => {
      ;(await offeredAt(planId))[0].fees[0].value.amount = 14
      fake.script.packingOptions = [{ groups: 1, fee: 14 }]
      await nextLook(planId)
      await job(planId)
      if (how === 'accepted again') await accept(planId, await priceOf(planId))
      meanwhile = await packingOf(planId)
    })
    await job(planId)
    expect(meanwhile.feeStop.offered.feeCents).toBe(1400)
    if (how === 'stopped again') {
      expect(await packingOf(planId)).toEqual(meanwhile)
      expect(await planOf(planId)).toMatchObject(stopped({ lastError: expect.stringContaining('€14.00') }))
      expect(confirms()).toEqual([])
    } else {
      // It starts again from what stands there now: the way and the price of the newer yes, once.
      expect(confirms()).toEqual([meanwhile.feeStop.offered.packingOptionId])
      expect(await packingOf(planId)).toMatchObject({ fees: [{ value: { amount: 14 } }], feeStop: meanwhile.feeStop })
    }
  })

  it('an old run that would stop does not write over the Owner\'s yes', async () => {
    const planId = await queued([{ groups: 1, fee: 12.5 }])
    let price: Any = null
    holding('listPackingOptions', async () => {
      await nextLook(planId)
      await job(planId)
      price = await priceOf(planId)
      await accept(planId, price)
    })
    await job(planId)
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect(confirms()).toEqual([price.packingOptionId])
    expect((await packingOf(planId)).feeStop).toMatchObject({ offered: price, accepted: { by: marco.userId } })
  })

  it('on the stop the packing cost is not known: never 0 next to the price', async () => {
    const planId = await sent(PAID)
    expect((await viewOf(planId)).costs.packing).toBeNull()
    await accept(planId, await priceOf(planId))
    expect((await viewOf(planId)).costs.packing).toBeNull()
    await job(planId)
    expect((await viewOf(planId)).costs.packing).toBe(12.5)
  })

  it('the Owner accepts: exactly that way goes, once, and its fee is in the price before the booking, still the Owner\'s', async () => {
    const planId = await sent(PAID)
    const price = await priceOf(planId)
    expect(await accept(planId, price)).toMatchObject({ status: 'PACKING', packingFee: null })
    expect(await packingOf(planId)).toMatchObject({ feeStop: { offered: price, accepted: { by: marco.userId, at: expect.any(String) } } })
    // Amazon takes it, but its answer is lost: the next look reads Amazon and sends nothing again.
    fake.script.crashAfter = ['confirmPackingOption']
    await job(planId)
    await nextLook(planId)
    await job(planId)
    expect((await planOf(planId)).status).toBe('WAITING_FOR_CHOICE')
    expect(confirms()).toEqual([price.packingOptionId])
    expect(fake.calls('generatePackingOptions')).toHaveLength(1)
    expect(await packingOf(planId)).toMatchObject({ packingOptionId: price.packingOptionId, fees: [{ value: { amount: 12.5, currency: 'EUR' } }], feeStop: { accepted: { by: marco.userId } } })
    const { partnered } = await optionsOf(planId)
    expect(await dry('confirm-fba-placement', partnered)).toMatchObject({ price: { feeCents: 1250 }, warnings: [expect.stringContaining('only the Owner')] })
    const { action: _a, planId: _p, ...choice } = partnered
    await expect(inside(() => confirmChoice(planId, choice as never, marco))).rejects.toThrow(/only the Owner/)
  })

  it('not the Owner, another price, another way, or a send that does not stand there: refused, and nothing changes', async () => {
    const planId = await sent(PAID)
    const price = await priceOf(planId)
    const before = await planOf(planId)
    await expect(accept(planId, price, marco)).rejects.toThrow(/Only the Owner/)
    await expect(accept(planId, price, { ...owner, userId: null })).rejects.toThrow(/Only the Owner/)
    await expect(accept(planId, { ...price, feeCents: 1249 })).rejects.toThrow(/€12\.50 now.*Nothing was accepted/)
    await expect(accept(planId, { ...price, packingOptionId: 'po-other' })).rejects.toThrow(/Nothing was accepted/)
    expect(await planOf(planId)).toEqual(before)
    const free = await sent([{ groups: 1, fee: 0 }])
    await expect(accept(free, price)).rejects.toThrow(/does not wait for a packing fee/)
    expect((await planOf(free)).status).toBe('WAITING_FOR_CHOICE')
  })

  it.each(['another fee', 'gone', 'ended'])('accepted, and then at Amazon: %s. The send stops again with the new price, nothing goes', async (how) => {
    const planId = await sent([{ groups: 1, fee: 12.5 }])
    const price = await priceOf(planId)
    await accept(planId, price)
    const [option] = await offeredAt(planId)
    if (how === 'another fee') option.fees[0].value.amount = 14
    if (how === 'gone') option.status = 'EXPIRED'
    if (how === 'ended') option.expiration = '2020-01-01T00:00Z'
    fake.script.packingOptions = [{ groups: 1, fee: 14 }]
    await job(planId)
    expect(confirms()).toEqual([])
    expect(await planOf(planId)).toMatchObject(stopped({ lastError: expect.stringContaining('€14') }))
    expect((await packingOf(planId)).feeStop).toEqual({ offered: { packingOptionId: expect.any(String), feeCents: 1400, currency: 'EUR' } })
    await expect(accept(planId, price)).rejects.toThrow(/Nothing was accepted/)
  })

  it('accepted, and a free way is there by then: the free one goes', async () => {
    const planId = await sent(PAID)
    await accept(planId, await priceOf(planId))
    const [first] = await offeredAt(planId)
    first.fees[0].value.amount = 0
    await job(planId)
    expect(confirms()).toEqual([first.packingOptionId])
    expect(await packingOf(planId)).toMatchObject({ packingOptionId: first.packingOptionId, fees: [{ value: { amount: 0 } }] })
    expect((await packingOf(planId)).feeStop).toBeUndefined()
  })

  it('a paid way that Nexus kept, but nobody accepted, does not go', async () => {
    const planId = await sent(PAID)
    const { packingOptionId } = await priceOf(planId)
    // As an older version left it: the pick is stored and its confirm did not go yet.
    const steps = (await stepsOf(planId)).filter((e) => e.result !== 'FAILED')
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { status: 'PACKING', steps: steps as never, packing: { packingOptionId, fees: [], groups: [], sentAt: null } } }))
    await job(planId)
    expect(confirms()).toEqual([])
    expect(await planOf(planId)).toMatchObject(stopped({ lastError: expect.stringContaining('€12.50') }))
  })

  it('a retry that names no price never accepts, also not the Owner\'s: Amazon is asked from new, and it stops again', async () => {
    const planId = await sent(PAID)
    const old = await priceOf(planId)
    expect((await inside(() => retryPlan(planId, owner))).status).toBe('PACKING')
    await job(planId)
    expect(confirms()).toEqual([])
    expect(await planOf(planId)).toMatchObject(stopped())
    expect(fake.calls('generatePackingOptions')).toHaveLength(2)
    expect((await priceOf(planId)).packingOptionId).not.toBe(old.packingOptionId)
    await expect(accept(planId, old)).rejects.toThrow(/Nothing was accepted/)
  })

  it('Claude\'s "retry" is refused before anything is queued, also when it was approved before the fee was there', async () => {
    fake.script = { partnered: true, packingOptions: PAID, fail: { generatePackingOptions: [] } }
    const planId = await draft()
    await inside(() => sendDraft(planId, null, marco))
    await job(planId)
    const retry = { action: 'retry', planId }
    const preview = await dry('send-fba-shipment', retry)
    expect(preview.cost).toMatch(/free, or whose fee the Owner accepted/)
    await again(planId)
    await job(planId)
    expect((await viewOf(planId)).packingFee).toBeTruthy()
    expect(await refused('send-fba-shipment', retry)).toMatch(/€12\.50\. Only the Owner accepts it.*on the page of this send.*Nothing was queued/)
    const out = await approve('send-fba-shipment', retry, preview, { isOwner: true })
    expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/Only the Owner/) })
    expect(await planOf(planId)).toMatchObject(stopped())
    expect(confirms()).toEqual([])
  })
})
