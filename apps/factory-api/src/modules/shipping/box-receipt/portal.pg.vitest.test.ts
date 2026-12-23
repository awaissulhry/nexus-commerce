import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping, type ShippingSeed } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * Boxes received one by one, the brand's door, with the real portal sign-in: a throwaway PostgreSQL 17 database from the migrations (the
 * partner role's row-level security and column grants are real) and the factory-db shipping seed (SEED-SH-0001 of customer P1, which left
 * in two boxes). Every name is made up. WRITTEN, NOT RUN (Owner rule: tests at the end). Run with
 * `node scripts/factory/run-pg-tests.mjs box-receipt/portal`. The cases run in order on the one shipment.
 *
 *   THE BRAND WALL   another brand's person gets for this box what a code nobody has gets, on the lookup and on every press; its writes
 *                    leave nothing
 *   rights           a Viewer reads and may not press
 *   the brand's own  received with its person's name, on the box page and the order's Shipments tab; Undo; the last box delivers; a
 *                    person of the factory is never named; no box event is told as carrier news
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
let seedA: ShippingSeed
const NS = 'box-receipt-portal'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!

const people = { buyer: 'bea.boxes@seed-racing.example', viewer: 'vic.boxes@seed-racing.example', other: 'oli.boxes@brand-other.example' }
const browsers = {} as Record<keyof typeof people, Browser>

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const key of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
}

