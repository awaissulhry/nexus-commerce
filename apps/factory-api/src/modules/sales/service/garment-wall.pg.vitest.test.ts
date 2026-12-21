import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { publicDocCodeOf } from '@nexus/factory-domain/compliance/public-doc/code'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedEmail } from '../../../../../../packages/factory-db/seed/email'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedService } from '../../../../../../packages/factory-db/seed/service'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * FR-1 (fix round 2026-12-21; the Owner's rule: the facts of a garment go only to a person who reaches the customer it was made
 * for and shipped to). ONE table: every route that takes a garment's serial or batch (cases, repairs, complaints, safety reports
 * at the office, the portal and the public page), answered to a desk limited to customer P3 about garments of ours made for P1,
 * the WHOLE JSON answer (facts, problems and warnings) scanned for P1's numbers and ids. Run twice: the garments' styles as OUR
 * OWN collection (no brand: the facts are hidden with a warning, and the work goes on) and as P1's private label (the brand wall
 * stops, as before). The factory-db seeds up to the service wave: SEED-SN-0001..0003 of batch SEED-BT-0003 (SEED-WO-0003, made
 * for P1, not shipped), batch SEED-BT-0001 shipped to P1, SVC-SEED-0001 (P1's open case about SEED-SN-0002). Every name, number
 * and word is made up. Written for the end check (not run in the PR): `node scripts/factory/run-pg-tests.mjs garment-wall`.
 */

let h: Harness
const NS = 'fr1-garment-wall-a'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const P3 = seedUuid(NS, 'party:P3')
const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

const SN1 = 'SEED-SN-0001'
const SN2 = 'SEED-SN-0002'
const SN3 = 'SEED-SN-0003'
const BT1 = 'SEED-BT-0001'
const P1_REPAIR_WORDS = 'MADE-UP-FR1-P1-REPAIR: the left sleeve seam.'

type Json = Record<string, any>
type Reply = { status: number; body: unknown }
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!

const browsers = {} as Record<'desk' | 'limited', Browser>
let portalP3: Browser
let keyCount = 0
const key = () => `fr1-${process.pid}-${++keyCount}-${Date.now()}`
const post = (browser: Browser, url: string, body: unknown = {}) => browser.post(url, body, { headers: { 'idempotency-key': key() } })
const patch = (browser: Browser, url: string, body: unknown) => browser.send('PATCH', url, body, { headers: { 'idempotency-key': key() } })
const anonymous = async (url: string, payload: unknown): Promise<Reply> => {
  const answer = await h.app.inject({ method: 'POST', url, headers: { 'user-agent': 'SeedPhone/1.0', 'idempotency-key': key() }, payload: payload as object })
  return { status: answer.statusCode, body: answer.json() }
}
async function done(answer: Reply, status = 200): Promise<Json> {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
const daysAgo = (days: number) => new Date(h.clock.now().getTime() - days * 86_400_000).toISOString().slice(0, 10)
const versionOf = async (table: 'ServiceCase' | 'RepairOrder' | 'ProductSafetyReport', id: string) => (await one<{ version: number }>(`SELECT version FROM "${table}" WHERE id = $1`, [id])).version

// One role for both desks: the every-customer desk holds it for all customers, the limited desk for P3 only.
const DESK: Permission[] = [
  'home.view',
  'partners.view',
  'orders.view',
  'threads.read',
  'sales.service.view',
  'sales.service.manage',
  'sales.repairs.view',
  'sales.repairs.manage',
  'quality.complaints.view',
  'quality.complaints.log',
  'sales.safety.view',
  'sales.safety.manage',
  'sales.safety.log',
]

/** The doors from outside are open only while company A's safety-report notice is published (as safety-reports.pg does). */
async function openSafetyDoors(): Promise<void> {
  const noticeId = newId()
  const body = 'ESEMPIO - informativa inventata per le segnalazioni di sicurezza dei prodotti.'
  const by = (await one<{ id: string }>(`SELECT id FROM "User" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [T])).id
  await admin(`INSERT INTO "PrivacyNotice" (id, "tenantId", "companyId", kind, "versionNo", label) VALUES ($1, $2, $3, 'SAFETY_REPORT', 1, '2026-11')`, [noticeId, T, companyA])
  await admin(`INSERT INTO "PrivacyNoticeText" (id, "tenantId", "noticeId", locale, body, sha256) VALUES ($1, $2, $3, 'it', $4, $5)`, [newId(), T, noticeId, body, createHash('sha256').update(body, 'utf8').digest('hex')])
  await admin(`UPDATE "PrivacyNotice" SET status = 'PUBLISHED', "publishedAt" = now(), "publishedById" = $2 WHERE id = $1`, [noticeId, by])
  await admin(`INSERT INTO "SalesSettings" (id, "tenantId", "companyId", "marginFloorPct", "discountLimitPct", "defaultValidityDays") VALUES ($1, $2, $1, 0.15, 0.10, 30) ON CONFLICT (id) DO NOTHING`, [companyA, T])
  await admin(`UPDATE "SalesSettings" SET "safetyReportFormOn" = true WHERE id = $1`, [companyA])
}

/** P3's portal buyer: a partner person of P3, signed in by the code the portal mails. */
async function portalBuyerOfP3(): Promise<Browser> {
  const email = 'pia.buyer.fr1@example.com'
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: 'pia buyer', locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId: P3, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of ['customer-buyer', 'partner-upload']) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [P3], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  expect((await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })).status).toBe(200)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

/** The garments' styles as our own collection (no brand) or as P1's private label. */
async function stylesOf(brand: string | null): Promise<void> {
  await admin(
    `UPDATE "Style" SET "brandPartyId" = $2::uuid, "soldUnderOurName" = ("soldUnderOurName" AND $2::uuid IS NOT NULL) WHERE "tenantId" = $1 AND code IN ('SEED-JKT-02', 'SEED-JKT-03')`,
    [T, brand],
  )
}

/** What a desk limited to P3 must never read of P1's garments: their work orders, shipments, P1's case and repair, P1 itself. */
let secrets: string[] = []
/** The records the every-customer desk made for P3 about P1's garment SEED-SN-0003 (their stored links point at it). */
const made = { caseId: '', repairId: '', complaintId: '', reportId: '' }
let publicCode = ''

beforeAll(async () => {
  h = await startHarness('garment_wall')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedService({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedPrivacy({ db: h.database, namespace: NS })
  await seedEmail({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    await client.portalSettings.create({ data: { id: P3, partyId: P3, portalOn: true }, select: { id: true } })
  })
  const year = String(h.clock.now().getUTCFullYear())
  for (const [kind, pattern] of [['REPAIR', 'REP-{YYYY}-{N:4}'], ['COMPLAINT', 'CMP-{YYYY}-{N:4}']] as const) {
    await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, $4, 'MAIN', $5, 'YEARLY', $6, false) ON CONFLICT DO NOTHING`, [newId(), T, companyA, kind, year, pattern])
  }
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, 'fr1-desk', 'FR-1 desk (test)', $3, false)`, [newId(), T, [...DESK].sort()])
  await addUser(h, tenant, { email: 'desk.fr1@example.com', role: 'fr1-desk' })
  const limited = await addUser(h, tenant, { email: 'limited.fr1@example.com' })
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: limited.id }, async (client) => {
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: 'fr1-desk' } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: limited.id, roleId: role.id, allCompanies: true, partyIds: [P3], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  for (const name of ['desk', 'limited'] as const) {
    browsers[name] = new Browser(h.app)
    expect((await browsers[name].signIn(NS, `${name}.fr1@example.com`, 'quiet-harbour-lantern-58')).status).toBe(200)
  }
  await openSafetyDoors()
  await portalWorld(h, tenant)
  freshGuard(h)
  portalP3 = await portalBuyerOfP3()
  publicCode = publicDocCodeOf((await one<{ id: string }>(`SELECT id FROM "WorkOrder" WHERE "tenantId" = $1 AND "batchNumber" = $2 AND "releasedAt" IS NOT NULL`, [T, BT1])).id)

  // Our own collection while the every-customer desk writes (as on the floor today): P1's open repair of SEED-SN-0001, and P3's
  // case, repair, complaint and safety report about SEED-SN-0003 (P1's garment): their stored links point at P1's garment.
  await stylesOf(null)
  const p1Repair = (await done(await post(browsers.desk, '/sales/repairs', { companyId: companyA, partyId: P1, kind: 'REPAIR', serial: SN1, problem: P1_REPAIR_WORDS }), 201)).repair
  made.caseId = (await done(await post(browsers.desk, '/sales/service/cases', { companyId: companyA, partyId: P3, kind: 'WARRANTY', channel: 'PHONE', serial: SN3, problem: 'MADE-UP-FR1: the collar zip came off.' }), 201)).case.id
  made.repairId = (await done(await post(browsers.desk, '/sales/repairs', { companyId: companyA, partyId: P3, kind: 'REPAIR', serial: SN3, problem: 'MADE-UP-FR1: the cuff.' }), 201)).repair.id
  made.complaintId = (await done(await post(browsers.desk, '/quality/complaints', { companyId: companyA, partyId: P3, channel: 'EMAIL', description: 'MADE-UP-FR1: the zip broke.', serial: SN3 }), 201)).complaint.id
  made.reportId = (
    await done(
      await post(browsers.desk, '/sales/safety-reports', {
        companyId: companyA,
        source: 'MAIL',
        partyId: P3,
        serial: SN3,
        whatHappened: 'MADE-UP-FR1: the sleeve seam opened in a slide.',
        wornAsIntended: true,
        accident: true,
        occurredOn: daysAgo(2),
        place: 'Made-up: a track day',
        injured: false,
        reporter: { name: 'Made-up Rider', email: 'rider.fr1@example.com' },
      }),
      201,
    )
  ).report.id
  // The stored links (the precondition of every read below).
  expect(await one(`SELECT "garmentSerial", "garmentBatch" FROM "ServiceCase" WHERE id = $1`, [made.caseId])).toEqual({ garmentSerial: SN3, garmentBatch: 'SEED-BT-0003' })
  expect(await one(`SELECT "batchNumber" FROM "Complaint" WHERE id = $1`, [made.complaintId])).toEqual({ batchNumber: 'SEED-BT-0003' })

  const orders = await admin<{ number: string }>(`SELECT number FROM "WorkOrder" WHERE "tenantId" = $1 AND "batchNumber" IN ($2, 'SEED-BT-0003')`, [T, BT1])
  const shipments = await admin<{ number: string }>(`SELECT number FROM "Shipment" WHERE "tenantId" = $1 AND "partyId" = $2`, [T, P1])
  const p1 = await one<{ legalName: string }>(`SELECT "legalName" FROM "Party" WHERE id = $1`, [P1])
  secrets = [P1, p1.legalName, 'SEED-BT-0003', 'SVC-SEED-0001', p1Repair.number, P1_REPAIR_WORDS, ...orders.map((row) => row.number), ...shipments.map((row) => row.number)]
  expect(orders.length).toBe(2)
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

type Mode = 'own' | 'brand'
interface Door {
  readonly name: string
  readonly send: () => Promise<Reply>
  /** The status in each mode: our own collection (hidden facts, the work goes on) and P1's label (the brand wall). */
  readonly status: Readonly<Record<Mode, readonly number[]>>
}

const serialBody = { companyId: companyA, partyId: P3 }
/** Every route that takes or shows a garment's serial or batch, as the desk limited to P3 (and P3's portal, and the public page). */
const DOORS: readonly Door[] = [
  // Service cases (#1, #2, #4, the case record and change: view.ts, open.ts, steps.ts, store.ts rowView).
  { name: 'case preview, a serial', send: () => post(browsers.limited, '/sales/service/cases/preview', { ...serialBody, kind: 'WARRANTY', serial: SN2 }), status: { own: [200], brand: [200] } },
  { name: 'case preview, a batch', send: () => post(browsers.limited, '/sales/service/cases/preview', { ...serialBody, kind: 'WARRANTY', batchNumber: BT1 }), status: { own: [200], brand: [200] } },
  { name: 'case open', send: () => post(browsers.limited, '/sales/service/cases', { ...serialBody, kind: 'WARRANTY', channel: 'PHONE', serial: SN2, problem: 'MADE-UP-FR1: the zip.' }), status: { own: [201], brand: [400] } },
  { name: 'case record', send: () => browsers.limited.get(`/sales/service/cases/${made.caseId}`), status: { own: [200], brand: [404] } },
  { name: 'case list', send: () => browsers.limited.get('/sales/service/cases?view=all'), status: { own: [200], brand: [200] } },
  { name: 'case change', send: async () => patch(browsers.limited, `/sales/service/cases/${made.caseId}`, { version: await versionOf('ServiceCase', made.caseId), size: '54' }), status: { own: [200], brand: [404] } },
  // Repairs (#8, the one-repair stop without a number, the history: create.ts, stages.ts, store.ts).
  { name: 'repair preview', send: () => post(browsers.limited, '/sales/repairs/preview', { ...serialBody, kind: 'REPAIR', serial: SN1, problem: 'MADE-UP-FR1: the sleeve.' }), status: { own: [200], brand: [200] } },
  { name: 'repair make', send: () => post(browsers.limited, '/sales/repairs', { ...serialBody, kind: 'REPAIR', serial: SN1, problem: 'MADE-UP-FR1: the sleeve.' }), status: { own: [409], brand: [400] } },
  { name: 'repair record', send: () => browsers.limited.get(`/sales/repairs/${made.repairId}`), status: { own: [200], brand: [404] } },
  { name: 'repair list', send: () => browsers.limited.get('/sales/repairs?view=all'), status: { own: [200], brand: [200] } },
  { name: 'repair change', send: async () => patch(browsers.limited, `/sales/repairs/${made.repairId}`, { version: await versionOf('RepairOrder', made.repairId), size: '54' }), status: { own: [200], brand: [404] } },
  // FR-1b (#9: repairs-depth/intake.ts): the repair's intake, walled as its record.
  { name: 'repair intake', send: () => browsers.limited.get(`/sales/repairs/${made.repairId}/intake`), status: { own: [200], brand: [404] } },
  // Complaints (#11, #12: log.ts, store.ts).
  { name: 'complaint preview, a serial alone', send: () => post(browsers.limited, '/quality/complaints/preview', { serial: SN2 }), status: { own: [200], brand: [200] } },
  { name: 'complaint preview', send: () => post(browsers.limited, '/quality/complaints/preview', { ...serialBody, channel: 'EMAIL', description: 'MADE-UP-FR1: the zip.', serial: SN2 }), status: { own: [200], brand: [200] } },
  { name: 'complaint log', send: () => post(browsers.limited, '/quality/complaints', { ...serialBody, channel: 'EMAIL', description: 'MADE-UP-FR1: the zip.', serial: SN2 }), status: { own: [201], brand: [201] } },
  { name: 'complaint record', send: () => browsers.limited.get(`/quality/complaints/${made.complaintId}`), status: { own: [200], brand: [200] } },
  { name: 'complaint list', send: () => browsers.limited.get('/quality/complaints?view=all'), status: { own: [200], brand: [200] } },
  { name: 'complaint counts (the safety banner)', send: () => browsers.limited.get('/quality/complaints/counts'), status: { own: [200], brand: [200] } },
  // Safety reports (#13, #14: intake.ts, office.ts, view.ts, accidents.ts; the portal and the public page).
  {
    name: 'safety report at the office',
    send: () => post(browsers.limited, '/sales/safety-reports', { ...serialBody, source: 'MAIL', serial: SN2, whatHappened: 'MADE-UP-FR1: the seam.', wornAsIntended: true, injured: false, reporter: { name: 'Made-up Rider', email: 'rider2.fr1@example.com' } }),
    status: { own: [201], brand: [201] },
  },
  { name: 'safety report record', send: () => browsers.limited.get(`/sales/safety-reports/${made.reportId}`), status: { own: [200], brand: [404] } },
  { name: 'safety report list', send: () => browsers.limited.get('/sales/safety-reports'), status: { own: [200], brand: [200] } },
  { name: 'safety report change', send: async () => patch(browsers.limited, `/sales/safety-reports/${made.reportId}`, { version: await versionOf('ProductSafetyReport', made.reportId), size: '54' }), status: { own: [200], brand: [404] } },
  { name: 'accident log', send: () => browsers.limited.get('/sales/safety-reports/accident-log'), status: { own: [200], brand: [200] } },
  { name: "a report's accident log", send: () => browsers.limited.get(`/sales/safety-reports/${made.reportId}/accident-log`), status: { own: [200], brand: [404] } },
  { name: "P3's portal: a safety report about P1's garment", send: () => post(portalP3, '/portal/safety-reports', { serial: SN2, whatHappened: 'MADE-UP-FR1: the zip opened.', injured: false }), status: { own: [201, 400], brand: [201, 400] } },
  // #2: the batch on the QR is SEED-BT-0001, the serial is of SEED-BT-0003: the problem names only the batch the page shows.
  { name: 'the public page: a serial of another batch', send: () => anonymous('/public/safety-reports', { code: publicCode, serial: SN2, whatHappened: 'MADE-UP-FR1: the collar.', injured: false, reporter: { email: 'reader.fr1@example.com' } }), status: { own: [400], brand: [400] } },
]

function scan(mode: Mode) {
  it.each(DOORS.map((door) => [door.name, door] as const))(`%s: nothing of P1's garment in the whole answer (${mode})`, async (_name, door) => {
    const answer = await door.send()
    expect(door.status[mode], JSON.stringify(answer.body)).toContain(answer.status)
    const text = JSON.stringify(answer.body)
    expect(secrets.filter((secret) => text.includes(secret))).toEqual([])
  })
}

