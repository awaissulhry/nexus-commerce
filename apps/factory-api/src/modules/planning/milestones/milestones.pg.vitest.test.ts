import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedQuality } from '../../../../../../packages/factory-db/seed/quality'
import { seed as seedSamples, type SamplesSeed } from '../../../../../../packages/factory-db/seed/samples'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { SYSTEM_ACTOR_ID } from '../../../core/context'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { passGatesOfRound, passLeatherGatesOfLot } from './follow'
import { seedDay } from '@nexus/factory-db/testing' // B-W2b-F53: the seeds' future follows the calendar

/**
 * Time & action (B-W2b-263; PLN-186; design planning.milestones) through the app's real routes and real sign-ins (the system
 * roles synced to their templates: the planner keeps gates, the production manager may also start before one), on a
 * throwaway PostgreSQL 17 database from the migrations (row-level security and B-W2b-212's OrderGate guard are real). Seeds:
 * the samples (SEED-SO-0002's four gates: Other "artwork" waiting, PP sample waiting for SEED-SR-0003, leather passed, trims
 * started before; SEED-SR-0002 an internal proto of SEED-JKT-01 approved with comments) on the production seed (SEED-SO-0001
 * JKT-01 with no work order, SEED-SO-0002 with SEED-WO-0001 started and SEED-WO-0002 a draft; the leather lot SEED-LOT-LEA-01
 * released, reserved for nothing here) and the quality seed (SEED-SO-0003 with SEED-WO-0003 released). Every name and number is made up. Run with
 * `env -u FACTORY_REDIS_URL node scripts/factory/run-pg-tests.mjs modules/planning/milestones`.
 */

vi.setConfig({ testTimeout: 90_000 })

type Json = Record<string, any>
const NS = 'w2b263-milestones'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const companyA = idOf('company:A')

