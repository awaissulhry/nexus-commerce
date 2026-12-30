import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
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
import { callerFor } from '../../../core/command'
import { systemContext } from '../../../platform/outbox/system'
import { GARMENT_LINK_REREAD, indexNewTenants, rebuildIndex, rereadCompleteKey } from '../../../platform/search/indexing'
import type { Log } from '../../../core/queue'
import { loadIndexers } from '../../../platform/search/registry'

/**
 * FR-1 (fix round 2026-12-21; the Owner's rule: the facts of a garment go only to a person who reaches the customer it was made
 * for and shipped to). ONE table: every route that takes a garment's serial or batch (cases, repairs, complaints, safety reports
 * at the office, the portal and the public page), answered to a desk limited to customer P3 about garments of ours made for P1,
 * the WHOLE JSON answer (facts, problems and warnings) scanned for P1's numbers, ids and days (a door may allow only what it
 * typed itself). Run twice: the garments' styles as OUR OWN collection (no brand: the facts are hidden with a warning, and the
 * work goes on) and as P1's private label (the brand wall stops, whatever style is typed or stored: review B1). A desk limited to
 * P1 keeps every fill. FR-1e: the record history and the timeline (the audit values), a case of no customer whose delivery day
 * came from P1's batch, the search index and the lists' words (review S2, S3), the office edit of a public report whose QR batch
 * and serial do not agree (R1), a batch alone keeping the serial's link (N4) unless a batch of P3's own is linked (B-E1), a size edit keeping a stored pair
 * that does not agree (S-E1), the cover decision (S-E2), the reread cut short (S-E3), P3's portal repair request (N7). FR-1h (the
 * last describe): a garment of a work order of no customer that left for P1, as the desk limited to P1 reads it — no work order nor
 * batch on any screen (S-R1), the batch on its label passes the label check (S-R2), a day not its own shipment's is not shown (N-R2), and P1's return about it
 * (what shipped, the line, the record, its depth, the returnable lines, the line's history, the lot check) names none of them. FR-1i
 * (review of #3369, the same describe): the return's DDT prints no lot P1 does not reach (F-H1), the returnable lines name the batch
 * again to who reaches every customer ((b)), a return opened from P1's case takes the case's batch only for who reaches it, and the
 * register shows no batch of it to a person who does not reach every customer at the entry's company (F-H2). FR-1k (review of
 * #3375, the same describe): the authority requests and the compliance report follow the same per-company rule (F-I1, N-I1), and a
 * person who reaches every customer at one company only does not read another company's batch typed on an entry (N-I2). FR-1l (review
 * of #3377): a file on an authority request and its history follow the same rule, not its style's brand nor the file's company (N-K4),
 * and logging a request at such a company is refused in words that fit a write (N-K3). FR-1m (review of #3379): a recall's files
 * and an authority's evidence pack follow the same rule (F-L1, N-L2); the audit log's own doors are in platform/audit/list.pg. The factory-db seeds up to the service wave: SEED-SN-0001..0003 of batch SEED-BT-0003 (SEED-WO-0003, made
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

const browsers = {} as Record<'desk' | 'limited' | 'p1', Browser>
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
const versionOf = async (table: 'ServiceCase' | 'RepairOrder' | 'ProductSafetyReport' | 'Complaint', id: string) => (await one<{ version: number }>(`SELECT version FROM "${table}" WHERE id = $1`, [id])).version

// One role for every desk: the every-customer desk holds it for all customers, the limited desks for P3 (or P1) only. audit.read:
// the record history doors (review S3, FR-1e).
const DESK: Permission[] = [
  'home.view',
  'partners.view',
  'orders.view',
  'threads.read',
  'sales.service.view',
  'sales.service.manage',
  'sales.service.decide', // FR-1e (review S-E2): the cover decision
  'sales.repairs.view',
  'sales.repairs.manage',
  'sales.returns.view',
  'sales.returns.manage',
  'quality.complaints.view',
  'quality.complaints.log',
  'sales.safety.view',
  'sales.safety.manage',
  'sales.safety.log',
  'audit.read',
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

/**
 * What a desk limited to P3 must never read of P1's garments: their batches and work orders, the shipments and sales orders they
 * left on (ids and numbers), P1's case and repair, P1 itself (id, name, code). In brand mode also the private-label styles (id,
 * code). The days (made on, shipped, delivered) only on the doors about one record: a list shows other rows' days.
 */
let secrets: string[] = []
let brandSecrets: string[] = []
let days: string[] = []
/** The records the every-customer desk made for P3 about P1's garment SEED-SN-0003 (their stored links point at it). */
const made = { caseId: '', repairId: '', complaintId: '', reportId: '', portalComplaintId: '', noPartyCaseId: '' }
let publicCode = ''
/** SEED-BT-0003's work order (P1's), for the case-link door; SEED-JKT-02's id, the own style the B1 door types. */
let p1WorkOrderId = ''
let jacket02 = ''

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
  // Review S5: a desk limited to P1, the garments' own customer: it keeps every fill and link.
  const p1Desk = await addUser(h, tenant, { email: 'p1.fr1@example.com' })
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: p1Desk.id }, async (client) => {
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: 'fr1-desk' } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: p1Desk.id, roleId: role.id, allCompanies: true, partyIds: [P1], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  for (const name of ['desk', 'limited', 'p1'] as const) {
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
  // FR-1e (review S3): a case of no customer about P1's delivered batch SEED-BT-0001: its delivery day is P1's shipment's.
  made.noPartyCaseId = (await done(await post(browsers.desk, '/sales/service/cases', { companyId: companyA, kind: 'WARRANTY', channel: 'PHONE', batchNumber: BT1, problem: 'MADE-UP-FR1E: the lining tore.' }), 201)).case.id
  // The stored links (the precondition of every read below).
  expect(await one(`SELECT "garmentSerial", "garmentBatch" FROM "ServiceCase" WHERE id = $1`, [made.caseId])).toEqual({ garmentSerial: SN3, garmentBatch: 'SEED-BT-0003' })
  expect(await one(`SELECT "batchNumber" FROM "Complaint" WHERE id = $1`, [made.complaintId])).toEqual({ batchNumber: 'SEED-BT-0003' })

  const orders = await admin<{ id: string; number: string; batchNumber: string }>(`SELECT id, number, "batchNumber" FROM "WorkOrder" WHERE "tenantId" = $1 AND "batchNumber" IN ($2, 'SEED-BT-0003')`, [T, BT1])
  const rome = (column: string) => `to_char((${column} AT TIME ZONE 'Europe/Rome')::date, 'YYYY-MM-DD')`
  const shipments = await admin<{ id: string; number: string; shipped: string | null; delivered: string | null }>(
    `SELECT id, number, ${rome('"shippedAt"')} AS shipped, ${rome('"deliveredAt"')} AS delivered FROM "Shipment" WHERE "tenantId" = $1 AND "partyId" = $2`,
    [T, P1],
  )
  const salesOrders = await admin<{ id: string; number: string }>(`SELECT id, number FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2`, [T, P1])
  const madeOn = await admin<{ day: string }>(`SELECT DISTINCT ${rome('"createdAt"')} AS day FROM "GarmentSerial" WHERE "tenantId" = $1 AND serial IN ($2, $3, $4)`, [T, SN1, SN2, SN3])
  const p1 = await one<{ legalName: string; code: string }>(`SELECT "legalName", code FROM "Party" WHERE id = $1`, [P1])
  const styles = await admin<{ id: string; code: string }>(`SELECT id, code FROM "Style" WHERE "tenantId" = $1 AND code IN ('SEED-JKT-02', 'SEED-JKT-03')`, [T])
  secrets = [
    P1,
    p1.legalName,
    // A short code would match other words: only one that names nothing else.
    ...(p1.code.length >= 5 ? [p1.code] : []),
    BT1,
    'SEED-BT-0003',
    'SVC-SEED-0001',
    p1Repair.number,
    P1_REPAIR_WORDS,
    ...orders.flatMap((row) => [row.id, row.number]),
    ...shipments.flatMap((row) => [row.id, row.number]),
    ...salesOrders.flatMap((row) => [row.id, row.number]),
  ]
  brandSecrets = styles.flatMap((row) => [row.id, row.code])
  // The test's own days (today, the accident two days ago) are in every answer: a seeded day equal to one of them is not a secret.
  const ours = [0, 1, 2, 3].map(daysAgo)
  days = [...new Set([...madeOn.map((row) => row.day), ...shipments.flatMap((row) => [row.shipped, row.delivered])])].filter((day): day is string => day !== null && !ours.includes(day))
  p1WorkOrderId = orders.find((row) => row.batchNumber === 'SEED-BT-0003')!.id
  jacket02 = styles.find((row) => row.code === 'SEED-JKT-02')!.id
  expect(orders.length).toBe(2)
  expect(styles.length).toBe(2)
  expect(salesOrders.length).toBeGreaterThan(0)
  expect(days.length).toBeGreaterThan(0)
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
  /** What the door types itself (it may come back, as typed). */
  readonly allow?: readonly string[]
  /** A list: other rows' days are in it, so the days are not scanned. */
  readonly list?: boolean
}

const serialBody = { companyId: companyA, partyId: P3 }

/**
 * FR-1e (review B-E1, S-E1): a released work order of P3's own (a batch the desk limited to P3 sees), copied from P1's SEED-WO-0001
 * (the public page's batch) past the triggers: a test fixture (no cells, no steps; the reads under test read its customer, company,
 * style and batch, and the public page its released facts). Made once.
 */
const P3_BATCH = 'FR1E-BT-P3'
let p3WorkOrderId = ''
async function p3WorkOrder(): Promise<string> {
  if (p3WorkOrderId) return p3WorkOrderId
  const id = newId()
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query('SET LOCAL session_replication_role = replica')
    const copied = await h.db.admin.query(
      `INSERT INTO "WorkOrder" SELECT (jsonb_populate_record(NULL::"WorkOrder", to_jsonb(w) || jsonb_build_object('id', $3::text, 'number', 'FR1E-WO-P3', 'batchNumber', $4::text, 'partyId', $5::text))).* FROM "WorkOrder" w WHERE w."tenantId" = $1 AND w."batchNumber" = $2`,
      [T, BT1, id, P3_BATCH, P3],
    )
    // FR-1h (re-review NIT): exactly one copy (a seed without SEED-BT-0001 would copy nothing, and later tests would fail in other words).
    expect(copied.rowCount, 'one copy of SEED-WO-0001').toBe(1)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
  p3WorkOrderId = id
  return id
}

/**
 * FR-1h (re-review of #3364: S-R1, S-R2, N-R2): a garment of a work order of NO customer (a sample, or a work order mixed before the
 * one-customer rule) that LEFT for P1, the customer of the desk limited to P1 (N-E2: it is P1's, without its batch and work order).
 * A copy of SEED-WO-0001 with no customer and its own number and batch; a copy of the cell of one of its lines on P1's shipment of
 * SEED-BT-0001 that left, kept P1's and of that order line and size (FR-1i, review N-H1: the shipment-line guard ties a line to a
 * cell of its own customer, order line and size: a legacy mixed work order's cell); a copy of that line (the shipment, its order
 * line and size) moved onto the new cell; one serial of the new cell on that line. Copied past the triggers as p3WorkOrder: the reads under test take the work order's company,
 * customer, style, number and batch, the cell's customer, the serial's line, and the shipment's customer, status and days. Each copy
 * is exactly one row. Made once, for the last describe of the file (nothing before it reads the copies).
 */
