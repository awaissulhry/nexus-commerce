import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedReturns, type ReturnsSeed } from '../../../../../../packages/factory-db/seed/returns'
import { seed as seedSchedule } from '../../../../../../packages/factory-db/seed/schedule'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { seedHappenedDay } from '@nexus/factory-db/testing' // owr-b-89 / gh-b-45: the customer's DDT is dated as it happened (seed/returns.ts)

/**
 * Repairs and alterations (B-W2a-57; SAL-383 repair order from a case, SAL-390 repair stages, LOG-116 repair round trip)
 * on the local stack: a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security, the
 * …_sales_w2a_guards repair triggers and the DDT's source check are real), the real app with test sessions, the files
 * platform on its FAKE R2. Tenant A from the factory-db seeds up to returns, reasons and the schedule: SEED-REP-0001
 * (RECEIVED, a PPE jacket SEED-JKT-02 BLK 50, from SEED-RMA-0002's line decided Repair, the customer's DDT SEED-C1-R-7),
 * SEED-CMP-0001 (a safety complaint about the same jacket), SH-0001's RED 52 (PPE, not returned yet), the revision's
 * routing at A1's work centres, the DDT series. The safety check is an e-signature: a quality inspector signs in through
 * the harness's real sign-in with two-factor (step-up). Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/repairs`.
 */

let h: Harness
let app: FastifyInstance
let seeded: ReturnsSeed

const NS = 'w2a57-repairs-a'
const idIn = (key: string) => seedUuid(NS, key)
const T = idIn('tenant')
const companyA = idIn('company:A')
const companyB = idIn('company:B')
const siteA = idIn('site:A1')
const P1 = idIn('party:P1')
const RED_LINE = idIn('production:sales-order:SO-0002:20')
const TODAY = businessDate(new Date())
const YEAR = TODAY.slice(0, 4)
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'A' }, { id: companyB, code: 'B' }] }

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH'
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
// B-SA-004b: the repair row's own customer (what its events name).
const partyOfRepair = async (repairId: string): Promise<string> => (await admin<{ partyId: string }>(`SELECT "partyId"::text AS "partyId" FROM "RepairOrder" WHERE id = $1`, [repairId]))[0]!.partyId
let counter = 0
const key = (label = 'k'): string => `repairs-${label}-${++counter}-${newId()}`

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (permissions: Permission[], companies: Grant['companies'] = 'all', actorId = newId()): (() => SessionContext) => () => ({ audience: 'office', tenantId: T, actorId, grants: [grant(permissions, companies)] })
const REPAIRS: Permission[] = ['sales.repairs.view', 'sales.repairs.manage', 'sales.repairs.receive']
const RETURNS: Permission[] = ['sales.returns.view', 'sales.returns.manage', 'sales.returns.receive', 'sales.returns.inspect', 'sales.returns.decide']
const SESSIONS: Record<string, () => SessionContext> = {
  sales: office([...REPAIRS, ...RETURNS, 'threads.read', 'threads.post']),
  production: office(['sales.repairs.view', 'sales.repairs.manage', 'workorders.view', 'workorders.manage', 'workorders.release', 'workorders.complete']),
  warehouse: office(['sales.repairs.view', 'sales.repairs.receive', 'sales.repairs.ship', 'shipping.view', 'shipping.ddt.issue', 'shipping.ddt.cancel']),
  shipperOnly: office(['sales.repairs.view', 'sales.repairs.ship']),
  viewer: office(['sales.repairs.view']),
  companyB: office([...REPAIRS, 'sales.repairs.ship', 'shipping.ddt.issue'], [companyB]),
}

async function call(session: string, method: Method, url: string, body?: unknown, idempotencyKey = key(session)) {
  const response = await app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': idempotencyKey }) }, ...(body === undefined ? {} : { payload: body as object }) })
  return { status: response.statusCode, body: response.json() as Json }
}
async function ok(session: string, method: Method, url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(session, method, url, body)
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body
}
async function refused(session: string, method: Method, url: string, body: unknown, status: number): Promise<Json> {
  const answer = await call(session, method, url, body)
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body.error
}
const events = async (type: string, subject: string) => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = $1 AND subject = $2 ORDER BY "occurredAt", id`, [type, subject])).map((row) => row.payload)
const recordOf = async (repairId: string, session = 'sales') => (await ok(session, 'GET', `/sales/repairs/${repairId}`)).repair
const steps = (repair: Json) => (repair.steps as Json[]).map((step) => [step.stage, step.state])
const held = (repair: Json, action: string) => (repair.actions as Json[]).find((entry) => entry.action === action)?.held ?? null
const DDT = { transportBy: 'SENDER', packages: 1, grossWeightKg: '1.8', appearance: 'Scatola di cartone' } as const
const PASSED = { seams: 'PASS', abrasionZones: 'PASS', closures: 'PASS', protectors: { result: 'PASS', replaced: false }, certificateCovers: true } as const

let inspector: { browser: Browser; secret: string }

beforeAll(async () => {
  h = await startHarness('sales_repairs')
  await seedCore({ db: h.database, namespace: NS })
  seeded = await seedReturns({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedSchedule({ db: h.database, namespace: NS })
  // The system roles as the templates hold them now (sales.repairs.* for the quality inspector).
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  // Made-up legal data for the DDT (c.c. art. 2250), this year's DDT series with no last date, the FAKE file store's limits.
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA])
  await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'DDT', 'MAIN', $4, 'YEARLY', '{N}/{YYYY}', true) ON CONFLICT DO NOTHING`, [newId(), T, companyA, YEAR])
  await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'REPAIR', 'MAIN', $4, 'YEARLY', 'REP-{YYYY}-{N:4}', false) ON CONFLICT DO NOTHING`, [newId(), T, companyA, YEAR])
  await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [T])
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE provider = 'R2'`)
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
  const user = await addUser(h, TENANT, { email: 'qa.repairs@example.com', role: 'quality_inspector' })
  const browser = new Browser(h.app)
  const signIn = await browser.signIn(TENANT.slug, user.email, user.password)
  if (signIn.body.status !== 'signed_in') throw new Error(`sign-in: ${signIn.status} ${JSON.stringify(signIn.body)}`)
  inspector = { browser, secret: await enrolTotp(h, browser) }
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

async function inspectorCheck(repair: Json, checklist: unknown, status = 200, sign = true): Promise<Json> {
  if (sign) await stepUp(h, inspector.browser, inspector.secret)
  const answer = await inspector.browser.send('POST', `/sales/repairs/${repair.id}/safety-check`, { version: repair.version, checklist }, { headers: { 'idempotency-key': key('check') } })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body
}

let fromRma: Json

