import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedProduction, type ProductionSeed } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-s5-c15-fold (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C12, C13, C19; the Owner's override rule of 12-03, on the
 * override kit; the rights are that rule's, not the prototype's): a hold passed for ONE basket, a first piece's run let go on — through
 * the app's real routes on a throwaway PostgreSQL 17 database from the migrations (the runtime and floor logins, row-level security,
 * the grants and the hold triggers are real), on the factory-db seeds up to production: WO-0001 in progress at plant A1 (which names
 * workers; its operator acknowledged the notice, on the cutting tablet), its two bundles. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/baskets/pass`.
 *
 *   C12   a quality hold of the work order: the worker's Start is refused; the pass without a reason → 409 override/QUALITY_HOLD; a
 *         short reason → 400; no right → 403; with a reason → the pass, the audit's `after.overridden`, the office told; the worker's
 *         Start and Done then go on (their audit rows carry the pass); the OTHER basket stays refused; a hold placed after the pass
 *         stops the basket again; the office (quality.holds.release) passes too
 *   C13   a production hold: the same with production.holds.pass; a floor inspector (quality.holds.pass only) → 403; a customer's
 *         pause (BRAND) never passes (check/CUSTOMER_PAUSE; the database's guard refuses its pass too)
 *   C19   a first piece waiting (then rejected): "Run on" passes the whole run; a first piece asked after it holds the run again
 *   walls a floor team leader still reaches no office release, hold lift or quality-hold release; the database refuses a scan of a
 *         passed basket that does not declare the pass, and a pass written without the override
 */

let h: Harness
let app: FastifyInstance
let seed: ProductionSeed

const NS = 'owr-s5-c15-fold'
const idOf = (key: string) => seedUuid(NS, key)
const T = idOf('tenant')
const companyA = idOf('company:A')
const siteA1 = idOf('site:A1')
const operator = idOf('worker:A1:operator')
const lead = idOf('worker:A1:lead')
const device = idOf('device:A1:cutting')
const actor = idOf('actor')
const phone = newId()
const officeQuality = newId()

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: [companyA], sites: [siteA1], parties: 'all' })
const floor = (actorId: string, permissions: Permission[]): SessionContext => ({ audience: 'floor', tenantId: T, actorId, siteId: siteA1, deviceId: device, grants: [grant(permissions)] })
const office = (actorId: string, permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: T, actorId, grants: [grant(permissions)] })
const WORK: Permission[] = ['floor.work', 'production.scan']
const SESSIONS: Record<string, SessionContext> = {
  /** The worker: works the basket, passes nothing. */
  worker: floor(operator, WORK),
  /** The same worker on their own phone, signed in this morning. */
  ownPhone: { ...floor(operator, WORK), deviceId: phone } as SessionContext,
  /** The team leader with the floor's three pass rights (team_leader's template) — never release, hold or lift. */
  lead: floor(lead, [...WORK, 'floor.lead', 'quality.holds.pass', 'production.holds.pass', 'quality.firstpiece.override']),
  /** A floor inspector: a quality hold and a first piece, never a production hold. */
  inspector: floor(newId(), [...WORK, 'quality.holds.pass', 'quality.firstpiece.override']),
  /** The office's quality: holds quality.holds.release (and reads baskets). */
  quality: office(officeQuality, ['workorders.view', 'production.bundles.view', 'quality.holds.release', 'quality.inprocess.record', 'quality.inprocess.view']),
}

type Json = Record<string, any>
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
/** The owner, with every trigger off for one statement (a fact only another module reaches: a first piece decided). */
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await h.db.admin.query(sql, values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
const run = randomBytes(4).toString('hex')
let serial = 0
const key = () => `pass-${run}-${String(++serial).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, idempotencyKey = key()) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': idempotencyKey }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
/** owr-s5-pr2a: the operation screen's card of a basket (its refusal: WORK_ORDER_NOT_OPEN while its work order is held for it). */
const cardOf = async (bundleId: string): Promise<Json> => {
  const [row] = await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [bundleId])
  const card = await call('worker', 'GET', `/production/scans/card?code=${encodeURIComponent(row!.code)}`)
  expect(card.statusCode, card.body).toBe(200)
  return card.json()
}
const paths = (response: { json: () => Json }): string[] => ((response.json().error?.issues ?? []) as { path: string }[]).map((issue) => issue.path)
const REASON = 'Quality saw the basket: the seams are fine.'