const NO_CUSTOMER = { workOrder: 'FR1H-WO-NOCUST', batch: 'FR1H-BT-NOCUST', serial: 'FR1H-SN-NOCUST' }
let noCustomer: { readonly workOrderId: string; readonly days: readonly string[] } | null = null
async function noCustomerGarment(): Promise<{ readonly workOrderId: string; readonly days: readonly string[] }> {
  if (noCustomer) return noCustomer
  const rome = (column: string) => `to_char((${column} AT TIME ZONE 'Europe/Rome')::date, 'YYYY-MM-DD')`
  const line = await one<{ id: string; cellId: string; partyId: string; orderLineId: string; shipped: string | null; delivered: string | null }>(
    `SELECT l.id, l."workOrderSizeId" AS "cellId", l."partyId", l."salesOrderLineId" AS "orderLineId", ${rome('s."shippedAt"')} AS shipped, ${rome('s."deliveredAt"')} AS delivered
       FROM "ShipmentLine" l JOIN "Shipment" s ON s.id = l."shipmentId" JOIN "WorkOrder" w ON w.id = l."workOrderId"
      WHERE l."tenantId" = $1 AND w."batchNumber" = $2 AND s."partyId" = $3 AND s.status IN ('SHIPPED', 'DELIVERED') ORDER BY l.id LIMIT 1`,
    [T, BT1, P1],
  )
  expect(line, "a line of P1's shipment of SEED-BT-0001 that left").toBeDefined()
  const ids = { workOrderId: newId(), cellId: newId(), lineId: newId(), serialId: newId() }
  const copyOne = async (what: string, sql: string, values: unknown[]) => expect((await h.db.admin.query(sql, values)).rowCount, what).toBe(1)
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query('SET LOCAL session_replication_role = replica')
    await copyOne(
      'the work order of no customer',
      `INSERT INTO "WorkOrder" SELECT (jsonb_populate_record(NULL::"WorkOrder", to_jsonb(w) || jsonb_build_object('id', $3::text, 'number', $4::text, 'batchNumber', $5::text, 'partyId', NULL))).* FROM "WorkOrder" w WHERE w."tenantId" = $1 AND w."batchNumber" = $2`,
      [T, BT1, ids.workOrderId, NO_CUSTOMER.workOrder, NO_CUSTOMER.batch],
    )
    await copyOne(
      'its cell',
      `INSERT INTO "WorkOrderSize" SELECT (jsonb_populate_record(NULL::"WorkOrderSize", to_jsonb(c) || jsonb_build_object('id', $2::text, 'workOrderId', $3::text, 'salesOrderLineId', $4::text, 'partyId', $5::text, 'quantity', 1))).* FROM "WorkOrderSize" c WHERE c.id = $1`,
      [line.cellId, ids.cellId, ids.workOrderId, line.orderLineId, line.partyId],
    )
    await copyOne(
      "its line on P1's shipment",
      `INSERT INTO "ShipmentLine" SELECT (jsonb_populate_record(NULL::"ShipmentLine", to_jsonb(l) || jsonb_build_object('id', $2::text, 'workOrderId', $3::text, 'workOrderSizeId', $4::text, 'parcelId', NULL, 'quantity', 1))).* FROM "ShipmentLine" l WHERE l.id = $1`,
      [line.id, ids.lineId, ids.workOrderId, ids.cellId],
    )
    await copyOne(
      'its serial',
      `INSERT INTO "GarmentSerial" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", serial, status, "shipmentLineId") SELECT $1::uuid, c."tenantId", c."siteId", c."workOrderId", c.id, $2::text, 'SHIPPED'::"GarmentSerialStatus", $3::uuid FROM "WorkOrderSize" c WHERE c.id = $4::uuid`,
      [ids.serialId, NO_CUSTOMER.serial, ids.lineId, ids.cellId],
    )
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
  noCustomer = { workOrderId: ids.workOrderId, days: [line.shipped, line.delivered].filter((day): day is string => day !== null) }
  return noCustomer
}

/** FR-1i: a write past the triggers (session_replication_role = replica), as the fixtures above. */
async function pastTheTriggers(work: () => Promise<unknown>): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query('SET LOCAL session_replication_role = replica')
    await work()
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}

/**
 * FR-1i: a person holding `roleKey` (made once with `permissions`), one assignment per entry of `reach` (its companies, none: every
 * one; its customers, none: every one), signed in.
 */
async function personWith(email: string, roleKey: string, permissions: readonly Permission[], reach: readonly { readonly companyIds: readonly string[]; readonly partyIds: readonly string[] }[]): Promise<Browser> {
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, $3, $4, $5, false) ON CONFLICT DO NOTHING`, [newId(), T, roleKey, `${roleKey} (test)`, [...permissions].sort()])
  const user = await addUser(h, tenant, { email })
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: user.id }, async (client) => {
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
    for (const { companyIds, partyIds } of reach) {
      await client.roleAssignment.create({
        data: { id: newId(), userId: user.id, roleId: role.id, allCompanies: companyIds.length === 0, companyIds: [...companyIds], partyIds: [...partyIds], validFrom: new Date(h.clock.now().getTime() - 60_000) },
        select: { id: true },
      })
    }
  })
  freshGuard(h)
  const browser = new Browser(h.app)
  expect((await browser.signIn(NS, email, 'quiet-harbour-lantern-58')).status).toBe(200)
  return browser
}

/**
 * FR-1k (review N-I2): a work order of company B (a copy of SEED-WO-0001 at company B's site, P1's, with its own number and batch),
 * past the triggers as the fixtures above: the reads under test take its company, customer, style and batch. Made once.
 */
const B_BATCH = 'FR1K-BT-B'
let companyBWorkOrder = false
async function companyBBatch(): Promise<void> {
  if (companyBWorkOrder) return
  await pastTheTriggers(async () => {
    const copied = await h.db.admin.query(
      `INSERT INTO "WorkOrder" SELECT (jsonb_populate_record(NULL::"WorkOrder", to_jsonb(w) || jsonb_build_object('id', $3::text, 'number', 'FR1K-WO-B', 'batchNumber', $4::text, 'companyId', $5::text, 'siteId', $6::text, 'lineId', NULL, 'splitFromId', NULL))).* FROM "WorkOrder" w WHERE w."tenantId" = $1 AND w."batchNumber" = $2`,
      [T, BT1, newId(), B_BATCH, seedUuid(NS, 'company:B'), seedUuid(NS, 'site:B1')],
    )
    expect(copied.rowCount, 'one copy of SEED-WO-0001 at company B').toBe(1)
  })
  companyBWorkOrder = true
}

const QUIET: Log = { info: () => {}, warn: () => {}, error: () => {} }

/**
 * FR-1e (review N7): P3's portal asks a repair of SEED-SN-0002 (P1's), then the every-customer desk cancels the request (one open
 * repair per garment) through the office's cancel, which writes what the database's repair guards want of a cancel (its time,
 * reason and stage event).
 */
async function portalRepairOfSn2(problem: string): Promise<Reply> {
  const answer = await post(portalP3, '/portal/repairs', { kind: 'REPAIR', serial: SN2, problem })
  const open = await admin<{ id: string; version: number }>(`SELECT id, version FROM "RepairOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND serial = $3 AND channel = 'PORTAL' AND stage <> 'CANCELLED'`, [T, P3, SN2])
  for (const repair of open) await done(await post(browsers.desk, `/sales/repairs/${repair.id}/cancel`, { version: repair.version, reason: 'MADE-UP-FR1E: cancelled by the test (one open repair per garment).' }))
  return answer
}
/** Every route that takes or shows a garment's serial or batch, as the desk limited to P3 (and P3's portal, and the public page). */
const DOORS: readonly Door[] = [
  // Service cases (#1, #2, #4, the case record and change: view.ts, open.ts, steps.ts, store.ts rowView).
  { name: 'case preview, a serial', send: () => post(browsers.limited, '/sales/service/cases/preview', { ...serialBody, kind: 'WARRANTY', serial: SN2 }), status: { own: [200], brand: [200] } },
  { name: 'case preview, a batch', send: () => post(browsers.limited, '/sales/service/cases/preview', { ...serialBody, kind: 'WARRANTY', batchNumber: BT1 }), status: { own: [200], brand: [200] }, allow: [BT1] },
  { name: 'case open', send: () => post(browsers.limited, '/sales/service/cases', { ...serialBody, kind: 'WARRANTY', channel: 'PHONE', serial: SN2, problem: 'MADE-UP-FR1: the zip.' }), status: { own: [201], brand: [400] } },
  { name: 'case record', send: () => browsers.limited.get(`/sales/service/cases/${made.caseId}`), status: { own: [200], brand: [404] } },
  { name: 'case list', send: () => browsers.limited.get('/sales/service/cases?view=all'), status: { own: [200], brand: [200] }, list: true },
  { name: 'case change', send: async () => patch(browsers.limited, `/sales/service/cases/${made.caseId}`, { version: await versionOf('ServiceCase', made.caseId), size: '54' }), status: { own: [200], brand: [404] } },
  // Review S5: the case's return from its garment (actions.ts) and a link to P1's work order (links.ts, #5).
  { name: 'case return of its garment', send: async () => post(browsers.limited, `/sales/service/cases/${made.caseId}/return`, { version: await versionOf('ServiceCase', made.caseId), purpose: 'RETURN' }), status: { own: [400], brand: [404] } },
  {
    name: "case link to P1's work order",
    send: async () => post(browsers.limited, `/sales/service/cases/${made.caseId}/links`, { version: await versionOf('ServiceCase', made.caseId), recordType: 'WorkOrder', recordId: p1WorkOrderId }),
    status: { own: [400], brand: [404] },
  },
  // Repairs (#8, the one-repair stop without a number, the history: create.ts, stages.ts, store.ts).
  { name: 'repair preview', send: () => post(browsers.limited, '/sales/repairs/preview', { ...serialBody, kind: 'REPAIR', serial: SN1, problem: 'MADE-UP-FR1: the sleeve.' }), status: { own: [200], brand: [200] } },
  { name: 'repair make', send: () => post(browsers.limited, '/sales/repairs', { ...serialBody, kind: 'REPAIR', serial: SN1, problem: 'MADE-UP-FR1: the sleeve.' }), status: { own: [409], brand: [400] } },
  { name: 'repair record', send: () => browsers.limited.get(`/sales/repairs/${made.repairId}`), status: { own: [200], brand: [404] } },
  { name: 'repair list', send: () => browsers.limited.get('/sales/repairs?view=all'), status: { own: [200], brand: [200] }, list: true },
  { name: 'repair change', send: async () => patch(browsers.limited, `/sales/repairs/${made.repairId}`, { version: await versionOf('RepairOrder', made.repairId), size: '54' }), status: { own: [200], brand: [404] } },
  // FR-1b (#9: repairs-depth/intake.ts): the repair's intake, walled as its record.
  { name: 'repair intake', send: () => browsers.limited.get(`/sales/repairs/${made.repairId}/intake`), status: { own: [200], brand: [404] } },
  // Complaints (#11, #12: log.ts, store.ts).
  { name: 'complaint preview, a serial alone', send: () => post(browsers.limited, '/quality/complaints/preview', { serial: SN2 }), status: { own: [200], brand: [200] } },
  { name: 'complaint preview', send: () => post(browsers.limited, '/quality/complaints/preview', { ...serialBody, channel: 'EMAIL', description: 'MADE-UP-FR1: the zip.', serial: SN2 }), status: { own: [200], brand: [200] } },
  { name: 'complaint log', send: () => post(browsers.limited, '/quality/complaints', { ...serialBody, channel: 'EMAIL', description: 'MADE-UP-FR1: the zip.', serial: SN2 }), status: { own: [201], brand: [201] } },
  { name: 'complaint record', send: () => browsers.limited.get(`/quality/complaints/${made.complaintId}`), status: { own: [200], brand: [200] } },
  { name: 'complaint change', send: async () => patch(browsers.limited, `/quality/complaints/${made.complaintId}`, { version: await versionOf('Complaint', made.complaintId), size: '54' }), status: { own: [200], brand: [200] } },
  { name: 'complaint list', send: () => browsers.limited.get('/quality/complaints?view=all'), status: { own: [200], brand: [200] }, list: true },
  { name: 'complaint counts (the safety banner)', send: () => browsers.limited.get('/quality/complaints/counts'), status: { own: [200], brand: [200] }, list: true },
  // Review S5: P3's portal complains about P1's garment, reads it back and its list.
  {
    name: "P3's portal: a complaint about P1's garment",
    send: async () => {
      const sent = await post(portalP3, '/portal/complaints', { description: 'MADE-UP-FR1: the zip opened on the first ride.', serial: SN2 })
      if (sent.status === 201) made.portalComplaintId = (sent.body as Json).complaint.id
      return sent
    },
    status: { own: [201], brand: [201] },
  },
  { name: "P3's portal: that complaint's record", send: () => portalP3.get(`/portal/complaints/${made.portalComplaintId}`), status: { own: [200], brand: [200] } },
  { name: "P3's portal: the complaints list", send: () => portalP3.get('/portal/complaints'), status: { own: [200, 403], brand: [200, 403] }, list: true },
  // Safety reports (#13, #14: intake.ts, office.ts, view.ts, accidents.ts; the portal and the public page).
  {
    name: 'safety report at the office',
    send: () => post(browsers.limited, '/sales/safety-reports', { ...serialBody, source: 'MAIL', serial: SN2, whatHappened: 'MADE-UP-FR1: the seam.', wornAsIntended: true, injured: false, reporter: { name: 'Made-up Rider', email: 'rider2.fr1@example.com' } }),
    // Review S4: the brand stop of its SAFETY case (open.ts planOpen) refuses it, as before FR-1.
    status: { own: [201], brand: [400] },
  },
  { name: 'safety report record', send: () => browsers.limited.get(`/sales/safety-reports/${made.reportId}`), status: { own: [200], brand: [404] } },
  { name: 'safety report list', send: () => browsers.limited.get('/sales/safety-reports'), status: { own: [200], brand: [200] }, list: true },
  { name: 'safety report change', send: async () => patch(browsers.limited, `/sales/safety-reports/${made.reportId}`, { version: await versionOf('ProductSafetyReport', made.reportId), size: '54' }), status: { own: [200], brand: [404] } },
  { name: 'accident log', send: () => browsers.limited.get('/sales/safety-reports/accident-log'), status: { own: [200], brand: [200] }, list: true },
  { name: "a report's accident log", send: () => browsers.limited.get(`/sales/safety-reports/${made.reportId}/accident-log`), status: { own: [200], brand: [404] } },
  // Review S5: a new revision of the accident log (its batch is filled from the report's link). A revision says why (accidents.ts).
  {
    name: "the report's accident revised",
    send: async () =>
      post(browsers.limited, `/sales/safety-reports/${made.reportId}/accident-log`, {
        version: await versionOf('ProductSafetyReport', made.reportId),
        place: 'Made-up: the paddock exit',
        note: 'MADE-UP-FR1: the rider named the place again.',
      }),
    status: { own: [201], brand: [404] },
  },
  { name: "P3's portal: a safety report about P1's garment", send: () => post(portalP3, '/portal/safety-reports', { serial: SN2, whatHappened: 'MADE-UP-FR1: the zip opened.', injured: false }), status: { own: [201, 400], brand: [201, 400] } },
  // #2, review S1: the batch on the QR is SEED-BT-0001, the serial is of SEED-BT-0003: the page answers as for a serial that agrees.
  { name: 'the public page: a serial of another batch', send: () => anonymous('/public/safety-reports', { code: publicCode, serial: SN2, whatHappened: 'MADE-UP-FR1: the collar.', injured: false, reporter: { email: 'reader.fr1@example.com' } }), status: { own: [201], brand: [201] } },
  // FR-1e (review S3): the audit values the every-customer desk stored — the record's history, the log, the audit search, the timeline.
  { name: "the case's audit history", send: () => browsers.limited.get(`/audit/ServiceCase/${made.caseId}`), status: { own: [200], brand: [200] } },
  { name: "the report's audit history", send: () => browsers.limited.get(`/audit/ProductSafetyReport/${made.reportId}`), status: { own: [200], brand: [200] } },
  { name: "the complaint's audit history", send: () => browsers.limited.get(`/audit/Complaint/${made.complaintId}`), status: { own: [200], brand: [200] } },
  { name: "the repair's audit history", send: () => browsers.limited.get(`/audit/RepairOrder/${made.repairId}`), status: { own: [200], brand: [200] } },
  { name: 'the audit log naming the case', send: () => browsers.limited.get(`/audit?recordType=ServiceCase&recordId=${made.caseId}&limit=50`), status: { own: [200], brand: [200] } },
  { name: 'the audit search', send: () => browsers.limited.get('/audit/search?limit=100'), status: { own: [200], brand: [200] }, list: true },
  { name: "the case's timeline", send: () => browsers.limited.get(`/threads/ServiceCase/${made.caseId}/timeline`), status: { own: [200], brand: [200, 404] } },
  { name: "the report's timeline", send: () => browsers.limited.get(`/threads/ProductSafetyReport/${made.reportId}/timeline`), status: { own: [200], brand: [200, 404] } },
  // FR-1e (review S3): a case of no customer whose delivery day and batch are P1's (record, history, timeline).
  // Brand mode: 404 when the batch's style (P1's label then) was filled into the case, else read walled.
  { name: 'a case of no customer about P1’s delivered batch', send: () => browsers.limited.get(`/sales/service/cases/${made.noPartyCaseId}`), status: { own: [200], brand: [200, 404] } },
  { name: "that case's audit history", send: () => browsers.limited.get(`/audit/ServiceCase/${made.noPartyCaseId}`), status: { own: [200], brand: [200] } },
  { name: "that case's timeline", send: () => browsers.limited.get(`/threads/ServiceCase/${made.noPartyCaseId}/timeline`), status: { own: [200], brand: [200, 404] } },
  { name: 'the case list under the Cover filter', send: () => browsers.limited.get('/sales/service/cases?view=all&cover=LEGAL_GUARANTEE'), status: { own: [200], brand: [200] }, list: true },
  // FR-1e (review S2): the lists' words — the batch of P1's garment finds nothing of P3's.
  { name: 'the case list, searched by the batch', send: () => browsers.limited.get('/sales/service/cases?view=all&q=SEED-BT-0003'), status: { own: [200], brand: [200] }, list: true },
  { name: 'the complaint list, searched by the batch', send: () => browsers.limited.get('/quality/complaints?view=all&q=SEED-BT-0003'), status: { own: [200], brand: [200] }, list: true },
  { name: 'the safety list, filtered by the batch', send: () => browsers.limited.get('/sales/safety-reports?view=all&batch=SEED-BT-0003'), status: { own: [200], brand: [200] }, list: true },
  // FR-1e (review N7): P3's portal asks a repair of P1's garment: nothing of it is linked or filled (cancelled after: one per garment).
  { name: "P3's portal: a repair request about P1's garment", send: () => portalRepairOfSn2('MADE-UP-FR1E: the knee seam.'), status: { own: [201], brand: [201] } },
]