let h: Harness
let samples: SamplesSeed
let planner: Browser
let manager: Browser
let readOnly: Browser
let managerId = ''
let counter = 0
const key = (label = 'k'): string => `w2b263-${label}-${++counter}-${newId()}`
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const system = () => callerFor(h.database, systemContext(tenant, newId()))

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' // B-W2b-GB29 (G221): + PUT (the allocation board)
async function as(browser: Browser, method: Method, url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': key() } })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
const issuesOf = (body: Json): string[] => (body.error?.issues ?? []).map((issue: Json) => String(issue.path))
const refusalOf = (body: Json): string => issuesOf(body).find((path) => path.startsWith('refusal/')) ?? ''
const eventsOf = async (subject: string) => admin<{ type: string; payload: Json }>('SELECT type, payload FROM "OutboxEvent" WHERE subject = $1 ORDER BY "occurredAt", id', [subject])
const auditsOf = async (recordId: string) => admin<{ action: string; reason: string | null; after: Json }>('SELECT action, reason, after FROM "AuditLog" WHERE "recordId" = $1 ORDER BY "at", id', [recordId])

async function officeBrowser(seedTenant: TestTenant, email: string, role: string): Promise<{ browser: Browser; id: string }> {
  const user = await addUser(h, seedTenant, { email, role })
  const browser = new Browser(h.app)
  expect((await browser.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, browser)
  return { browser, id: user.id }
}

let orders: Record<string, string> = {}
let workOrders: Record<string, string> = {}
const read = async (browser: Browser = planner) => as(browser, 'GET', `/planning/milestones?companyId=${companyA}`)
const orderIn = (world: Json, number: string): Json => world.orders.find((order: Json) => order.number === number)
const gateIn = (world: Json, gateId: string): Json => world.orders.flatMap((order: Json) => order.gates).find((gate: Json) => gate.id === gateId)

beforeAll(async () => {
  h = await startHarness('planning_milestones')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  samples = await seedSamples({ db: h.database, namespace: NS })
  // SEED-SO-0003 with SEED-WO-0003 released (the serial style).
  await seedQuality({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  planner = (await officeBrowser(seedTenant, 'pina.planner@seed-a.example.com', 'planner')).browser
  const pm = await officeBrowser(seedTenant, 'piero.pm@seed-a.example.com', 'production_manager')
  manager = pm.browser
  managerId = pm.id
  readOnly = (await officeBrowser(seedTenant, 'rita.reader@seed-a.example.com', 'read_only')).browser
  orders = Object.fromEntries((await admin<{ id: string; number: string }>('SELECT id, number FROM "SalesOrder" WHERE "tenantId" = $1', [tenant])).map((row) => [row.number, row.id]))
  workOrders = Object.fromEntries((await admin<{ id: string; number: string }>('SELECT id, number FROM "WorkOrder" WHERE "tenantId" = $1', [tenant])).map((row) => [row.number, row.id]))
}, 900_000)

afterAll(async () => {
  await h?.close()
}, 60_000)

describe('Time & action: the gates and milestones of the open orders (PLN-186)', () => {
  it('reads every open order with its gates, milestones and the waiting tiles; actions say what may happen and why', async () => {
    const world = await read()
    expect(world.orders.map((order: Json) => order.number).sort()).toEqual(['SEED-SO-0001', 'SEED-SO-0002', 'SEED-SO-0003'])
    const so2 = orderIn(world, 'SEED-SO-0002')
    expect(so2.gates.map((gate: Json) => [gate.kind, gate.state])).toEqual([
      ['OTHER', 'WAITING'],
      ['PP_SAMPLE', 'WAITING'],
      ['LEATHER_APPROVED', 'PASSED'],
      ['TRIMS_IN', 'STARTED_BEFORE'],
    ])
    expect(so2.waiting.sort()).toEqual(['OTHER', 'PP_SAMPLE'])
    expect(so2.workOrders).toEqual({ count: 2, notStarted: 1, byKind: [{ kind: 'SIZE_GRID', count: 2, notStarted: 1 }] })
    const pp = gateIn(world, samples.gateIds.pp)
    expect(pp).toMatchObject({ sampleRound: { number: 'SEED-SR-0003', kind: 'PRE_PRODUCTION', decision: null }, holds: 1, leather: null })
    // The planner may keep gates but not start before one; the pre-production gate waits for its round.
    expect(pp.actions.pass).toMatchObject({ allowed: false, needs: null, refusal: { code: 'ROUND_NOT_APPROVED' } })
    expect(pp.actions.startBefore).toMatchObject({ allowed: false, needs: 'planning.milestones.override' })
    expect(gateIn(world, samples.gateIds.leather)).toMatchObject({ leather: 'NOT_RECEIVED', actions: { remove: { allowed: false, refusal: { code: 'KEPT' } } } })
    expect(gateIn(world, samples.gateIds.trims).startedBefore).toMatchObject({ reason: expect.any(String) })
    // Milestones: four gates, production start (SEED-WO-0001 started), ship (the promise date).
    expect(so2.milestones.filter((row: Json) => row.kind === 'GATE')).toHaveLength(4)
    expect(so2.milestones.filter((row: Json) => row.kind !== 'GATE').map((row: Json) => row.kind).sort()).toEqual(['SHIP', 'START'])
    expect(so2.milestones.find((row: Json) => row.kind === 'START')).toMatchObject({ state: 'DONE', actual: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    expect(so2.milestones.find((row: Json) => row.kind === 'SHIP')).toMatchObject({ target: seedDay('2026-12-04'), state: 'TO_COME' })
    // SEED-SO-0001 has no work order: no production start milestone.
    expect(orderIn(world, 'SEED-SO-0001').milestones.map((row: Json) => row.kind)).toEqual(['SHIP'])
    expect(world.tiles).toEqual({ SAMPLE: 1, LEATHER_NOT_RECEIVED: 0, LEATHER_NOT_PASSED: 0, TRIMS: 0, OTHER: 1 })
    // Read-only reads it all and may do nothing.
    const reader = gateIn(await read(readOnly), samples.gateIds.other)
    expect(reader.actions.pass).toMatchObject({ allowed: false, needs: 'planning.milestones.manage' })
  })

  it('N33: the search, the filter bar and a pressed tile leave orders out, each order stays whole; the tiles count under the search and the bar; the choices are the open orders the person plans for', async () => {
    const asked = (more: string) => as(planner, 'GET', `/planning/milestones?companyId=${companyA}${more}`)
    const numbers = (world: Json) => world.orders.map((order: Json) => order.number)
    const bar = (f: string) => asked(`&f=${encodeURIComponent(f)}`)
    const all = await asked('')
    const so2 = orderIn(all, 'SEED-SO-0002')
    const waiting = await bar('milestone:PP_SAMPLE;state:WAITING')
    expect(numbers(waiting)).toEqual(['SEED-SO-0002'])
    expect(waiting.orders[0].milestones).toEqual(so2.milestones)
    // A tile counts the gates the bar asks for: the other waiting gate of the same order is not one of them.
    expect(waiting.tiles).toEqual({ SAMPLE: 1, LEATHER_NOT_RECEIVED: 0, LEATHER_NOT_PASSED: 0, TRIMS: 0, OTHER: 0 })
    const pressed = await asked('&tile=OTHER')
    expect(numbers(pressed)).toEqual(['SEED-SO-0002'])
    expect(pressed.tiles).toEqual(all.tiles)
    const customer = so2.customer
    expect(numbers(await asked(`&q=${encodeURIComponent(customer.name)}`))).toEqual(numbers(all).filter((number: string) => orderIn(all, number).customer.id === customer.id))
    expect(numbers(await bar(`customer:${customer.id};order:${orders['SEED-SO-0002']}`))).toEqual(['SEED-SO-0002'])
    const choices = async (field: string) => (await as(planner, 'GET', `/list-filters/planning.milestones/${field}`)).choices as Json[]
    expect((await choices('order')).map((choice) => choice.value)).toEqual(expect.arrayContaining(Object.values(orders)))
    expect((await choices('customer')).map((choice) => choice.value)).toContain(customer.id)
    const planners = [...new Set(so2.gates.flatMap((gate: Json) => (gate.owner ? [gate.owner.id] : [])))]
    expect((await choices('owner')).map((choice) => choice.value)).toEqual(expect.arrayContaining(planners))
    await as(planner, 'GET', `/planning/milestones?companyId=${companyA}&f=${encodeURIComponent('state:LOST')}`, undefined, 400)
  })

  it('adds, changes and removes gates; refuses in words and codes what the rules and the database refuse', async () => {
    const so1 = orders['SEED-SO-0001']!
    // One per kind and order.
    expect(refusalOf(await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: orders['SEED-SO-0002'], kind: 'TRIMS_IN' }, 409))).toBe('refusal/GATE_EXISTS')
    // Other says what it is; a round only on a sample gate; the round must be one of the order's.
    expect(refusalOf(await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: so1, kind: 'OTHER', label: '   ' }, 409))).toBe('refusal/LABEL_NEEDED')
    expect(refusalOf(await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: so1, kind: 'LAB_PASSED', sampleRoundId: samples.roundIds.proto }, 409))).toBe('refusal/ROUND_ONLY_SAMPLE')
    expect(refusalOf(await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: so1, kind: 'PP_SAMPLE', sampleRoundId: samples.roundIds.pp }, 409))).toBe('refusal/ROUND_NOT_OF_ORDER')
    expect(refusalOf(await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: so1, kind: 'PP_SAMPLE', sampleRoundId: samples.roundIds.proto }, 409))).toBe('refusal/ROUND_KIND')
    // Read-only may not add.
    await as(readOnly, 'POST', '/planning/milestones/gates', { salesOrderId: so1, kind: 'LAB_PASSED' }, 403)

    // A sample gate naming an approved round passes at once, by its round.
    const sample = (await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: so1, kind: 'SAMPLE_APPROVED', sampleRoundId: samples.roundIds.proto, targetDate: seedDay('2026-11-20') }, 201)).gate
    expect(sample).toMatchObject({ state: 'PASSED', via: 'SAMPLE', passedBy: null, sampleRound: { number: 'SEED-SR-0002' } })
    expect((await one('SELECT "passedById" FROM "OrderGate" WHERE id = $1', [sample.id])).passedById).toBe(SYSTEM_ACTOR_ID)

    const lab = (await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: so1, kind: 'LAB_PASSED', targetDate: seedDay('2026-11-18') }, 201)).gate
    expect(lab).toMatchObject({ state: 'WAITING', targetDate: seedDay('2026-11-18'), ownerId: null, actions: { edit: { allowed: true }, remove: { allowed: true } } })
    const moved = (await as(planner, 'PATCH', `/planning/milestones/gates/${lab.id}`, { version: lab.version, targetDate: seedDay('2026-11-21') })).gate
    expect(moved).toMatchObject({ targetDate: seedDay('2026-11-21'), version: lab.version + 1 })
    // A stale version is a 409 that names the version now.
    await as(planner, 'PATCH', `/planning/milestones/gates/${lab.id}`, { version: lab.version, targetDate: seedDay('2026-11-22') }, 409)
    const extra = (await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: so1, kind: 'OTHER', label: 'Hang tag artwork (made-up)' }, 201)).gate
    expect(await as(planner, 'POST', `/planning/milestones/gates/${extra.id}/remove`, { version: extra.version })).toEqual({ removed: extra.id })
    // A passed gate is kept.
    expect(refusalOf(await as(planner, 'POST', `/planning/milestones/gates/${sample.id}/remove`, { version: sample.version }, 409))).toBe('refusal/KEPT')

    const audits = (await auditsOf(lab.id)).map((row) => row.action)
    expect(audits).toEqual(['planning.milestones.addGate', 'planning.milestones.editGate'])
    expect((await eventsOf(lab.id)).map((row) => [row.type, row.payload.change])).toEqual([
      ['order_gate.changed', 'ADDED'],
      ['order_gate.changed', 'EDITED'],
    ])
  })

  it('the planning board holds a drop while a gate waits; place all by due date skips the order with the code', async () => {
    const wo2 = workOrders['SEED-WO-0002']!
    const line = await one<{ id: string; siteId: string }>('SELECT id, "siteId" FROM "Line" WHERE "tenantId" = $1 ORDER BY code LIMIT 1', [tenant])
    const held = await as(planner, 'POST', '/planning/schedule/slots', { workOrderId: wo2, operationId: null, lane: { kind: 'LINE', id: line.id }, startAt: new Date(Date.now() + 86_400_000).toISOString() }, 409)
    expect(refusalOf(held)).toBe('refusal/GATE_NOT_PASSED')
    expect(issuesOf(held)).toEqual(expect.arrayContaining([`gate/${samples.gateIds.other}`, `gate/${samples.gateIds.pp}`]))
    expect(held.error.message).toMatch(/^SEED-WO-0002 waits on 2 gates not passed/)
    const preview = await as(planner, 'POST', '/planning/schedule/place-by-due-date', { siteId: line.siteId, apply: false })
    expect(preview.skipped).toEqual(expect.arrayContaining([expect.objectContaining({ workOrderId: wo2, code: 'GATE_NOT_PASSED' })]))
    // B-W2b-GB29 (G221): the allocation board holds it too (a line given), with the same code and gates; nothing is written.
    const before = await one<{ version: number; lineId: string | null }>('SELECT version, "lineId" FROM "WorkOrder" WHERE id = $1', [wo2])
    const target = (await admin<{ id: string }>('SELECT id FROM "Line" WHERE "siteId" = $1 ORDER BY code', [line.siteId])).find((row) => row.id !== before.lineId)!
    const allocated = await as(planner, 'PUT', `/planning/allocation/work-orders/${wo2}`, { version: before.version, lineId: target.id, parts: [] }, 409)
    expect(refusalOf(allocated)).toBe('refusal/GATE_NOT_PASSED')
    expect(issuesOf(allocated)).toEqual(expect.arrayContaining([`gate/${samples.gateIds.other}`, `gate/${samples.gateIds.pp}`]))
    expect(await one('SELECT version, "lineId" FROM "WorkOrder" WHERE id = $1', [wo2])).toEqual(before)
  })

  it("B-W2b-F22: the sample work order of the order's pre-production round is never held; its production work order still is", async () => {
    const wo2 = workOrders['SEED-WO-0002']!
    const so2 = orders['SEED-SO-0002']!
    // SEED-WO-0001 and SEED-WO-0002 already take every size of SO-0002's lines: the samples are made on a made-up line 30 of
    // the same order (a copy of line 10, BLK 50/52/54), as the samples test makes them on a copy of that line.
    const line30 = newId()
    await admin(
      `INSERT INTO "SalesOrderLine" SELECT (jsonb_populate_record(NULL::"SalesOrderLine", to_jsonb(l) || jsonb_build_object('id', $2::uuid, 'seq', 30, 'version', 1))).* FROM "SalesOrderLine" l WHERE l."orderId" = $1 AND l.seq = 10`,
      [so2, line30],
    )
    await admin(
      `INSERT INTO "SalesOrderLineSize" SELECT (jsonb_populate_record(NULL::"SalesOrderLineSize", to_jsonb(z) || jsonb_build_object('id', gen_random_uuid(), 'lineId', $2::uuid, 'version', 1))).* FROM "SalesOrderLineSize" z JOIN "SalesOrderLine" l ON l.id = z."lineId" WHERE l."orderId" = $1 AND l.seq = 10`,
      [so2, line30],
    )
    // The production manager keeps sample rounds and makes work orders (sales.samples.manage + workorders.manage): the
    // pre-production round SEED-SR-0003 that the PP gate waits for gets its SAMPLE work order through the real route.
    const made = await as(manager, 'POST', `/sales/samples/rounds/${samples.roundIds.pp}/work-orders`, { lines: [{ salesOrderLineId: line30 }] }, 201)
    const sample = made.workOrder.id as string
    const row = await one<{ kind: string; sampleRoundId: string; siteId: string }>('SELECT kind::text AS kind, "sampleRoundId", "siteId" FROM "WorkOrder" WHERE id = $1', [sample])
    expect(row).toMatchObject({ kind: 'SAMPLE', sampleRoundId: samples.roundIds.pp })
    // The gate's count holds SEED-WO-0002 only (the sample is not the order's production).
    expect(gateIn(await read(), samples.gateIds.pp)).toMatchObject({ state: 'WAITING', holds: 1 })
    // W1's create stores no operation on a draft (its release writes them, and this harness has no certificate to release
    // it): like the seed's SEED-WO-0002, the sample draft gets its four operations stored (a copy of SEED-WO-0002's), so the
    // board has work of it to place.
    await admin(
      `INSERT INTO "WorkOrderOperation" SELECT (jsonb_populate_record(NULL::"WorkOrderOperation", to_jsonb(o) || jsonb_build_object('id', gen_random_uuid(), 'workOrderId', $2::uuid, 'version', 1))).* FROM "WorkOrderOperation" o WHERE o."workOrderId" = $1`,
      [wo2, sample],
    )

    // Place all by due date: the gate holds SEED-WO-0002, never the sample work order.
    const siteId = row.siteId
    const preview = await as(planner, 'POST', '/planning/schedule/place-by-due-date', { siteId, workOrderIds: [sample, wo2], apply: false })
    expect(preview.skipped).toEqual(expect.arrayContaining([expect.objectContaining({ workOrderId: wo2, code: 'GATE_NOT_PASSED' })]))
    expect(preview.skipped.filter((row: Json) => row.workOrderId === sample && row.code === 'GATE_NOT_PASSED')).toEqual([])
    expect(preview.slots.some((row: Json) => row.workOrderId === sample), JSON.stringify(preview.skipped)).toBe(true)

    // Placed by hand while the gate waits: 201; SEED-WO-0002 still answers 409.
    const line = await one<{ id: string }>('SELECT id FROM "Line" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY code, id LIMIT 1', [tenant, siteId])
    const startAt = new Date(Date.now() + 86_400_000).toISOString()
    const placed = await as(planner, 'POST', '/planning/schedule/slots', { workOrderId: sample, operationId: null, lane: { kind: 'LINE', id: line.id }, startAt, overloadReason: 'Made-up: the samples go first.' }, 201)
    expect(placed.slot).toMatchObject({ workOrderId: sample })
    expect(refusalOf(await as(planner, 'POST', '/planning/schedule/slots', { workOrderId: wo2, operationId: null, lane: { kind: 'LINE', id: line.id }, startAt }, 409))).toBe('refusal/GATE_NOT_PASSED')
    expect(gateIn(await read(), samples.gateIds.pp)).toMatchObject({ state: 'WAITING', holds: 1 })
  })

  it("B-W2b-284: production start follows the order's production work orders only; the order counts its work orders per kind", async () => {
    // F22's case made SEED-SR-0003's SAMPLE work order on SO-0002 and placed its bar on the working plan.
    const sample = (await one<{ id: string }>('SELECT id FROM "WorkOrder" WHERE "sampleRoundId" = $1 ORDER BY "createdAt", id LIMIT 1', [samples.roundIds.pp])).id
    const before = orderIn(await read(), 'SEED-SO-0002')
    expect(before.workOrders).toEqual({
      count: 3,
      notStarted: 2,
      byKind: [
        { kind: 'SIZE_GRID', count: 2, notStarted: 1 },
        { kind: 'SAMPLE', count: 1, notStarted: 1 },
      ],
    })
    const start = before.milestones.find((row: Json) => row.kind === 'START')
    // The sample's bar moved far before every production bar: the old read took the earliest bar of ANY work order.
    await admin('UPDATE "ScheduleSlot" SET "startAt" = "startAt" - interval \'400 days\', "endAt" = "endAt" - interval \'400 days\' WHERE "workOrderId" = $1 AND "planKind" = \'WORKING\'', [sample])
    const early = await one<{ day: string }>('SELECT to_char(min("startAt") AT TIME ZONE \'Europe/Rome\', \'YYYY-MM-DD\') AS day FROM "ScheduleSlot" WHERE "workOrderId" = $1 AND "planKind" = \'WORKING\'', [sample])
    const after = orderIn(await read(), 'SEED-SO-0002').milestones.find((row: Json) => row.kind === 'START')
    expect(after).toMatchObject({ target: start.target, actual: start.actual })
    expect(after.target).not.toBe(early.day)
  })

  it('starts before the gate only by someone other than its planner and maker, with a reason', async () => {
    const world = await read(manager)
    const pp = gateIn(world, samples.gateIds.pp)
    expect(pp.actions.startBefore).toMatchObject({ allowed: true })
    await as(planner, 'POST', `/planning/milestones/gates/${pp.id}/start-before`, { version: pp.version, reason: 'Made-up: the brand said go by phone.' }, 403)
    expect(issuesOf(await as(manager, 'POST', `/planning/milestones/gates/${pp.id}/start-before`, { version: pp.version, reason: 'ok' }, 400))).toContain('body/reason')
    const started = (await as(manager, 'POST', `/planning/milestones/gates/${pp.id}/start-before`, { version: pp.version, reason: 'Made-up: the brand approved by phone, the PP sample comes Friday.' })).gate
    expect(started).toMatchObject({ state: 'STARTED_BEFORE', startedBefore: { by: { id: managerId }, reason: 'Made-up: the brand approved by phone, the PP sample comes Friday.' } })
    expect(refusalOf(await as(manager, 'POST', `/planning/milestones/gates/${pp.id}/start-before`, { version: started.version, reason: 'Again (made-up).' }, 409))).toBe('refusal/STARTED_BEFORE')
    const audit = (await auditsOf(pp.id)).find((row) => row.action === 'planning.milestones.startBefore')!
    expect(audit.reason).toBe('Made-up: the brand approved by phone, the PP sample comes Friday.')

    // The manager's own gate: they may not start before it (neither its owner nor its maker); the database says the same.
    const own = (await as(manager, 'POST', '/planning/milestones/gates', { salesOrderId: orders['SEED-SO-0003'], kind: 'TRIMS_IN' }, 201)).gate
    expect(own.actions.startBefore).toMatchObject({ allowed: false, refusal: { code: 'OWN_GATE' } })
    expect(refusalOf(await as(manager, 'POST', `/planning/milestones/gates/${own.id}/start-before`, { version: own.version, reason: 'Made-up: my own gate.' }, 409))).toBe('refusal/OWN_GATE')
    await expect(admin('UPDATE "OrderGate" SET "overriddenAt" = now(), "overriddenById" = $2, "overrideReason" = $3 WHERE id = $1', [own.id, managerId, 'x'])).rejects.toThrow(/neither its owner nor its maker/)
  })

  it('passes a sample gate when its round is approved (the handler of sample_round.decided), even one started before', async () => {
    await admin(`UPDATE "SampleRound" SET stage = 'DECIDED', decision = 'APPROVED', "decidedAt" = now(), "decidedVia" = 'OFFICE', "decidedById" = $2 WHERE id = $1`, [samples.roundIds.pp, managerId])
    expect(await passGatesOfRound(system(), samples.roundIds.pp, 'REJECTED', { key: newId() })).toEqual([])
    expect(await passGatesOfRound(system(), samples.roundIds.pp, 'APPROVED', { key: newId() })).toEqual([samples.gateIds.pp])
    const gate = gateIn(await read(), samples.gateIds.pp)
    expect(gate).toMatchObject({ state: 'PASSED', via: 'SAMPLE', passedBy: null, startedBefore: { reason: expect.any(String) } })
    expect((await eventsOf(samples.gateIds.pp)).map((row) => [row.payload.change, row.payload.via])).toEqual([
      ['STARTED_BEFORE', null],
      ['PASSED', 'SAMPLE'],
    ])
    // A repeat finds nothing waiting.
    expect(await passGatesOfRound(system(), samples.roundIds.pp, 'APPROVED', { key: newId() })).toEqual([])
  })

  it('marks gates done in one command (never on a day to come); the board then takes the drop', async () => {
    const world = await read()
    const other = gateIn(world, samples.gateIds.other)
    expect(refusalOf(await as(planner, 'POST', '/planning/milestones/gates/pass', { gates: [{ id: other.id, version: other.version }], on: '2999-01-01' }, 409))).toBe('refusal/FUTURE_DAY')
    const lab = orderIn(world, 'SEED-SO-0001').gates.find((gate: Json) => gate.kind === 'LAB_PASSED')
    const done = await as(planner, 'POST', '/planning/milestones/gates/pass', { gates: [{ id: other.id, version: other.version }, { id: lab.id, version: lab.version }] })
    expect(done.passed).toEqual([
      { id: other.id, version: other.version + 1 },
      { id: lab.id, version: lab.version + 1 },
    ])
    const after = await read()
    expect(gateIn(after, other.id)).toMatchObject({ state: 'PASSED', via: 'OFFICE', passedBy: { name: expect.any(String) } })
    expect(orderIn(after, 'SEED-SO-0002').waiting).toEqual([])
    expect(after.tiles).toMatchObject({ SAMPLE: 0, OTHER: 0 })
    const preview = await as(planner, 'POST', '/planning/schedule/place-by-due-date', { siteId: (await one('SELECT "siteId" FROM "WorkOrder" WHERE id = $1', [workOrders['SEED-WO-0002']])).siteId, apply: false })
    expect(preview.skipped.filter((row: Json) => row.code === 'GATE_NOT_PASSED' && row.workOrderId === workOrders['SEED-WO-0002'])).toEqual([])
  })

  it("passes an order's leather gate when every leather lot reserved for it is released (the handler of lot.released)", async () => {
    const so3 = orders['SEED-SO-0003']!
    const gate = (await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: so3, kind: 'LEATHER_APPROVED', targetDate: seedDay('2026-11-19') }, 201)).gate
    expect(gate).toMatchObject({ state: 'WAITING', leather: 'NOT_RECEIVED' })
    expect((await read()).tiles.LEATHER_NOT_RECEIVED).toBe(1)
    const lot = await one<{ lotId: string; itemId: string }>(`SELECT id AS "lotId", "itemId" FROM "Lot" WHERE "tenantId" = $1 AND code = 'SEED-LOT-LEA-01'`, [tenant])
    // Nothing reserved for SEED-SO-0003 yet: the release of the lot passes nothing.
    expect(await passLeatherGatesOfLot(system(), lot.lotId, lot.itemId, { key: newId() })).toEqual([])
    // The lot (released) reserved for SEED-WO-0003 by area, in its own colour (as a planner's reserve writes it).
    await admin(
      `INSERT INTO "Reservation" (id, "tenantId", "companyId", "siteId", kind, "itemId", "itemColourId", "lotId", quantity, "workOrderId", status, "createdAt", "updatedAt")
       SELECT $1, l."tenantId", l."companyId", l."siteId", 'AREA', l."itemId", l."itemColourId", l.id, 1, $2, 'ACTIVE', now(), now() FROM "Lot" l WHERE l.id = $3`,
      [newId(), workOrders['SEED-WO-0003'], lot.lotId],
    )
    expect(gateIn(await read(), gate.id)).toMatchObject({ state: 'WAITING', leather: 'PASSED' })
    expect(await passLeatherGatesOfLot(system(), lot.lotId, lot.itemId, { key: newId() })).toEqual([gate.id])
    expect(gateIn(await read(), gate.id)).toMatchObject({ state: 'PASSED', via: 'LOT' })
    expect((await auditsOf(gate.id)).at(-1)).toMatchObject({ action: 'planning.milestones.passGate', after: { passedBy: 'LOT', lotId: lot.lotId } })
  })
})