const bundle1 = () => seed.bundleIds[0]
const bundle2 = () => seed.bundleIds[1]
const passOf = (session: string, bundleId: string, body: Json = {}) => call(session, 'POST', `/production/baskets/${bundleId}/pass`, body)
/** The terminal's acts are keyed by their clientScanId (the Idempotency-Key equals it). */
const timed = (act: 'start' | 'hand-back', bundleId: string, operationId: string, session = 'worker') => {
  const clientScanId = key()
  return call(session, 'POST', `/production/terminal/${act}`, { clientScanId, bundleId, workOrderOperationId: operationId }, clientScanId)
}
const start = (bundleId: string, operationId = seed.operationIds.cut) => timed('start', bundleId, operationId)
const handBack = (bundleId: string, operationId = seed.operationIds.cut) => timed('hand-back', bundleId, operationId)
const refusalOf = (response: { json: () => Json }): string => paths(response).find((path) => path.startsWith('refusal/')) ?? ''
async function refusedAs(sent: Promise<{ statusCode: number; body: string; json: () => Json }>, refusal: string): Promise<void> {
  const response = await sent
  expect(refusalOf(response), `${response.statusCode} ${response.body}`).toBe(refusal)
}
const passesOf = (bundleId: string | null, recordId: string) => admin<Json>('SELECT * FROM "HoldPass" WHERE "recordId" = $1 AND "bundleId" IS NOT DISTINCT FROM $2', [recordId, bundleId])
const overriddenAudits = (reason: string) => admin<{ action: string; after: Json }>(`SELECT action, after FROM "AuditLog" WHERE after -> 'overridden' ->> 'reason' = $1 ORDER BY at, id`, [reason])

// ---- holds placed and lifted as the office's commands leave them (rows of the hold, the work order ON_HOLD under it) ----------
let workOrderStatus = 'IN_PROGRESS'
let partyId: string | null = null

async function holdWorkOrder(recordType: 'QualityHold' | 'WorkOrderHold', recordId: string, reason: string): Promise<void> {
  await admin(`UPDATE "WorkOrder" SET status = 'ON_HOLD', "heldFromStatus" = $2::"WorkOrderStatus", "heldAt" = now(), "heldById" = $3, "holdReason" = $4, "holdRecordType" = $5, "holdRecordId" = $6 WHERE id = $1`, [seed.workOrderId, workOrderStatus, actor, reason, recordType, recordId])
}
async function unholdWorkOrder(): Promise<void> {
  await admin(`UPDATE "WorkOrder" SET status = $2::"WorkOrderStatus", "heldFromStatus" = NULL, "heldAt" = NULL, "heldById" = NULL, "holdReason" = NULL, "holdRecordType" = NULL, "holdRecordId" = NULL WHERE id = $1`, [seed.workOrderId, workOrderStatus])
}
async function qualityHold(subjectType: 'WorkOrder' | 'Bundle', subjectId: string): Promise<string> {
  const id = newId()
  await admin(`INSERT INTO "QualityHold" (id, "tenantId", "companyId", "siteId", "subjectType", "subjectIds", "reasonCode", "placedAt", "placedById", number) VALUES ($1, $2, $3, $4, $5, ARRAY[$6::uuid], 'QUALITY_CHECK', now(), $7, $8)`, [id, T, companyA, siteA1, subjectType, subjectId, actor, `HLD-P-${run}-${++serial}`])
  return id
}
const releaseQualityHold = (id: string) => admin(`UPDATE "QualityHold" SET status = 'RELEASED', "releasedAt" = now(), "releasedById" = $2, "releaseSignatureSha256" = $3, "notMakerStatement" = true WHERE id = $1`, [id, actor, 'a'.repeat(64)])
async function productionHold(kind: 'PRODUCTION' | 'BRAND'): Promise<string> {
  const id = newId()
  await admin(`INSERT INTO "WorkOrderHold" (id, "tenantId", "companyId", "siteId", "workOrderId", "partyId", kind, "reasonCode", "placedById") VALUES ($1, $2, $3, $4, $5, $6, $7::"WorkOrderHoldKind", 'MATERIAL_LATE', $8)`, [id, T, companyA, siteA1, seed.workOrderId, partyId, kind, actor])
  return id
}
const liftProductionHold = (id: string) => admin(`UPDATE "WorkOrderHold" SET status = 'LIFTED', "liftedAt" = now(), "liftedById" = $2, "liftReason" = 'Made-up: the material came.' WHERE id = $1`, [id, actor])

