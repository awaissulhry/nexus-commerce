/**
 * FBA automation (visual pass B5c) — the proposal inbox.
 *
 *   approve  makes the DRAFT (source 'automation', no hold, no job) or adds to the open one for the same From → To; twice
 *            answers the same draft and adds nothing; a SKU already in the open draft is refused alone; held by the kill
 *            switch; after a skip → 409.
 *   edit     PENDING only, a reason per line; the edited number is what Approve puts in the draft.
 *   skip     a reason is required; some lines, or the whole card.
 *   new draft  "Make a new draft instead": a new draft beside the open one with a name of its own; a SKU in ANY open draft is
 *            refused alone; the next Approve and "Add to draft" fill the newest draft and the card says which one; the units of
 *            both drafts count as planned.
 *   snooze   the SKUs of the card, or the ones named, sleep for this From → To for seven days on the clock of the business; the
 *            list says what Amazon has now, sold-out first; Undo and "Wake up now" end it; an old page wakes nothing.
 *   undo     the lines Approve added come out of the DRAFT (a line changed since stays), an automation draft left empty
 *            goes, the card is PENDING again; a sent draft → 409.
 *
 * Real SQL (PGlite with the production schema and row-level security).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))
const s = vi.hoisted(() => ({ account: '' }))
vi.mock('../../lib/amazon-sp-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/amazon-sp-client.js')>()),
  amazonAccount: vi.fn(async () => { if (!s.account) throw new Error('no Amazon account'); return { id: s.account } }),
}))
vi.mock('../fba-inbound/contract.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../fba-inbound/contract.js')>()),
  dispatchFbaPlan: vi.fn(async () => 'inline'),
}))

import { dispatchFbaPlan } from '../fba-inbound/contract.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const ids = { main: '', a: '', b: '', c: '' }
const person = { actor: 'owner@example.test', userId: 'u-owner' }
let proposals: typeof import('./proposals.service.js')
let draft: typeof import('../fba-inbound/draft.service.js')
let snooze: typeof import('./snooze.service.js')

const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string } } }
const line = (productId: string, sku: string, units: number, cases: Array<{ unitsPerCase: number; cases: number }> = []) => ({
  productId, sku, cases, looseUnits: units - cases.reduce((n, c) => n + c.unitsPerCase * c.cases, 0), units, snapshotId: null, skipped: false, proposedUnits: units,
})
const card = (lines: ReturnType<typeof line>[], ruleId = 'rule-1') => inside(() => db().fbaAutomationProposal.create({
  data: {
    ruleId, market: 'IT', fromLocationId: ids.main, runDay: new Date('2026-12-14T00:00:00Z'), status: 'PENDING', lines: lines as never,
    units: lines.reduce((n, l) => n + l.units, 0), skus: lines.length, expiresAt: new Date(Date.now() + 3 * 86_400_000),
  },
  select: { id: true },
})).then((r) => r.id)
const plan = (id: string) => inside(() => db().fbaInboundPlanV2.findUnique({ where: { id }, select: { status: true, source: true, sourceLocationId: true, marketplaceId: true } }))
const planLines = (planRowId: string) => inside(() => db().fbaInboundPlanLine.findMany({ where: { planRowId }, orderBy: { productId: 'asc' }, select: { productId: true, quantity: true, looseUnits: true, caseCounts: true } }))
const cardRow = (id: string) => inside(() => db().fbaAutomationProposal.findUniqueOrThrow({ where: { id } }))
const holds = () => inside(() => db().stockReservation.count())

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const d = db()
    const warehouse = (await d.warehouse.create({ data: { code: 'TEST-MAIN', name: 'Main', addressLine1: 'Via Test 1', city: 'Testville', postalCode: '00000', country: 'IT', isDefault: true } })).id
    ids.main = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-MAIN', name: 'Main warehouse', warehouseId: warehouse } })).id
    await d.brandSettings.create({ data: { companyName: 'Test Company' } })
    s.account = (await d.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'test-auto', externalAccountId: 'TEST-SELLER', isActive: true } as never })).id
    await d.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'TEST-MKT-IT' } as never })
    for (const key of ['a', 'b', 'c'] as const) {
      ids[key] = (await d.product.create({ data: { sku: `PROP-${key.toUpperCase()}`, name: key, basePrice: '10.00' } })).id
      await d.stockLevel.create({ data: { productId: ids[key], locationId: ids.main, quantity: 100, reserved: 0, available: 100 } })
    }
  })
  proposals = await import('./proposals.service.js')
  draft = await import('../fba-inbound/draft.service.js')
  snooze = await import('./snooze.service.js')
}, 180_000)

afterAll(async () => { await database?.close() })

beforeEach(async () => {
  vi.mocked(dispatchFbaPlan).mockClear()
  await inside(async () => {
    await db().fbaSendSnooze.deleteMany({})
    await db().accountSettings.deleteMany({})
    await db().fbaAutomationProposal.deleteMany({})
    await db().fbaInboundPlanLine.deleteMany({})
    await db().fbaInboundPlanV2.deleteMany({})
    await db().brandSettings.updateMany({ data: { fbaAutoKill: false } })
  })
})

describe('approve', () => {
  it('makes the DRAFT with source automation, holds nothing, sends nothing; twice = once', async () => {
    const id = await card([line(ids.a, 'PROP-A', 48, [{ unitsPerCase: 24, cases: 2 }]), line(ids.b, 'PROP-B', 10)])
    const answer = await inside(() => proposals.approveProposal(id, person))
    expect(answer.added.sort()).toEqual([ids.a, ids.b].sort())
    expect(await plan(answer.planId)).toEqual({ status: 'DRAFT', source: 'automation', sourceLocationId: ids.main, marketplaceId: 'TEST-MKT-IT' })
    expect(await planLines(answer.planId)).toEqual([
      { productId: ids.a, quantity: 48, looseUnits: 0, caseCounts: [{ unitsPerCase: 24, cases: 2 }] },
      { productId: ids.b, quantity: 10, looseUnits: 10, caseCounts: [] },
    ].sort((x, y) => x.productId.localeCompare(y.productId)))
    expect(await cardRow(id)).toMatchObject({ status: 'APPROVED', planId: answer.planId, decidedBy: person.actor })
    expect(answer.proposal).toMatchObject({ status: 'APPROVED', decidedBy: person.actor, decidedByName: null })
    expect(await holds()).toBe(0)
    expect(dispatchFbaPlan).not.toHaveBeenCalled()
    const again = await inside(() => proposals.approveProposal(id, person))
    expect(again.planId).toBe(answer.planId)
    expect(await planLines(answer.planId)).toHaveLength(2)
    const events = await inside(() => db().eventOutbox.findMany({ where: { type: { in: ['fba.proposal_changed', 'fba.plan_changed'] } }, orderBy: { createdAt: 'asc' } }))
    expect(events.filter((e) => e.type === 'fba.proposal_changed').at(-1)?.payload).toMatchObject({ proposalId: id, status: 'APPROVED', planId: answer.planId })
  })

  it('adds to the open draft for the same From → To; a SKU already in it is refused alone, the rest go in', async () => {
    const { planId } = await inside(() => draft.addToDraft({ from: 'TEST-MAIN', market: 'IT', lines: [{ productId: ids.a, cases: [], looseUnits: 5 }] }, person, 'matrix'))
    const id = await card([line(ids.a, 'PROP-A', 30), line(ids.c, 'PROP-C', 12)])
    const answer = await inside(() => proposals.approveProposal(id, person))
    expect(answer.planId).toBe(planId)
    expect(answer.added).toEqual([ids.c])
    expect(answer.refused).toEqual([{ productId: ids.a, code: 'ALREADY_IN_DRAFT' }])
    const lines = await planLines(planId)
    expect(lines.find((l) => l.productId === ids.a)?.quantity).toBe(5) // the person's line stays as it was
    expect(lines.find((l) => l.productId === ids.c)?.quantity).toBe(12)
    expect((await plan(planId))?.source).toBe('matrix')
    const only = await card([line(ids.a, 'PROP-A', 30)])
    expect((await caught(() => inside(() => proposals.approveProposal(only, person))))?.code).toBe('ALREADY_IN_DRAFT')
    expect((await cardRow(only)).status).toBe('PENDING')
  })

  it('after a skip → 409; with the kill switch on → held', async () => {
    const id = await card([line(ids.a, 'PROP-A', 30)])
    expect((await caught(() => inside(() => proposals.skipProposal(id, {}, person))))?.code).toBe('REFUSED')
    await inside(() => proposals.skipProposal(id, { reason: 'enough at Amazon' }, person))
    expect(await cardRow(id)).toMatchObject({ status: 'SKIPPED', skipReason: 'enough at Amazon', decidedBy: person.actor })
    expect((await caught(() => inside(() => proposals.approveProposal(id, person))))?.code).toBe('WRONG_STATE')
    const other = await card([line(ids.b, 'PROP-B', 30)])
    await inside(() => db().brandSettings.updateMany({ data: { fbaAutoKill: true } }))
    expect((await caught(() => inside(() => proposals.approveProposal(other, person))))?.code).toBe('KILL_SWITCH')
    expect(await inside(() => db().fbaInboundPlanV2.count())).toBe(0)
  })
})

describe('approve into a new draft', () => {
  const add = (productId: string, units: number) => inside(() => draft.addToDraft({ from: 'TEST-MAIN', market: 'IT', lines: [{ productId, cases: [], looseUnits: units }] }, person, 'matrix'))
  const nameOf = (id: string) => inside(() => db().fbaInboundPlanV2.findUniqueOrThrow({ where: { id }, select: { name: true } })).then((r) => r.name)

  it('the units go into a new draft with a name of its own; the open one stays as it was; pressed twice = once', async () => {
    const { planId: open } = await add(ids.a, 5)
    const id = await card([line(ids.b, 'PROP-B', 10)])
    expect((await inside(() => proposals.readProposal(id))).goesInto).toEqual({ id: open, name: 'Draft TEST-MAIN → Amazon IT', skus: 1, units: 5, older: 0 })
    const answer = await inside(() => proposals.approveProposal(id, person, { newDraft: true }))
    expect(answer.planId).not.toBe(open)
    expect(await plan(answer.planId)).toEqual({ status: 'DRAFT', source: 'automation', sourceLocationId: ids.main, marketplaceId: 'TEST-MKT-IT' })
    expect(await planLines(answer.planId)).toEqual([{ productId: ids.b, quantity: 10, looseUnits: 10, caseCounts: [] }])
    expect(await planLines(open)).toEqual([{ productId: ids.a, quantity: 5, looseUnits: 5, caseCounts: [] }])
    expect([await nameOf(open), await nameOf(answer.planId)]).toEqual(['Draft TEST-MAIN → Amazon IT', 'Draft TEST-MAIN → Amazon IT · 2'])
    expect((await inside(() => proposals.approveProposal(id, person, { newDraft: true }))).planId).toBe(answer.planId)
    expect(await inside(() => db().fbaInboundPlanV2.count())).toBe(2)
    expect(await holds()).toBe(0)
    expect(dispatchFbaPlan).not.toHaveBeenCalled()
  })

  it('with no draft open it makes the one draft, as Approve does; a word that is not yes or no is refused', async () => {
    const id = await card([line(ids.b, 'PROP-B', 10)])
    expect((await inside(() => proposals.readProposal(id))).goesInto).toBeNull()
    expect((await caught(() => inside(() => proposals.approveProposal(id, person, { newDraft: 'yes' }))))?.code).toBe('REFUSED')
    const { planId } = await inside(() => proposals.approveProposal(id, person, { newDraft: true }))
    expect(await nameOf(planId)).toBe('Draft TEST-MAIN → Amazon IT')
  })

  it('a SKU that is in any open draft is refused alone; the next Approve fills the newest, and the card says which one', async () => {
    const { planId: open } = await add(ids.a, 5)
    const first = await card([line(ids.b, 'PROP-B', 10)])
    const { planId: newest } = await inside(() => proposals.approveProposal(first, person, { newDraft: true }))
    // A stands in the older draft: it goes into no other one, with either button.
    const next = await card([line(ids.a, 'PROP-A', 30), line(ids.c, 'PROP-C', 12)], 'rule-2')
    expect((await inside(() => proposals.readProposal(next))).goesInto).toEqual({ id: newest, name: 'Draft TEST-MAIN → Amazon IT · 2', skus: 1, units: 10, older: 1 })
    const answer = await inside(() => proposals.approveProposal(next, person))
    expect(answer).toMatchObject({ planId: newest, added: [ids.c], refused: [{ productId: ids.a, code: 'ALREADY_IN_DRAFT' }] })
    expect((await planLines(open)).map((l) => [l.productId, l.quantity])).toEqual([[ids.a, 5]])
    const only = await card([line(ids.a, 'PROP-A', 30)], 'rule-3')
    expect(await caught(() => inside(() => proposals.approveProposal(only, person, { newDraft: true })))).toMatchObject({ code: 'ALREADY_IN_DRAFT' })
    expect(await inside(() => db().fbaInboundPlanV2.count())).toBe(2)
  })

  it('"Add to draft" and "Send N units" change a SKU in the draft it stands in; another one goes into the newest', async () => {
    const { planId: open } = await add(ids.a, 5)
    const { planId: newest } = await inside(async () => proposals.approveProposal(await card([line(ids.b, 'PROP-B', 10)]), person, { newDraft: true }))
    expect((await add(ids.a, 8)).planId).toBe(open)
    expect((await add(ids.c, 3)).planId).toBe(newest)
    expect((await planLines(open)).map((l) => [l.productId, l.quantity])).toEqual([[ids.a, 8]])
  })

  it('the units of both drafts count as planned, also when one SKU stands in both', async () => {
    const { openDraftLineUnits } = await import('../fba-inbound/read.service.js')
    const { planId: open } = await add(ids.a, 5)
    const { planId: newest } = await inside(async () => proposals.approveProposal(await card([line(ids.b, 'PROP-B', 10)]), person, { newDraft: true }))
    await inside(() => draft.updateDraft(newest, { lines: [{ productId: ids.b, cases: [], looseUnits: 10 }, { productId: ids.a, cases: [], looseUnits: 7 }] }, person))
    const units = await inside(() => openDraftLineUnits(db() as never, [ids.a, ids.b]))
    expect(units.get(ids.a)!.map((d) => [d.planId, d.units]).sort()).toEqual([[open, 5], [newest, 7]].sort())
    expect(units.get(ids.b)!.map((d) => d.units)).toEqual([10])
  })

  it('Undo takes the new draft away again and leaves the older one', async () => {
    const { planId: open } = await add(ids.a, 5)
    const id = await card([line(ids.b, 'PROP-B', 10)])
    const { planId } = await inside(() => proposals.approveProposal(id, person, { newDraft: true }))
    await inside(() => proposals.undoProposal(id, person))
    expect([await plan(planId), (await plan(open))?.status]).toEqual([null, 'DRAFT'])
    expect((await inside(() => proposals.readProposal(id))).goesInto?.id).toBe(open)
  })
})

describe('skip and snooze', () => {
  const list = (stock: Record<string, number> = {}) => inside(() => snooze.listSnoozes(new Date(), {
    compute: async (q) => ({ rows: (q.productIds ?? []).filter((id) => id in stock).map((productId) => ({ productId, fbaAvailable: stock[productId], fbaInTransit: 4, fbaInTransitStale: false, fbaCover: 2, band: 'CRITICAL', skip: null })) }) as never,
  }))

  it('the SKUs the card would send sleep for seven days; a waiting or a skipped one does not; the list says who, why and what Amazon has', async () => {
    const id = await card([line(ids.a, 'PROP-A', 10), line(ids.b, 'PROP-B', 20), line(ids.c, 'PROP-C', 0)])
    expect((await caught(() => inside(() => proposals.skipProposal(id, { snooze: true }, person))))?.code).toBe('REFUSED')
    expect((await caught(() => inside(() => proposals.skipProposal(id, { reason: 'x', snooze: 7 }, person))))?.code).toBe('REFUSED')
    const skipped = await inside(() => proposals.skipProposal(id, { reason: 'Enough at Amazon', snooze: true }, person))
    expect(skipped.status).toBe('SKIPPED')
    const until = skipped.lines.find((l) => l.productId === ids.a)!.snoozedUntil!
    expect(Math.abs(Date.parse(until) - Date.now() - 7 * 86_400_000)).toBeLessThan(2 * 3_600_000)
    expect(skipped.lines.map((l) => [l.sku, l.snoozedUntil])).toEqual([['PROP-A', until], ['PROP-B', until], ['PROP-C', null]])
    const answer = await list({ [ids.a]: 6, [ids.b]: 0 })
    // Amazon has none of B: it stands first, and the list counts it.
    expect(answer).toMatchObject({ soldOut: 1, days: 7, timeZone: 'Europe/Rome' })
    expect(answer.snoozes.map((s) => [s.sku, s.soldOut, s.atAmazon?.available])).toEqual([['PROP-B', true, 0], ['PROP-A', false, 6]])
    expect(answer.snoozes[0]).toMatchObject({ market: 'IT', from: { id: ids.main, code: 'TEST-MAIN' }, until, reason: 'Enough at Amazon', by: null, name: 'b' })
    // Never an e-mail, and no number that nobody read.
    expect(JSON.stringify(answer)).not.toContain(person.actor)
    expect((await list()).snoozes.map((s) => [s.atAmazon, s.soldOut])).toEqual([[null, false], [null, false]])
  })

  it('a SKU that a run put on the card since the person looked is never snoozed: 409, nothing changed', async () => {
    const id = await card([line(ids.a, 'PROP-A', 10), line(ids.b, 'PROP-B', 20)])
    const press = (shown: string[]) => inside(() => proposals.skipProposal(id, { reason: 'Wrong data', snooze: true, shown }, person))
    expect((await caught(() => press([ids.a])))?.code).toBe('CONFLICT')
    expect([(await cardRow(id)).status, (await list()).snoozes]).toEqual(['PENDING', []])
    expect((await press([ids.b, ids.a])).status).toBe('SKIPPED')
  })

  it('some SKUs: only they sleep, and the card goes on with the rest', async () => {
    const id = await card([line(ids.a, 'PROP-A', 10), line(ids.b, 'PROP-B', 20)])
    const after = await inside(() => proposals.skipProposal(id, { reason: 'Product is ending', productIds: [ids.a], snooze: true }, person))
    expect(after).toMatchObject({ status: 'PENDING', units: 20, skus: 1 })
    expect((await list()).snoozes.map((s) => s.sku)).toEqual(['PROP-A'])
    // A plain skip snoozes nothing.
    await inside(() => proposals.skipProposal(id, { reason: 'Enough at Amazon' }, person))
    expect((await list()).snoozes.map((s) => s.sku)).toEqual(['PROP-A'])
  })

  it('Undo opens the card again and wakes its SKUs up, also when the last SKU was taken out alone', async () => {
    const id = await card([line(ids.a, 'PROP-A', 10), line(ids.b, 'PROP-B', 20)])
    await inside(() => proposals.skipProposal(id, { reason: 'Wrong data', snooze: true }, person))
    expect(await inside(() => proposals.undoProposal(id, person))).toMatchObject({ status: 'PENDING', awake: 2, units: 30 })
    expect((await list()).snoozes).toEqual([])
    const one = await card([line(ids.c, 'PROP-C', 7)], 'rule-2')
    expect((await inside(() => proposals.skipProposal(one, { reason: 'Wrong data', productIds: [ids.c], snooze: true }, person))).status).toBe('SKIPPED')
    const back = await inside(() => proposals.undoProposal(one, person))
    expect(back).toMatchObject({ status: 'PENDING', awake: 1, units: 7, skus: 1 })
    expect(back.lines[0]).toMatchObject({ skipped: false, snoozedUntil: null, editedBy: null })
    expect((await list()).snoozes).toEqual([])
  })

  it('"Wake up now" ends it once for two people; an old page wakes nothing that was snoozed again', async () => {
    const id = await card([line(ids.a, 'PROP-A', 10)])
    await inside(() => proposals.skipProposal(id, { reason: 'Enough at Amazon', snooze: true }, person))
    const [seen] = (await list()).snoozes
    expect((await caught(() => inside(() => snooze.wakeSnooze(seen.id, {}, person))))?.code).toBe('REFUSED')
    const first = await inside(() => snooze.wakeSnooze(seen.id, { until: seen.until }, person))
    expect(await inside(() => snooze.wakeSnooze(seen.id, { until: seen.until }, { actor: 'other@example.test', userId: 'u-2' }))).toEqual(first)
    expect(await inside(() => db().fbaSendSnooze.findUniqueOrThrow({ where: { id: seen.id } }))).toMatchObject({ endedBy: person.actor })
    expect((await list()).snoozes).toEqual([])
    expect((await inside(() => proposals.readProposal(id))).lines[0].snoozedUntil).toBeNull()
    // Snoozed again since: the same row, another end.
    await inside(() => db().fbaSendSnooze.update({ where: { id: seen.id }, data: { endedAt: null, endedBy: null, until: new Date(Date.now() + 9 * 86_400_000) } }))
    expect(await caught(() => inside(() => snooze.wakeSnooze(seen.id, { until: seen.until }, person)))).toMatchObject({ code: 'CHANGED', message: expect.stringContaining('snoozed this SKU again') })
    expect((await list()).snoozes).toHaveLength(1)
    expect((await caught(() => inside(() => snooze.wakeSnooze('nope', { until: seen.until }, person))))?.code).toBe('NOT_FOUND')
  })

  it('it ends by itself, at the same time of day seven days later on the clock of the business, also when the clocks change', () => {
    // Rome: 25 October 2026 has 25 hours, 28 March 2027 has 23.
    expect(snooze.snoozeEnd(new Date('2026-12-28T09:40:00Z'), 'Europe/Rome').toISOString()).toBe('2027-01-04T09:40:00.000Z')
    expect(snooze.snoozeEnd(new Date('2026-10-20T08:40:00Z'), 'Europe/Rome').toISOString()).toBe('2026-10-27T09:40:00.000Z')
    expect(snooze.snoozeEnd(new Date('2027-03-24T09:40:00Z'), 'Europe/Rome').toISOString()).toBe('2027-03-31T08:40:00.000Z')
    expect(snooze.snoozeEnd(new Date('2026-10-20T08:40:00Z'), 'America/New_York').toISOString()).toBe('2026-10-27T08:40:00.000Z')
    expect(snooze.snoozeTime(new Date('2027-01-04T09:40:00Z'), 'Europe/Rome')).toBe('Mon 4 Jan 10:40')
  })
})

describe('edit and skip', () => {
  it('edit asks a reason per line; Approve puts the edited number in the draft', async () => {
    const id = await card([line(ids.a, 'PROP-A', 48, [{ unitsPerCase: 24, cases: 2 }]), line(ids.b, 'PROP-B', 10)])
    expect((await caught(() => inside(() => proposals.editProposal(id, { lines: [{ productId: ids.a, units: 24 }] }, person))))?.code).toBe('REFUSED')
    const edited = await inside(() => proposals.editProposal(id, { lines: [{ productId: ids.a, units: 24, reason: 'promo ends' }, { productId: ids.b, units: 7, reason: 'too much' }] }, person))
    const a = edited.lines.find((l) => l.productId === ids.a)!
    expect(a).toMatchObject({ units: 24, cases: [{ unitsPerCase: 24, cases: 1 }], looseUnits: 0, proposedUnits: 48, editReason: 'promo ends', editedBy: person.actor })
    expect(edited.units).toBe(31)
    const answer = await inside(() => proposals.approveProposal(id, person))
    expect((await planLines(answer.planId)).map((l) => l.quantity).sort()).toEqual([24, 7].sort())
    expect((await caught(() => inside(() => proposals.editProposal(id, { lines: [{ productId: ids.a, units: 1, reason: 'x' }] }, person))))?.code).toBe('WRONG_STATE')
  })

  it('skip some lines keeps the card PENDING without them; skipping every line skips the card', async () => {
    const id = await card([line(ids.a, 'PROP-A', 10), line(ids.b, 'PROP-B', 20)])
    const one = await inside(() => proposals.skipProposal(id, { reason: 'product ending', productIds: [ids.a] }, person))
    expect(one).toMatchObject({ status: 'PENDING', units: 20, skus: 1 })
    const answer = await inside(() => proposals.approveProposal(id, person))
    expect((await planLines(answer.planId)).map((l) => l.productId)).toEqual([ids.b])
    const two = await card([line(ids.a, 'PROP-A', 10)])
    expect((await inside(() => proposals.skipProposal(two, { reason: 'wrong data', productIds: [ids.a] }, person))).status).toBe('SKIPPED')
  })
})

describe('undo', () => {
  it('takes the added lines out (a changed one stays), deletes an automation draft left empty, opens the card again', async () => {
    const id = await card([line(ids.a, 'PROP-A', 10), line(ids.b, 'PROP-B', 20)])
    const { planId } = await inside(() => proposals.approveProposal(id, person))
    await inside(() => draft.updateDraft(planId, { lines: [{ productId: ids.a, cases: [], looseUnits: 10 }, { productId: ids.b, cases: [], looseUnits: 25 }] }, person))
    const undone = await inside(() => proposals.undoProposal(id, person))
    expect(undone).toMatchObject({ status: 'PENDING', planId: null, removed: [ids.a], keptInDraft: [ids.b] })
    expect((await planLines(planId)).map((l) => l.productId)).toEqual([ids.b])

    const two = await card([line(ids.c, 'PROP-C', 5)], 'rule-2')
    await inside(() => db().fbaInboundPlanV2.deleteMany({}))
    const made = await inside(() => proposals.approveProposal(two, person))
    await inside(() => proposals.undoProposal(two, person))
    expect(await plan(made.planId)).toBeNull()
    expect((await cardRow(two)).status).toBe('PENDING')
  })

  it('a draft already sent cannot be undone; a skipped card opens again', async () => {
    const id = await card([line(ids.a, 'PROP-A', 10)])
    const { planId } = await inside(() => proposals.approveProposal(id, person))
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { status: 'QUEUED' } }))
    expect((await caught(() => inside(() => proposals.undoProposal(id, person))))?.code).toBe('WRONG_STATE')
    const skipped = await card([line(ids.b, 'PROP-B', 10)])
    await inside(() => proposals.skipProposal(skipped, { reason: 'other' }, person))
    expect((await inside(() => proposals.undoProposal(skipped, person))).status).toBe('PENDING')
  })
})

describe('cartons (FB-9): boxes and kg on the card', () => {
  it('the list shows boxes + kg; one card adds the whole plan; skipped lines do not count', async () => {
    const size = await inside(() => db().productCaseSize.create({ data: { productId: ids.a, unitsPerCase: 24, caseLengthCm: '60', caseWidthCm: '40', caseHeightCm: '35', caseWeightKg: '14.8', fbaTemplate: true, weightVerifiedAt: new Date() } }))
    try {
      const id = await card([line(ids.a, 'PROP-A', 120, [{ unitsPerCase: 24, cases: 5 }]), { ...line(ids.b, 'PROP-B', 10), skipped: true }])
      const listed = (await inside(() => proposals.listProposals({}))).proposals.find((p) => p.id === id)!
      expect(listed.cartons).toEqual({ boxes: 5, kg: 74, m3: 0.42, heavyBoxes: 0, pallets: 1, problems: [], blocking: false, plan: null })
      const one = await inside(() => proposals.readProposal(id))
      expect(one.cartons.plan?.skus).toEqual([expect.objectContaining({ productId: ids.a, wholeCases: 5, loose: 0, declareAs: 'CASE_PACK', optimisedSplit: true })])
      // A SKU with no template and no unit weight: NO_TEMPLATE, blocking, nothing boxed for it.
      const other = await card([line(ids.c, 'PROP-C', 7)], 'rule-3')
      expect((await inside(() => proposals.readProposal(other))).cartons).toMatchObject({ boxes: 0, kg: 0, problems: ['NO_TEMPLATE'], blocking: true })
    } finally {
      await inside(() => db().productCaseSize.delete({ where: { id: size.id } }))
    }
  })
})

describe('the lines as shown', () => {
  it('a variant with no photo of its own has its parent\'s; its own photo wins', async () => {
    const photo = (productId: string, url: string) => db().productImage.create({ data: { productId, url, type: 'MAIN' } as never })
    await inside(async () => {
      await photo(ids.a, 'https://img.test/parent.jpg')
      await photo(ids.c, 'https://img.test/own.jpg')
      await db().product.updateMany({ where: { id: { in: [ids.b, ids.c] } }, data: { parentId: ids.a } })
    })
    const id = await card([line(ids.b, 'PROP-B', 10), line(ids.c, 'PROP-C', 10)])
    const shown = (await inside(() => proposals.listProposals({}))).proposals.find((p) => p.id === id)!
    expect(shown.lines.map((l) => [l.name, l.imageUrl])).toEqual([['b', 'https://img.test/parent.jpg'], ['c', 'https://img.test/own.jpg']])
  })
})