// ---- B-W2b-GB29 (G221, B-W2b-263's gaps): the gate's owner is told; leather bought for an order counts --------------------
describe("the gate's owner is told, and leather bought for an order counts (B-W2b-GB29, G221)", () => {
  const fanOutOf = async (gateId: string, change: string): Promise<number> => {
    const { fanOut } = await import('../../../platform/notifications/fan-out')
    const rows = await admin(`SELECT * FROM "OutboxEvent" WHERE subject = $1 AND type = 'order_gate.changed' AND payload->>'change' = $2 ORDER BY "occurredAt", id`, [gateId, change])
    let made = 0
    for (const row of rows) {
      const envelope = { eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload }
      made += await fanOut(system(), envelope as never)
    }
    return made
  }
  const toldOf = (gateId: string) => admin(`SELECT "userId", category::text AS category, "messageKey", "recordType", "recordLabel", "actorId" FROM "Notification" WHERE "recordType" = 'OrderGate' AND "recordId" = $1 ORDER BY "createdAt", id`, [gateId])

  it('the planner who owns a gate is told when someone starts before it (ALERT) and when it is marked done (SYSTEM); never for what they did themselves', async () => {
    const plannerId = (await one<{ id: string }>(`SELECT id FROM "User" WHERE "tenantId" = $1 AND email = 'pina.planner@seed-a.example.com'`, [tenant])).id
    const gate = (await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: orders['SEED-SO-0001'], kind: 'TRIMS_IN', ownerId: plannerId }, 201)).gate
    // Added: nobody is told (only a pass or a start before tells the owner).
    expect(await fanOutOf(gate.id, 'ADDED')).toBe(0)
    const started = (await as(manager, 'POST', `/planning/milestones/gates/${gate.id}/start-before`, { version: gate.version, reason: 'Made-up: the trims are on the truck.' })).gate
    expect(await fanOutOf(gate.id, 'STARTED_BEFORE')).toBe(1)
    await as(manager, 'POST', '/planning/milestones/gates/pass', { gates: [{ id: gate.id, version: started.version }] })
    expect(await fanOutOf(gate.id, 'PASSED')).toBe(1)
    expect(await toldOf(gate.id)).toEqual([
      { userId: plannerId, category: 'ALERT', messageKey: 'notifications.planning.gateStartedBefore', recordType: 'OrderGate', recordLabel: 'SEED-SO-0001', actorId: managerId },
      { userId: plannerId, category: 'SYSTEM', messageKey: 'notifications.planning.gatePassed', recordType: 'OrderGate', recordLabel: 'SEED-SO-0001', actorId: managerId },
    ])
    // The owner marks their own gate done: nobody is told.
    const own = (await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: orders['SEED-SO-0001'], kind: 'OTHER', label: 'Made-up: hang tags', ownerId: plannerId }, 201)).gate
    await as(planner, 'POST', '/planning/milestones/gates/pass', { gates: [{ id: own.id, version: own.version }] })
    expect(await fanOutOf(own.id, 'PASSED')).toBe(0)
  })

  it("leather bought for the order and received counts at its leather gate, reserved or not; the lot's release passes it", async () => {
    const so1 = orders['SEED-SO-0001']!
    const lot = await one<{ lotId: string; itemId: string; purchaseOrderLineId: string }>(
      `SELECT l.id AS "lotId", l."itemId", r."purchaseOrderLineId" FROM "Lot" l JOIN "GoodsReceiptLine" r ON r.id = l."receiptLineId" WHERE l."tenantId" = $1 AND l.code = 'SEED-LOT-LEA-01'`,
      [tenant],
    )
    expect(lot.purchaseOrderLineId).toBeTruthy()
    const line = await one<{ id: string; partyId: string }>(`SELECT id, "partyId" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [so1])
    const gate = (await as(planner, 'POST', '/planning/milestones/gates', { salesOrderId: so1, kind: 'LEATHER_APPROVED' }, 201)).gate
    expect(gate).toMatchObject({ state: 'WAITING', leather: 'NOT_RECEIVED' })
    // The lot's purchase line was ordered for SO-0001's line alone (B-W2b-306's order-specific buy); nothing is reserved for it.
    await admin(
      `INSERT INTO "MaterialRequirement" SELECT (jsonb_populate_record(NULL::"MaterialRequirement", to_jsonb(m) || jsonb_build_object('id', $1::text, 'seq', 9999, 'orderSpecific', true, 'decision', 'ORDERED', 'purchaseOrderLineId', $2::text, 'reservedForLineId', $3::text, 'reservedForPartyId', $4::text, 'itemId', $5::text, 'itemColourId', (SELECT "itemColourId" FROM "PurchaseOrderLine" WHERE id = $2::uuid), 'action', 'BUY', 'decidedAt', now(), 'sources', jsonb_build_array(jsonb_build_object('orderLineId', $3::text)), 'version', 1))).* FROM "MaterialRequirement" m WHERE m."tenantId" = $6 AND m."siteId" = (SELECT "siteId" FROM "PurchaseOrderLine" WHERE id = $2::uuid) ORDER BY m."createdAt" DESC LIMIT 1`,
      [newId(), lot.purchaseOrderLineId, line.id, line.partyId, lot.itemId, tenant],
    )
    expect(gateIn(await read(), gate.id)).toMatchObject({ state: 'WAITING', leather: 'PASSED' })
    expect(await passLeatherGatesOfLot(system(), lot.lotId, lot.itemId, { key: newId() })).toEqual([gate.id])
    expect(gateIn(await read(), gate.id)).toMatchObject({ state: 'PASSED', via: 'LOT' })
  })
})
// ---- end B-W2b-GB29