beforeAll(async () => {
  h = await startHarness('owr_s5_c15_fold')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  // The floor's readiness (the DPIA and the worker notice in force, which the operator acknowledged).
  await seedPrivacy({ db: h.database, namespace: NS })
  seed = await seedProduction({ db: h.database, namespace: NS })
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  const [order] = await admin<{ status: string; partyId: string | null }>('SELECT status::text AS status, "partyId" FROM "WorkOrder" WHERE id = $1', [seed.workOrderId])
  workOrderStatus = order!.status
  partyId = order!.partyId
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('C12: a quality hold of the work order, passed for ONE basket', () => {
  it('refuses the worker as today; the pass asks a reason, a right, then lets THAT basket work — the other one and a later hold stay held', async () => {
    const hold = await qualityHold('WorkOrder', seed.workOrderId)
    await holdWorkOrder('QualityHold', hold, 'Quality check: seam strength in doubt')
    let later: string | null = null
    try {
      // As today: the worker's Start is refused ON_HOLD.
      await refusedAs(start(bundle1()), 'refusal/ON_HOLD')
      // (3) Without the right (the worker): 403.
      expect((await passOf('worker', bundle1(), { override: { reason: REASON, codes: ['QUALITY_HOLD'] } })).statusCode).toBe(403)
      // Without a reason: the kit's 409, the hold's words.
      const asked = await passOf('lead', bundle1())
      expect(asked.statusCode, asked.body).toBe(409)
      expect(paths(asked)).toEqual(['override/QUALITY_HOLD'])
      expect(asked.json().error.message).toMatch(/is on hold/)
      // A short reason: 400 (the kit's contract).
      expect((await passOf('lead', bundle1(), { override: { reason: 'ok', codes: ['QUALITY_HOLD'] } })).statusCode).toBe(400)
      // With a reason: the pass, for bundle 1 and this hold only.
      const given = await passOf('lead', bundle1(), { override: { reason: REASON, codes: ['QUALITY_HOLD'] } })
      expect(given.statusCode, given.body).toBe(201)
      expect(given.json().passes).toEqual([expect.objectContaining({ kind: 'QUALITY_HOLD', code: 'QUALITY_HOLD', recordId: hold, bundleId: bundle1(), reason: REASON })])
      expect(await passesOf(bundle1(), hold)).toHaveLength(1)
      expect(await passesOf(bundle2(), hold)).toHaveLength(0)
      const [passAudit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'production.passBasketHolds' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [seed.workOrderId])
      expect(passAudit!.after.overridden).toEqual({ codes: ['QUALITY_HOLD'], reason: REASON })
      expect(await admin(`SELECT 1 FROM "OutboxEvent" WHERE type = 'production.basket_hold_passed' AND payload ->> 'workOrderId' = $1`, [seed.workOrderId])).toHaveLength(1)
      // The basket page says so: no hold, the pass given, nothing more to pass.
      const page = (await call('worker', 'GET', `/production/baskets/${bundle1()}`)).json()
      expect(page.hold).toBeNull()
      expect(page.passes).toEqual({ given: [expect.objectContaining({ code: 'QUALITY_HOLD', reason: REASON })], may: [] })
      // (1) The worker's Start of bundle 1 goes on, its audit carrying the pass; bundle 2 stays refused.
      const started = await start(bundle1())
      expect(started.statusCode, started.body).toBe(201)
      expect((await overriddenAudits(REASON)).map((row) => row.action)).toEqual(expect.arrayContaining(['production.passBasketHolds']))
      expect((await overriddenAudits(REASON)).length).toBeGreaterThan(1)
      await refusedAs(start(bundle2()), 'refusal/ON_HOLD')
      // The other basket's page offers the team leader the pass, the worker nothing.
      expect((await call('lead', 'GET', `/production/baskets/${bundle2()}`)).json().passes.may).toEqual(['QUALITY_HOLD'])
      expect((await call('worker', 'GET', `/production/baskets/${bundle2()}`)).json().passes.may).toEqual([])
      // (2) A hold placed after the pass (of the basket itself) stops it again; its own pass is a new act.
      expect((await handBack(bundle1())).statusCode).toBe(201)
      later = await qualityHold('Bundle', bundle1())
      await refusedAs(start(bundle1()), 'refusal/ON_HOLD')
      expect(paths(await passOf('lead', bundle1()))).toEqual(['override/QUALITY_HOLD'])
    } finally {
      if (later) await releaseQualityHold(later)
      await releaseQualityHold(hold)
      await unholdWorkOrder()
    }
  })

  it('the office passes with quality.holds.release (the person named, no device)', async () => {
    const hold = await qualityHold('Bundle', bundle2())
    try {
      const given = await passOf('quality', bundle2(), { override: { reason: 'Looked at it in the office.', codes: ['QUALITY_HOLD'] } })
      expect(given.statusCode, given.body).toBe(201)
      expect(await passesOf(bundle2(), hold)).toEqual([expect.objectContaining({ givenByUserId: officeQuality, givenByWorkerId: null, deviceId: null })])
    } finally {
      await releaseQualityHold(hold)
    }
  })
})

describe('C13: a production hold of the work order, passed for ONE basket; a customer pause never', () => {
  it('a floor inspector may not pass a production hold (403); the team leader does, the worker then works the basket', async () => {
    const hold = await productionHold('PRODUCTION')
    await holdWorkOrder('WorkOrderHold', hold, 'Material late')
    try {
      await refusedAs(start(bundle1()), 'refusal/ON_HOLD')
      // owr-s5-pr2a (main 12-04): the operation screen's card refuses the held work order, as before the pass.
      expect((await cardOf(bundle1())).refusal).toMatchObject({ code: 'WORK_ORDER_NOT_OPEN' })
      expect((await passOf('inspector', bundle1(), { override: { reason: REASON, codes: ['WORK_ORDER_ON_HOLD'] } })).statusCode).toBe(403)
      expect(paths(await passOf('lead', bundle1()))).toEqual(['override/WORK_ORDER_ON_HOLD'])
      const given = await passOf('lead', bundle1(), { override: { reason: 'Made-up: the lining for this one is here.', codes: ['WORK_ORDER_ON_HOLD'] } })
      expect(given.statusCode, given.body).toBe(201)
      // owr-s5-pr2a (main 12-04): the passed basket's card opens (the station's operation screen works it); the other basket's does not.
      expect((await cardOf(bundle1())).refusal).toBeNull()
      expect((await cardOf(bundle2())).refusal).toMatchObject({ code: 'WORK_ORDER_NOT_OPEN' })
      const started = await start(bundle1())
      expect(started.statusCode, started.body).toBe(201)
      expect((await handBack(bundle1())).statusCode).toBe(201)
      await refusedAs(start(bundle2()), 'refusal/ON_HOLD')
    } finally {
      await liftProductionHold(hold)
      await unholdWorkOrder()
    }
  })

  it('who passed the hold signed for it: the worker on their own phone goes on under the pass and is asked no PIN', async () => {
    const sessionId = newId()
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", "staySignedIn", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, true, 'Made-up own phone', 'HANDHELD', 'ACTIVE', now())`, [phone, T, companyA, siteA1, operator])
    await admin(
      `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt", "pinVerifiedAt")
       VALUES ($1, $2, $3, $4, $5, $6, now() - interval '3 hours', now(), now() + interval '1 hour', now() + interval '5 hours', now() - interval '3 hours')`,
      [sessionId, T, siteA1, phone, operator, randomBytes(32).toString('hex')],
    )
    await admin('UPDATE "Device" SET "currentSessionId" = $2 WHERE id = $1', [phone, sessionId])
    const hold = await productionHold('PRODUCTION')
    await holdWorkOrder('WorkOrderHold', hold, 'Material late')
    try {
      expect((await passOf('lead', bundle1(), { override: { reason: REASON, codes: ['WORK_ORDER_ON_HOLD'] } })).statusCode).toBe(201)
      const started = await timed('start', bundle1(), seed.operationIds.cut, 'ownPhone')
      expect(started.statusCode, started.body).toBe(201)
      expect((await timed('hand-back', bundle1(), seed.operationIds.cut, 'ownPhone')).statusCode).toBe(201)
    } finally {
      await liftProductionHold(hold)
      await unholdWorkOrder()
    }
  })

  it('(4) a BRAND hold (the customer asked to pause) is never passed: check/CUSTOMER_PAUSE, and the database refuses its pass', async () => {
    if (partyId === null) return // the seed's work order has a customer; a BRAND hold needs one
    const hold = await productionHold('BRAND')
    await holdWorkOrder('WorkOrderHold', hold, 'The customer asked to pause')
    try {
      const asked = await passOf('lead', bundle1(), { override: { reason: REASON, codes: ['CUSTOMER_PAUSE'] } })
      expect(asked.statusCode, asked.body).toBe(409)
      expect(paths(asked)).toEqual(['check/CUSTOMER_PAUSE'])
      expect(await passesOf(bundle1(), hold)).toHaveLength(0)
      // The database's guard: a BRAND hold's pass is refused even inside an act that declared the override.
      await expect(
        h.database.withScope({ audience: 'floor', tenantId: T, actorId: lead, siteId: siteA1 }, (client) =>
          client.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT "factory_override_allow"(ARRAY['WORK_ORDER_ON_HOLD']::text[], ${REASON}) AS ok`
            await tx.holdPass.create({ data: { id: newId(), companyId: companyA, siteId: siteA1, workOrderId: seed.workOrderId, bundleId: bundle1(), kind: 'PRODUCTION_HOLD', recordId: hold, reason: REASON, deviceId: device }, select: { id: true } })
          }),
        ),
      ).rejects.toThrow(/customer's pause/)
      await refusedAs(start(bundle1()), 'refusal/ON_HOLD')
      // owr-s5-pr2a (main 12-04): the customer's pause keeps the card refused (bundle 1's earlier pass named another hold).
      expect((await cardOf(bundle1())).refusal).toMatchObject({ code: 'WORK_ORDER_NOT_OPEN' })
    } finally {
      await liftProductionHold(hold)
      await unholdWorkOrder()
    }
  })
})

describe('C19: "Run on, first piece pending" passes the whole run; a first piece asked after it holds the run again', () => {
  it('a first piece waiting, then rejected: the run waits; the pass lets every other basket of the run work', async () => {
    const opened = await call('quality', 'POST', '/quality/inprocess/checks', { kind: 'FIRST_PIECE', workOrderId: seed.workOrderId, bundleId: bundle2(), workOrderOperationId: seed.operationIds.cut, planVersionId: null })
    expect(opened.statusCode, opened.body).toBe(201)
    const check = opened.json().check.id as string
    let again: string | null = null
    try {
      await refusedAs(start(bundle1()), 'refusal/FIRST_PIECE')
      // A rejected first piece still holds the run; the words name the rejection.
      await replica(`UPDATE "InProcessCheck" SET status = 'DECIDED', outcome = 'REJECTED', "decidedAt" = now() WHERE id = $1`, [check])
      const asked = await passOf('lead', bundle1(), { workOrderOperationId: seed.operationIds.cut })
      expect(paths(asked)).toEqual(['override/FIRST_PIECE_PENDING'])
      expect(asked.json().error.message).toMatch(/rejected/)
      // The worker may not run it on (403).
      expect((await passOf('worker', bundle1(), { workOrderOperationId: seed.operationIds.cut, override: { reason: REASON, codes: ['FIRST_PIECE_PENDING'] } })).statusCode).toBe(403)
      const given = await passOf('inspector', bundle1(), { workOrderOperationId: seed.operationIds.cut, override: { reason: 'Made-up: the customer runs on, the fix is known.', codes: ['FIRST_PIECE_PENDING'] } })
      expect(given.statusCode, given.body).toBe(201)
      expect(given.json().passes).toEqual([expect.objectContaining({ kind: 'FIRST_PIECE', recordId: check, bundleId: null })])
      const started = await start(bundle1())
      expect(started.statusCode, started.body).toBe(201)
      expect((await handBack(bundle1())).statusCode).toBe(201)
      // A first piece asked after the pass holds the run again.
      const reopened = await call('quality', 'POST', '/quality/inprocess/checks', { kind: 'FIRST_PIECE', workOrderId: seed.workOrderId, bundleId: bundle2(), workOrderOperationId: seed.operationIds.cut, planVersionId: null })
      expect(reopened.statusCode, reopened.body).toBe(201)
      again = reopened.json().check.id as string
      await refusedAs(start(bundle1()), 'refusal/FIRST_PIECE')
    } finally {
      await replica(`UPDATE "InProcessCheck" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Made-up: test done.' WHERE id = ANY($1::uuid[])`, [[check, ...(again ? [again] : [])]])
    }
  })
})

describe('one yes to a waiting first piece counts for the whole work order', () => {
  it('the first piece undecided at another step is passed in the same act; one rejected there keeps its own yes', async () => {
    const ask = async (workOrderOperationId: string): Promise<string> => {
      const opened = await call('quality', 'POST', '/quality/inprocess/checks', { kind: 'FIRST_PIECE', workOrderId: seed.workOrderId, bundleId: bundle2(), workOrderOperationId, planVersionId: null })
      expect(opened.statusCode, opened.body).toBe(201)
      return opened.json().check.id as string
    }
    const [atCut, atQc, atPack] = [await ask(seed.operationIds.cut), await ask(seed.operationIds.qc), await ask(seed.operationIds.pack)]
    try {
      await replica(`UPDATE "InProcessCheck" SET status = 'DECIDED', outcome = 'REJECTED', "decidedAt" = now() WHERE id = $1`, [atPack])
      const given = await passOf('lead', bundle1(), { workOrderOperationId: seed.operationIds.cut, override: { reason: 'Made-up: the order goes on.', codes: ['FIRST_PIECE_PENDING'] } })
      expect(given.statusCode, given.body).toBe(201)
      expect((given.json().passes as { recordId: string; bundleId: string | null }[]).map((pass) => [pass.recordId, pass.bundleId])).toEqual([[atCut, null], [atQc, null]])
      const passes = await admin<{ recordId: string }>(`SELECT "recordId" FROM "HoldPass" WHERE kind = 'FIRST_PIECE' AND "recordId" = ANY($1::uuid[])`, [[atCut, atQc, atPack]])
      expect(passes.map((pass) => pass.recordId).sort()).toEqual([atCut, atQc].sort())
    } finally {
      await replica(`UPDATE "InProcessCheck" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Made-up: test done.' WHERE id = ANY($1::uuid[])`, [[atCut, atQc, atPack]])
    }
  })
})

describe('the walls: the floor still reaches no release, hold or lift; the database holds the pass', () => {
  it('a floor team leader with every pass right is refused the office release, the hold lift and the quality-hold release', async () => {
    const hold = await qualityHold('Bundle', bundle2())
    const plain = await productionHold('PRODUCTION')
    await holdWorkOrder('WorkOrderHold', plain, 'Material late')
    try {
      for (const [url, body] of [
        [`/quality/holds/${hold}/release`, { version: 1, note: 'Made-up.' }],
        [`/production/work-orders/${seed.workOrderId}/holds/${plain}/lift`, { version: 1, reason: 'Made-up.' }],
        [`/production/work-orders/${seed.draftWorkOrderId}/release`, {}],
      ] as const) {
        const response = await call('lead', 'POST', url, body)
        expect([401, 403, 404], `${url}: ${response.statusCode} ${response.body}`).toContain(response.statusCode)
      }
      expect((await admin<{ status: string }>('SELECT status::text AS status FROM "QualityHold" WHERE id = $1', [hold]))[0]!.status).toBe('ACTIVE')
      expect((await admin<{ status: string }>('SELECT status::text AS status FROM "WorkOrderHold" WHERE id = $1', [plain]))[0]!.status).toBe('ACTIVE')
      expect((await admin<{ status: string }>('SELECT status::text AS status FROM "WorkOrder" WHERE id = $1', [seed.draftWorkOrderId]))[0]!.status).toBe('DRAFT')
    } finally {
      await releaseQualityHold(hold)
      await liftProductionHold(plain)
      await unholdWorkOrder()
    }
  })

  it('a scan of a passed basket that does not declare the pass is refused; a pass without the override is refused', async () => {
    const hold = await qualityHold('Bundle', bundle1())
    try {
      expect((await passOf('lead', bundle1(), { override: { reason: REASON, codes: ['QUALITY_HOLD'] } })).statusCode).toBe(201)
      const scope = { audience: 'floor', tenantId: T, actorId: operator, siteId: siteA1 } as const
      await expect(
        h.database.withScope(scope, (client) => client.operationScan.create({ data: { id: newId(), siteId: siteA1, workOrderId: seed.workOrderId, workOrderOperationId: seed.operationIds.cut, bundleId: bundle1(), kind: 'START', workerId: operator, deviceId: device, clientScanId: key(), createdById: operator }, select: { id: true } })),
      ).rejects.toThrow(/is on hold/)
      await expect(
        h.database.withScope(scope, (client) => client.holdPass.create({ data: { id: newId(), companyId: companyA, siteId: siteA1, workOrderId: seed.workOrderId, bundleId: bundle2(), kind: 'QUALITY_HOLD', recordId: hold, reason: REASON, deviceId: device }, select: { id: true } })),
      ).rejects.toThrow(/only in an act that passes QUALITY_HOLD/)
      // Append-only: a pass is never changed or removed (the owner included).
      await expect(admin(`UPDATE "HoldPass" SET reason = 'changed' WHERE "recordId" = $1`, [hold])).rejects.toThrow(/append-only/)
    } finally {
      await releaseQualityHold(hold)
    }
  })
})
