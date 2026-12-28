/**
 * Step 4 Send to FBA — the 15-minute FBA shipment status poll rolls a Send-to-FBA plan up (the poll had no test).
 *
 *   - Amazon's status lands on the shipment, as before; a shipment of a plan also publishes `fba.plan_changed` in the
 *     same transaction (the Matrix drawer follows Amazon);
 *   - SHIPPED → AT_AMAZON once every shipment is at Amazon (RECEIVING / CLOSED); → CLOSED once every one is CLOSED;
 *   - a plan a person still acts on (READY_TO_SHIP) keeps its status; a shipment of no plan publishes nothing;
 *   - `planStatusFromShipments`, the pure rule;
 *   - visual pass B3a: Amazon's CANCELLED / DELETED / ERROR stay themselves (no longer CLOSED), are terminal (not polled
 *     again), Amazon's raw word lands in `amazonStatus` on every read, and a plan whose shipments Amazon all cancelled
 *     rolls up to CANCELLED (with `cancelledAt` and the words), not CLOSED;
 *   - Amazon shows a send shipped that nobody marked: the bell reminds who booked, once per send.
 *
 * Real SQL (PGlite with the production schema and row-level security); Amazon's getShipments (v0) is a stub.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
const amazon = vi.hoisted(() => ({ statuses: {} as Record<string, string>, asked: [] as string[][] }))
vi.mock('../services/fba-inbound.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/fba-inbound.service.js')>()),
  isFbaInboundConfigured: vi.fn(async () => true),
  getInboundShipmentsBatch: vi.fn(async ({ shipmentIdList }: { shipmentIdList: string[] }) => {
    amazon.asked.push(shipmentIdList)
    return { shipments: shipmentIdList.filter(id => amazon.statuses[id]).map(id => ({ ShipmentId: id, ShipmentStatus: amazon.statuses[id] })) }
  }),
}))

import { FBA_PLAN_CANCELLED_BY_AMAZON, planStatusFromShipments, runFbaStatusPoll } from './fba-status-poll.job.js'
import { FBA_SHIPMENT_TERMINAL, isFbaShipmentTerminal, mapAmazonShipmentStatusToLocal } from '../services/fba-inbound.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const ids = { a: '', b: '', shipped: '', ready: '', s1: '', s2: '', s3: '', loose: '' }

const planStatus = (id: string) => inside(async () => (await db().fbaInboundPlanV2.findFirstOrThrow({ where: { id } })).status)
const events = (id: string) => inside(async () => (await db().eventOutbox.findMany({ where: { type: 'fba.plan_changed', subject: id }, orderBy: { occurredAt: 'asc' } })).map(e => e.payload as { planId: string; status: string; step: string | null; productIds: string[] }))
const shipmentStatus = (id: string) => inside(async () => (await db().fBAShipment.findUniqueOrThrow({ where: { id } })).status)

beforeAll(async () => {
  // The receiving sync after the poll (B3b) has its own test (fba-receiving-sync.vitest.test.ts); off here so nothing
  // reaches for Amazon.
  process.env.NEXUS_FBA_RECEIVING_SYNC = '0'
  database = await formulaDatabase()
  await inside(async () => {
    ids.a = (await db().product.create({ data: { sku: 'TEST-POLL-A', name: 'Test A', basePrice: '10.00', totalStock: 0 } })).id
    ids.b = (await db().product.create({ data: { sku: 'TEST-POLL-B', name: 'Test B', basePrice: '10.00', totalStock: 0 } })).id
    ids.shipped = (await db().fbaInboundPlanV2.create({ data: { source: 'matrix', status: 'SHIPPED', currentStep: 'TRACKING', planId: 'wf-test-shipped' } as never })).id
    ids.ready = (await db().fbaInboundPlanV2.create({ data: { source: 'matrix', status: 'READY_TO_SHIP', currentStep: 'TRACKING', planId: 'wf-test-ready' } as never })).id
    for (const [plan, product] of [[ids.shipped, ids.a], [ids.shipped, ids.b], [ids.ready, ids.a]]) {
      await db().fbaInboundPlanLine.create({ data: { planRowId: plan, productId: product, msku: `M-${product}`, quantity: 6, looseUnits: 6, prepOwner: 'SELLER', labelOwner: 'SELLER' } })
    }
    const shipment = (shipmentId: string, planRowId: string | null) =>
      db().fBAShipment.create({ data: { shipmentId, destinationFC: 'MXP5', status: shipmentId === 'FBA15READY01' ? 'WORKING' : 'SHIPPED', planRowId } as never })
    ids.s1 = (await shipment('FBA15TEST001', ids.shipped)).id
    ids.s2 = (await shipment('FBA15TEST002', ids.shipped)).id
    ids.s3 = (await shipment('FBA15READY01', ids.ready)).id
    ids.loose = (await shipment('FBA15LOOSE01', null)).id
  })
})
afterAll(async () => { delete process.env.NEXUS_FBA_RECEIVING_SYNC; await database?.close() })

describe('planStatusFromShipments', () => {
  it('moves only the states Amazon moves', () => {
    expect(planStatusFromShipments('SHIPPED', ['RECEIVING', 'IN_TRANSIT'])).toBe('SHIPPED')
    expect(planStatusFromShipments('SHIPPED', ['RECEIVING', 'CLOSED'])).toBe('AT_AMAZON')
    expect(planStatusFromShipments('AT_AMAZON', ['CLOSED', 'CLOSED'])).toBe('CLOSED')
    expect(planStatusFromShipments('SHIPPED', ['CLOSED'])).toBe('CLOSED')
    expect(planStatusFromShipments('AT_AMAZON', ['RECEIVING', 'IN_TRANSIT'])).toBe('AT_AMAZON')
    expect(planStatusFromShipments('READY_TO_SHIP', ['CLOSED'])).toBe('READY_TO_SHIP')
    expect(planStatusFromShipments('SHIPPED', [])).toBe('SHIPPED')
  })

  it('every shipment terminal: CLOSED if any is closed, else CANCELLED; RECEIVING + terminal = at Amazon', () => {
    expect(planStatusFromShipments('SHIPPED', ['CANCELLED'])).toBe('CANCELLED')
    expect(planStatusFromShipments('AT_AMAZON', ['CANCELLED', 'DELETED', 'ERROR'])).toBe('CANCELLED')
    expect(planStatusFromShipments('SHIPPED', ['CLOSED', 'CANCELLED'])).toBe('CLOSED')
    expect(planStatusFromShipments('AT_AMAZON', ['ERROR', 'CLOSED'])).toBe('CLOSED')
    expect(planStatusFromShipments('SHIPPED', ['RECEIVING', 'CANCELLED'])).toBe('AT_AMAZON')
    expect(planStatusFromShipments('SHIPPED', ['IN_TRANSIT', 'CANCELLED'])).toBe('SHIPPED')
    // A plan a person still acts on keeps its status, cancelled or not.
    expect(planStatusFromShipments('READY_TO_SHIP', ['CANCELLED'])).toBe('READY_TO_SHIP')
  })
})

describe('mapAmazonShipmentStatusToLocal', () => {
  it("keeps Amazon's terminal words honest and folds the rest as before", () => {
    const cases: Array<[Parameters<typeof mapAmazonShipmentStatusToLocal>[0], string]> = [
      ['WORKING', 'WORKING'], ['READY_TO_SHIP', 'WORKING'], ['SHIPPED', 'SHIPPED'], ['IN_TRANSIT', 'IN_TRANSIT'],
      ['DELIVERED', 'IN_TRANSIT'], ['CHECKED_IN', 'RECEIVING'], ['RECEIVING', 'RECEIVING'], ['CLOSED', 'CLOSED'],
      ['CANCELLED', 'CANCELLED'], ['DELETED', 'DELETED'], ['ERROR', 'ERROR'],
    ]
    for (const [amazonWord, local] of cases) expect(mapAmazonShipmentStatusToLocal(amazonWord)).toBe(local)
    expect(mapAmazonShipmentStatusToLocal('SOMETHING_NEW' as never), 'a word nobody knows is no guess').toBeNull()
  })

  it('names the four terminal statuses', () => {
    expect([...FBA_SHIPMENT_TERMINAL]).toEqual(['CLOSED', 'CANCELLED', 'DELETED', 'ERROR'])
    expect(isFbaShipmentTerminal('ERROR')).toBe(true)
    expect(isFbaShipmentTerminal('RECEIVING')).toBe(false)
  })
})

describe('runFbaStatusPoll with Send-to-FBA plans', () => {
  it('one shipment at Amazon, one in transit: the shipment moves, the plan stays SHIPPED, the drawer hears of it', async () => {
    amazon.statuses = { FBA15TEST001: 'RECEIVING', FBA15TEST002: 'IN_TRANSIT', FBA15READY01: 'SHIPPED', FBA15LOOSE01: 'IN_TRANSIT' }
    const result = await inside(() => runFbaStatusPoll())
    expect(result).toMatchObject({ scanned: 4, updated: 4, errors: 0 })
    expect(await shipmentStatus(ids.s1)).toBe('RECEIVING')
    expect(await shipmentStatus(ids.s2)).toBe('IN_TRANSIT')
    expect(await shipmentStatus(ids.loose)).toBe('IN_TRANSIT')
    expect(await planStatus(ids.shipped)).toBe('SHIPPED')
    const shippedEvents = await events(ids.shipped)
    expect(shippedEvents).toHaveLength(2)
    expect(shippedEvents[0]).toEqual({ planId: ids.shipped, status: 'SHIPPED', step: 'TRACKING', productIds: [ids.a, ids.b] })
    // Amazon shows the READY_TO_SHIP plan's shipment shipped (not marked in Nexus): the plan keeps its status.
    expect(await shipmentStatus(ids.s3)).toBe('SHIPPED')
    expect(await planStatus(ids.ready)).toBe('READY_TO_SHIP')
    expect((await events(ids.ready)).map(e => e.status)).toEqual(['READY_TO_SHIP'])
  })

  it('every shipment at Amazon → AT_AMAZON; every one closed → CLOSED, each with its event', async () => {
    amazon.statuses = { ...amazon.statuses, FBA15TEST002: 'CHECKED_IN' }
    await inside(() => runFbaStatusPoll())
    expect(await planStatus(ids.shipped)).toBe('AT_AMAZON')
    expect((await events(ids.shipped)).at(-1)).toMatchObject({ status: 'AT_AMAZON' })

    amazon.statuses = { ...amazon.statuses, FBA15TEST001: 'CLOSED', FBA15TEST002: 'CLOSED' }
    await inside(() => runFbaStatusPoll())
    expect(await planStatus(ids.shipped)).toBe('CLOSED')
    expect((await events(ids.shipped)).map(e => e.status)).toEqual(['SHIPPED', 'SHIPPED', 'AT_AMAZON', 'AT_AMAZON', 'CLOSED'])
    // CLOSED shipments are not asked again.
    amazon.asked = []
    await inside(() => runFbaStatusPoll())
    expect(amazon.asked.flat()).not.toContain('FBA15TEST001')
  })

  it('🔴 a word nobody knows: the shipment keeps its state, Amazon\'s own word is kept beside it, and it is told', async () => {
    amazon.statuses = { ...amazon.statuses, FBA15LOOSE01: 'FROZEN' }
    const before = 'IN_TRANSIT' as const
    await inside(() => db().fBAShipment.update({ where: { id: ids.loose }, data: { status: before } }))
    expect(await inside(() => runFbaStatusPoll())).toMatchObject({ errors: 0 })
    expect(await inside(() => db().fBAShipment.findUniqueOrThrow({ where: { id: ids.loose }, select: { status: true, amazonStatus: true } }))).toEqual({ status: before, amazonStatus: 'FROZEN' })
    expect(await inside(() => db().cronRun.findMany({ where: { jobName: 'unknown-channel-word' }, select: { errorMessage: true } }))).toEqual([{ errorMessage: expect.stringMatching(/“FROZEN”.*FBA15LOOSE01/) }])
    amazon.statuses = { ...amazon.statuses, FBA15LOOSE01: 'IN_TRANSIT' }
  })

  it('a shipment of no plan publishes nothing', async () => {
    // Every fba.plan_changed belongs to one of the two plans: the loose shipment's moves published none.
    const all = await inside(() => db().eventOutbox.findMany({ where: { type: 'fba.plan_changed' } }))
    expect(new Set(all.map(e => e.subject))).toEqual(new Set([ids.shipped, ids.ready]))
    expect(all).toHaveLength((await events(ids.shipped)).length + (await events(ids.ready)).length)
    expect(await shipmentStatus(ids.loose)).toBe('IN_TRANSIT')
  })
})

describe('runFbaStatusPoll — Amazon cancelled (visual pass B3a)', () => {
  const cancel = { plan: '', c1: '', c2: '' }
  const shipmentRow = (id: string) => inside(() => db().fBAShipment.findUniqueOrThrow({ where: { id } }))

  it("writes Amazon's raw word on every read, even when the mapped status is unchanged", async () => {
    amazon.statuses = { ...amazon.statuses, FBA15LOOSE01: 'DELIVERED' }
    const before = await shipmentRow(ids.loose)
    expect(before.status).toBe('IN_TRANSIT')
    await inside(() => runFbaStatusPoll())
    const after = await shipmentRow(ids.loose)
    expect(after.status).toBe('IN_TRANSIT')
    expect(after.amazonStatus).toBe('DELIVERED')
    expect(after.amazonStatusAt).toBeInstanceOf(Date)
  })

  it('every shipment cancelled / deleted → shipments keep the word, the plan is CANCELLED (not CLOSED), with the words', async () => {
    await inside(async () => {
      cancel.plan = (await db().fbaInboundPlanV2.create({ data: { source: 'matrix', status: 'SHIPPED', currentStep: 'TRACKING', planId: 'wf-test-cancel' } as never })).id
      await db().fbaInboundPlanLine.create({ data: { planRowId: cancel.plan, productId: ids.a, msku: `M-${ids.a}`, quantity: 6, looseUnits: 6, prepOwner: 'SELLER', labelOwner: 'SELLER' } })
      cancel.c1 = (await db().fBAShipment.create({ data: { shipmentId: 'FBA15CANC001', destinationFC: 'MXP5', status: 'SHIPPED', planRowId: cancel.plan } as never })).id
      cancel.c2 = (await db().fBAShipment.create({ data: { shipmentId: 'FBA15CANC002', destinationFC: 'MXP5', status: 'SHIPPED', planRowId: cancel.plan } as never })).id
    })
    amazon.statuses = { ...amazon.statuses, FBA15CANC001: 'CANCELLED', FBA15CANC002: 'DELETED' }
    await inside(() => runFbaStatusPoll())
    expect(await shipmentStatus(cancel.c1)).toBe('CANCELLED')
    expect(await shipmentStatus(cancel.c2)).toBe('DELETED')
    const plan = await inside(() => db().fbaInboundPlanV2.findFirstOrThrow({ where: { id: cancel.plan } }))
    expect(plan.status).toBe('CANCELLED')
    expect(plan.cancelledAt).toBeInstanceOf(Date)
    expect(plan.lastError).toBe(FBA_PLAN_CANCELLED_BY_AMAZON)
    expect((await events(cancel.plan)).at(-1)).toMatchObject({ status: 'CANCELLED' })
  })

  it('CANCELLED / DELETED / ERROR shipments are not asked again', async () => {
    await inside(() => db().fBAShipment.update({ where: { id: ids.loose }, data: { status: 'ERROR' } }))
    amazon.asked = []
    await inside(() => runFbaStatusPoll())
    const asked = amazon.asked.flat()
    for (const id of ['FBA15CANC001', 'FBA15CANC002', 'FBA15LOOSE01']) expect(asked).not.toContain(id)
  })
})

describe('runFbaStatusPoll — Amazon shows it shipped, Nexus did not mark it', () => {
  it('reminds who booked it once per send, not per shipment and not at the next poll; a marked one reminds nobody', async () => {
    const made = await inside(async () => {
      const user = await db().userProfile.create({ data: { email: 'booker@example.test', status: 'active' } })
      await db().workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: user.id, status: 'active' } })
      const plan = async (n: string, shippedAt: Date | null) => {
        const { id } = await db().fbaInboundPlanV2.create({ data: { source: 'matrix', status: 'READY_TO_SHIP', currentStep: 'TRACKING', planId: `wf-remind-${n}`, marketplaceId: 'APJ6JRA9NG5V4', confirmedBy: user.id } as never })
        await db().fbaInboundPlanLine.create({ data: { planRowId: id, productId: ids.a, msku: 'M-A', quantity: 36, looseUnits: 36, prepOwner: 'SELLER', labelOwner: 'SELLER' } })
        for (const box of ['1', '2']) await db().fBAShipment.create({ data: { shipmentId: `FBA15REM${n}${box}`, destinationFC: 'MXP5', status: 'WORKING', planRowId: id, shippedAt } as never })
        return id
      }
      return { user: user.id, open: await plan('A', null), marked: await plan('B', new Date()) }
    })
    const reminders = (planId: string) => inside(() => db().notification.findMany({ where: { entityId: planId } }))
    amazon.statuses = { FBA15REMA1: 'SHIPPED', FBA15REMB1: 'SHIPPED', FBA15REMB2: 'SHIPPED' }
    await inside(() => runFbaStatusPoll())
    amazon.statuses = { ...amazon.statuses, FBA15REMA2: 'SHIPPED' }
    await inside(() => runFbaStatusPoll())
    await inside(() => runFbaStatusPoll())
    expect(await reminders(made.open)).toEqual([expect.objectContaining({
      userId: made.user, type: 'fba-send', severity: 'warn', title: 'Did these boxes leave?', body: expect.stringMatching(/^36 units to Amazon IT\. /),
      href: `/fulfillment/outbound/fba?view=shipments&plan=${made.open}`,
    })])
    expect(await reminders(made.marked)).toEqual([])
    // A reminder only: nothing is marked and no stock moves.
    expect(await planStatus(made.open)).toBe('READY_TO_SHIP')
    expect(await inside(() => db().stockMovement.count())).toBe(0)
  })
})