describe('a repair order from a return line decided Repair (SAL-383)', () => {
  it('refuses a second repair for a garment that has one, and a line not decided Repair', async () => {
    const taken = await refused('sales', 'POST', '/sales/repairs', { returnLineId: seeded.inspectedLineId }, 409)
    expect(taken.message).toBe('line 10 of SEED-RMA-0002 brought back 1 garment: SEED-REP-0001 is made for it already.')
    // A new return of the RED 52 jacket (PPE), received and graded, not decided yet.
    const made = await ok('sales', 'POST', '/sales/returns', { companyId: companyA, partyId: P1, lines: [{ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'DEFECT', reasonNote: 'The elbow protector pocket tore open.' }] }, 201)
    const rma = made.return
    const received = await ok('sales', 'POST', `/sales/returns/${rma.id}/receipts`, { version: rma.version, parcels: 1, parcelCondition: 'INTACT', customerDdtNumber: 'P1-DDT-91', customerDdtDate: TODAY, lines: [{ lineId: rma.lines[0].id, quantity: 1 }] }, 201)
    const graded = await ok('sales', 'POST', `/sales/returns/${rma.id}/grades`, { version: received.return.version, lines: [{ lineId: rma.lines[0].id, grade: 'DAMAGED', cause: 'OUR_DEFECT', conditionNote: 'Elbow pocket seam open; protector intact.' }] })
    const early = await ok('sales', 'POST', '/sales/repairs/preview', { returnLineId: rma.lines[0].id })
    expect(early.ok).toBe(false)
    expect(early.problems).toEqual([expect.objectContaining({ path: 'body/returnLineId', message: `Decide line 10 of ${rma.number} first: a repair order is made for a line decided Repair.` })])
    const decided = await ok('sales', 'POST', `/sales/returns/${rma.id}/decisions`, { version: graded.return.version, lines: [{ lineId: rma.lines[0].id, disposition: 'REPAIR', goodsOutcome: 'REPAIR' }] })
    // B-W2b-16: closing now would leave the garment unrepaired: the record says so before the click, the close too.
    const warning = { code: 'REPAIR_WITHOUT_ORDER', path: 'repairOrder', lineIds: [rma.lines[0].id], seqs: [10], message: 'Line 10 is decided Repair and no repair order was made for the garment (make it from the line, or the garment stays here unrepaired).' }
    expect(decided.return.closeWarnings).toEqual([warning])
    // No stock move for a repair: the garment never entered stock.
    expect(decided.moves).toEqual([])
    fromRma = { rma, lineId: rma.lines[0].id }
  })

  it('makes it RECEIVED with the line’s garment and the customer’s DDT, numbered, with its first stage event', async () => {
    const preview = await ok('sales', 'POST', '/sales/repairs/preview', { returnLineId: fromRma.lineId })
    expect(preview).toMatchObject({ ok: true, problems: [], draft: { stage: 'RECEIVED', siteId: siteA, partyId: P1, size: '52', safetyCheckRequired: true, inboundDdt: { number: 'P1-DDT-91', date: TODAY }, problem: 'The elbow protector pocket tore open.' } })
    const idem = key('create')
    const first = await call('sales', 'POST', '/sales/repairs', { returnLineId: fromRma.lineId }, idem)
    expect(first.status, JSON.stringify(first.body)).toBe(201)
    const repair = first.body.repair
    expect(repair).toMatchObject({
      number: `REP-${YEAR}-0001`,
      kind: 'REPAIR',
      stage: 'RECEIVED',
      site: { code: 'A1' },
      garment: { size: '52', style: { code: 'SEED-JKT-02', ppeCategory: expect.not.stringMatching(/^NOT_PPE$/) }, colourway: { code: 'RED' } },
      source: { returnLine: { id: fromRma.lineId, seq: 10, returnNumber: fromRma.rma.number }, complaint: null },
      inboundDdt: { number: 'P1-DDT-91', date: TODAY },
      safety: { required: true, state: 'NOT_CHECKED' },
      version: 1,
    })
    expect(repair.stages).toMatchObject([{ from: null, to: 'RECEIVED', note: `Made from line 10 of ${fromRma.rma.number}.` }])
    // What is wrong is the customer's sentence; what our people found when it came back is for the office.
    expect(repair).toMatchObject({ problem: 'The elbow protector pocket tore open.', internalNote: 'Found when it came back: Elbow pocket seam open; protector intact.' })
    expect(steps(repair)[0]).toEqual(['RECEIVED', 'CURRENT'])
    expect(held(repair, 'startRepair')).toBe(`Make the repair work order of ${repair.number} first and release it: the repair is done on it (Work › Make repair work order).`)
    // The same key answers the same repair; another one for the line is refused.
    expect((await call('sales', 'POST', '/sales/repairs', { returnLineId: fromRma.lineId }, idem)).body.repair.id).toBe(repair.id)
    expect((await refused('sales', 'POST', '/sales/repairs', { returnLineId: fromRma.lineId }, 409)).message).toContain(`${repair.number} is made for it already.`)
    expect(await events('repair.created', repair.id)).toEqual([{ repairId: repair.id, number: repair.number, partyId: P1, kind: 'REPAIR', stage: 'RECEIVED', returnLineId: fromRma.lineId, complaintId: null, safetyCheckRequired: true }])
    expect(await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1`, [repair.id])).toEqual([{ action: 'repairs.create' }])
    // B-W2b-16: with its repair order made, closing the return leaves nothing behind.
    const after = (await ok('sales', 'GET', `/sales/returns/${fromRma.rma.id}`)).return
    // Every repair is made, and none is back with the customer: "Close" is not the next thing to do.
    expect([after.closeWarnings, after.stillRuns]).toEqual([[], ['REPAIR']])
    expect(repair).toMatchObject({ earlierWorkOrders: [], reworkRound: false })
    fromRma.repair = repair
  })

  it('is reached only within the caller’s companies, and made only with the manage right', async () => {
    expect((await refused('companyB', 'GET', `/sales/repairs/${fromRma.repair.id}`, undefined, 404)).code).toBe('not_found')
    expect((await refused('companyB', 'POST', '/sales/repairs/preview', { returnLineId: fromRma.lineId }, 404)).message).toBe('Return line not found.')
    expect((await refused('viewer', 'POST', '/sales/repairs', { companyId: companyA, partyId: P1, problem: 'x' }, 403)).code).toBe('forbidden')
    expect((await ok('companyB', 'GET', '/sales/repairs?view=all')).repairs).toEqual([])
  })
})

describe('from a complaint, or by hand: waiting for the garment, its arrival, the way back unrepaired (SAL-383, LOG-116)', () => {
  let byComplaint: Json

  it('waits for the garment named by the complaint, then receives it with the customer’s DDT', async () => {
    const made = await ok('sales', 'POST', '/sales/repairs', { complaintId: seeded.complaintId, kind: 'REPAIR' }, 201)
    byComplaint = made.repair
    expect(byComplaint).toMatchObject({ stage: 'AWAITING_GOODS', receivedAt: null, garment: { size: '50', style: { code: 'SEED-JKT-02' } }, source: { complaint: { number: 'SEED-CMP-0001' } }, safety: { required: true } })
    expect(byComplaint.problem).toContain('left shoulder seam')
    expect(steps(byComplaint).every(([, state]) => state === 'WAITING')).toBe(true)
    expect((await refused('sales', 'POST', `/sales/repairs/${byComplaint.id}/stage`, { version: byComplaint.version, to: 'ESTIMATED', note: 'x' }, 409)).message).toBe(`Repair ${byComplaint.number} is waiting for the garment: it cannot be estimated from there (it goes on to received or cancelled).`)
    const received = await ok('warehouse', 'POST', `/sales/repairs/${byComplaint.id}/receive`, { version: byComplaint.version, inboundDdtNumber: 'P1-DDT-95', inboundDdtDate: TODAY })
    expect(received.warnings).toEqual([])
    expect(received.repair).toMatchObject({ stage: 'RECEIVED', inboundDdt: { number: 'P1-DDT-95', date: TODAY }, version: 2 })
    expect(received.repair.stages.map((row: Json) => [row.from, row.to])).toEqual([[null, 'AWAITING_GOODS'], ['AWAITING_GOODS', 'RECEIVED']])
    expect((await refused('warehouse', 'POST', `/sales/repairs/${byComplaint.id}/receive`, { version: 2 }, 409)).message).toBe(`The garment of repair ${byComplaint.number} is here already (received).`)
    byComplaint = received.repair
  })

  it('goes back unrepaired only with why and its DDT; it is not cancelled while the garment is here', async () => {
    expect((await refused('sales', 'POST', `/sales/repairs/${byComplaint.id}/cancel`, { version: byComplaint.version, reason: 'The customer withdrew it.' }, 409)).message).toBe(`The garment of repair ${byComplaint.number} is here: send it back unrepaired instead of cancelling.`)
    expect((await refused('warehouse', 'POST', `/sales/repairs/${byComplaint.id}/ship`, { version: byComplaint.version, ddt: DDT }, 400)).issues).toMatchObject([{ path: 'body/note', message: 'Say why the garment goes back unrepaired (the estimate was declined, it cannot be repaired).' }])
    expect((await refused('warehouse', 'POST', `/sales/repairs/${byComplaint.id}/ship`, { version: byComplaint.version, note: 'Declined.' }, 400)).issues.map((issue: Json) => issue.path)).toEqual(['body/ddt'])
    expect((await refused('shipperOnly', 'POST', `/sales/repairs/${byComplaint.id}/ship`, { version: byComplaint.version, note: 'Declined.', ddt: DDT }, 403)).message).toContain('the permission to issue DDTs')
    const shipped = await ok('warehouse', 'POST', `/sales/repairs/${byComplaint.id}/ship`, { version: byComplaint.version, note: 'The customer declined the repair.', ddt: { ...DDT, reason: 'RETURN_FROM_WORK' } })
    expect(shipped.repair).toMatchObject({ stage: 'SHIPPED', status: 'Shipped back unrepaired', repairedAt: null, ddts: [{ number: shipped.ddt.number, reason: 'RETURN_FROM_WORK', live: true }] })
    expect(shipped.ddt).toMatchObject({ reason: 'RETURN_FROM_WORK', issuedNow: true, pdfProblem: null })
    expect(shipped.ddt.file).toMatchObject({ status: 'AVAILABLE' })
    expect(shipped.warnings).toEqual([expect.objectContaining({ path: 'safety', message: 'A protective garment goes back unrepaired and unchecked: tell the customer in writing that it may no longer protect.' })])
    expect(steps(shipped.repair)).toEqual([['RECEIVED', 'DONE'], ['ESTIMATED', 'SKIPPED'], ['APPROVED', 'SKIPPED'], ['IN_REPAIR', 'SKIPPED'], ['REPAIRED', 'SKIPPED'], ['SHIPPED', 'CURRENT']])
    const [ddt] = await admin(`SELECT "sourceType", "sourceId", reason::text, "shipmentId", "documentRefs" FROM "Ddt" WHERE id = $1`, [shipped.ddt.id])
    expect(ddt).toMatchObject({ sourceType: 'RepairOrder', sourceId: byComplaint.id, reason: 'RETURN_FROM_WORK', shipmentId: null, documentRefs: [{ kind: 'DDT', number: 'P1-DDT-95' }] })
    expect((await events('repair.stage_changed', byComplaint.id)).at(-1)).toEqual({ repairId: byComplaint.id, number: byComplaint.number, from: 'RECEIVED', to: 'SHIPPED', workOrderId: null, ddtId: shipped.ddt.id, partyId: await partyOfRepair(byComplaint.id) /* B-SA-004b */ })
    expect((await refused('sales', 'PATCH', `/sales/repairs/${byComplaint.id}`, { version: shipped.repair.version, problem: 'x' }, 409)).message).toBe(`Repair ${byComplaint.number} is shipped back: it changes no more.`)
  })

  it('by hand: an unknown serial counts as a protective garment, one open repair per serial, cancelled before the garment arrives', async () => {
    expect((await refused('sales', 'POST', '/sales/repairs', { partyId: P1, problem: 'Zip stuck.' }, 400)).issues).toMatchObject([{ path: 'body/companyId', message: 'Name the company the garment is repaired for (or make it from a return line or a complaint).' }])
    const made = await ok('sales', 'POST', '/sales/repairs', { companyId: companyA, partyId: P1, kind: 'ALTERATION', serial: 'NO-SUCH-SERIAL-1', problem: 'Shorten both sleeves by 2 cm.' }, 201)
    expect(made.repair).toMatchObject({ stage: 'AWAITING_GOODS', kind: 'ALTERATION', site: { code: 'A1' }, garment: { serial: 'NO-SUCH-SERIAL-1', style: null, found: null }, safety: { required: true } })
    expect(made.warnings.map((warning: Json) => warning.path)).toEqual(['body/serial', 'body/styleId'])
    expect((await refused('sales', 'POST', '/sales/repairs', { companyId: companyA, partyId: P1, serial: 'NO-SUCH-SERIAL-1', problem: 'Again.' }, 409)).message).toBe(`Repair ${made.repair.number} is open for serial NO-SUCH-SERIAL-1 (waiting for the garment): one repair at a time per garment.`)
    // The style named: the safety rule follows it.
    const styleId = (await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [T]))[0]!.id
    const changed = await ok('sales', 'PATCH', `/sales/repairs/${made.repair.id}`, { version: made.repair.version, styleId, size: '50' })
    expect(changed.repair).toMatchObject({ garment: { style: { code: 'SEED-JKT-02' }, size: '50' }, safety: { required: true }, version: 2 })
    expect((await events('repair.changed', made.repair.id))[0]).toMatchObject({ fields: ['styleId', 'size'] })
    const cancelled = await ok('sales', 'POST', `/sales/repairs/${made.repair.id}/cancel`, { version: 2, reason: 'The customer had it done elsewhere.' })
    expect(cancelled.repair).toMatchObject({ stage: 'CANCELLED', cancelReason: 'The customer had it done elsewhere.' })
    expect(cancelled.warnings).toEqual([])
    // The serial is free again.
    await ok('sales', 'POST', '/sales/repairs', { companyId: companyA, partyId: P1, serial: 'NO-SUCH-SERIAL-1', problem: 'Shorten both sleeves by 2 cm.' }, 201)
  })
})

describe('the stages through the repair work order (SAL-390, MES-019)', () => {
  let repair: Json
  let workOrderId: string

  it('estimated and approved with words; in repair only once the repair work order is released', async () => {
    repair = await recordOf(seeded.repairId)
    expect(repair).toMatchObject({ number: 'SEED-REP-0001', stage: 'RECEIVED', safety: { required: true } })
    expect((await refused('sales', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'ESTIMATED' }, 400)).issues).toMatchObject([{ path: 'body/note', message: 'Say what was estimated (the parts and work, and what the customer was told): the estimate sheet comes later.' }])
    repair = (await ok('sales', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'ESTIMATED', note: 'Re-sew the shoulder seam, 40 minutes; told by phone.' })).repair
    repair = (await ok('sales', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'APPROVED', note: 'Approved by e-mail.' })).repair
    expect(repair.stage).toBe('APPROVED')
    expect((await refused('sales', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'IN_REPAIR' }, 409)).message).toContain('Make the repair work order of SEED-REP-0001 first')
    const { workOrder } = await ok('production', 'POST', '/production/work-orders/repairs', { repairOrderId: repair.id, version: repair.version, routingSeqs: [20] }, 201)
    workOrderId = workOrder.id
    repair = await recordOf(repair.id)
    expect(repair.workOrder).toEqual({ id: workOrderId, number: workOrder.number, status: 'DRAFT' })
    expect((await refused('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'IN_REPAIR' }, 409)).message).toBe(`Release repair work order ${workOrder.number} first: the floor works only on a released work order.`)
    await ok('production', 'POST', `/production/work-orders/${workOrderId}/release`, {})
    repair = (await ok('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'IN_REPAIR' })).repair
    expect(repair.stage).toBe('IN_REPAIR')
    // A stale screen is refused on the version.
    expect((await refused('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version - 1, to: 'REPAIRED' }, 409)).code).toBe('conflict')
  })

  it('repaired once its work order is completed', async () => {
    const number = repair.workOrder.number
    expect((await refused('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'REPAIRED' }, 409)).message).toBe(`Repair work order ${number} is released: complete it first (the repair is done when its work order is).`)
    await ok('production', 'POST', `/production/work-orders/${workOrderId}/start`, {})
    await ok('production', 'POST', `/production/work-orders/${workOrderId}/complete`, {})
    repair = (await ok('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'REPAIRED' })).repair
    expect(repair).toMatchObject({ stage: 'REPAIRED', status: 'Repaired: waiting for its safety check', safety: { state: 'NOT_CHECKED' }, workOrder: { status: 'COMPLETED' } })
    expect(repair.repairedAt).toEqual(expect.any(String))
    expect(steps(repair)).toEqual([['RECEIVED', 'DONE'], ['ESTIMATED', 'DONE'], ['APPROVED', 'DONE'], ['IN_REPAIR', 'DONE'], ['REPAIRED', 'CURRENT'], ['SHIPPED', 'WAITING']])
    expect(repair.stages.map((row: Json) => row.to)).toEqual(['RECEIVED', 'ESTIMATED', 'APPROVED', 'IN_REPAIR', 'REPAIRED'])
    const rows = await admin<{ fromStage: string | null; stage: string; repairVersion: number }>(`SELECT "fromStage"::text, stage::text, "repairVersion" FROM "RepairStageEvent" WHERE "repairId" = $1 ORDER BY "repairVersion"`, [repair.id])
    expect(rows.map((row) => row.repairVersion)).toEqual([...rows.map((row) => row.repairVersion)].sort((a, b) => a - b))
    expect(rows.at(-1)).toMatchObject({ fromStage: 'IN_REPAIR', stage: 'REPAIRED', repairVersion: repair.version })
  })

  it('a repaired protective garment goes back only after a passed safety check made after the repair', async () => {
    expect((await refused('warehouse', 'POST', `/sales/repairs/${repair.id}/ship`, { version: repair.version, ddt: DDT }, 409)).message).toBe('Repair SEED-REP-0001 is a protective garment: it goes back only after a passed safety check made after the repair (it is not checked yet).')
    // The database holds the same rule for every login, the owner included.
    await expect(admin(`UPDATE "RepairOrder" SET stage = 'SHIPPED', "shippedAt" = now() WHERE id = $1`, [repair.id])).rejects.toThrow(/goes back only after a passed safety check/)
    // A signing act: the inspector's session without a fresh step-up is refused (the last one, at the two-factor set-up, is
    // more than five minutes old).
    h.clock.advance(6 * 60_000)
    expect((await inspectorCheck(repair, PASSED, 403, false)).error.issues).toMatchObject([{ path: 'stepUp', message: 'Required.' }])
    const incomplete = await inspectorCheck(repair, { ...PASSED, protectors: { result: 'PASS', replaced: true, level: '3' } }, 400, false)
    expect(incomplete.error.issues.map((issue: Json) => issue.path)).toEqual(['body/checklist/protectors/lot', 'body/checklist/protectors/level'])
    const failed = await inspectorCheck(repair, { ...PASSED, seams: 'FAIL', note: 'The new seam pulls at the shoulder.' })
    expect(failed).toMatchObject({ result: 'FAIL', failures: ['the seams'], repair: { safety: { state: 'FAILED', result: 'FAIL', checklist: { seams: 'FAIL', note: 'The new seam pulls at the shoulder.' } } } })
    expect(await events('repair.safety_checked', repair.id)).toEqual([{ repairId: repair.id, number: 'SEED-REP-0001', result: 'FAIL', partyId: await partyOfRepair(repair.id) /* B-SA-004b */ }])
    repair = failed.repair
    expect((await refused('warehouse', 'POST', `/sales/repairs/${repair.id}/ship`, { version: repair.version, ddt: DDT }, 409)).message).toContain('its last check failed')
  })

  it('back into repair: the check is made again after the next repair, then the garment goes back with its DDT', async () => {
    expect((await refused('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'IN_REPAIR' }, 400)).issues[0].message).toContain('what still needs doing')
    expect(held(repair, 'makeWorkOrder')).toBe(`Repair work order ${repair.workOrder.number} is completed: one live work order per repair.`)
    repair = (await ok('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'IN_REPAIR', note: 'Open the seam and sew it again.' })).repair
    expect(repair).toMatchObject({ stage: 'IN_REPAIR', repairedAt: null, reworkRound: true })
    expect(steps(repair).slice(3)).toEqual([['IN_REPAIR', 'CURRENT'], ['REPAIRED', 'WAITING'], ['SHIPPED', 'WAITING']])
    // B-W2b-16: the rework after the failed check gets its own work order once the first one is done.
    const first = { id: workOrderId, number: repair.workOrder.number, status: 'COMPLETED' }
    expect(held(repair, 'makeWorkOrder')).toBeNull()
    expect((await ok('production', 'GET', `/production/work-orders/repair-options?repairOrderId=${repair.id}`)).blockers).toEqual([])
    const { workOrder: rework } = await ok('production', 'POST', '/production/work-orders/repairs', { repairOrderId: repair.id, version: repair.version, routingSeqs: [20] }, 201)
    expect(rework.id).not.toBe(workOrderId)
    repair = await recordOf(repair.id)
    expect(repair).toMatchObject({ workOrder: { id: rework.id, status: 'DRAFT' }, earlierWorkOrders: [first] })
    expect(held(repair, 'makeWorkOrder')).toBe(`Repair work order ${rework.number} is draft: one live work order per repair.`)
    const [audit] = await admin(`SELECT before, reason FROM "AuditLog" WHERE action = 'workorders.createRepair' AND "recordType" = 'RepairOrder' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [repair.id])
    expect(audit).toMatchObject({ before: { workOrderId }, reason: `Rework after ${first.number} (COMPLETED): the repair went back into repair.` })
    // Repaired waits for the rework's work order now.
    expect((await refused('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'REPAIRED' }, 409)).message).toBe(`Repair work order ${rework.number} is draft: complete it first (the repair is done when its work order is).`)
    await ok('production', 'POST', `/production/work-orders/${rework.id}/release`, {})
    await ok('production', 'POST', `/production/work-orders/${rework.id}/start`, {})
    await ok('production', 'POST', `/production/work-orders/${rework.id}/complete`, {})
    workOrderId = rework.id
    repair = await recordOf(repair.id)
    repair = (await ok('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'REPAIRED' })).repair
    expect(repair.safety.state).toBe('OUTDATED')
    expect((await refused('warehouse', 'POST', `/sales/repairs/${repair.id}/ship`, { version: repair.version, ddt: DDT }, 409)).message).toContain('made before the last repair')
    const passed = await inspectorCheck(repair, { ...PASSED, protectors: { result: 'PASS', replaced: true, lot: 'PRT-LOT-0042', level: '2' } })
    expect(passed.result).toBe('PASS')
    expect(passed.repair.safety).toMatchObject({ state: 'PASSED', checklist: { protectors: { replaced: true, lot: 'PRT-LOT-0042', level: '2' } } })
    expect(passed.repair.people.map((person: Json) => person.name)).toContain('qa repairs')
    repair = passed.repair
    expect(held(repair, 'ship')).toBeNull()

    const shipped = await ok('warehouse', 'POST', `/sales/repairs/${repair.id}/ship`, { version: repair.version, ddt: DDT })
    expect(shipped.repair).toMatchObject({ stage: 'SHIPPED', status: 'Repaired and shipped back', ddts: [{ number: shipped.ddt.number, reason: 'REPAIR', live: true }] })
    expect(shipped.ddt).toMatchObject({ reason: 'REPAIR', issuedNow: true })
    expect(shipped.warnings).toEqual([])
    expect(steps(shipped.repair).at(-1)).toEqual(['SHIPPED', 'CURRENT'])
    const [ddt] = await admin(`SELECT "documentRefs", lines FROM "Ddt" WHERE id = $1`, [shipped.ddt.id])
    expect(ddt?.documentRefs).toEqual([{ kind: 'DDT', number: 'SEED-C1-R-7', date: seedHappenedDay('2026-11-28') }])
    expect(ddt?.lines).toMatchObject([{ sourceLineId: repair.id, quantity: '1' }])
    expect((await events('ddt.source_issued', repair.id)).map((payload) => payload.ddtId)).toEqual([shipped.ddt.id])
    expect((await events('repair.stage_changed', repair.id)).at(-1)).toMatchObject({ from: 'REPAIRED', to: 'SHIPPED', ddtId: shipped.ddt.id, workOrderId })
    expect((await refused('warehouse', 'POST', `/sales/repairs/${repair.id}/ship`, { version: shipped.repair.version }, 409)).message).toBe('Repair SEED-REP-0001 is shipped back: it changes no more.')
  })

  it('pressed too early: the garment is here again as it was, its transport document is annulled, and the next sending gets its own', async () => {
    let sent = await recordOf(repair.id)
    const url = `/sales/repairs/${repair.id}/take-back`
    const reason = 'The courier did not come.'
    // The same right as the press; and why.
    expect((await refused('sales', 'POST', url, { version: sent.version, reason }, 403)).message).toBeTruthy()
    expect((await refused('warehouse', 'POST', url, { version: sent.version, reason: 'x' }, 400)).issues[0].path).toBe('body/reason')
    // An invoice that bills the sending stops it.
    const note = sent.ddts.at(-1)
    const [line] = await admin(`SELECT l.id, i.number FROM "InvoiceLine" l JOIN "Invoice" i ON i.id = l."invoiceId" WHERE l."tenantId" = $1 AND i.number IS NOT NULL AND l."ddtId" IS NULL ORDER BY l.id LIMIT 1`, [T])
    const billed = (ddtId: string | null) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "InvoiceLine" SET "ddtId" = ${ddtId ? `'${ddtId}'` : 'NULL'} WHERE id = '${line!.id}'; END $$`)
    await billed(note.id)
    expect((await refused('warehouse', 'POST', url, { version: sent.version, reason }, 409)).message).toContain(`Invoice ${line!.number} bills the sending of repair SEED-REP-0001, so it is not taken back any more.`)
    await billed(null)

    // Each reads before the press what becomes of the paper.
    expect((await ok('warehouse', 'GET', `/sales/repairs/${repair.id}`)).repair.backNote).toEqual({ number: note.number, annulled: true })
    expect((await ok('shipperOnly', 'GET', `/sales/repairs/${repair.id}`)).repair.backNote).toEqual({ number: note.number, annulled: false })
    const back = await ok('warehouse', 'POST', url, { version: sent.version, reason })
    expect(back.note).toEqual({ number: note.number, annulled: true })
    expect(back.repair).toMatchObject({ stage: 'REPAIRED', safety: { state: 'PASSED' }, ddts: [{ number: note.number, live: false }] })
    expect(back.repair.stages.at(-1)).toMatchObject({ from: 'SHIPPED', to: 'REPAIRED', note: reason })
    expect(held(back.repair, 'ship')).toBeNull()
    expect(held(back.repair, 'takeBack')).toBe('Repair SEED-REP-0001 is repaired: only a garment that was sent back is taken back.')
    expect((await events('repair.stage_changed', repair.id)).at(-1)).toMatchObject({ from: 'SHIPPED', to: 'REPAIRED' })
    expect((await refused('warehouse', 'POST', url, { version: back.repair.version, reason }, 409)).message).toContain('only a garment that was sent back')

    // It leaves again with a paper of its own. Who may send but annuls no paper takes it back too: the paper stays and goes with the next sending.
    const again = await ok('warehouse', 'POST', `/sales/repairs/${repair.id}/ship`, { version: back.repair.version, ddt: DDT })
    expect(again.ddt.number).not.toBe(note.number)
    const kept = await ok('shipperOnly', 'POST', url, { version: again.repair.version, reason })
    expect(kept.note).toEqual({ number: again.ddt.number, annulled: false })
    sent = (await ok('shipperOnly', 'POST', `/sales/repairs/${repair.id}/ship`, { version: kept.repair.version })).repair
    expect(sent.ddts.map((ddt: Json) => [ddt.number, ddt.live])).toEqual([[note.number, false], [again.ddt.number, true]])

    // The database: only to the stage it left from, and nothing else with it.
    await expect(admin(`UPDATE "RepairOrder" SET stage = 'RECEIVED', "shippedAt" = NULL, version = version + 1 WHERE id = $1`, [repair.id])).rejects.toThrow(/taken back to the stage it left from/)
    await expect(admin(`UPDATE "RepairOrder" SET stage = 'REPAIRED', "shippedAt" = NULL, problem = 'x', version = version + 1 WHERE id = $1`, [repair.id])).rejects.toThrow(/changes nothing else/)
    await expect(admin(`UPDATE "RepairOrder" SET stage = 'REPAIRED', "shippedAt" = NULL, version = version + 1 WHERE id = $1`, [repair.id])).rejects.toThrow(/without its stage event/)
    await expect(admin(`UPDATE "RepairOrder" SET problem = 'x' WHERE id = $1`, [repair.id])).rejects.toThrow(/never changes/)
  })
})

describe('the list, its tiles and the record’s thread', () => {
  it('lists repairs by view with their source, safety and work order; counts the tiles', async () => {
    const closed = (await ok('viewer', 'GET', '/sales/repairs?view=closed')).repairs as Json[]
    expect(closed.map((row) => [row.number, row.stage, row.source])).toEqual(expect.arrayContaining([['SEED-REP-0001', 'SHIPPED', 'RETURN']]))
    const open = (await ok('viewer', 'GET', '/sales/repairs')).repairs as Json[]
    expect(open.find((row) => row.id === fromRma.repair.id)).toMatchObject({ stage: 'RECEIVED', source: 'RETURN', returnNumber: fromRma.rma.number, safety: 'NOT_CHECKED', siteCode: 'A1', party: { id: P1 } })
    expect(((await ok('viewer', 'GET', `/sales/repairs?view=all&returnId=${fromRma.rma.id}`)).repairs as Json[]).map((row) => row.id)).toEqual([fromRma.repair.id])
    expect(((await ok('viewer', 'GET', '/sales/repairs?q=NO-SUCH-SERIAL&view=all')).repairs as Json[]).map((row) => row.stage).sort()).toEqual(['AWAITING_GOODS', 'CANCELLED'])
    expect((await refused('viewer', 'GET', '/sales/repairs?stage=NOPE', undefined, 400)).issues[0].path).toBe('querystring/stage')
    const { counts } = await ok('viewer', 'GET', '/sales/repairs/counts')
    expect(counts).toMatchObject({ awaiting: 1, received: 1, inRepair: 0, toCheck: 0, toShip: 0, open: 2 })
    // B-TH-201: one customer's tiles (Sales › Returns with `?party=`).
    expect((await ok('viewer', 'GET', `/sales/repairs/counts?partyId=${P1}`)).counts).toMatchObject({ received: 1 })
    expect((await ok('viewer', 'GET', `/sales/repairs/counts?partyId=${randomUUID()}`)).counts).toEqual({ awaiting: 0, received: 0, inRepair: 0, toCheck: 0, toShip: 0, open: 0 })
  })

  it('keeps notes on the repair’s own thread (its company, site and customer)', async () => {
    const posted = await call('sales', 'POST', `/threads/RepairOrder/${fromRma.repair.id}/notes`, { body: 'Customer asked to keep the old protector.' })
    expect(posted.status, JSON.stringify(posted.body)).toBe(201)
    const [thread] = await admin(`SELECT "companyId", "siteId", "partyId" FROM "Thread" WHERE "recordType" = 'RepairOrder' AND "recordId" = $1`, [fromRma.repair.id])
    expect(thread).toEqual({ companyId: companyA, siteId: siteA, partyId: P1 })
  })
})

describe('the customer’s DDT is dated on or before the arrival’s day in Rome, not in UTC (B-W2b-F34)', () => {
  // Every command's "now" is `Date`, pinned here. 23:30 UTC on 12 November is 00:30 on 13 November in Rome: the UTC day
  // and the business day differ for that hour. At 12:00 in Rome both days agree.
  const AFTER_MIDNIGHT_IN_ROME = new Date('2026-11-12T23:30:00.000Z')
  const NOON_IN_ROME = new Date('2026-11-13T11:00:00.000Z')
  const DATED_AFTER = [{ path: 'body/inboundDdtDate', message: "The customer's DDT is dated on or before the day the garment arrived." }]
  afterEach(() => {
    vi.useRealTimers()
  })
  // Made on the real clock (its number's date), received on the pinned one.
  const awaiting = async (problem: string): Promise<Json> => (await ok('sales', 'POST', '/sales/repairs', { companyId: companyA, partyId: P1, problem }, 201)).repair
  const pin = (instant: Date) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instant)
  }

  it('at 00:30 in Rome (23:30 UTC) takes a DDT of that Rome day, on arrival and in the header; the next day is refused', async () => {
    const repair = await awaiting('Collar seam open.')
    pin(AFTER_MIDNIGHT_IN_ROME)
    expect((await refused('warehouse', 'POST', `/sales/repairs/${repair.id}/receive`, { version: repair.version, inboundDdtNumber: 'P1-DDT-F34-1', inboundDdtDate: '2026-11-14' }, 400)).issues).toMatchObject(DATED_AFTER)
    const received = await ok('warehouse', 'POST', `/sales/repairs/${repair.id}/receive`, { version: repair.version, inboundDdtNumber: 'P1-DDT-F34-1', inboundDdtDate: '2026-11-13' })
    expect(received.repair).toMatchObject({ stage: 'RECEIVED', receivedAt: '2026-11-12T23:30:00.000Z', inboundDdt: { number: 'P1-DDT-F34-1', date: '2026-11-13' } })
    // The header checks against the stored arrival, whatever the clock says when it is changed.
    vi.useRealTimers()
    const edited = await ok('sales', 'PATCH', `/sales/repairs/${repair.id}`, { version: received.repair.version, inboundDdtNumber: 'P1-DDT-F34-2', inboundDdtDate: '2026-11-13' })
    expect(edited.repair.inboundDdt).toEqual({ number: 'P1-DDT-F34-2', date: '2026-11-13' })
    expect((await refused('sales', 'PATCH', `/sales/repairs/${repair.id}`, { version: edited.repair.version, inboundDdtDate: '2026-11-14' }, 400)).issues).toMatchObject(DATED_AFTER)
  })

  it('at 12:00 in Rome takes a DDT of the same day and refuses the next one', async () => {
    const repair = await awaiting('Zip pull broken.')
    pin(NOON_IN_ROME)
    expect((await refused('warehouse', 'POST', `/sales/repairs/${repair.id}/receive`, { version: repair.version, inboundDdtNumber: 'P1-DDT-F34-3', inboundDdtDate: '2026-11-14' }, 400)).issues).toMatchObject(DATED_AFTER)
    const received = await ok('warehouse', 'POST', `/sales/repairs/${repair.id}/receive`, { version: repair.version, inboundDdtNumber: 'P1-DDT-F34-3', inboundDdtDate: '2026-11-13' })
    expect(received.repair).toMatchObject({ stage: 'RECEIVED', receivedAt: '2026-11-13T11:00:00.000Z', inboundDdt: { number: 'P1-DDT-F34-3', date: '2026-11-13' } })
  })
})

describe('the garment found by its serial was made on its Rome day (B-W2b-F35)', () => {
  it('a serial made at 23:30 UTC on 12 November (00:30 in Rome) was made on 13 November', async () => {
    // The serial's createdAt as a command at that clock writes it (moved past its guards on the admin's session, then back).
    const garment = (await admin<{ id: string; serial: string; createdAt: Date }>(`SELECT id, serial, "createdAt" FROM "GarmentSerial" WHERE "tenantId" = $1 ORDER BY serial LIMIT 1`, [T]))[0]!
    const moveTo = async (at: Date) => {
      await admin('SET session_replication_role = replica')
      try {
        await admin(`UPDATE "GarmentSerial" SET "createdAt" = $2 WHERE id = $1`, [garment.id, at])
      } finally {
        await admin('SET session_replication_role = DEFAULT')
      }
    }
    await moveTo(new Date('2026-11-12T23:30:00.000Z'))
    try {
      const made = await ok('sales', 'POST', '/sales/repairs', { companyId: companyA, partyId: P1, serial: garment.serial, problem: 'Cuff stitching loose.' }, 201)
      expect(made.repair.garment).toMatchObject({ serial: garment.serial, found: { madeOn: '2026-11-13' } })
      await ok('sales', 'POST', `/sales/repairs/${made.repair.id}/cancel`, { version: made.repair.version, reason: 'Made-up: a test of the day only.' })
    } finally {
      await moveTo(garment.createdAt)
    }
  })
})

// B-W2b-GF5 (G513; Owner 11-15: A): a protective garment that fails its check after the repair is scrapped, never returned unsafe.
describe('a protective garment that fails its safety check after the repair is scrapped (B-W2b-GF5, G513)', () => {
  it('only a failed check opens the scrap; it ends the repair with what failed and why, the customer told in writing', async () => {
    let repair = await recordOf(fromRma.repair.id)
    expect(repair).toMatchObject({ stage: 'RECEIVED', safety: { required: true } })
    const { workOrder } = await ok('production', 'POST', '/production/work-orders/repairs', { repairOrderId: repair.id, version: repair.version, routingSeqs: [20] }, 201)
    await ok('production', 'POST', `/production/work-orders/${workOrder.id}/release`, {})
    repair = await recordOf(repair.id)
    repair = (await ok('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'IN_REPAIR' })).repair
    await ok('production', 'POST', `/production/work-orders/${workOrder.id}/start`, {})
    await ok('production', 'POST', `/production/work-orders/${workOrder.id}/complete`, {})
    repair = (await ok('production', 'POST', `/sales/repairs/${repair.id}/stage`, { version: repair.version, to: 'REPAIRED' })).repair
    const repairedAt = repair.repairedAt
    // Not checked yet: the scrap is held, said why; the route refuses it in the same words.
    expect(held(repair, 'scrap')).toBe(`Repair ${repair.number} has no safety check after its repair yet: check it first; it is scrapped only when the check fails.`)
    expect((await refused('sales', 'POST', `/sales/repairs/${repair.id}/scrap`, { version: repair.version, reason: 'Made up.' }, 409)).message).toBe(held(repair, 'scrap'))
    const failed = await inspectorCheck(repair, { ...PASSED, seams: 'FAIL', protectors: { result: 'FAIL', replaced: false }, note: 'The shoulder seam split again (made up).' })
    repair = failed.repair
    expect(held(repair, 'scrap')).toBeNull()
    expect(held(repair, 'ship')).toContain('or scrap it')
    expect(held(repair, 'cancel')).toContain('goes back to the customer')
    // A reason is said; the right is the repairs manager's.
    expect((await refused('sales', 'POST', `/sales/repairs/${repair.id}/scrap`, { version: repair.version, reason: '  ' }, 400)).issues).toMatchObject([{ path: 'body/reason', message: 'Say why the garment is scrapped (at most 500 characters).' }])
    await refused('viewer', 'POST', `/sales/repairs/${repair.id}/scrap`, { version: repair.version, reason: 'Made up.' }, 403)
    const scrapped = await ok('sales', 'POST', `/sales/repairs/${repair.id}/scrap`, { version: repair.version, reason: 'Not safe to repair a third time (made up).' })
    const words = 'Scrapped: the safety check after the repair failed (the seams, the protectors). Not safe to repair a third time (made up).'
    expect(scrapped.warnings).toEqual([expect.objectContaining({ path: 'garment', message: 'Tell the customer in writing that the garment was scrapped: after the repair it no longer protects (its safety check failed), so it is not returned.' })])
    expect(scrapped.repair).toMatchObject({ stage: 'CANCELLED', status: 'Scrapped: its safety check after the repair failed', cancelReason: words, repairedAt, shippedAt: null, safety: { state: 'FAILED', result: 'FAIL' }, ddts: [] })
    expect(steps(scrapped.repair)).toEqual([['RECEIVED', 'DONE'], ['ESTIMATED', 'SKIPPED'], ['APPROVED', 'SKIPPED'], ['IN_REPAIR', 'DONE'], ['REPAIRED', 'DONE'], ['SHIPPED', 'SKIPPED']])
    expect((scrapped.repair.stages as Json[]).slice(-2).map((row) => [row.from, row.to, row.note])).toEqual([
      ['REPAIRED', 'IN_REPAIR', words],
      ['IN_REPAIR', 'CANCELLED', words],
    ])
    expect((await events('repair.stage_changed', repair.id)).slice(-2).map((payload) => [payload.from, payload.to])).toEqual([
      ['REPAIRED', 'IN_REPAIR'],
      ['IN_REPAIR', 'CANCELLED'],
    ])
    const [audit] = await admin<Json>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'RepairOrder' AND "recordId" = $1 AND action = 'repairs.scrap' AND after->>'stage' = 'CANCELLED'`, [repair.id])
    expect(audit!.after).toMatchObject({ stage: 'CANCELLED', scrapped: true, failures: ['the seams', 'the protectors'] })
    // It never goes back: a scrapped repair changes no more, and the database refuses the way back too.
    expect((await refused('warehouse', 'POST', `/sales/repairs/${repair.id}/ship`, { version: scrapped.repair.version, ddt: DDT }, 409)).message).toBe(`Repair ${repair.number} is cancelled: it changes no more.`)
    await expect(admin(`UPDATE "RepairOrder" SET stage = 'SHIPPED', "shippedAt" = now() WHERE id = $1`, [repair.id])).rejects.toThrow(/never changes/)
  })
})

// ── B-SA-004b (Sales page plan P17') ──
/**
 * Every repair.* event (and an estimate withdrawn) names its repair's own customer (`partyId`, from the repair row the command
 * read; never a caller's value), so an office person limited to some customers is sent the live changes of their own customers'
 * repairs and never another's. The commands above: repairs made, received, changed, moved through their stages, checked.
 */
describe('live: every repair event names its repair’s customer (B-SA-004b)', () => {
  it('each repair.* row the commands above wrote carries partyId = the repair row’s own', async () => {
    const rows = await admin<{ type: string; party: string | null; own: string }>(
      `SELECT e.type, e.payload->>'partyId' AS party, r."partyId"::text AS own
         FROM "OutboxEvent" e JOIN "RepairOrder" r ON r.id = (e.payload->>'repairId')::uuid
        WHERE e.type LIKE 'repair.%' OR e.type LIKE 'repair_estimate.%'
        ORDER BY e.type, e.id`,
    )
    expect([...new Set(rows.map((row) => row.type))]).toEqual(expect.arrayContaining(['repair.created', 'repair.stage_changed', 'repair.safety_checked']))
    expect(rows.filter((row) => row.party !== row.own)).toEqual([])
  })
})
// ── end B-SA-004b ──

// ── PR-1d (next round 2026-12-18, cross-brand records): a repair of customer P3's garment of P1's private-label style ───────────
// Written for the end check (not run in the PR): read through its own customer AND its style's brand; both: every customer only.
describe("PR-1d: a repair for another customer of a garment of P1's private-label style", () => {
  const P3 = idIn('party:P3')
  const READS: Permission[] = ['sales.repairs.view', 'threads.read', 'files.read']
  const styleOfP1 = async () => (await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [T]))[0]!.id
  let repairId = ''

  it("P1's and P3's limited people neither list nor open it, nor read its thread or files; the office of every customer does", async () => {
    SESSIONS.onlyP1 = () => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: READS, companies: 'all', sites: 'all', parties: [P1] }] })
    SESSIONS.onlyP3 = () => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: READS, companies: 'all', sites: 'all', parties: [P3] }] })
    const made = await ok('sales', 'POST', '/sales/repairs', { companyId: companyA, partyId: P3, kind: 'REPAIR', styleId: await styleOfP1(), problem: 'MADE-UP-PR1D: the zip came off.' }, 201)
    repairId = made.repair.id
    await ok('sales', 'POST', `/threads/RepairOrder/${repairId}/notes`, { body: 'MADE-UP-PR1D-REPAIR-NOTE' }, 201)
    for (const session of ['onlyP1', 'onlyP3']) {
      expect((await call(session, 'GET', `/sales/repairs/${repairId}`)).status, session).toBe(404)
      expect(((await ok(session, 'GET', '/sales/repairs?view=all')).repairs as Json[]).map((row) => row.id), session).not.toContain(repairId)
      for (const url of [`/threads/RepairOrder/${repairId}`, `/threads/RepairOrder/${repairId}/timeline?kinds=message`]) {
        const read = await call(session, 'GET', url)
        expect(read.status, `${session} ${url}`).toBe(404)
        expect(JSON.stringify(read.body)).not.toContain('MADE-UP-PR1D-REPAIR-NOTE')
      }
      expect((await ok(session, 'GET', `/files?recordType=RepairOrder&recordId=${repairId}`)).files, session).toEqual([])
    }
    expect((await ok('sales', 'GET', `/sales/repairs/${repairId}`)).repair.garment.style.code).toBe('SEED-JKT-02')
    expect(JSON.stringify(await ok('sales', 'GET', `/threads/RepairOrder/${repairId}/timeline?kinds=message`))).toContain('MADE-UP-PR1D-REPAIR-NOTE')
    // P1's own repairs of its own style stay P1's (the seed's, from its return line).
    expect((await call('onlyP1', 'GET', `/sales/repairs/${fromRma.repair.id}`)).status).toBe(200)
  })

  it('a desk limited to P3 makes no repair of a P1 jacket: the preview shows none of it, the make is refused at the garment', async () => {
    SESSIONS.makerP3 = () => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: REPAIRS, companies: 'all', sites: 'all', parties: [P3] }] })
    const body = { companyId: companyA, partyId: P3, kind: 'REPAIR', styleId: await styleOfP1(), problem: 'MADE-UP-PR1D: the sleeve.' }
    const preview = await ok('makerP3', 'POST', '/sales/repairs/preview', body)
    expect(preview).toMatchObject({ ok: false, draft: null, garment: null, history: [] })
    expect((preview.problems as Json[]).map((issue) => issue.path)).toContain('body/styleId')
    expect((await refused('makerP3', 'POST', '/sales/repairs', body, 400)).issues.map((issue: Json) => issue.path)).toContain('body/styleId')
  })
})
// ── end PR-1d ──
