import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashPin } from '@nexus/factory-domain/auth/floor/pin'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedProduction, type ProductionSeed } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-ov-c5 (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C33; the Owner's override rule of 12-03/04): "No photo possible" on a
 * step proved by a photo, through the app's real routes on a throwaway PostgreSQL 17 database from the migrations (the runtime and
 * floor logins, row-level security and the triggers are real), on the factory-db seeds up to production (WO-0001 in progress at plant
 * A1, which names workers). A real team leader signs in with the PIN on an enrolled tablet: the reason is asked first, then the PIN
 * (the floor step-up), then ONE NOT_APPLICABLE tick with no photo that meets the step. A worker keeps the refusal. The PIN is never
 * stored. Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/production/checklists/no-photo`.
 */

let h: Harness
let app: FastifyInstance
let seed: ProductionSeed
let tablet: Browser

const NS = 'owr-ov-c5-no-photo'
const idOf = (key: string) => seedUuid(NS, key)
const T = idOf('tenant')
const companyA = idOf('company:A')
const siteA1 = idOf('site:A1')
const operator = idOf('worker:A1:operator')
const lead = idOf('worker:A1:lead')
const device = idOf('device:A1:cutting')
const qcStation = idOf('site:A1:station:QC-01')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'A' }] }
const PIN = '573918'
const REASON = 'The camera of this tablet is broken; the front was checked by eye.'

const floor = (actorId: string, permissions: Permission[]): SessionContext => ({ audience: 'floor', tenantId: T, actorId, siteId: siteA1, deviceId: device, grants: [{ permissions, companies: [companyA], sites: [siteA1], parties: 'all' }] })
const SESSIONS: Record<string, SessionContext> = {
  operator: floor(operator, ['floor.work', 'production.scan']),
}

type Json = Record<string, any>
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
const run = randomBytes(4).toString('hex')
let serial = 0
const clientId = () => `nophoto-${run}-${++serial}`
const pathOf = (body: Json): string => String(body.error?.issues?.[0]?.path ?? '')
const tick = (stepCode: string, extra: Json = {}) => ({ clientEventId: clientId(), bundleId: seed.bundleIds[0], workOrderOperationId: seed.operationIds.qc, stepCode, ...extra })
const ticksOf = (stepCode: string) => admin('SELECT outcome::text AS outcome, "fileId", "workerId" FROM "OperationChecklistResult" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND "stepCode" = $3 ORDER BY "serverTime"', [seed.bundleIds[0], seed.operationIds.qc, stepCode])

beforeAll(async () => {
  h = await startHarness('ovc5_no_photo')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  await seedPrivacy({ db: h.database, namespace: NS })
  seed = await seedProduction({ db: h.database, namespace: NS })
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  // The quality step's checklist, typed in its routing step (no instruction of the QC operation is published): one plain step, one photo step.
  await admin(`ALTER TABLE "RoutingOperation" DISABLE TRIGGER "RoutingOperation_revision_guard"`)
  await admin(`UPDATE "RoutingOperation" r SET instructions = $2 FROM "WorkOrderOperation" o WHERE o.id = $1 AND r."revisionId" = o."styleRevisionId" AND r.seq = o."routingSeq"`, [seed.operationIds.qc, 'Check the jacket.\n[ ] SEAMS Check the seams\n[p] PHOTO_FRONT Photo of the front'])
  await admin(`ALTER TABLE "RoutingOperation" ENABLE TRIGGER "RoutingOperation_revision_guard"`)
  // The team leader acknowledged the worker notice (a floor record names them), as the operator did.
  await admin(
    `INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime", "createdById")
     SELECT $1, "tenantId", "siteId", $2, "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", now(), now(), $2 FROM "WorkerNoticeAck" WHERE "workerId" = $3 LIMIT 1`,
    [newId(), lead, operator],
  )
  // A real team leader on a real tablet at the quality station: "No photo possible" signs with the PIN.
  const manager = await addUser(h, TENANT, { email: `supervisor-${run}@example.test`, role: 'floor_supervisor' })
  const browser = new Browser(h.app)
  const signedIn = await browser.signIn(TENANT.slug, manager.email, manager.password)
  if (signedIn.body.status !== 'signed_in') throw new Error(`sign-in: ${signedIn.status} ${JSON.stringify(signedIn.body)}`)
  const made = await browser.post('/auth/floor/devices', { siteId: siteA1, stationId: qcStation, name: `Quality tablet ${run}` })
  if (made.status !== 200) throw new Error(`enrol: ${made.status} ${JSON.stringify(made.body)}`)
  await admin('UPDATE "Worker" SET "pinHash" = $2 WHERE id = $1', [lead, await hashPin(PIN, h.auth.pins, { logN: 12, r: 8, p: 1 })])
  tablet = new Browser(h.app)
  await tablet.get('/auth/csrf')
  const enrolled = await tablet.post('/floor/device/enrol', { code: made.body.enrolment.code, appVersion: '1.0.0' })
  if (enrolled.status !== 200) throw new Error(`exchange: ${enrolled.status} ${JSON.stringify(enrolled.body)}`)
  const leadIn = await tablet.post('/floor/sign-in', { workerId: lead, pin: PIN })
  if (leadIn.status !== 200) throw new Error(`floor sign-in: ${leadIn.status} ${JSON.stringify(leadIn.body)}`)
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('owr-ov-c5: "No photo possible" on a photo step (BLOCKS.md C33)', () => {
  it('a worker keeps the refusal: a plain tick on a photo step, with a reason or without, writes nothing', async () => {
    for (const extra of [{}, { outcome: 'NOT_APPLICABLE' }, { override: { reason: REASON, codes: ['NO_PHOTO'] } }]) {
      const answer = await app.inject({ method: 'POST', url: '/production/checklists/tick', headers: { 'x-test-session': 'operator' }, payload: tick('PHOTO_FRONT', extra) })
      expect(answer.statusCode, answer.body).toBe(409)
      expect(pathOf(answer.json())).toBe('refusal/CHECKLIST_PHOTO_NEEDED')
    }
    expect(await ticksOf('PHOTO_FRONT')).toEqual([])
  })

  it('the team leader: the reason is asked first (the kit, no PIN), then the PIN; nothing is written until both are given', async () => {
    h.clock.advance(3 * 60_000)
    const plain = await tablet.post('/production/checklists/tick', tick('PHOTO_FRONT'))
    expect(plain.status, JSON.stringify(plain.body)).toBe(409)
    expect((plain.body as Json).error.issues).toEqual([{ path: 'override/NO_PHOTO', message: 'Photo of the front: this step is proved by a photo. No photo possible? Say why; the team leader signs it.', words: { en: 'Photo of the front: this step is proved by a photo. No photo possible? Say why; the team leader signs it.', it: 'Photo of the front: questo passo si prova con una foto. La foto non è possibile? Di’ perché; firma il capo squadra.' } }])
    const withReason = await tablet.post('/production/checklists/tick', tick('PHOTO_FRONT', { override: { reason: REASON, codes: ['NO_PHOTO'] } }))
    expect(withReason.status, JSON.stringify(withReason.body)).toBe(403)
    expect((withReason.body as Json).error.issues).toMatchObject([{ path: 'stepUp', message: 'Required.' }])
    expect(await ticksOf('PHOTO_FRONT')).toEqual([])
    const proved = await tablet.post('/floor/step-up', { pin: PIN })
    expect(proved.status, JSON.stringify(proved.body)).toBe(200)
  })

  it('with the reason and the PIN: ONE NOT_APPLICABLE tick, no photo, by the team leader; it meets the step; the audit keeps the reason, never the PIN', async () => {
    const done = await tablet.post('/production/checklists/tick', tick('PHOTO_FRONT', { outcome: 'DONE', override: { reason: REASON, codes: ['NO_PHOTO'] } }))
    expect(done.status, JSON.stringify(done.body)).toBe(201)
    const answer = done.body as Json
    expect(answer.tick).toMatchObject({ stepCode: 'PHOTO_FRONT', outcome: 'NOT_APPLICABLE' })
    expect(await ticksOf('PHOTO_FRONT')).toEqual([{ outcome: 'NOT_APPLICABLE', fileId: null, workerId: lead }])
    // The photo step is met: only the plain step is open.
    expect(answer.checklist.open).toBe(1)
    const [audit] = await admin(`SELECT after, reason FROM "AuditLog" WHERE action = 'production.tickChecklistStep' AND "recordId" = $1`, [answer.tick.id])
    expect(audit!.after).toMatchObject({ stepCode: 'PHOTO_FRONT', outcome: 'NOT_APPLICABLE', workerId: lead, overridden: { codes: ['NO_PHOTO'], reason: REASON } })
    expect(audit!.reason).toBe(REASON)
    expect((await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND (after::text LIKE $2 OR coalesce(before::text, '') LIKE $2)`, [T, `%${PIN}%`]))[0]!.n).toBe(0)
    // The plain step ticked: nothing is open; Finish (Passed) is held no longer by the steps.
    const seams = await tablet.post('/production/checklists/tick', tick('SEAMS'))
    expect(seams.status, JSON.stringify(seams.body)).toBe(201)
    expect((seams.body as Json).checklist.open).toBe(0)
  })

  it('a code not named passes nothing (the kit asks again); a reason under 3 characters is refused by the contract', async () => {
    const wrongCode = await tablet.post('/production/checklists/tick', tick('PHOTO_FRONT', { override: { reason: REASON, codes: ['OTHER_STOP'] } }))
    expect(wrongCode.status, JSON.stringify(wrongCode.body)).toBe(409)
    expect(pathOf(wrongCode.body as Json)).toBe('override/NO_PHOTO')
    const short = await tablet.post('/production/checklists/tick', tick('PHOTO_FRONT', { override: { reason: 'no', codes: ['NO_PHOTO'] } }))
    expect(short.status, JSON.stringify(short.body)).toBe(400)
    expect(await ticksOf('PHOTO_FRONT')).toHaveLength(1)
  })
})