async function signedIn(email: string): Promise<Browser> {
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

const so2 = () => seedA.quality.production.salesOrderId
const sh1 = () => seedA.shipmentId
const boxesUrl = (shipmentId = sh1()) => `/portal/shipments/${shipmentId}/boxes`
const CODE = '/portal/boxes/by-code?code='
const parcelOf = async (seq: number): Promise<string> => (await one<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1 AND seq = $2`, [sh1(), seq])).id
const manualEvents = () => admin<{ code: string; by: string }>(`SELECT "carrierStatusCode" AS code, "createdById" AS by FROM "TrackingEvent" WHERE "shipmentId" = $1 AND source = 'MANUAL' ORDER BY "recordedAt", id`, [sh1()])
const statusOf = async (): Promise<string> => (await one<{ status: string }>(`SELECT status::text AS status FROM "Shipment" WHERE id = $1`, [sh1()])).status
/** The shipment as the portal order's Shipments tab reads it. */
const onOrder = async (browser: Browser): Promise<Json> => {
  const read = await browser.get(`/portal/sales-orders/${so2()}/shipments`)
  expect(read.status, JSON.stringify(read.body)).toBe(200)
  return (read.body.shipments as Json[]).find((shipment) => shipment.id === sh1())!
}

beforeAll(async () => {
  h = await startHarness('box_receipt_portal')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  seedA = await seedShipping({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    // The portal's sign-in mail sender (as tenant set-up makes it): a FAKE SES account and company A's NOTIFICATION identity.
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  // Company A's portal terms and another customer (no orders of P1's) with its portal on.
  world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.viewer, P1, ['customer-viewer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
}, 240_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the brand wall', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('another brand\'s box answers exactly as a code nobody has', async () => {
    const walled = await browsers.other.get(`${CODE}SEED-SH-0001-1`)
    const unknown = await browsers.other.get(`${CODE}SEED-SH-9999-1`)
    expect([walled.status, unknown.status]).toEqual([404, 404])
    expect(walled.body.error.message).toBe(unknown.body.error.message)
    expect(JSON.stringify(walled.body)).not.toContain('SEED-SH')
  })

  it('another brand\'s person marks nothing, takes nothing back: 404 as for a shipment nobody has, and nothing is written', async () => {
    const box = await parcelOf(1)
    const unknown = await browsers.other.post(`${boxesUrl(newId())}/received`, {})
    for (const url of [`${boxesUrl()}/received`, `${boxesUrl()}/${box}/received`, `${boxesUrl()}/${box}/scanned`, `${boxesUrl()}/${box}/received/undo`]) {
      const walled = await browsers.other.post(url, {})
      expect([walled.status, walled.body.error.message], url).toEqual([404, unknown.body.error.message])
    }
    expect(await manualEvents()).toEqual([])
    expect(await statusOf()).toBe('SHIPPED')
  })

  it('a shipment being packed is not the customer\'s to see yet: no box with this code', async () => {
    expect((await browsers.buyer.get(`${CODE}SEED-SH-0002-1`)).status).toBe(404)
  })

  it('the office\'s door is closed to the portal', async () => {
    expect([401, 403, 404]).toContain((await browsers.buyer.get('/shipping/boxes/by-code?code=SEED-SH-0001-1')).status)
    expect([401, 403, 404]).toContain((await browsers.buyer.get(`/shipping/shipments/${sh1()}/boxes`)).status)
  })
})

describe('the brand\'s own boxes', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the lookup: the box, its contents under the brand\'s own order name; never the office\'s number, a price, an address', async () => {
    const read = await browsers.buyer.get(`${CODE}SEED-SH-0001-2`)
    expect(read.status, JSON.stringify(read.body)).toBe(200)
    expect(read.body).toMatchObject({ number: 'SEED-SH-0001', seq: 2, orderId: so2(), boxes: { state: 'ON_THE_WAY', received: 0, may: { receive: true, held: null } } })
    expect(read.body.boxes.boxes.map((box: Json) => [box.seq, box.pieces])).toEqual([[1, 1], [2, 1]])
    expect(JSON.stringify(read.body)).not.toMatch(/SEED-SO|price|amount|shipTo|address|hold|createdById/i)
  })

  it('a Viewer reads and may not press', async () => {
    expect((await browsers.viewer.get(`${CODE}SEED-SH-0001-1`)).body.boxes.may.receive).toBe(false)
    for (const what of ['received', 'scanned']) expect((await browsers.viewer.post(`${boxesUrl()}/${await parcelOf(1)}/${what}`, {})).status, what).toBe(403)
    expect(await manualEvents()).toEqual([])
  })

  it('received: its person by name, here and on the order\'s Shipments tab; the carrier\'s news and status stay the carrier\'s', async () => {
    const before = await onOrder(browsers.buyer)
    const pressed = await browsers.buyer.post(`${boxesUrl()}/${await parcelOf(1)}/received`, {})
    expect(pressed.status, JSON.stringify(pressed.body)).toBe(200)
    expect(pressed.body.boxes[0].received).toEqual({ at: expect.any(String), by: { name: people.buyer.split('@')[0], factory: false } })
    const buyerId = (await one<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [people.buyer])).id
    expect(await manualEvents()).toEqual([{ code: 'BOX_RECEIVED', by: buyerId }])
    const after = await onOrder(browsers.viewer)
    expect(after.boxes).toMatchObject({ received: 1, may: { receive: false } })
    // The tab reads again when a box is received elsewhere (portal/notifications/live.ts).
    expect((await browsers.viewer.get(`/portal/sales-orders/${so2()}/shipments`)).body.live.events).toContain('shipment.tracking_recorded')
    // Never the office's number of the shipment, nor a code made of it.
    expect(JSON.stringify(after)).not.toMatch(/SEED-SH-\d/)
    expect({ status: after.status, events: after.events, milestones: after.milestones, parcels: after.parcels }).toEqual({ status: before.status, events: before.events, milestones: before.milestones, parcels: before.parcels })
  })

  it('Undo, by the brand', async () => {
    const box = await parcelOf(1)
    const undone = await browsers.buyer.post(`${boxesUrl()}/${box}/received/undo`, {})
    expect(undone.status, JSON.stringify(undone.body)).toBe(200)
    expect(undone.body.received).toBe(0)
    expect((await manualEvents()).map((event) => event.code)).toEqual(['BOX_RECEIVED', 'BOX_RECEIVED_UNDONE'])
  })

  it('a box a person of the factory received: "factory", never a name', async () => {
    const officePerson = newId()
    await admin(
      `INSERT INTO "TrackingEvent" (id, "tenantId", "siteId", "partyId", "shipmentId", "parcelId", status, "carrierStatusCode", "occurredAt", "recordedAt", source, "createdById") SELECT $1, "tenantId", "siteId", "partyId", id, $2, 'DELIVERED', 'BOX_RECEIVED', now(), now(), 'MANUAL', $3 FROM "Shipment" WHERE id = $4`,
      [newId(), await parcelOf(2), officePerson, sh1()],
    )
    const read = await browsers.buyer.get(`${CODE}SEED-SH-0001-2`)
    expect(read.body.boxes.boxes[1].received.by).toEqual({ name: null, factory: true })
    expect(JSON.stringify(read.body)).not.toContain(officePerson)
  })

  it('the last box delivers the shipment; who pressed takes box and delivery back with one Undo; the other box stays received', async () => {
    const all = await browsers.buyer.post(`${boxesUrl()}/received`, {})
    expect(all.status, JSON.stringify(all.body)).toBe(200)
    expect(all.body).toMatchObject({ state: 'DELIVERED', received: 2, may: { undoHeld: null } })
    expect(await statusOf()).toBe('DELIVERED')
    const back = await browsers.buyer.post(`${boxesUrl()}/${await parcelOf(1)}/received/undo`, {})
    expect(back.status, JSON.stringify(back.body)).toBe(200)
    expect(back.body).toMatchObject({ state: 'ON_THE_WAY', received: 1, may: { held: null, undoHeld: null } })
    expect(back.body.boxes.map((box: Json) => box.received !== null)).toEqual([false, true])
    expect(await one(`SELECT status::text AS status, "deliveredAt" FROM "Shipment" WHERE id = $1`, [sh1()])).toEqual({ status: 'SHIPPED', deliveredAt: null })
    // The history says it with its reason, in the person's name.
    expect(await one(`SELECT reason, "actorId" = (SELECT id FROM "User" WHERE email = $2) AS own FROM "AuditLog" WHERE action = 'shipping.deliveryUndone' AND "recordId" = $1`, [sh1(), people.buyer])).toEqual({ reason: expect.stringMatching(/errore|mistake/), own: true })
  })

  it('a minute later taking it back is the factory\'s (409 in words)', async () => {
    expect((await browsers.buyer.post(`${boxesUrl()}/received`, {})).body).toMatchObject({ state: 'DELIVERED', received: 2 })
    h.clock.advance(61_000)
    expect((await browsers.buyer.get(`${CODE}SEED-SH-0001-1`)).body.boxes.may.undoHeld).toBe('DELIVERED')
    const undo = await browsers.buyer.post(`${boxesUrl()}/${await parcelOf(1)}/received/undo`, {})
    expect(undo.status).toBe(409)
    expect(undo.body.error.issues[0].path).toBe('refusal/DELIVERED')
    // Pressed twice: the same answer, nothing more.
    const events = (await manualEvents()).length
    expect((await browsers.buyer.post(`${boxesUrl()}/received`, {})).status).toBe(200)
    expect(await manualEvents()).toHaveLength(events)
  })
})

describe('a box scanned marks itself, the one that ends the delivery never', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** Made-up facts past the guards: the shipment on its way with nothing received, and this many boxes. */
  async function onItsWay(boxes: 1 | 2 | 3): Promise<void> {
    await admin('SET session_replication_role = replica')
    try {
      await admin(`UPDATE "Shipment" SET status = 'SHIPPED', "deliveredAt" = NULL WHERE id = $1`, [sh1()])
      await admin(`DELETE FROM "TrackingEvent" WHERE "shipmentId" = $1 AND source = 'MANUAL'`, [sh1()])
      await admin(`UPDATE "Parcel" SET seq = 90 + seq WHERE "shipmentId" = $1 AND seq < 90`, [sh1()])
      const own = await admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1 ORDER BY seq`, [sh1()])
      if (own.length < 3) {
        const id = newId()
        await admin(`INSERT INTO "Parcel" SELECT (jsonb_populate_record(p, jsonb_build_object('id', $2::text, 'seq', 93, 'sscc', NULL))).* FROM "Parcel" p WHERE p.id = $1`, [own[0]!.id, id])
        own.push({ id })
      }
      // The ones too many go.
      for (const [place, parcel] of own.entries()) await admin(`UPDATE "Parcel" SET seq = $2 WHERE id = $1`, [parcel.id, place + 1])
      await admin(`DELETE FROM "Parcel" WHERE "shipmentId" = $1 AND seq > $2`, [sh1(), boxes])
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }
  const scan = async (seq: number, browser = browsers.buyer) => browser.post(`${boxesUrl()}/${await parcelOf(seq)}/scanned`, {})

  it('three boxes: two mark themselves; the last waits, also scanned twice; one press ends the delivery', async () => {
    await onItsWay(3)
    expect((await scan(1)).body).toMatchObject({ state: 'ON_THE_WAY', received: 1 })
    // The same box scanned again changes nothing.
    expect((await scan(1)).body).toMatchObject({ received: 1 })
    expect((await scan(3)).body).toMatchObject({ state: 'ON_THE_WAY', received: 2 })
    for (let turn = 0; turn < 2; turn += 1) {
      const last = await scan(2)
      expect(last.status, JSON.stringify(last.body)).toBe(200)
      expect(last.body).toMatchObject({ state: 'ON_THE_WAY', received: 2, may: { receive: true, held: null } })
    }
    expect(await statusOf()).toBe('SHIPPED')
    expect(await manualEvents()).toHaveLength(2)
    expect((await browsers.buyer.post(`${boxesUrl()}/${await parcelOf(2)}/received`, {})).body).toMatchObject({ state: 'DELIVERED', received: 3 })
    expect(await statusOf()).toBe('DELIVERED')
  })

  it('two people scan the last two boxes at one moment: one marks itself, the other waits for a press', async () => {
    await onItsWay(2)
    const answers = await Promise.all([scan(1), scan(2)])
    expect(answers.map((answer) => answer.status)).toEqual([200, 200])
    expect(await manualEvents()).toHaveLength(1)
    expect(await statusOf()).toBe('SHIPPED')
  })

  it('one box: its page opened marks nothing, no day to pay starts; the press does', async () => {
    await onItsWay(1)
    expect((await scan(1)).body).toMatchObject({ state: 'ON_THE_WAY', received: 0, may: { receive: true } })
    expect(await manualEvents()).toEqual([])
    expect(await one(`SELECT status::text AS status, "deliveredAt" FROM "Shipment" WHERE id = $1`, [sh1()])).toEqual({ status: 'SHIPPED', deliveredAt: null })
    expect((await browsers.buyer.post(`${boxesUrl()}/${await parcelOf(1)}/received`, {})).body).toMatchObject({ state: 'DELIVERED', received: 1 })
  })
})

