/**
 * Claude tools for fulfilment, PR 2 — the FBA reads on real SQL (PGlite, production schema), through the one door
 * (callTool), as a person with every right and as one without money.
 *
 *   the same numbers   each answer is compared with the service behind the page, not with a number written here
 *   the reason         a SKU that is left out says why; markets that share one stock are named once
 *   money              no amount reaches a person without the fees right: not by key, not inside a sentence, not in a check
 *   people and files   never an e-mail, a login or an id as a person's name; no photo or PDF link
 *   reads only         every table holds exactly the same rows after every call
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fbaExceptionsFor } from '@nexus/shared/fba-exceptions'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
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

import { callTool, type UserPrincipal } from '../call-tool.js'
import { getTool } from '../tool-registry.js'
import { FBA_MONEY } from './fba-answer.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] as string[] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const who = (permissions: string[], isOwner = false): UserPrincipal => ({ kind: 'user', userId: 'u-fba', label: 'FBA test', permissions: { isOwner, permissions: new Set(permissions) }, workspace: business, via: 'claude' })
const actions = Object.values(FEATURES)
const cleared = who([...actions, ...Object.values(FIELDS)])
const noMoney = who(actions)
type Any = Record<string, any>
const ask = async (tool: string, args: Any = {}, principal = cleared): Promise<Any> => {
  const out = (await callTool(principal, tool, args)).visible!
  expect(out.ok, out.error).toBe(true)
  return out.data as Any
}
const refusal = async (tool: string, args: Any) => {
  const out = (await callTool(cleared, tool, args)).visible!
  expect(out.ok).toBe(false)
  return out.error!
}

const NAMES = ['fba-send-needs', 'fba-today', 'fba-proposals', 'fba-rules', 'fba-receiving', 'fba-shipment-options']
const ids = { jacket: '', boots: '', gloves: '', cap: '', main: '', rule: '', run: '', proposal: '', plan: '', shipment: '', claim: '' }
const MAIL = 'packer.login@example.test'
const NAMED = 'anna.login@example.test'
const DAY = 86_400_000
const daysAgo = (n: number) => new Date(Date.now() - n * DAY)
const dateOnly = (n: number) => new Date(`${daysAgo(n).toISOString().slice(0, 10)}T00:00:00.000Z`)

/** Every row of every table, as one fingerprint per table. */
async function everything(): Promise<Record<string, string>> {
  const tables = (await database.db.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows
  const out: Record<string, string> = {}
  for (const { t } of tables) out[t] = (await database.db.query<{ h: string }>(`SELECT count(*)::text || ':' || coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS h FROM "${t}" x`)).rows[0].h
  return out
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    await db.userProfile.create({ data: { email: NAMED, displayName: 'Anna Rossi' } as never })
    await db.userProfile.create({ data: { email: MAIL, displayName: MAIL } as never })
    const warehouse = await db.warehouse.create({ data: { code: 'TEST-MAIN', name: 'Main', addressLine1: 'Via Test 1', city: 'Testville', postalCode: '00000', country: 'IT', isDefault: true } })
    ids.main = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-MAIN', name: 'Main warehouse', warehouseId: warehouse.id } })).id
    const fba = (await db.stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'AMAZON-EU-FBA', name: 'Amazon FBA', servesMarketplaces: ['IT', 'DE'] } })).id
    await db.brandSettings.create({ data: { companyName: 'Test Company' } })
    for (const [code, name] of [['IT', 'Italy'], ['DE', 'Germany']]) await db.marketplace.create({ data: { channel: 'AMAZON', code, name, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: `TEST-MKT-${code}` } as never })
    const product = async (sku: string, free: number, atAmazon: number, data: object = {}) => {
      const p = await db.product.create({ data: { sku, name: `Test ${sku}`, basePrice: '100.00', totalStock: free, weightValue: '1', weightUnit: 'kg', dimLength: '20', dimWidth: '20', dimHeight: '10', dimUnit: 'cm', costPrice: '37.73', fulfillmentMethod: 'FBA', ...data } as never })
      await db.stockLevel.create({ data: { productId: p.id, locationId: ids.main, quantity: free, reserved: 0, available: free } })
      await db.stockLevel.create({ data: { productId: p.id, locationId: fba, quantity: atAmazon, reserved: 0, available: atAmazon } })
      return p.id
    }
    ids.jacket = await product('TEST-JACKET', 200, 5)
    ids.boots = await product('TEST-BOOTS', 200, 60)
    ids.gloves = await product('TEST-GLOVES', 50, 400)
    ids.cap = await product('TEST-CAP', 50, 0, { fulfillmentMethod: 'FBM' })
    await db.stockLevel.deleteMany({ where: { productId: ids.cap, locationId: fba } })
    // 90 days of sales: the jacket 2 a day (1 IT + 1 DE), the boots 2 a day in IT, the gloves 1 a day.
    for (let n = 1; n <= 90; n++) {
      const row = (sku: string, marketplace: string, unitsSold: number) => db.dailySalesAggregate.create({ data: { sku, channel: 'AMAZON', marketplace, day: dateOnly(n), unitsSold } })
      await Promise.all([row('TEST-JACKET', 'IT', 1), row('TEST-JACKET', 'DE', 1), row('TEST-BOOTS', 'IT', 2), row('TEST-GLOVES', 'IT', 1)])
    }
    await db.cronRun.create({ data: { jobName: 'amazon-inventory-sync', status: 'SUCCESS', startedAt: new Date(), finishedAt: new Date(), outputSummary: 'fetched=3 errors=0' } as never })
    await db.productCaseSize.create({ data: { productId: ids.jacket, unitsPerCase: 10, caseLengthCm: '60', caseWidthCm: '40', caseHeightCm: '40', caseWeightKg: '11', fbaTemplate: true } as never })

    ids.rule = (await db.fbaAutomationRule.create({ data: { name: 'Italy nightly', level: 'PROPOSE', market: 'IT', fromLocationIds: [ids.main], trigger: { reorderPoint: true, unitsAtOrBelow: null, coverAtOrBelowDays: null }, limits: { sendEurCents: 12_345 }, createdBy: MAIL, updatedBy: NAMED } })).id
    ids.run = (await db.fbaAutomationRun.create({ data: { ruleId: ids.rule, kind: 'SCHEDULED', level: 'PROPOSE', runDay: dateOnly(0), dedupeKey: 'test-run', status: 'DONE', settings: {}, counts: { looked: 3 }, startedBy: MAIL, finishedAt: new Date() } })).id
    const snapshot = await db.fbaAutomationSkuSnapshot.create({ data: { runId: ids.run, ruleId: ids.rule, productId: ids.jacket, sku: 'TEST-JACKET', market: 'IT', fromLocationId: ids.main, runDay: dateOnly(0), inputs: { thumbnailUrl: 'https://photos.example.test/jacket.jpg' }, result: {}, steps: ['2 a day × 51 days'], band: 'CRITICAL', cover: 2, need: 97, ours: 97, decision: 'PROPOSE' } })
    const line = { productId: ids.jacket, sku: 'TEST-JACKET', cases: [], looseUnits: 97, units: 97, snapshotId: snapshot.id, skipped: false, proposedUnits: 97 }
    const checks = [
      { code: 'EUR_PER_SEND', limit: 12_345, value: 138_640, pass: false, override: 'OWNER', words: 'This send costs €1,386.40, over the €123.45 limit' },
      { code: 'AMAZON_FEE', limit: 0, value: 4_141, pass: false, override: 'NEVER', words: 'Amazon asks a fee of €41.41' },
      { code: 'UNITS_PER_SEND', limit: 500, value: 97, pass: true, override: 'ROLE', words: '97 of 500 units' },
    ]
    // The engine's own exceptions for these checks, as a run stores them.
    const exceptions = fbaExceptionsFor({
      checks: checks as never, noFnsku: [], noCasePack: [], weightUnverified: [], hazmat: [], prep: { amazon: [], unset: [] }, stuckInbound: [],
      market: { termsAccepted: true, palletConfirmed: true, boxContentMode: 'API', capacity: { month: '2026-12', stale: false, staleDays: 1 } },
      carrier: { partnered: true }, placement: { shipments: 1, max: 2 }, workingDay: { ok: true }, now: new Date().toISOString(),
    })
    ids.proposal = (await db.fbaAutomationProposal.create({ data: { runId: ids.run, ruleId: ids.rule, market: 'IT', fromLocationId: ids.main, runDay: dateOnly(0), lines: [line], units: 97, skus: 1, editedBy: NAMED, editedAt: new Date(), expiresAt: new Date(Date.now() + DAY), exceptionCode: 'EUR_PER_SEND', exceptions, exceptionAt: new Date() } as never })).id
    await db.fbaSendDecision.create({ data: {
      runId: ids.run, proposalId: ids.proposal, ruleId: ids.rule, level: 'PROPOSE', verdict: 'STOP', decidedBy: MAIL, notes: `Seen by ${MAIL}`, money: { estimateCents: 138_640 },
      checks,
    } as never })
    const options = {
      readAt: new Date().toISOString(), expiresAt: new Date(Date.now() + DAY).toISOString(),
      placements: [{ placementOptionId: 'po-1', status: 'OFFERED', expiresAt: null, fees: [{ type: 'FEE', target: 'Placement Services', description: null, value: { amount: 41.41, currency: 'EUR' } }], discounts: [],
        shipments: [{ shipmentId: 'sh-1', destinationFc: 'MXP5', destinationTown: null, deliveryWindows: [],
          transport: [{ transportationOptionId: 'to-1', shipmentId: 'sh-1', carrierName: 'BRT', carrierCode: 'BRT', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: { cost: { amount: 86.42, currency: 'EUR' }, expiresAt: null, voidableUntil: null }, preconditions: [] }] }] }],
    }
    ids.plan = (await db.fbaInboundPlanV2.create({ data: { name: 'Test send', planId: 'wf-test', status: 'WAITING_FOR_CHOICE', currentStep: 'CONFIRM', source: 'matrix', marketplaceId: 'TEST-MKT-IT', sourceLocationId: ids.main, createdBy: MAIL, options, lines: { create: [{ productId: ids.boots, quantity: 20, msku: 'TEST-BOOTS' }] } } as never })).id
    await db.fbaPackedBox.create({ data: { planId: ids.plan, boxNumber: 1, contents: [{ productId: ids.boots, sku: 'TEST-BOOTS', units: 20 }], weightKg: '20', packedBy: MAIL, state: 'WEIGHED', weightSource: 'TYPED' } as never })
    ids.shipment = (await db.fBAShipment.create({ data: { shipmentId: 'FBA15TEST', status: 'CLOSED', destinationFC: 'MXP5', planRowId: ids.plan, amazonShipmentId: 'sh-1', sourceLocationId: ids.main, shippedAt: daysAgo(10), shippedBy: MAIL, amazonStatus: 'CLOSED', receivedSyncedAt: new Date(), items: { create: [{ productId: ids.boots, quantitySent: 20, quantityReceived: 17, quantityShippedAmazon: 20, msku: 'TEST-BOOTS', receivedAt: daysAgo(3) }] } } as never })).id
    const { draftClaim } = await import('../../fba-inbound/claims.service.js')
    ids.claim = ((await draftClaim(ids.shipment, {}, { actor: MAIL, userId: null, isOwner: false })) as Any).claim?.id ?? (await db.fbaInboundClaim.findFirstOrThrow()).id
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('fba-send-needs — the SKUs page\'s own numbers', () => {
  it('every unit, case and reason is the calculator\'s; the most urgent SKU first; the shared stock named once', async () => {
    const { computeFbaSendQty } = await import('../../replenishment/fba-send-qty.service.js')
    const page = await inside(() => computeFbaSendQty({ market: 'IT' }))
    const out = await ask('fba-send-needs', { marketplace: 'it', show: 'all' })
    expect(out.items.map((i: Any) => i.sku)).toEqual(['TEST-JACKET', 'TEST-BOOTS', 'TEST-GLOVES'])
    for (const item of out.items) {
      const row = page.rows.find((r) => r.productId === item.productId)!
      expect(item, item.sku).toMatchObject({
        send: row.ours && { units: row.ours.units, cases: row.ours.cases, looseUnits: row.ours.looseUnits }, need: row.need, why: row.steps,
        atAmazon: { available: row.fbaAvailable, inTransit: row.fbaInTransit, inOpenPlans: row.inOpenPlans, coverDays: row.fbaCover }, warehouse: { freeToSend: row.warehouseFree },
      })
    }
    // A control that the numbers are real: 2 a day for 51 days, less 5 at Amazon.
    expect(out.items[0]).toMatchObject({ need: 97, send: { units: 97 }, atAmazon: { available: 5 } })
    expect(out.sharedStock).toEqual({ markets: ['IT', 'DE'], words: 'IT, DE share ONE stock at Amazon: the units are for all of them together, never once per market.' })
    expect((await ask('fba-send-needs', { marketplace: 'DE', show: 'all' })).items.map((i: Any) => i.need)).toEqual(out.items.map((i: Any) => i.need))
    expect(out.amazonStockRead).toMatchObject({ status: 'SUCCESS', failed: false })
  })

  it('without names only what must go; the cartons and the space are the pages\' own, for the whole send, not for one page', async () => {
    const out = await ask('fba-send-needs', { marketplace: 'IT', limit: 1 })
    expect(out.items.map((i: Any) => i.sku)).toEqual(['TEST-JACKET'])
    const rest = await ask('fba-send-needs', { marketplace: 'IT', limit: 1, cursor: out.nextCursor })
    expect(rest.items.map((i: Any) => i.sku)).toEqual(['TEST-BOOTS'])
    expect(rest.nextCursor).toBeNull()
    expect(rest.cartons.totals).toEqual(out.cartons.totals)
    const { planCartons } = await import('../../fba-inbound/case-packs.service.js')
    const lines = [...out.items, ...rest.items].map((i: Any) => ({ productId: i.productId, units: i.send.units }))
    expect(out.totals.toSend).toMatchObject({ skus: 2, units: lines.reduce((n, l) => n + l.units, 0) })
    expect(out.cartons.totals).toEqual((await inside(() => planCartons(lines))).totals)
    expect(out.cartons.totals).toMatchObject({ caseBoxes: expect.any(Number), units: out.totals.toSend.units })
    // Nobody typed this month's space: Nexus says it is not known, never "fits".
    expect(out.spaceAtAmazon.fits).toBeNull()
    expect(out.spaceAtAmazon.words).toBeTruthy()
  })

  it('what-if: other days change the need; own units change the boxes and say what is over the free stock', async () => {
    const longer = await ask('fba-send-needs', { marketplace: 'IT', skus: ['TEST-JACKET'], days: { targetCoverDays: 60 } })
    expect(longer).toMatchObject({ daysFrom: 'your what-if days', days: { targetCoverDays: 60, safetyDays: 7 }, items: [{ need: 147 }] })
    const own = await ask('fba-send-needs', { marketplace: 'IT', units: [{ productId: ids.jacket, units: 30 }, { productId: ids.gloves, units: 70 }] })
    expect(own.totals.toSend).toEqual({ skus: 2, units: 100, basis: 'your units' })
    expect(own.cartons.totals.units).toBe(100)
    const line = (id: string) => own.items.find((i: Any) => i.productId === id)
    expect(line(ids.jacket)).toMatchObject({ yourUnits: 30 })
    expect(line(ids.jacket)).not.toHaveProperty('overFreeBy')
    expect(line(ids.gloves)).toMatchObject({ yourUnits: 70, overFreeBy: 20 })
  })

  it('a SKU that is not sold by FBA, an unknown SKU and a wrong call are said in words', async () => {
    expect(await ask('fba-send-needs', { marketplace: 'IT', productIds: [ids.cap], skus: ['TEST-NOPE'] })).toMatchObject({ items: [], notFbaSkus: [ids.cap], unknownSkus: ['TEST-NOPE'] })
    expect(await refusal('fba-send-needs', { marketplace: 'IT', productIds: [ids.cap], units: [{ productId: ids.cap, units: 1 }] })).toContain('not both')
    expect(await refusal('fba-send-needs', { marketplace: 'IT', from: 'NOPE' })).toBe('no active warehouse with the code "NOPE"')
    const first = await ask('fba-send-needs', { marketplace: 'IT', limit: 1 })
    expect(await refusal('fba-send-needs', { marketplace: 'DE', limit: 1, cursor: first.nextCursor })).toContain('cursor')
  })

  it('a SKU left out because its Amazon inbound is old says why, and is never counted as "send 0"', async () => {
    await inside(() => database.client.fbaInventoryDetail.create({ data: { sku: 'TEST-GLOVES', productId: ids.gloves, marketplaceId: 'TEST-MKT-IT', fulfillmentCenterId: 'ALL', condition: 'INBOUND', quantity: 9, rawData: { shipped: 9 }, lastSyncedAt: daysAgo(5) } as never }))
    try {
      const { computeFbaSendQty } = await import('../../replenishment/fba-send-qty.service.js')
      const row = (await inside(() => computeFbaSendQty({ market: 'IT', productIds: [ids.gloves] }))).rows[0]
      expect(row.skip, 'the fixture must make the calculator skip it').not.toBeNull()
      const out = await ask('fba-send-needs', { marketplace: 'IT', show: 'left-out' })
      expect(out.items).toMatchObject([{ sku: 'TEST-GLOVES', send: null, leftOut: row.skip }])
      expect(out.totals.leftOut).toBe(1)
    } finally {
      await inside(() => database.client.fbaInventoryDetail.deleteMany({}))
    }
  })
})