describe('FR-1: our own collection — the facts are hidden with words that name nobody, and the work goes on', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  beforeAll(async () => {
    await stylesOf(null)
  })

  scan('own')

  it('the preview says why, in words that name nobody; it fills and links nothing of the garment', async () => {
    const preview = await done(await post(browsers.limited, '/sales/service/cases/preview', { ...serialBody, kind: 'WARRANTY', serial: SN2 }))
    expect(preview.garment).toMatchObject({ hidden: { serial: 'OTHER_CUSTOMER', batch: null }, serial: null, batch: null })
    expect(preview.draft).toMatchObject({ garmentSerial: null, garmentBatch: null, batchNumber: null, styleId: null, deliveredOn: null })
    expect(preview.warnings).toContainEqual({ path: 'body/serial', message: `Serial ${SN2} is ours but was made for another customer: its facts are not shown. Check the label.` })
    expect(preview.others).toEqual([])
    const batch = await done(await post(browsers.limited, '/sales/service/cases/preview', { ...serialBody, kind: 'WARRANTY', batchNumber: BT1 }))
    expect(batch.garment).toMatchObject({ hidden: { serial: null, batch: 'OTHER_CUSTOMER' }, batch: null })
    expect(batch.warnings).toContainEqual({ path: 'body/batchNumber', message: 'This batch is ours but was made for another customer: its facts are not shown. Check the label.' })
  })

  it('a write by the limited desk stores no link to the garment; its unrelated edits keep the links the every-customer desk made', async () => {
    const opened = await one<{ garmentSerial: string | null; garmentBatch: string | null; styleId: string | null }>(
      `SELECT "garmentSerial", "garmentBatch", "styleId" FROM "ServiceCase" WHERE "tenantId" = $1 AND "partyId" = $2 AND serial = $3 ORDER BY "createdAt" DESC LIMIT 1`,
      [T, P3, SN2],
    )
    expect(opened).toEqual({ garmentSerial: null, garmentBatch: null, styleId: null })
    const complaint = await one(`SELECT "styleId", "batchNumber", "shipmentId", "salesOrderId" FROM "Complaint" WHERE "tenantId" = $1 AND "partyId" = $2 AND serial = $3 ORDER BY "receivedAt" DESC LIMIT 1`, [T, P3, SN2])
    expect(complaint).toEqual({ styleId: null, batchNumber: null, shipmentId: null, salesOrderId: null })
    const report = await one(`SELECT "garmentSerial", "garmentBatch", "styleId" FROM "ProductSafetyReport" WHERE "tenantId" = $1 AND "partyId" = $2 AND serial = $3 AND source = 'MAIL' ORDER BY "createdAt" DESC LIMIT 1`, [T, P3, SN2])
    expect(report).toEqual({ garmentSerial: null, garmentBatch: null, styleId: null })
    // The size the limited desk changed (the scan above) kept the every-customer desk's links.
    expect(await one(`SELECT "garmentSerial", "garmentBatch", size FROM "ServiceCase" WHERE id = $1`, [made.caseId])).toEqual({ garmentSerial: SN3, garmentBatch: 'SEED-BT-0003', size: '54' })
    expect(await one(`SELECT "garmentSerial" FROM "RepairOrder" WHERE id = $1`, [made.repairId])).toEqual({ garmentSerial: SN3 })
    expect(await one(`SELECT "garmentSerial", "garmentBatch" FROM "ProductSafetyReport" WHERE id = $1`, [made.reportId])).toEqual({ garmentSerial: SN3, garmentBatch: 'SEED-BT-0003' })
  })

  it('the records read their stored links walled, and say why', async () => {
    const record = await done(await browsers.limited.get(`/sales/service/cases/${made.caseId}`))
    expect(record.case).toMatchObject({ serial: SN3, garmentSerial: null, garmentBatch: null, batchNumber: null, garment: { hidden: { serial: 'OTHER_CUSTOMER' }, serial: null, batch: null } })
    const repair = await done(await browsers.limited.get(`/sales/repairs/${made.repairId}`))
    expect(repair.repair.garment).toMatchObject({ serial: SN3, found: null, hidden: 'OTHER_CUSTOMER' })
    expect(repair.repair.history).toEqual([])
    const complaint = await done(await browsers.limited.get(`/quality/complaints/${made.complaintId}`))
    expect(complaint.complaint).toMatchObject({ serial: SN3, batchNumber: null, garment: null, garmentHidden: 'OTHER_CUSTOMER' })
    const report = await done(await browsers.limited.get(`/sales/safety-reports/${made.reportId}`))
    expect(report.report).toMatchObject({ serial: SN3, garmentSerial: null, garmentBatch: null, batchNumber: null })
  })

  it('FR-1b: the repair intake shows nothing of the garment and counts only the repairs the reader sees', async () => {
    const intake = (await done(await browsers.limited.get(`/sales/repairs/${made.repairId}/intake`))).intake
    expect(intake.garment).toMatchObject({ serial: SN3, garmentSerial: null, ours: null, hidden: 'OTHER_CUSTOMER', otherRepairs: 0 })
    // P1's repair names the same garment for a moment: the every-customer desk counts it, the desk limited to P3 does not.
    const p1Repair = await one<{ id: string; garmentSerial: string | null }>(`SELECT id, "garmentSerial" FROM "RepairOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND serial = $3`, [T, P1, SN1])
    await admin(`UPDATE "RepairOrder" SET "garmentSerial" = $2 WHERE id = $1`, [p1Repair.id, SN3])
    try {
      expect((await done(await browsers.limited.get(`/sales/repairs/${made.repairId}/intake`))).intake.garment).toMatchObject({ ours: null, otherRepairs: 0 })
      const desk = (await done(await browsers.desk.get(`/sales/repairs/${made.repairId}/intake`))).intake.garment
      expect(desk).toMatchObject({ garmentSerial: SN3, hidden: null, otherRepairs: 1, ours: { batchNumber: 'SEED-BT-0003' } })
    } finally {
      await admin(`UPDATE "RepairOrder" SET "garmentSerial" = $2 WHERE id = $1`, [p1Repair.id, p1Repair.garmentSerial])
    }
  })

  it('the one-repair-per-garment stop holds without the other repair’s number', async () => {
    const refused = await post(browsers.limited, '/sales/repairs', { ...serialBody, kind: 'REPAIR', serial: SN1, problem: 'MADE-UP-FR1: the sleeve.' })
    expect(refused.status).toBe(409)
    expect(JSON.stringify(refused.body)).toContain('This garment is with us for a repair already.')
  })

  it('the desk that reaches every customer still reads everything, as today', async () => {
    const preview = await done(await post(browsers.desk, '/sales/service/cases/preview', { ...serialBody, kind: 'WARRANTY', serial: SN2 }))
    expect(preview.garment.hidden).toEqual({ serial: null, batch: null })
    expect(preview.garment.serial).toMatchObject({ serial: SN2, batchNumber: 'SEED-BT-0003', madeForPartyId: P1 })
    expect(preview.others.map((other: Json) => other.number)).toContain('SVC-SEED-0001')
    const record = await done(await browsers.desk.get(`/sales/service/cases/${made.caseId}`))
    expect(record.case).toMatchObject({ garmentSerial: SN3, garmentBatch: 'SEED-BT-0003' })
  })
})

describe("FR-1: P1's private label — the brand wall stops, exactly as strict as before", { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  beforeAll(async () => {
    await stylesOf(P1)
  })

  scan('brand')

  it('the case preview stops at the style and shows nothing of the garment', async () => {
    const preview = await done(await post(browsers.limited, '/sales/service/cases/preview', { ...serialBody, kind: 'WARRANTY', serial: SN2 }))
    expect(preview.ok).toBe(false)
    expect(preview.problems.map((issue: Json) => issue.path)).toContain('body/styleId')
    expect(preview.draft).toMatchObject({ styleId: null, garmentSerial: null, garmentBatch: null })
  })
})