describe('through the factory\'s warehouse first', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('until Send on the brand marks nothing and is told so; no receipt of the factory\'s warehouse is shown', async () => {
    const warehouse = newId()
    await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind, address) VALUES ($1, $2, $3, 'SEED-WH4', 'Seed warehouse West', 'WAREHOUSE', jsonb_build_object('line1', 'Via Deposito 7', 'postalCode', '00000', 'city', 'Seedport', 'country', 'IT'))`, [warehouse, T, companyA])
    // Made-up facts past the guards: the shipment on its way again, through our warehouse.
    await admin('SET session_replication_role = replica')
    try {
      await admin(`UPDATE "Shipment" SET status = 'SHIPPED', "deliveredAt" = NULL WHERE id = $1`, [sh1()])
      await admin(
        `INSERT INTO "ShipmentWarehouseLeg" (id, "tenantId", "companyId", "siteId", "partyId", "shipmentId", "warehouseSiteId", "createdById") SELECT $1, s."tenantId", s."companyId", s."siteId", s."partyId", s.id, $2, $3 FROM "Shipment" s WHERE s.id = $4`,
        [newId(), warehouse, newId(), sh1()],
      )
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    const read = await browsers.buyer.get(`${CODE}SEED-SH-0001-1`)
    expect(read.body.boxes).toMatchObject({ state: 'TO_OUR_WAREHOUSE', received: 0, may: { held: 'AT_OUR_WAREHOUSE' } })
    const refused = await browsers.buyer.post(`${boxesUrl()}/received`, {})
    expect([refused.status, refused.body.error.issues[0].path]).toEqual([409, 'refusal/AT_OUR_WAREHOUSE'])
  })
})