describe('fba-send-needs — a product whose Amazon number was not read', () => {
  it('is left out with the reason, not sent on the old number; the rest stands', async () => {
    const run = await inside(() => database.client.cronRun.create({ data: {
      jobName: 'amazon-inventory-sync', status: 'SUCCESS', startedAt: new Date(Date.now() + 1_000), finishedAt: new Date(Date.now() + 2_000),
      outputSummary: `marketplace=TEST fetched=5 updated=4 errors=1 unmatched=0 unknown=0 notRead=TWO_SKUS:${ids.jacket}`,
    } as never }))
    try {
      const out = await ask('fba-send-needs', { marketplace: 'IT', show: 'all' })
      const of = (sku: string) => out.items.find((i: Any) => i.sku === sku)
      expect(of('TEST-JACKET')).toMatchObject({ send: null, leftOut: { code: 'AMAZON_NOT_READ', words: 'Amazon number not read: two seller SKUs' } })
      expect(of('TEST-BOOTS')).toMatchObject({ send: { units: 22 } })
      expect(of('TEST-BOOTS')).not.toHaveProperty('leftOut')
      expect(out.totals).toMatchObject({ leftOut: 1, toSend: { skus: 1 } })
      expect(out.amazonStockRead).toMatchObject({ failed: false, notWritten: 1 })
    } finally {
      await inside(() => database.client.cronRun.delete({ where: { id: run.id } }))
    }
  })
})