/** P1's facts in a whole answer (the door's own typed values aside). */
function leaksOf(door: Pick<Door, 'allow' | 'list'>, mode: Mode, answer: Reply): string[] {
  const text = JSON.stringify(answer.body)
  const allowed = new Set(door.allow ?? [])
  return [...secrets, ...(mode === 'brand' ? brandSecrets : []), ...(door.list ? [] : days)].filter((secret) => !allowed.has(secret) && text.includes(secret))
}

function scan(mode: Mode) {
  it.each(DOORS.map((door) => [door.name, door] as const))(`%s: nothing of P1's garment in the whole answer (${mode})`, async (_name, door) => {
    const answer = await door.send()
    expect(door.status[mode], JSON.stringify(answer.body)).toContain(answer.status)
    expect(leaksOf(door, mode, answer)).toEqual([])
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
    expect(preview.warnings).toContainEqual(expect.objectContaining({ path: 'body/serial', message: `Serial ${SN2} is ours, but its facts are not shown to you. Check the label.` }))
    expect(preview.others).toEqual([])
    const batch = await done(await post(browsers.limited, '/sales/service/cases/preview', { ...serialBody, kind: 'WARRANTY', batchNumber: BT1 }))
    expect(batch.garment).toMatchObject({ hidden: { serial: null, batch: 'OTHER_CUSTOMER' }, batch: null })
    expect(batch.warnings).toContainEqual(expect.objectContaining({ path: 'body/batchNumber', message: 'This batch is ours, but its facts are not shown to you. Check the label.' }))
  })

  it('a write by the limited desk stores no link to the garment; its unrelated edits keep the links the every-customer desk made', async () => {
    // The desk's own writes only: the cases it opened (the case door, PHONE; its office safety report's SAFETY case, MAIL) and the
    // complaint it logged (EMAIL). P3's portal doors store the serial's links on purpose, for a recall (review S1), and the office
    // reads them walled (the doors above): they are not the desk's writes.
    const opened = await admin<{ channel: string; garmentSerial: string | null; garmentBatch: string | null; styleId: string | null }>(
      `SELECT channel::text, "garmentSerial", "garmentBatch", "styleId" FROM "ServiceCase" WHERE "tenantId" = $1 AND "partyId" = $2 AND serial = $3 AND channel NOT IN ('PORTAL', 'LINK') ORDER BY channel`,
      [T, P3, SN2],
    )
    expect(opened).toEqual([
      { channel: 'MAIL', garmentSerial: null, garmentBatch: null, styleId: null },
      { channel: 'PHONE', garmentSerial: null, garmentBatch: null, styleId: null },
    ])
    const complaint = await admin(`SELECT "styleId", "batchNumber", "shipmentId", "salesOrderId" FROM "Complaint" WHERE "tenantId" = $1 AND "partyId" = $2 AND serial = $3 AND channel NOT IN ('PORTAL', 'LINK')`, [T, P3, SN2])
    expect(complaint).toEqual([{ styleId: null, batchNumber: null, shipmentId: null, salesOrderId: null }])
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

  it('FR-1e (review S3): a case of no customer shows P1’s delivery day only to who reaches P1; the Cover filter reads the same', async () => {
    const stored = await one<{ number: string; deliveredOn: string | null; garmentBatch: string | null }>(
      `SELECT number, to_char("deliveredOn", 'YYYY-MM-DD') AS "deliveredOn", "garmentBatch" FROM "ServiceCase" WHERE id = $1`,
      [made.noPartyCaseId],
    )
    // The precondition: the desk's case took its delivery day from P1's shipment of the batch.
    expect(stored.garmentBatch).toBe(BT1)
    expect(stored.deliveredOn, 'the day of P1’s delivery of SEED-BT-0001').not.toBeNull()
    expect((await done(await browsers.desk.get(`/sales/service/cases/${made.noPartyCaseId}`))).case.warranty.deliveredOn).toBe(stored.deliveredOn)
    const limited = (await done(await browsers.limited.get(`/sales/service/cases/${made.noPartyCaseId}`))).case
    expect(limited).toMatchObject({ batchNumber: null, garmentBatch: null, warranty: { deliveredOn: null, legalGuaranteeEndsOn: null } })
    // The Cover filter: no delivery day for the desk limited to P3 (UNKNOWN); the every-customer desk reads the day.
    const unknown = async (browser: Browser) => ((await done(await browser.get(`/sales/service/cases?view=all&cover=UNKNOWN&q=${stored.number}`))).cases as Json[]).map((row) => row.id)
    expect(await unknown(browsers.limited)).toContain(made.noPartyCaseId)
    expect(await unknown(browsers.desk)).not.toContain(made.noPartyCaseId)
  })

  it('FR-1e (review S3): the record history and the timeline show none of the links or days the every-customer desk stored', async () => {
    for (const [type, id] of [['ServiceCase', made.caseId], ['ServiceCase', made.noPartyCaseId], ['ProductSafetyReport', made.reportId], ['Complaint', made.complaintId], ['RepairOrder', made.repairId]] as const) {
      const history = await browsers.limited.get(`/audit/${type}/${id}`)
      expect(history.status, JSON.stringify(history.body)).toBe(200)
      expect((history.body as Json).entries.length, `${type} history`).toBeGreaterThan(0)
      expect(leaksOf({}, 'own', history), `${type} history`).toEqual([])
    }
    // The every-customer desk reads the case's values as stored (the door that leaked before FR-1e).
    expect(leaksOf({}, 'own', await browsers.desk.get(`/audit/ServiceCase/${made.caseId}`))).not.toEqual([])
    const timeline = await browsers.limited.get(`/threads/ServiceCase/${made.caseId}/timeline`)
    expect(timeline.status, JSON.stringify(timeline.body)).toBe(200)
    expect(leaksOf({}, 'own', timeline)).toEqual([])
  })

  it('FR-1e (review S-E2): the desk limited to P3 decides the cover of the case of no customer without P1’s days: no day in its words, no suggestion kept', async () => {
    const stored = await one<{ legalEnd: string | null }>(`SELECT to_char("legalGuaranteeEndsOn", 'YYYY-MM-DD') AS "legalEnd" FROM "ServiceCase" WHERE id = $1`, [made.noPartyCaseId])
    const cover = (body: Json) => post(browsers.limited, `/sales/service/cases/${made.noPartyCaseId}/cover`, body)
    // The legal guarantee's last day is P1's (counted from P1's delivery): not known to this desk.
    const legal = await cover({ version: await versionOf('ServiceCase', made.noPartyCaseId), cover: 'LEGAL_GUARANTEE', decision: 'COVERED', note: 'MADE-UP-FR1E: a seam fault.' })
    expect(legal.status, JSON.stringify(legal.body)).toBe(400)
    expect(JSON.stringify(legal.body)).toContain("The legal guarantee's last day is not known")
    const decided = await cover({ version: await versionOf('ServiceCase', made.noPartyCaseId), cover: 'NONE', decision: 'NOT_COVERED', note: 'MADE-UP-FR1E: worn beyond use.' })
    expect(decided.status, JSON.stringify(decided.body)).toBe(200)
    expect(leaksOf({}, 'own', decided)).toEqual([])
    for (const day of [stored.legalEnd].filter((day): day is string => day !== null)) expect(JSON.stringify(decided.body)).not.toContain(day)
    const audit = await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'ServiceCase' AND "recordId" = $1 ORDER BY at DESC, id DESC LIMIT 1`, [made.noPartyCaseId])
    expect(audit.after).toMatchObject({ cover: 'NONE', coverDecision: 'NOT_COVERED' })
    expect(audit.after).not.toHaveProperty('suggested')
  })

  it('FR-1e (review S2): the search and the lists do not find P3’s records by P1’s batch for the desk limited to P3; who reaches P1 still does', async () => {
    await rebuildIndex(callerFor(h.database, systemContext(T, 'fr1e-search')), await loadIndexers(fileURLToPath(new URL('../../..', import.meta.url))), {
      recordTypes: ['ServiceCase', 'ProductSafetyReport', 'Complaint', 'RepairOrder'],
      key: `fr1e-search-${newId()}`,
    })
    const ours = new Set([made.caseId, made.repairId, made.complaintId, made.reportId, made.noPartyCaseId])
    const found = async (browser: Browser, q: string) => (await done(await browser.get(`/search?q=${encodeURIComponent(q)}&limit=50`))).results as Json[]
    // The record's own typed serial (SEED-SN-0003) is alike: it may come back as `similar`, never on the batch's words or number.
    for (const q of ['SEED-BT-0003', BT1]) {
      expect((await found(browsers.limited, q)).filter((row) => ours.has(row.recordId) && row.match !== 'similar'), q).toEqual([])
    }
    // P1's own case of that garment keeps the batch as a word: the desk limited to P1 finds it.
    expect((await found(browsers.p1, 'SEED-BT-0003')).map((row) => row.number)).toContain('SVC-SEED-0001')
    // The lists' words: a match that rests only on a hidden link does not count; the every-customer desk's lists still find them.
    const ids = async (browser: Browser, url: string, key: string) => ((await done(await browser.get(url)))[key] as Json[]).map((row) => row.id)
    const lists = [
      ['/sales/service/cases?view=all&q=SEED-BT-0003', 'cases', made.caseId],
      ['/sales/service/cases?view=all&q=SEED-BT-0001', 'cases', made.noPartyCaseId],
      ['/quality/complaints?view=all&q=SEED-BT-0003', 'complaints', made.complaintId],
      ['/sales/safety-reports?view=all&batch=SEED-BT-0003', 'reports', made.reportId],
    ] as const
    for (const [url, key, id] of lists) {
      expect(await ids(browsers.limited, url, key), url).not.toContain(id)
      expect(await ids(browsers.desk, url, key), url).toContain(id)
    }
    // The record's own words still count: its serial as typed.
    expect(await ids(browsers.limited, `/sales/service/cases?view=all&q=${SN3}`, 'cases')).toContain(made.caseId)
  })

  it('FR-1e (review S-E3): the garment-link reread cut short finishes at the next start, then is done', async () => {
    const indexers = await loadIndexers(fileURLToPath(new URL('../../..', import.meta.url)))
    const key = GARMENT_LINK_REREAD.key
    const rows = async () => (await admin<{ key: string }>(`SELECT "idempotencyKey" AS key FROM "AuditLog" WHERE "recordType" = 'Tenant' AND "recordId" = $1 AND action = 'search.rebuild' AND "idempotencyKey" LIKE $2`, [T, `${key}-%`])).map((row) => row.key)
    // A run cut short: the cases' pages only, no completion row.
    await rebuildIndex(callerFor(h.database, systemContext(T, 'fr1e-cut-short')), indexers, { recordTypes: ['ServiceCase'], key })
    expect(await rows()).not.toContain(rereadCompleteKey(key))
    expect(await indexNewTenants({ database: h.database, indexers, log: QUIET })).toMatchObject({ failed: 0 })
    const done = await rows()
    expect(done).toContain(rereadCompleteKey(key))
    for (const type of GARMENT_LINK_REREAD.recordTypes) expect(done).toContain(`${key}-${type}-0`)
    // Done: the next start reads nothing of it again.
    await indexNewTenants({ database: h.database, indexers, log: QUIET })
    expect((await rows()).length).toBe(done.length)
  })

  it('FR-1e (review R1): a public report whose QR batch and serial disagree takes an office edit of something else; a new serial is checked', async () => {
    const page = await anonymous('/public/safety-reports', { code: publicCode, serial: SN3, whatHappened: 'MADE-UP-FR1E: the zip pulled.', injured: false })
    expect(page.status, JSON.stringify(page.body)).toBe(201)
    const { id } = await one<{ id: string }>(`SELECT id FROM "ProductSafetyReport" WHERE "tenantId" = $1 AND number = $2`, [T, (page.body as Json).sent.number])
    // The size alone: no stop (the Owner's rule: no stop without a way through); the links stay as the page made them.
    const sized = await patch(browsers.desk, `/sales/safety-reports/${id}`, { version: await versionOf('ProductSafetyReport', id), size: '52' })
    expect(sized.status, JSON.stringify(sized.body)).toBe(200)
    expect(await one(`SELECT size, "garmentSerial", "batchNumber", "garmentBatch" FROM "ProductSafetyReport" WHERE id = $1`, [id])).toEqual({ size: '52', garmentSerial: SN3, batchNumber: BT1, garmentBatch: 'SEED-BT-0003' })
    // A new serial with the QR's batch kept: the pair is new, so it is checked; the way through: change both.
    const reserial = await patch(browsers.desk, `/sales/safety-reports/${id}`, { version: await versionOf('ProductSafetyReport', id), serial: SN2 })
    expect(reserial.status, JSON.stringify(reserial.body)).toBe(400)
    expect(JSON.stringify(reserial.body)).toContain(`This serial is not of batch ${BT1}.`)
    // The style the page stored is the QR batch's (SEED-JKT-02): a new serial is checked against it too (review R1, point 3), so the
    // way through also leaves the style out (the refusal's own words); it is then the new serial's.
    const both = await patch(browsers.desk, `/sales/safety-reports/${id}`, { version: await versionOf('ProductSafetyReport', id), serial: SN2, batchNumber: 'SEED-BT-0003', styleId: null })
    expect(both.status, JSON.stringify(both.body)).toBe(200)
    expect(await one(`SELECT "garmentSerial", "batchNumber", "garmentBatch", "styleId" = (SELECT "styleId" FROM "WorkOrder" WHERE "tenantId" = $2 AND "batchNumber" = 'SEED-BT-0003') AS "serialsStyle" FROM "ProductSafetyReport" WHERE id = $1`, [id, T])).toEqual({
      garmentSerial: SN2,
      batchNumber: 'SEED-BT-0003',
      garmentBatch: 'SEED-BT-0003',
      serialsStyle: true,
    })
  })

  it('FR-1e (review N4, B-E1): a batch edit by the desk limited to P3 keeps a hidden serial link only while no other batch is linked; a batch of its own drops it, with no stop', async () => {
    await p3WorkOrder()
    const before = await one<Record<string, string | null>>(
      `SELECT "garmentSerial", "batchNumber", "garmentBatch", "styleId", "colourwayId", size, to_char("deliveredOn", 'YYYY-MM-DD') AS "deliveredOn", to_char("legalGuaranteeEndsOn", 'YYYY-MM-DD') AS "legalGuaranteeEndsOn" FROM "ServiceCase" WHERE id = $1`,
      [made.caseId],
    )
    const links = () => one(`SELECT "garmentSerial", "batchNumber", "garmentBatch" FROM "ServiceCase" WHERE id = $1`, [made.caseId])
    try {
      // A batch that is not ours: no batch link, so the serial's link stays (N4).
      const notOurs = await patch(browsers.limited, `/sales/service/cases/${made.caseId}`, { version: await versionOf('ServiceCase', made.caseId), batchNumber: 'MADE-UP-FR1E-BT' })
      expect(notOurs.status, JSON.stringify(notOurs.body)).toBe(200)
      expect(leaksOf({}, 'own', notOurs)).toEqual([])
      expect(await links()).toEqual({ garmentSerial: SN3, batchNumber: 'MADE-UP-FR1E-BT', garmentBatch: null })
      // A batch of P3's own: linked; the serial's link (of another batch) is dropped, never refused in words that name its batch (B-E1).
      const own = await patch(browsers.limited, `/sales/service/cases/${made.caseId}`, { version: await versionOf('ServiceCase', made.caseId), batchNumber: P3_BATCH })
      expect(own.status, JSON.stringify(own.body)).toBe(200)
      expect(JSON.stringify(own.body)).not.toContain('SEED-BT-0003')
      expect(leaksOf({}, 'own', own)).toEqual([])
      expect(await links()).toEqual({ garmentSerial: null, batchNumber: P3_BATCH, garmentBatch: P3_BATCH })
    } finally {
      await admin(
        `UPDATE "ServiceCase" SET "garmentSerial" = $2, "batchNumber" = $3, "garmentBatch" = $4, "styleId" = $5::uuid, "colourwayId" = $6::uuid, size = $7, "deliveredOn" = $8::date, "legalGuaranteeEndsOn" = $9::date WHERE id = $1`,
        [made.caseId, before.garmentSerial, before.batchNumber, before.garmentBatch, before.styleId, before.colourwayId, before.size, before.deliveredOn, before.legalGuaranteeEndsOn],
      )
    }
  })

  it('FR-1e (review S-E1): the desk limited to P3 changes the size of a public report whose QR batch (P3’s) and serial (P1’s) do not agree: both links stay as stored', async () => {
    const page = await anonymous('/public/safety-reports', { code: publicDocCodeOf(await p3WorkOrder()), serial: SN3, whatHappened: 'MADE-UP-FR1E: the seam split.', injured: false })
    expect(page.status, JSON.stringify(page.body)).toBe(201)
    const { id } = await one<{ id: string }>(`SELECT id FROM "ProductSafetyReport" WHERE "tenantId" = $1 AND number = $2`, [T, (page.body as Json).sent.number])
    const labels = () => one(`SELECT serial, "garmentSerial", "batchNumber", "garmentBatch" FROM "ProductSafetyReport" WHERE id = $1`, [id])
    const stored = { serial: SN3, garmentSerial: SN3, batchNumber: P3_BATCH, garmentBatch: 'SEED-BT-0003' }
    expect(await labels()).toEqual(stored)
    const sized = await patch(browsers.limited, `/sales/safety-reports/${id}`, { version: await versionOf('ProductSafetyReport', id), size: '52' })
    expect(sized.status, JSON.stringify(sized.body)).toBe(200)
    expect(leaksOf({}, 'own', sized)).toEqual([])
    expect(await labels()).toEqual(stored)
  })

  it('FR-1e (review N7): P3’s portal asks a repair of P1’s garment: the request goes, nothing of the garment is linked or filled', async () => {
    const problem = 'MADE-UP-FR1E: the elbow pad came off.'
    const answer = await portalRepairOfSn2(problem)
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    expect(leaksOf({}, 'own', answer)).toEqual([])
    expect(await one(`SELECT serial, "garmentSerial", "styleId", size FROM "RepairOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND problem = $3`, [T, P3, problem])).toEqual({ serial: SN2, garmentSerial: null, styleId: null, size: null })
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

  it('review S1: the outside doors answer the same whether the label agrees with our records or not; the links stay for a recall', async () => {
    // The public page of batch SEED-BT-0001 (P1's), a serial of SEED-BT-0003: received like any report, nothing tried against it.
    const page = await anonymous('/public/safety-reports', { code: publicCode, serial: SN3, whatHappened: 'MADE-UP-FR1: the hem.', injured: false })
    expect(page.status, JSON.stringify(page.body)).toBe(201)
    expect(Object.keys(page.body as Json).sort()).toEqual(['photos', 'sent'])
    const number = (page.body as Json).sent.number
    // What the page's QR names stays as named; the serial's own batch is linked (the office reads both, walled as every read).
    expect(await one(`SELECT serial, "garmentSerial", "batchNumber", "garmentBatch" FROM "ProductSafetyReport" WHERE "tenantId" = $1 AND number = $2`, [T, number])).toEqual({
      serial: SN3,
      garmentSerial: SN3,
      batchNumber: BT1,
      garmentBatch: 'SEED-BT-0003',
    })
    // P3's portal: the serial with its own batch, then with another one — the same answer, never the words of the check.
    const report = (batchNumber: string) => post(portalP3, '/portal/safety-reports', { serial: SN3, batchNumber, whatHappened: 'MADE-UP-FR1: the cuff.', injured: false })
    const agrees = await report('SEED-BT-0003')
    const differs = await report(BT1)
    expect(differs.status, JSON.stringify(differs.body)).toBe(agrees.status)
    for (const answer of [agrees, differs]) expect(JSON.stringify(answer.body)).not.toMatch(/not of batch|of another style/)
  })

  it('review S5: the desk limited to P1, the garment’s own customer, keeps every fill and link', async () => {
    const preview = await done(await post(browsers.p1, '/sales/service/cases/preview', { companyId: companyA, partyId: P1, kind: 'WARRANTY', serial: SN2 }))
    expect(preview.garment.hidden).toEqual({ serial: null, batch: null })
    expect(preview.garment.serial).toMatchObject({ serial: SN2, batchNumber: 'SEED-BT-0003', madeForPartyId: P1 })
    expect(preview.draft).toMatchObject({ garmentSerial: SN2, garmentBatch: 'SEED-BT-0003', batchNumber: 'SEED-BT-0003', styleId: expect.any(String) })
    expect(preview.others.map((other: Json) => other.number)).toContain('SVC-SEED-0001')
    const repair = await done(await post(browsers.p1, '/sales/repairs/preview', { companyId: companyA, partyId: P1, kind: 'REPAIR', serial: SN2, problem: 'MADE-UP-FR1: the hem.' }))
    expect(repair.garmentHidden).toBeNull()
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

describe("FR-1: P1's private label — the brand wall stops, whatever style is typed or stored (review B1)", { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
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

  it('review B1: a style of our own collection typed or stored does not get a private-label serial past the stop', async () => {
    // SEED-JKT-02 our own for this test; the serials stay SEED-JKT-03, P1's label.
    await admin(`UPDATE "Style" SET "brandPartyId" = NULL, "soldUnderOurName" = false WHERE "tenantId" = $1 AND id = $2`, [T, jacket02])
    try {
      const refused = async (answer: Reply) => {
        expect(answer.status, JSON.stringify(answer.body)).toBe(400)
        expect(JSON.stringify(answer.body)).toContain("customer's own label you do not work for")
        expect(leaksOf({}, 'brand', answer)).toEqual([])
      }
      const words = 'MADE-UP-FR1-B1: the zip.'
      const reporter = { name: 'Made-up Rider', email: 'rider3.fr1@example.com' }
      // Opened with the serial and the own style typed.
      await refused(await post(browsers.limited, '/sales/service/cases', { ...serialBody, kind: 'WARRANTY', channel: 'PHONE', serial: SN2, styleId: jacket02, problem: words }))
      await refused(await post(browsers.limited, '/sales/repairs', { ...serialBody, kind: 'REPAIR', serial: SN2, styleId: jacket02, problem: words }))
      await refused(await post(browsers.limited, '/sales/safety-reports', { ...serialBody, source: 'MAIL', serial: SN2, styleId: jacket02, whatHappened: words, wornAsIntended: true, injured: false, reporter }))
      // Opened with the own style alone (no serial: no stop), then changed to the serial: the stored style does not let it through.
      const kase = (await done(await post(browsers.limited, '/sales/service/cases', { ...serialBody, kind: 'WARRANTY', channel: 'PHONE', styleId: jacket02, problem: words }), 201)).case.id
      await refused(await patch(browsers.limited, `/sales/service/cases/${kase}`, { version: await versionOf('ServiceCase', kase), serial: SN2 }))
      const repair = (await done(await post(browsers.limited, '/sales/repairs', { ...serialBody, kind: 'REPAIR', styleId: jacket02, problem: words }), 201)).repair.id
      await refused(await patch(browsers.limited, `/sales/repairs/${repair}`, { version: await versionOf('RepairOrder', repair), serial: SN2 }))
      const report = (await done(await post(browsers.limited, '/sales/safety-reports', { ...serialBody, source: 'MAIL', styleId: jacket02, whatHappened: words, wornAsIntended: true, injured: false, reporter }), 201)).report.id
      await refused(await patch(browsers.limited, `/sales/safety-reports/${report}`, { version: await versionOf('ProductSafetyReport', report), serial: SN2 }))
      // Nothing of the serial was stored.
      expect(await admin(`SELECT id FROM "ServiceCase" WHERE "tenantId" = $1 AND "partyId" = $2 AND problem = $3 AND serial IS NOT NULL`, [T, P3, words])).toEqual([])
    } finally {
      await stylesOf(P1)
    }
  })

  it('review S5: the desk limited to P1 (the label’s own customer) passes the stop and keeps every fill', async () => {
    const preview = await done(await post(browsers.p1, '/sales/service/cases/preview', { companyId: companyA, partyId: P1, kind: 'WARRANTY', serial: SN2 }))
    expect(JSON.stringify(preview)).not.toContain("customer's own label you do not work for")
    expect(preview.garment.hidden).toEqual({ serial: null, batch: null })
    expect(preview.draft).toMatchObject({ garmentSerial: SN2, garmentBatch: 'SEED-BT-0003', styleId: expect.any(String) })
  })
})

describe('FR-1h: a garment of a work order of no customer that left for P1, as the desk limited to P1 reads it (re-review of #3364: S-R1, S-R2, N-R2; FR-1i, review of #3369: F-H1, F-H2; FR-1k, review of #3375: F-I1, N-I1, N-I2; FR-1l, review of #3377: N-K3, N-K4; FR-1m, review of #3379: F-L1, N-L2)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const p1Body = { companyId: companyA, partyId: P1 }
  /** What the desk limited to P1 must never read of it: its work order (number and id) and its batch (every customer's). */
  let workOrderFacts: string[] = []
  const factsIn = (answer: Reply, typed: readonly string[] = []): string[] => workOrderFacts.filter((fact) => !typed.includes(fact) && JSON.stringify(answer.body).includes(fact))

  beforeAll(async () => {
    await stylesOf(null)
    workOrderFacts = [NO_CUSTOMER.workOrder, NO_CUSTOMER.batch, (await noCustomerGarment()).workOrderId]
  })

  it('S-R1: the case, repair and complaint screens show it as P1’s without its work order or batch; the every-customer desk reads both', async () => {
    const preview = await post(browsers.p1, '/sales/service/cases/preview', { ...p1Body, kind: 'WARRANTY', channel: 'PHONE', serial: NO_CUSTOMER.serial, problem: 'MADE-UP-FR1H: the zip.' })
    const body = await done(preview)
    expect(body.garment.hidden).toEqual({ serial: null, batch: null })
    expect(body.garment.serial).toMatchObject({ serial: NO_CUSTOMER.serial, workOrderNumber: null, batchNumber: null, shipment: { partyId: P1 } })
    expect(body.draft).toMatchObject({ garmentSerial: NO_CUSTOMER.serial, garmentBatch: null, batchNumber: null })
    expect(factsIn(preview)).toEqual([])
    // The repair and the complaint read the same garment through the same rule (garmentFor).
    const repair = await post(browsers.p1, '/sales/repairs/preview', { ...p1Body, kind: 'REPAIR', serial: NO_CUSTOMER.serial, problem: 'MADE-UP-FR1H: the cuff.' })
    expect((await done(repair)).garment, JSON.stringify(repair.body)).toMatchObject({ workOrderNumber: null, batchNumber: null })
    expect(factsIn(repair)).toEqual([])
    const complaint = await post(browsers.p1, '/quality/complaints/preview', { ...p1Body, channel: 'EMAIL', description: 'MADE-UP-FR1H: the zip broke.', serial: NO_CUSTOMER.serial })
    expect((await done(complaint)).garment, JSON.stringify(complaint.body)).toMatchObject({ workOrderNumber: null, batchNumber: null })
    expect(factsIn(complaint)).toEqual([])
    // The case screen: the every-customer desk opens P1's case about it (its links stored whole); the desk limited to P1 reads it.
    const caseId = (await done(await post(browsers.desk, '/sales/service/cases', { ...p1Body, kind: 'WARRANTY', channel: 'PHONE', serial: NO_CUSTOMER.serial, problem: 'MADE-UP-FR1H: the collar.' }), 201)).case.id
    expect(await one(`SELECT "garmentSerial", "garmentBatch" FROM "ServiceCase" WHERE id = $1`, [caseId])).toEqual({ garmentSerial: NO_CUSTOMER.serial, garmentBatch: NO_CUSTOMER.batch })
    const record = await browsers.p1.get(`/sales/service/cases/${caseId}`)
    expect(record.status, JSON.stringify(record.body)).toBe(200)
    expect((record.body as Json).case).toMatchObject({ garmentSerial: NO_CUSTOMER.serial, garmentBatch: null, batchNumber: null, garment: { serial: { serial: NO_CUSTOMER.serial, workOrderNumber: null, batchNumber: null } } })
    expect(factsIn(record)).toEqual([])
    const history = await browsers.p1.get(`/audit/ServiceCase/${caseId}`)
    expect(history.status, JSON.stringify(history.body)).toBe(200)
    expect(factsIn(history)).toEqual([])
    // Who reaches every customer reads its work order and batch, as today.
    expect((await done(await browsers.desk.get(`/sales/service/cases/${caseId}`))).case.garment.serial).toMatchObject({ workOrderNumber: NO_CUSTOMER.workOrder, batchNumber: NO_CUSTOMER.batch })
  })

  it('S-R2: the label check reads its real batch without saying it: the batch on its label passes; another is refused in words that name no batch', async () => {
    const preview = (batchNumber: string) => post(browsers.p1, '/sales/service/cases/preview', { ...p1Body, kind: 'WARRANTY', channel: 'PHONE', serial: NO_CUSTOMER.serial, batchNumber, problem: 'MADE-UP-FR1H: the zip.' })
    // Its own batch, typed from the label: no stop (before FR-1h, a false "This serial is not of the batch named").
    const own = await preview(NO_CUSTOMER.batch)
    const ownBody = await done(own)
    expect(ownBody.problems, JSON.stringify(ownBody.problems)).toEqual([])
    expect(ownBody.ok).toBe(true)
    expect(ownBody.draft).toMatchObject({ garmentSerial: NO_CUSTOMER.serial, batchNumber: NO_CUSTOMER.batch, garmentBatch: null })
    expect(factsIn(own, [NO_CUSTOMER.batch])).toEqual([])
    // Another batch (P1's own SEED-BT-0001, one this desk sees): refused, in words that name no batch at all.
    const other = await preview(BT1)
    const otherBody = await done(other)
    expect(otherBody.ok).toBe(false)
    expect(otherBody.problems).toContainEqual(expect.objectContaining({ path: 'body/batchNumber', message: 'This serial is not of the batch named: check the serial or the batch.' }))
    expect(JSON.stringify(otherBody.problems)).not.toContain(BT1)
    expect(factsIn(other)).toEqual([])
    // Opened with the batch on its label: it goes; the batch is kept as typed, and nothing of the work order is linked.
    const opened = await post(browsers.p1, '/sales/service/cases', { ...p1Body, kind: 'WARRANTY', channel: 'PHONE', serial: NO_CUSTOMER.serial, batchNumber: NO_CUSTOMER.batch, problem: 'MADE-UP-FR1H: the cuff.' })
    expect(opened.status, JSON.stringify(opened.body)).toBe(201)
    expect(factsIn(opened, [NO_CUSTOMER.batch])).toEqual([])
    expect(await one(`SELECT "garmentSerial", "batchNumber", "garmentBatch" FROM "ServiceCase" WHERE id = $1`, [(opened.body as Json).case.id])).toEqual({ garmentSerial: NO_CUSTOMER.serial, batchNumber: NO_CUSTOMER.batch, garmentBatch: null })
  })

  it('N-R2: a delivery day the case holds that is not its own shipment’s (its batch’s, filled before it left) is not shown to the desk limited to P1; its own day is', async () => {
    const { days: ownDays } = await noCustomerGarment()
    // A case of no customer about it (every desk of the company reads it), opened by the every-customer desk: its own shipment's day.
    const caseId = (await done(await post(browsers.desk, '/sales/service/cases', { companyId: companyA, kind: 'WARRANTY', channel: 'PHONE', serial: NO_CUSTOMER.serial, problem: 'MADE-UP-FR1H: the hem.' }), 201)).case.id
    const stored = await one<{ deliveredOn: string | null }>(`SELECT to_char("deliveredOn", 'YYYY-MM-DD') AS "deliveredOn" FROM "ServiceCase" WHERE id = $1`, [caseId])
    expect(ownDays).toContain(stored.deliveredOn)
    const warranty = async (browser: Browser) => (await done(await browser.get(`/sales/service/cases/${caseId}`))).case.warranty as Json
    expect(await warranty(browsers.p1)).toMatchObject({ deliveredOn: stored.deliveredOn })
    // As if it had been opened before its shipment left: the day of the batch's only delivery (made up, another day) and the legal
    // guarantee counted from it.
    const otherDay = '2025-01-15'
    const otherEnd = '2027-01-15'
    expect(ownDays).not.toContain(otherDay)
    await admin(`UPDATE "ServiceCase" SET "deliveredOn" = $2::date, "legalGuaranteeEndsOn" = $3::date WHERE id = $1`, [caseId, otherDay, otherEnd])
    const p1 = await browsers.p1.get(`/sales/service/cases/${caseId}`)
    expect(p1.status, JSON.stringify(p1.body)).toBe(200)
    expect((p1.body as Json).case.warranty).toMatchObject({ deliveredOn: null, legalGuaranteeEndsOn: null, suggestedDeliveredOn: null })
    for (const day of [otherDay, otherEnd]) expect(JSON.stringify(p1.body)).not.toContain(day)
    // Nor in the case's history: its days are left out while the case holds such a day.
    const history = await browsers.p1.get(`/audit/ServiceCase/${caseId}`)
    expect(history.status, JSON.stringify(history.body)).toBe(200)
    expect(JSON.stringify(history.body)).not.toContain(`"deliveredOn"`)
    // Who reaches every customer reads the days as stored.
    expect(await warranty(browsers.desk)).toMatchObject({ deliveredOn: otherDay, legalGuaranteeEndsOn: otherEnd })
  })

  it('FR-1i (review F-H1): a return opened from P1’s case about it takes the case’s batch as its lot only for who reaches the batch', async () => {
    await noCustomerGarment()
    const reason = await one<{ code: string }>(`SELECT code FROM "ReasonCode" WHERE "tenantId" = $1 AND list = 'RETURN' AND active ORDER BY code LIMIT 1`, [T])
    const openedBy = async (browser: Browser) => {
      // P1's case about it, opened by the every-customer desk: its serial and batch stored whole.
      const caseId = (await done(await post(browsers.desk, '/sales/service/cases', { ...p1Body, kind: 'WARRANTY', channel: 'PHONE', serial: NO_CUSTOMER.serial, problem: 'MADE-UP-FR1I: the zip came off.' }), 201)).case.id
      expect(await one(`SELECT "garmentBatch" FROM "ServiceCase" WHERE id = $1`, [caseId])).toEqual({ garmentBatch: NO_CUSTOMER.batch })
      const opened = await post(browser, `/sales/service/cases/${caseId}/return`, { version: await versionOf('ServiceCase', caseId), purpose: 'RETURN', reasonCode: reason.code })
      const returnId = (await done(opened, 201)).return.id as string
      const line = await one(`SELECT serial, "batchNumber" FROM "ReturnLine" WHERE "returnId" = $1`, [returnId])
      // Cancelled again: the piece stays returnable for the next door.
      const rma = await one<{ version: number }>(`SELECT version FROM "ReturnAuthorisation" WHERE id = $1`, [returnId])
      await done(await post(browsers.desk, `/sales/returns/${returnId}/cancel`, { version: rma.version, reason: 'MADE-UP-FR1I: opened for the test only.' }))
      return { opened, line }
    }
    // The desk limited to P1 sees the garment as P1's, not its batch: the line names the serial and no lot.
    const p1 = await openedBy(browsers.p1)
    expect(p1.line).toEqual({ serial: NO_CUSTOMER.serial, batchNumber: null })
    expect(factsIn(p1.opened)).toEqual([])
    // Who reaches every customer: the case's batch is the line's lot, as today.
    expect((await openedBy(browsers.desk)).line).toEqual({ serial: NO_CUSTOMER.serial, batchNumber: NO_CUSTOMER.batch })
  })

  it('the returns: P1’s return of the order line it left on — what shipped, the line, the record, its depth, the returnable lines, the line’s history — shows no work order nor batch of it to the desk limited to P1; the lot check names no batch', async () => {
    const { workOrderId } = await noCustomerGarment()
    const cell = await one<{ orderLineId: string; size: string | null; siteId: string }>(
      `SELECT l."salesOrderLineId" AS "orderLineId", l.size, s."siteId" FROM "ShipmentLine" l JOIN "Shipment" s ON s.id = l."shipmentId" WHERE l."tenantId" = $1 AND l."workOrderId" = $2`,
      [T, workOrderId],
    )
    // P1's return of that order line and size, still REQUESTED, its lot typed as the batch on the garment's label (written as an
    // every-customer desk would leave it; the guards that need the whole sale are not this test's).
    const rmaId = newId()
    const lineId = newId()
    await h.db.admin.query('BEGIN')
    try {
      await h.db.admin.query('SET LOCAL session_replication_role = replica')
      await admin(`INSERT INTO "ReturnAuthorisation" (id, "tenantId", "companyId", "siteId", "partyId", number, "requestedAt", status) VALUES ($1, $2, $3, $4, $5, 'FR1H-RMA-NOCUST', now(), 'REQUESTED')`, [rmaId, T, companyA, cell.siteId, P1])
      await admin(
        `INSERT INTO "ReturnLine" (id, "tenantId", "siteId", "partyId", "returnId", seq, description, quantity, "reasonCode", "salesOrderLineId", size, "batchNumber") VALUES ($1, $2, $3, $4, $5, 10, 'MADE-UP-FR1H: the jacket', 1, 'DEFECT', $6, $7, $8)`,
        [lineId, T, cell.siteId, P1, rmaId, cell.orderLineId, cell.size, NO_CUSTOMER.batch],
      )
      await h.db.admin.query('COMMIT')
    } catch (error) {
      await h.db.admin.query('ROLLBACK')
      throw error
    }
    const version = async () => (await one<{ version: number }>(`SELECT version FROM "ReturnAuthorisation" WHERE id = $1`, [rmaId])).version
    const name = async (browser: Browser, body: Json) => browser.send('PUT', `/sales/returns/${rmaId}/lines/${lineId}/garment`, { version: await version(), ...body }, { headers: { 'idempotency-key': key() } })

    // What shipped on the line: the garment as P1's, without its batch; its batch (and work order) not listed; nothing suggested of it.
    const garments = await browsers.p1.get(`/sales/returns/${rmaId}/lines/${lineId}/garments`)
    const garmentsBody = await done(garments)
    expect(garmentsBody.shipped.serials).toContainEqual({ serial: NO_CUSTOMER.serial, batchNumber: null, status: 'SHIPPED' })
    expect(garmentsBody.shipped.batches.map((entry: Json) => entry.batchNumber)).not.toContain(NO_CUSTOMER.batch)
    expect(garmentsBody.line).toMatchObject({ batchNumber: null, garmentBatch: null })
    expect(garmentsBody.suggested.garmentBatch).toBeNull()
    expect(factsIn(garments)).toEqual([])

    // The lot check (as S-R2): the serial with another batch (P1's own SEED-BT-0001) is refused in words that name no batch.
    const wrong = await name(browsers.p1, { garmentSerial: NO_CUSTOMER.serial, garmentBatch: BT1 })
    expect(wrong.status, JSON.stringify(wrong.body)).toBe(400)
    expect(JSON.stringify(wrong.body)).toContain('This serial is not of the batch named: check the serial or the batch.')
    expect(factsIn(wrong)).toEqual([])
    // The batch on its label, named as the line's lot: it goes (stored whole), and the answer does not read it back.
    const lot = await name(browsers.p1, { garmentSerial: null, garmentBatch: NO_CUSTOMER.batch })
    expect(lot.status, JSON.stringify(lot.body)).toBe(200)
    expect((lot.body as Json).line).toMatchObject({ garmentSerial: null, garmentBatch: null })
    expect(factsIn(lot)).toEqual([])
    expect(await one(`SELECT "garmentSerial", "garmentBatch", "batchNumber" FROM "ReturnLine" WHERE id = $1`, [lineId])).toEqual({ garmentSerial: null, garmentBatch: NO_CUSTOMER.batch, batchNumber: NO_CUSTOMER.batch })

    // Every read of the return: no work order nor batch of it (the line's lot typed and named included).
    for (const url of [`/sales/returns/${rmaId}`, `/sales/returns/${rmaId}/depth`, `/sales/returns/${rmaId}/lines/${lineId}/garments`, `/audit/ReturnLine/${lineId}`]) {
      const answer = await browsers.p1.get(url)
      expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
      expect(factsIn(answer), url).toEqual([])
    }
    // The returnable lines: the order line and size it left on name no batch (one of its pieces came of a batch P1 does not reach).
    const returnable = await browsers.p1.get(`/sales/returns/returnable?companyId=${companyA}&partyId=${P1}`)
    const rows = ((await done(returnable)).lines as Json[]).filter((row) => row.salesOrderLineId === cell.orderLineId && row.size === cell.size)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.batchNumbers).toEqual([])
    expect(factsIn(returnable)).toEqual([])

    // Who reaches every customer reads the garment's batch and the line's lot, and the history, as stored. FR-1i ((b)): the returnable
    // lines name its batch to them again (a new line's lot is filled from these); what goes to P1 is walled by P1's sight (the DDT below).
    const deskGarments = await done(await browsers.desk.get(`/sales/returns/${rmaId}/lines/${lineId}/garments`))
    expect(deskGarments.shipped.serials).toContainEqual({ serial: NO_CUSTOMER.serial, batchNumber: NO_CUSTOMER.batch, status: 'SHIPPED' })
    expect(deskGarments.shipped.batches).toContainEqual({ batchNumber: NO_CUSTOMER.batch, workOrderId, pieces: 1 })
    expect(deskGarments.line).toMatchObject({ batchNumber: NO_CUSTOMER.batch, garmentBatch: NO_CUSTOMER.batch })
    expect(JSON.stringify((await browsers.desk.get(`/audit/ReturnLine/${lineId}`)).body)).toContain(NO_CUSTOMER.batch)
    const deskRows = ((await done(await browsers.desk.get(`/sales/returns/returnable?companyId=${companyA}&partyId=${P1}`))).lines as Json[]).filter((row) => row.salesOrderLineId === cell.orderLineId && row.size === cell.size)
    expect(deskRows.length).toBeGreaterThan(0)
    for (const row of deskRows) expect(row.batchNumbers).toEqual(expect.arrayContaining([NO_CUSTOMER.batch, BT1]))

    // FR-1i (review F-H1): the return's DDT goes to P1: the lot on its line (a batch of no customer: every customer's) is not printed,
    // in the goods nor in their words, whoever previews it (here a shipping desk that reaches every customer). A lot of P1's own is.
    const shipping = await personWith('ddt.fr1@example.com', 'fr1-ddt', ['home.view', 'shipping.view', 'files.read'], [{ companyIds: [], partyIds: [] }])
    const ddt = async () => post(shipping, `/shipping/ddt-sources/ReturnAuthorisation/${rmaId}/ddt/preview`, { transportBy: 'SENDER', packages: 1, grossWeightKg: '1.8', appearance: 'Scatola di cartone' })
    const hiddenLot = await ddt()
    expect((await done(hiddenLot)).goods).toContainEqual(expect.objectContaining({ sourceLineId: lineId, batchNumber: null }))
    expect(JSON.stringify(hiddenLot.body)).not.toContain(NO_CUSTOMER.batch)
    await pastTheTriggers(() => admin(`UPDATE "ReturnLine" SET "batchNumber" = $2, "garmentBatch" = NULL WHERE id = $1`, [lineId, BT1]))
    const ownLot = ((await done(await ddt())).goods as Json[]).find((goods) => goods.sourceLineId === lineId)
    expect(ownLot).toMatchObject({ batchNumber: BT1 })
    expect(ownLot!.description).toContain(BT1)
  })

  it('FR-1i (review F-H2): the register shows no batch of it to a person who does not reach every customer at the entry’s company; who does reads it whole', async () => {
    const { workOrderId } = await noCustomerGarment()
    const companyB = seedUuid(NS, 'company:B')
    const { styleId } = await one<{ styleId: string }>(`SELECT "styleId" FROM "WorkOrder" WHERE id = $1`, [workOrderId])
    // The style is every company's: an entry of company B may name it.
    expect(await one(`SELECT "companyId" FROM "Style" WHERE id = $1`, [styleId])).toEqual({ companyId: null })
    const REGISTER: Permission[] = ['home.view', 'compliance.register.view', 'compliance.register.manage']
    const every = await personWith('register.fr1@example.com', 'fr1-register', REGISTER, [{ companyIds: [], partyIds: [] }])
    // Every customer of company B, only P1 at company A: B-PR-10's check (every customer, somewhere) let them read P1's entries at A whole.
    const mixed = await personWith('mixed.fr1@example.com', 'fr1-register', REGISTER, [{ companyIds: [companyB], partyIds: [] }, { companyIds: [companyA], partyIds: [P1] }])
    const limited = await personWith('register-p1.fr1@example.com', 'fr1-register', REGISTER, [{ companyIds: [], partyIds: [P1] }])
    // As a return line or a safety report about it files its lot and serial: P1's entry at company A, and an entry of company B that
    // names the same numbers as reported. Recorded by who reaches every customer.
    const concern = { kind: 'NON_CONFORMITY', styleId, batchNumbers: [NO_CUSTOMER.batch, BT1], serials: [NO_CUSTOMER.serial] }
    const atA = (await done(await post(every, '/compliance/register', { ...concern, companyId: companyA, partyId: P1, description: 'MADE-UP-FR1I: the zip of a returned jacket.' }), 201)).entry
    const atB = (await done(await post(every, '/compliance/register', { ...concern, companyId: companyB, partyId: null, description: 'MADE-UP-FR1I: a jacket reported at company B.' }), 201)).entry
    expect(atA.batchNumbers).toEqual([NO_CUSTOMER.batch, BT1])

    // Limited to P1 everywhere: the register needs every customer (B-PR-10), as before.
    expect((await limited.get('/compliance/register')).status).toBe(403)
    expect((await limited.get(`/compliance/register/${atA.id}`)).status).toBe(403)
    // The mixed person: company A's entry is not theirs (not listed, not found); company B's reads without the batch they do not reach
    // (its serial is P1's garment, which they reach at A: it stays).
    const list = await mixed.get('/compliance/register')
    const entries = (await done(list)).entries as Json[]
    expect(entries.map((entry) => entry.id)).not.toContain(atA.id)
    expect(entries.find((entry) => entry.id === atB.id)).toMatchObject({ batchNumbers: [BT1], serials: [NO_CUSTOMER.serial] })
    expect(factsIn(list)).toEqual([])
    expect((await mixed.get(`/compliance/register/${atA.id}`)).status).toBe(404)
    const alone = await mixed.get(`/compliance/register/${atB.id}`)
    expect((await done(alone)).entry).toMatchObject({ batchNumbers: [BT1], serials: [NO_CUSTOMER.serial] })
    expect(factsIn(alone)).toEqual([])
    // Their edit of the batches keeps the one they do not see (they could not send it back), and the answer does not show it.
    const edited = await patch(mixed, `/compliance/register/${atB.id}`, { version: atB.version, batchNumbers: [BT1, 'FR1I-BT-TYPED'] })
    expect((await done(edited)).entry.batchNumbers).toEqual([BT1, 'FR1I-BT-TYPED'])
    expect(factsIn(edited)).toEqual([])
    expect(await one(`SELECT "batchNumbers" FROM "PpeRegisterEntry" WHERE id = $1`, [atB.id])).toEqual({ batchNumbers: [BT1, 'FR1I-BT-TYPED', NO_CUSTOMER.batch] })
    // Who reaches every customer reads both whole, as today.
    expect((await done(await every.get(`/compliance/register/${atA.id}`))).entry.batchNumbers).toEqual([NO_CUSTOMER.batch, BT1])
    expect((await done(await every.get(`/compliance/register/${atB.id}`))).entry.batchNumbers).toEqual([BT1, 'FR1I-BT-TYPED', NO_CUSTOMER.batch])
  })

  it('FR-1k (review F-I1, N-I1, N-I2): authority requests and the compliance report follow the register’s per-company rule; every customer at one company only hides another company’s batch', async () => {
    await noCustomerGarment()
    await companyBBatch()
    const companyB = seedUuid(NS, 'company:B')
    const { styleId } = await one<{ styleId: string }>(`SELECT "styleId" FROM "WorkOrder" WHERE "tenantId" = $1 AND "batchNumber" = $2`, [T, BT1])
    const KEEPER: Permission[] = ['home.view', 'compliance.register.view', 'compliance.register.manage', 'compliance.recall.manage', 'compliance.reports.view']
    const every = await personWith('keeper.fr1@example.com', 'fr1-keeper', KEEPER, [{ companyIds: [], partyIds: [] }])
    // Every customer of company B, only P1 at company A.
    const mixed = await personWith('keeper-mixed.fr1@example.com', 'fr1-keeper', KEEPER, [{ companyIds: [companyB], partyIds: [] }, { companyIds: [companyA], partyIds: [P1] }])
    // Every customer, at company A only.
    const aOnly = await personWith('keeper-a.fr1@example.com', 'fr1-keeper', KEEPER, [{ companyIds: [companyA], partyIds: [] }])

    // P1's entry at company A, and an authority request at each company (written as the authority sent them).
    const atA = (await done(await post(every, '/compliance/register', { companyId: companyA, partyId: P1, kind: 'NON_CONFORMITY', styleId, batchNumbers: [B_BATCH, BT1], description: 'MADE-UP-FR1K: a seam opened.' }), 201)).entry
    const requestAt = async (companyId: string, number: string, batch: string): Promise<string> => {
      const id = newId()
      await pastTheTriggers(() =>
        admin(
          `INSERT INTO "AuthorityRequest" (id, "tenantId", "companyId", number, "authorityName", "marketCode", channel, "receivedAt", "styleId", "batchNumbers", request, "dueOn") VALUES ($1, $2, $3, $4, 'Made-up market authority', 'IT', 'EMAIL', now(), $5, $6, 'MADE-UP-FR1K: send the documents of these jackets.', (now() + interval '10 days')::date)`,
          [id, T, companyId, number, styleId, [batch]],
        ),
      )
      return id
    }
    const requestA = await requestAt(companyA, 'FR1K-AR-A', NO_CUSTOMER.batch)
    const requestB = await requestAt(companyB, 'FR1K-AR-B', B_BATCH)
    const versionOfRequest = async (id: string) => (await one<{ version: number }>(`SELECT version FROM "AuthorityRequest" WHERE id = $1`, [id])).version

    // F-I1: the mixed person lists, opens and links only company B's requests; company A's is as unknown as a wrong id.
    const list = await mixed.get('/compliance/authority-requests')
    const listed = ((await done(list)).requests as Json[]).map((row) => row.id)
    expect(listed).toContain(requestB)
    expect(listed).not.toContain(requestA)
    expect(factsIn(list)).toEqual([])
    expect((await mixed.get(`/compliance/authority-requests/${requestA}`)).status).toBe(404)
    expect((await post(mixed, `/compliance/authority-requests/${requestA}/register-entry`, { version: await versionOfRequest(requestA), registerEntryId: atA.id })).status).toBe(404)
    // Company A's entry (P1's, which they reach at A) is not one they can name through company B's request: as an unknown entry.
    const linked = await done(await post(mixed, `/compliance/authority-requests/${requestB}/register-entry`, { version: await versionOfRequest(requestB), registerEntryId: atA.id }), 400)
    expect(linked.error.issues?.map(({ words: _words, ...issue }: { words?: unknown }) => issue)).toEqual([{ path: 'body/registerEntryId', message: 'Not a register entry you can see.' }])
    // Nor do they log a request at company A (403 in words that name no customer); nothing is written.
    const before = (await one<{ n: number }>(`SELECT count(*)::int AS n FROM "AuthorityRequest" WHERE "tenantId" = $1 AND "companyId" = $2`, [T, companyA])).n
    const logged = await post(mixed, '/compliance/authority-requests', { companyId: companyA, authorityName: 'Made-up market authority', marketCode: 'IT', channel: 'EMAIL', receivedAt: new Date(h.clock.now().getTime() - 60_000).toISOString(), request: 'MADE-UP-FR1K: the documents.', dueOn: daysAgo(-10) })
    expect(logged.status, JSON.stringify(logged.body)).toBe(403)
    expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM "AuthorityRequest" WHERE "tenantId" = $1 AND "companyId" = $2`, [T, companyA])).n).toBe(before)
    // Who reaches every customer lists and opens both.
    const everyListed = ((await done(await every.get('/compliance/authority-requests'))).requests as Json[]).map((row) => row.id)
    expect(everyListed).toEqual(expect.arrayContaining([requestA, requestB]))
    expect((await done(await every.get(`/compliance/authority-requests/${requestA}`))).request.batchNumbers).toEqual([NO_CUSTOMER.batch])

    // N-I1: the compliance report of the whole tenant (no screen company: two companies, so a session starts in none) counts, for the
    // mixed person, the register and the requests of company B only: what who reaches every customer counts on company B's screen.
    // Before, company A's entries and requests of P1 (atA, requestA) were counted too.
    const atB = { headers: { 'x-factory-company': companyB } }
    const mixedKpis = (await done(await mixed.get('/compliance/reports/kpis'))).kpis.registerOpen.count as number
    expect(mixedKpis).toBe((await done(await every.get('/compliance/reports/kpis', atB))).kpis.registerOpen.count)
    expect((await done(await every.get('/compliance/reports/kpis'))).kpis.registerOpen.count).toBeGreaterThan(mixedKpis)
    const mixedRequests = (await done(await mixed.get('/compliance/reports/register'))).requests.open as number
    expect(mixedRequests).toBe((await done(await every.get('/compliance/reports/register', atB))).requests.open)
    expect((await done(await every.get('/compliance/reports/register'))).requests.open).toBeGreaterThan(mixedRequests)

    // N-I2: every customer at company A only: company B's batch typed on company A's entry is not shown (before: every grant reached
    // every customer, so no row was read); their own company's batch is. Who reaches every company reads both.
    const seen = await aOnly.get(`/compliance/register/${atA.id}`)
    expect((await done(seen)).entry.batchNumbers).toEqual([BT1])
    expect(JSON.stringify(seen.body)).not.toContain(B_BATCH)
    expect((await done(await every.get(`/compliance/register/${atA.id}`))).entry.batchNumbers).toEqual([B_BATCH, BT1])
  })

  it('FR-1l (review N-K4, N-K3): a file on an authority request and its history are read only by who reaches every customer at the request’s company; logging there is refused in words that fit a write', async () => {
    const companyB = seedUuid(NS, 'company:B')
    const { styleId } = await one<{ styleId: string }>(`SELECT "styleId" FROM "WorkOrder" WHERE "tenantId" = $1 AND "batchNumber" = $2`, [T, BT1])
    const READER: Permission[] = ['home.view', 'compliance.register.view', 'compliance.recall.manage', 'files.read', 'audit.read']
    const every = await personWith('files-every.fr1@example.com', 'fr1-request-files', READER, [{ companyIds: [], partyIds: [] }])
    // Every customer of company B, only P1 at company A.
    const mixed = await personWith('files-mixed.fr1@example.com', 'fr1-request-files', READER, [{ companyIds: [companyB], partyIds: [] }, { companyIds: [companyA], partyIds: [P1] }])
    // P1 only, everywhere.
    const limited = await personWith('files-p1.fr1@example.com', 'fr1-request-files', READER, [{ companyIds: [], partyIds: [P1] }])

    // Two requests of company A, as the authority sent them: one about P1's style (before: read through the style's brand), one about
    // no style and no entry yet (before: the file's company decided). Each with a file filed at company B, and a line of history.
    const store = (await one<{ id: string }>(`SELECT id::text FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [T])).id
    const requestWithFile = async (number: string, style: string | null): Promise<{ requestId: string; fileId: string }> => {
      const requestId = newId()
      const fileId = newId()
      await pastTheTriggers(async () => {
        await admin(
          `INSERT INTO "AuthorityRequest" (id, "tenantId", "companyId", number, "authorityName", "marketCode", channel, "receivedAt", "styleId", "batchNumbers", request, "dueOn") VALUES ($1, $2, $3, $4, 'Made-up market authority', 'IT', 'EMAIL', now(), $5, $6, 'MADE-UP-FR1L: send the documents of these jackets.', (now() + interval '10 days')::date)`,
          [requestId, T, companyA, number, style, style ? [BT1] : []],
        )
        await admin(
          `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "availableAt")
           VALUES ($1, $2, $3, 'AuthorityRequest', $4, 'DOCUMENT', $5, 'application/pdf', 100, $6, $7, $8, 'AVAILABLE', ARRAY['OFFICE']::"FileAudience"[], now())`,
          [fileId, T, companyB, requestId, `MADE-UP-FR1L-${number}.pdf`, createHash('sha256').update(fileId).digest('hex'), store, `t/${T}/c/${companyB}/2026/${newId()}`],
        )
        await admin(
          `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", at, audience, "actorId", "deviceId", action, "recordType", "recordId", before, after, "requestId", "idempotencyKey")
           VALUES ($1, $2, $3, NULL, now(), 'OFFICE', $4, NULL, 'compliance.recall.logRequest', 'AuthorityRequest', $5, NULL, $6, $7, NULL)`,
          [newId(), T, companyA, newId(), requestId, JSON.stringify({ number, batchNumbers: style ? [BT1] : [] }), `req-${number}`],
        )
      })
      return { requestId, fileId }
    }
    const aboutStyle = await requestWithFile('FR1L-AR-STYLE', styleId)
    const aboutNothing = await requestWithFile('FR1L-AR-NONE', null)

    for (const { requestId, fileId } of [aboutStyle, aboutNothing]) {
      // N-K4: neither the mixed person (company A not whole) nor P1's person opens or lists it: as a wrong id.
      for (const person of [mixed, limited]) {
        const opened = await person.get(`/files/${fileId}`)
        expect(opened.status).toBe(404)
        expect(JSON.stringify(opened.body)).not.toContain('MADE-UP-FR1L')
        const list = await done(await person.get(`/files?recordType=AuthorityRequest&recordId=${requestId}`))
        expect(list.files).toEqual([])
      }
      // Its history (the same scope): neither reads any of it (FR-1m, review F-L2: the mixed person's grant of every customer at company
      // B no longer opens company A's rows).
      for (const person of [mixed, limited]) expect((await done(await person.get(`/audit/AuthorityRequest/${requestId}`))).entries).toEqual([])
      // Who reaches every customer opens, lists and reads it, as today.
      expect((await every.get(`/files/${fileId}`)).status).toBe(200)
      expect(((await done(await every.get(`/files?recordType=AuthorityRequest&recordId=${requestId}`))).files as Json[]).map((file) => file.id)).toEqual([fileId])
      expect((await done(await every.get(`/audit/AuthorityRequest/${requestId}`))).entries).toHaveLength(1)
    }

    // N-K3: logging a request at company A, where the mixed person does not reach every customer: 403 in words that fit a write.
    const logged = await post(mixed, '/compliance/authority-requests', { companyId: companyA, authorityName: 'Made-up market authority', marketCode: 'IT', channel: 'EMAIL', receivedAt: new Date(h.clock.now().getTime() - 60_000).toISOString(), request: 'MADE-UP-FR1L: the documents.', dueOn: daysAgo(-10) })
    expect(logged.status, JSON.stringify(logged.body)).toBe(403)
    expect((logged.body as Json).error.message).toBe('Logging a request here needs access to every customer of this company.')
  })

  it('FR-1m (review F-L1, N-L2): a file on a recall, and on an evidence pack built for an authority request, is read only by who reaches every customer at their company', async () => {
    const companyB = seedUuid(NS, 'company:B')
    const { styleId } = await one<{ styleId: string }>(`SELECT "styleId" FROM "WorkOrder" WHERE "tenantId" = $1 AND "batchNumber" = $2`, [T, BT1])
    const READER: Permission[] = ['home.view', 'compliance.register.view', 'files.read', 'audit.read']
    const every = await personWith('recall-every.fr1@example.com', 'fr1-recall-files', READER, [{ companyIds: [], partyIds: [] }])
    // Every customer of company B, only P1 at company A.
    const mixed = await personWith('recall-mixed.fr1@example.com', 'fr1-recall-files', READER, [{ companyIds: [companyB], partyIds: [] }, { companyIds: [companyA], partyIds: [P1] }])
    // P1 only, everywhere (before: a recall of P1's style was read through the style's brand).
    const limited = await personWith('recall-p1.fr1@example.com', 'fr1-recall-files', READER, [{ companyIds: [], partyIds: [P1] }])

    const store = (await one<{ id: string }>(`SELECT id::text FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [T])).id
    const recallId = newId()
    const packId = newId()
    const fileOn = (recordType: string, recordId: string, name: string) => {
      const fileId = newId()
      return {
        fileId,
        plant: () =>
          admin(
            `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "availableAt")
             VALUES ($1, $2, $3, $4, $5, 'DOCUMENT', $6, 'application/pdf', 100, $7, $8, $9, 'AVAILABLE', ARRAY['OFFICE']::"FileAudience"[], now())`,
            [fileId, T, companyB, recordType, recordId, name, createHash('sha256').update(fileId).digest('hex'), store, `t/${T}/c/${companyB}/2026/${newId()}`],
          ),
      }
    }
    const recallFile = fileOn('RecallAction', recallId, 'MADE-UP-FR1M-recall.pdf')
    const packFile = fileOn('EvidencePack', packId, 'MADE-UP-FR1M-pack.pdf')
    // Company A's recall of P1's style, and an evidence pack built for company A's authority request (the request names it as its
    // evidence; the pack names no technical file, so before its file's own company — B — decided). Each with a file filed at company B.
    await pastTheTriggers(async () => {
      await admin(`INSERT INTO "RecallAction" (id, "tenantId", "companyId", "registerEntryId", number, kind, "styleId") VALUES ($1, $2, $3, $4, 'FR1M-RC-1', 'RECALL', $5)`, [recallId, T, companyA, newId(), styleId])
      await admin(
        `INSERT INTO "EvidencePack" (id, "tenantId", "companyId", number, purpose, scope, language, recipient) VALUES ($1, $2, $3, 'FR1M-EP-1', 'AUTHORITY', '{"kind":"BATCHES","batchNumbers":["SEED-BT-0001"]}', 'en', 'Made-up market authority')`,
        [packId, T, companyA],
      )
      await admin(
        `INSERT INTO "AuthorityRequest" (id, "tenantId", "companyId", number, "authorityName", "marketCode", channel, "receivedAt", "styleId", "batchNumbers", request, "dueOn", "evidenceType", "evidenceId") VALUES ($1, $2, $3, 'FR1M-AR-1', 'Made-up market authority', 'IT', 'EMAIL', now(), $4, $5, 'MADE-UP-FR1M: the documents of these jackets.', (now() + interval '10 days')::date, 'EvidencePack', $6)`,
        [newId(), T, companyA, styleId, [BT1], packId],
      )
      await recallFile.plant()
      await packFile.plant()
    })

    for (const [recordType, recordId, fileId] of [['RecallAction', recallId, recallFile.fileId], ['EvidencePack', packId, packFile.fileId]] as const) {
      // Neither the mixed person (company A not whole) nor P1's person opens or lists it: as a wrong id.
      for (const person of [mixed, limited]) {
        const opened = await person.get(`/files/${fileId}`)
        expect(opened.status, `${recordType}`).toBe(404)
        expect(JSON.stringify(opened.body)).not.toContain('MADE-UP-FR1M')
        expect((await done(await person.get(`/files?recordType=${recordType}&recordId=${recordId}`))).files, recordType).toEqual([])
      }
      // Who reaches every customer opens and lists it, as today.
      expect((await every.get(`/files/${fileId}`)).status, recordType).toBe(200)
      expect(((await done(await every.get(`/files?recordType=${recordType}&recordId=${recordId}`))).files as Json[]).map((file) => file.id), recordType).toEqual([fileId])
    }
  })
})