describe('the other pages', () => {
  it('fba-today: what waits, and one exception with its fixes; the Owner is told apart', async () => {
    const out = await ask('fba-today')
    // The card, and the send started by hand that waits for its price to be chosen.
    expect(out.today.needsYou).toMatchObject({ count: 2, cards: [{ proposalId: ids.proposal }], sends: [{ planId: ids.plan, status: 'WAITING_FOR_CHOICE', units: 20 }] })
    expect(out).toMatchObject({ exceptions: [{ proposalId: ids.proposal, code: 'EUR_PER_SEND', fixes: expect.arrayContaining([expect.objectContaining({ id: 'RAISE_LIMIT', to: 140_000 })]) }], exceptionsByCode: { EUR_PER_SEND: 1 }, nextCursor: null })
    expect(await ask('fba-today', { marketplace: 'DE' })).toEqual({ exceptions: [], exceptionsByCode: {}, nextCursor: null })
    const one = await ask('fba-today', { proposalId: ids.proposal })
    expect(one.exception).toMatchObject({ card: { proposalId: ids.proposal }, viewer: { mayDecideOwner: false } })
    expect((await ask('fba-today', { proposalId: ids.proposal }, who([], true))).exception.viewer.mayDecideOwner).toBe(true)
    expect(await refusal('fba-today', { proposalId: 'nope' })).toBe('Proposal not found')
  })

  it('fba-proposals: the list, one with its sum and checks, the run, the history, the checks', async () => {
    const list = await ask('fba-proposals')
    expect(list).toMatchObject({ proposals: [{ id: ids.proposal, lines: [{ sku: 'TEST-JACKET', units: 97, band: 'CRITICAL', coverDays: 2 }] }], counts: { PENDING: 1 }, nextCursor: null })
    expect(list.proposals[0].lines[0]).not.toHaveProperty('snapshot')
    expect(await ask('fba-proposals', { proposalId: ids.proposal })).toMatchObject({ proposal: { lines: [{ snapshot: { steps: ['2 a day × 51 days'] } }] }, checks: [{ verdict: 'STOP' }] })
    expect(await ask('fba-proposals', { runId: ids.run })).toMatchObject({ run: { id: ids.run }, skus: [{ sku: 'TEST-JACKET', decision: 'PROPOSE' }], nextCursor: null })
    expect((await ask('fba-proposals', { productId: ids.jacket })).history).toMatchObject([{ need: 97, ours: 97 }])
    expect((await ask('fba-proposals', { view: 'runs' })).runs).toMatchObject([{ id: ids.run }])
    expect((await ask('fba-proposals', { view: 'checks' })).checks).toMatchObject([{ proposalId: ids.proposal }])
    expect(await refusal('fba-proposals', { runId: ids.run, productId: ids.jacket })).toContain('Name one thing')
  })

  it('fba-rules: rules, limits and markets; a test and a replay save nothing', async () => {
    const all = await ask('fba-rules')
    expect(all).toMatchObject({ rules: [{ id: ids.rule, name: 'Italy nightly' }], limits: { limits: { sendEurCents: expect.any(Number) } }, settings: { fbaTargetCoverDays: 35 } })
    expect(all.markets.map((m: Any) => m.marketplace)).toEqual(['DE', 'IT'])
    const { test } = await ask('fba-rules', { testRuleId: ids.rule })
    expect(test).toMatchObject({ saved: false, runId: null, skus: expect.arrayContaining([expect.objectContaining({ sku: 'TEST-JACKET' })]) })
    expect((await ask('fba-rules', { tryLimits: { sendUnits: 50 } })).replay).toMatchObject({ saved: false, proposed: { sendUnits: 50 }, wouldStop: { sends: 1 } })
    expect(await refusal('fba-rules', { tryLimits: { sendUnits: 0 } })).toContain('sendUnits')
  })

  it('fba-receiving: sent against received and the claim', async () => {
    const out = await ask('fba-receiving', { shipmentId: ids.shipment })
    expect(out).toMatchObject({ sent: 20, received: 17, missing: 3, receivingClosed: true, claim: { id: ids.claim, unitsMissing: 3, expectedCents: 11_319 } })
    expect(await ask('fba-receiving', { claimId: ids.claim })).toMatchObject({ claim: { id: ids.claim } })
    expect(await refusal('fba-receiving', {})).toBe('Name one: shipmentId or claimId.')
    expect(await refusal('fba-receiving', { shipmentId: 'nope' })).toBe('No FBA shipment nope')
  })

  it('fba-shipment-options: the list, and every part of one plan', async () => {
    expect(await ask('fba-shipment-options')).toMatchObject({ plans: [{ id: ids.plan, units: 20, shipments: [{ id: ids.shipment, shipmentConfirmationId: 'FBA15TEST' }] }], counts: { active: 1 }, nextCursor: null })
    expect((await ask('fba-shipment-options', { list: 'drafts' })).plans).toEqual([])
    const out = await ask('fba-shipment-options', { planId: ids.plan, show: ['details', 'boxes', 'labels', 'booking', 'pallets'] })
    expect(out).toMatchObject({
      plan: { id: ids.plan, status: 'WAITING_FOR_CHOICE' }, options: { placements: [{ placementOptionId: 'po-1' }] },
      details: { lines: [{ sku: 'TEST-BOOTS' }] }, boxes: { boxes: [{ boxNumber: 1, units: 20 }] }, labels: { planId: ids.plan }, booking: { booked: false }, pallets: { held: true },
    })
    expect(await refusal('fba-shipment-options', { show: ['boxes'] })).toContain('needs a planId')
    expect(await refusal('fba-shipment-options', { planId: 'nope' })).toBe('FBA plan not found')
  })
})

describe('what Claude never gets', () => {
  const CALLS: Array<[string, () => Any]> = [
    ['fba-send-needs', () => ({ marketplace: 'IT', show: 'all' })],
    ['fba-today', () => ({})], ['fba-today', () => ({ proposalId: ids.proposal })],
    ['fba-proposals', () => ({})], ['fba-proposals', () => ({ proposalId: ids.proposal })], ['fba-proposals', () => ({ runId: ids.run })], ['fba-proposals', () => ({ view: 'runs' })], ['fba-proposals', () => ({ view: 'checks' })],
    ['fba-rules', () => ({})], ['fba-rules', () => ({ testRuleId: ids.rule })], ['fba-rules', () => ({ tryLimits: { sendEurCents: 5_000 } })],
    ['fba-receiving', () => ({ shipmentId: ids.shipment })],
    ['fba-shipment-options', () => ({})], ['fba-shipment-options', () => ({ planId: ids.plan, show: ['details', 'boxes', 'labels', 'booking', 'pallets'] })],
  ]
  /** Every key and every string of an answer. */
  function look(value: unknown, keys: Array<[string, unknown]> = [], strings: string[] = []) {
    if (typeof value === 'string') strings.push(value)
    else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { if (!Array.isArray(value)) keys.push([key, item]); look(item, keys, strings) }
    return { keys, strings }
  }

  it('no amount without the money right: no money key, no € in a sentence, no cents in a limit check', async () => {
    let amounts = 0
    for (const [tool, args] of CALLS) {
      const full = look(await ask(tool, args()))
      amounts += full.strings.filter((s) => /€\s?\d/.test(s)).length
      const seen = look(await ask(tool, args(), noMoney))
      const label = `${tool} ${JSON.stringify(args())}`
      // `who.raiseMoney` is a word (who may raise a limit), not an amount.
      expect(seen.keys.filter(([key, v]) => v !== null && (key in FBA_MONEY || /(Cents|Cost|Price|Fees?)$/.test(key))).map(([key]) => key), label).toEqual([])
      expect(seen.strings.filter((s) => /€\s?\d/.test(s)), label).toEqual([])
      for (const raw of ['138640', '1386', '12345', '123.45', '41.41', '4141', '140000', '86.42', '11319', '37.73']) expect(JSON.stringify(await ask(tool, args(), noMoney)), `${label}: ${raw}`).not.toContain(raw)
    }
    expect(amounts, 'the fixture must hold amounts in sentences').toBeGreaterThan(3)
    // The check itself stays, with its answer.
    const { checks } = await ask('fba-proposals', { proposalId: ids.proposal }, noMoney)
    expect(checks[0].checks).toMatchObject([{ code: 'EUR_PER_SEND', pass: false, words: 'This send costs (amount hidden), over the (amount hidden) limit' }, { code: 'AMAZON_FEE', pass: false }, { code: 'UNITS_PER_SEND', limit: 500, value: 97 }])
  })

  it('no e-mail or login, the display name where there is one; no photo or PDF link', async () => {
    for (const [tool, args] of CALLS) {
      const text = JSON.stringify(await ask(tool, args()))
      expect(text, tool).not.toMatch(/example\.test/)
      expect(text, tool).not.toMatch(/https?:\/\//)
    }
    expect((await ask('fba-proposals', { proposalId: ids.proposal })).proposal.editedBy).toBe('Anna Rossi')
    expect((await ask('fba-rules')).rules[0]).toMatchObject({ createdBy: 'a person in Nexus', updatedBy: 'Anna Rossi' })
    expect((await ask('fba-proposals', { view: 'checks' })).checks[0].notes).toBe('Seen by a person in Nexus')
  })

  it('a change: every table is the same after every call', async () => {
    const before = await everything()
    for (const [tool, args] of CALLS) await ask(tool, args())
    expect(await everything()).toEqual(before)
  })

  it('a person without the page\'s right is refused', async () => {
    for (const name of NAMES) {
      const tool = getTool(name)!
      expect(tool).toMatchObject({ readOnly: true, riskTier: 'low' })
      expect(tool.execute).toBeUndefined()
      await expect(callTool(who(['ai.run']), name, CALLS.find(([t]) => t === name)![1]())).rejects.toMatchObject({ code: 'forbidden' })
    }
  })
})
