import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../../packages/factory-db/seed/agreed-prices'
import { customerOfferOf, readCatalogue } from '../portal-ordering/catalogue'
import { ownWithoutList } from '../portal-ordering/no-list'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../../../../../../packages/factory-db/seed/two-brands'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Answer, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-b-83 (F16, the lead's choice A, 12-05; prototype sheet.js:98, rec.js:118 / :372 / :378): every place that shows a line's Material
 * shows its LEATHER — read the way the price and Confirm read it — never its colourway; none: null ("Not decided yet"). On the local stack,
 * through the real app: P1's Buyer signed in to the portal by code, the office as an Owner of the ready-made roles. Every factory-db seed
 * (the Leather group Cowhide · Kangaroo, takes MATERIAL, offered by SEED-JKT-01 and SEED-JKT-02: seed/agreed-prices.ts; Seed Brand Two =
 * customer B with its order SEED-SO-B001 on its own label SEED-JKT-B2: seed/two-brands.ts); SEED-JKT-01 made active (as
 * choice-leather.pg). Every name, number and address is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/portal-orders/f16-leather`. Written, not run (the Owner's rule: checks at the end).
 *
 *   - S3 + S1  the office sheet's ORDER row: a confirmed line's leather by name (its MATERIAL option, the ONE reader), a line without one
 *              null; the office order page reads the same (the helper moved, views.ts: { valueId, name })
 *   - S4       the office sheet's DRAFT row: a CATALOGUE line's leather as Confirm reads it (its written leather), none null, a name no
 *              value of its style has null (never a guess); a described line keeps its words (owr-s5-f1011, Q1b: its leather by its
 *              bare name, "Kangaroo")
 *   - S5       the portal sheet's ORDER and DRAFT rows: the same leathers; no leather id anywhere in the answer
 *   - S6       the portal order page's lines: `material: { name }` or null — the name only
 *   - S7       the request reads (portal, the office's draft page: `leather: { name, valueId }` — s2-lines-tabs; the office's request page: the
 *              name) or null;
 *              `material` stays as it was (settle 4: the choice, else the colourway)
 *   - Confirm  an OLDER Sent line with only a choice (no leather written): every read shows its choice's leather, and Confirm takes it
 *   - BRAND    customer B's order line and draft line carry a leather of B's own: the office reads them; P1's portal sheet, order page
 *              and request reads never show B's rows, B's line ids or B's leather name — and P1's own lines still show P1's
 */

type Json = Record<string, any>
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'owr-b83-f16-leather'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
const sid = (key: string): string => seedUuid(NS, `owr-b83:${key}`)
/** Customer B's own MATERIAL group on its own label SEED-JKT-B2: one value, a name no other line in the tenant carries. */
const B_HIDES = { group: sid('option-group:B-HIDES'), ostrich: sid('option-value:B-HIDES:OSTRICH'), offer: sid('style-option:JKT-B2:B-HIDES'), name: 'Brand Two ostrich (made up)' }

let h: Harness
let seeded: AgreedPricesSeed
let brands: TwoBrandsSeed
const people = { buyer: 'bea.buyer@f16-leather.example.com' }
type Who = keyof typeof people | 'owner'
const browsers = {} as Record<Who, Browser>
let ownerId: string
const S = { jkt01: '', blk01: '', red01: '', jkt02: '', blk02: '', size01: '', blkB2: '' }
/** P1's order (a line in Cowhide, a line with none), its draft (Kangaroo · none · a name no value has · a described line), an older Sent line. */
const A = { orderId: '', orderLines: [] as string[], draftId: '', draftLines: [] as string[], customLineId: '', olderId: '', olderLineId: '' }
/** Customer B's order line and draft (written as the app's writers leave them; B's rows are never P1's). */
const B = { partyId: '', orderId: '', orderLineId: '', draftId: '', draftLineId: '' }

const today = () => businessDate(new Date())
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
let serial = 0
const call = (who: Who, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<Answer> =>
  browsers[who].send(method, url, method === 'GET' ? undefined : (body ?? {}), method === 'GET' ? {} : { headers: { 'idempotency-key': `owr-b83-key-${++serial}` } })
async function ok(who: Who, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(who, method, url, body)
  expect(answer.status, `${who} ${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const base = (id: string) => `/portal/order-requests/${id}`
const door = (id: string) => `/sales/order-requests/${id}`
const leatherChoice = (picked: string, options: string[], topic = 'Leather') => [{ topic, options, picked }]
/** The ONE office sheet row of a record (the newest changes come first: the page holds it). */
async function officeRow(life: 'all' | 'drafts' | 'incoming', partyId: string, id: string): Promise<Json> {
  const page = await ok('owner', 'GET', `/sales/orders/sheet?life=${life}&partyId=${partyId}&limit=100`)
  const row = (page.rows as Json[]).find((entry) => entry.id === id)
  expect(row, `office sheet ${life}: ${id}`).toBeDefined()
  return row!
}
/** P1's portal sheet (drafts too), searched by the PO number the record carries. */
const portalSheet = (q: string) => ok('buyer', 'GET', `/portal/sales-orders/sheet?chip=ALL&drafts=true&q=${encodeURIComponent(q)}`)
const materialsOf = (row: Json, lineIds: readonly string[]) => lineIds.map((lineId) => (row.lines as Json[]).find((line) => line.id === lineId)?.material)

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const key of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  return id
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

/** A draft of P1 started in the portal by the Buyer with catalogue lines of 2 pieces each: its id, version and line ids (in the order asked). */
async function draftWith(subject: string, customerRef: string, lines: { readonly styleId: string; readonly colourwayId: string; readonly size: string }[]): Promise<{ id: string; version: number; lineIds: string[] }> {
  const made = await ok('buyer', 'POST', '/portal/order-requests', { source: 'PICKER', subject, customerRef }, 201)
  const added = await ok('buyer', 'POST', `${base(made.request.id)}/lines`, { version: made.request.version, lines: lines.map((line) => ({ styleId: line.styleId, colourwayId: line.colourwayId, sizes: [{ size: line.size, quantity: 2 }] })) })
  const rows = lines.map((line) => (added.request.lines as Json[]).find((row) => row.style.id === line.styleId && row.colourway.id === line.colourwayId)!)
  return { id: made.request.id, version: added.request.version, lineIds: rows.map((row) => row.id as string) }
}

/** Today's prices taken (a leather moves a line's price), then sent by the Buyer: the request's version. */
async function sendAsBuyer(requestId: string, version: number): Promise<number> {
  const priced = await ok('buyer', 'POST', `${base(requestId)}/prices`, { version })
  const sent = await ok('buyer', 'POST', `${base(requestId)}/send`, { version: priced.request.version })
  expect(sent.request.status).toBe('SENT')
  return sent.request.version as number
}

/** A SENT line is frozen and a confirmed order's options are the office's: an older or another customer's state is put in place with the guards off. */
async function withGuardsOff(work: () => Promise<unknown>): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await work()
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}

beforeAll(async () => {
  h = await startHarness('owr_b83_f16') // a test database label holds at most 20 characters
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: h.database, namespace: NS })
  }
  seeded = await seedAgreedPrices({ db: h.database, namespace: NS }) // idempotent: the ids of the Leather group and the jackets
  brands = await seedTwoBrands({ db: h.database, namespace: NS }) // idempotent: customer B's ids
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    await client.portalSettings.upsert({ where: { id: P1 }, create: { id: P1, partyId: P1, portalOn: true }, update: { portalOn: true }, select: { id: true } })
  })
  await admin('UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1', [T])
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  browsers.buyer = await signedIn(people.buyer)
  const owner = await addUser(h, TENANT, { email: 'olga.owner@f16-leather.example.com', role: 'owner' })
  ownerId = owner.id
  browsers.owner = new Browser(h.app)
  expect((await browsers.owner.signIn(NS, owner.email, owner.password)).status).toBe(200)
  await enrolTotp(h, browsers.owner)

  S.jkt01 = seeded.styles.jkt01
  S.jkt02 = seeded.styles.jkt02
  S.blk01 = seedUuid(NS, 'product:colourway:JKT-01:BLK')
  S.red01 = seedUuid(NS, 'product:colourway:JKT-01:RED')
  S.blk02 = (await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [T, S.jkt02])).id
  S.blkB2 = (await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [T, brands.styleId])).id
  await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1`, [S.jkt01])
  S.size01 = (await admin<{ size: string }>(`SELECT DISTINCT size FROM "Variant" WHERE "styleId" = $1 AND "colourwayId" = ANY($2::uuid[]) AND status = 'ACTIVE' GROUP BY size HAVING count(DISTINCT "colourwayId") = 2 ORDER BY size`, [S.jkt01, [S.blk01, S.red01]]))[0]!.size
  h.clock.set(new Date(Date.now() - 2_000))

  // ---- P1's order: line 1 in Cowhide (its choice, written as its leather, carried by Confirm as its MATERIAL option), line 2 none.
  const toOrder = await draftWith('Made-up F16 order', 'PO-F16-ORDER', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }, { styleId: S.jkt01, colourwayId: S.red01, size: S.size01 }])
  const cow = await ok('buyer', 'PUT', `${base(toOrder.id)}/lines/${toOrder.lineIds[0]}`, { version: toOrder.version, choices: leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']) })
  const sentOrder = await sendAsBuyer(toOrder.id, cow.request.version)
  await ok('owner', 'POST', `${door(toOrder.id)}/accept`, { version: sentOrder, as: 'ORDER' })
  A.orderId = (await one<{ id: string }>('SELECT "salesOrderId" AS id FROM "PortalOrderRequest" WHERE id = $1', [toOrder.id])).id
  A.orderLines = (await admin<{ id: string }>('SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq', [A.orderId])).map((row) => row.id)

  // ---- P1's draft: Kangaroo (its leather) · nothing picked · "Suede" (no value of SEED-JKT-02's has that name) · a described line.
  const draft = await draftWith('Made-up F16 draft', 'PO-F16-DRAFT', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }, { styleId: S.jkt01, colourwayId: S.red01, size: S.size01 }, { styleId: S.jkt02, colourwayId: S.blk02, size: '50' }])
  A.draftId = draft.id
  A.draftLines = draft.lineIds
  const kangaroo = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${draft.lineIds[0]}`, { version: draft.version, choices: leatherChoice('Kangaroo', ['Cowhide', 'Kangaroo']) })
  const suede = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${draft.lineIds[2]}`, { version: kangaroo.request.version, choices: leatherChoice('Suede', ['Suede', 'Cowhide'], 'Material') })
  const custom = await ok('buyer', 'POST', `${base(draft.id)}/custom-lines`, { version: suede.request.version, line: { description: 'Made-up gloves', quantity: 2, choices: leatherChoice('Kangaroo', ['Cowhide', 'Kangaroo'], 'Material') } })
  A.customLineId = custom.request.customLines[0].id

  // ---- An OLDER Sent line: its Cowhide choice, no leather written (as before owr-b-78).
  const older = await draftWith('Made-up F16 older order', 'PO-F16-OLDER', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
  A.olderId = older.id
  A.olderLineId = older.lineIds[0]!
  const picked = await ok('buyer', 'PUT', `${base(older.id)}/lines/${A.olderLineId}`, { version: older.version, choices: leatherChoice('cowhide', ['cowhide', 'Kangaroo']) })
  await sendAsBuyer(older.id, picked.request.version)
  await withGuardsOff(() => admin('UPDATE "PortalOrderRequestLine" SET "materialValueId" = NULL WHERE id = $1', [A.olderLineId]))

  // ---- Customer B (Seed Brand Two): a MATERIAL group of its own label, its order line in it, and a draft line in it.
  B.partyId = brands.second.partyId
  B.orderId = brands.second.salesOrderId
  B.orderLineId = brands.salesOrderLineId
  B.draftId = sid('request:B-DRAFT')
  B.draftLineId = sid('request-line:B-DRAFT:1')
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: ownerId }, async (client) => {
    await client.optionGroup.create({ data: { id: B_HIDES.group, code: 'OWR-B83-B-HIDES', name: 'Made-up Brand Two hides', nameI18n: { it: 'Pelli inventate di Brand Two', en: 'Made-up Brand Two hides' }, description: 'Made-up hides of Seed Brand Two only.', kind: 'SINGLE', minPicks: 0, maxPicks: 1, takes: 'MATERIAL', createdById: ownerId }, select: { id: true } })
    await client.optionValue.create({ data: { id: B_HIDES.ostrich, groupId: B_HIDES.group, code: 'B83-OSTRICH', name: B_HIDES.name, nameI18n: { it: B_HIDES.name, en: B_HIDES.name }, seq: 1, createdById: ownerId }, select: { id: true } })
    await client.styleOptionGroup.create({ data: { id: B_HIDES.offer, styleId: brands.styleId, groupId: B_HIDES.group, seq: 91, status: 'ACTIVE', createdById: ownerId }, select: { id: true } })
  })
  await withGuardsOff(async () => {
    await admin(`INSERT INTO "SalesOrderLineOption" (id, "tenantId", "lineId", "partyId", "groupId", "valueId") VALUES ($1, $2, $3, $4, $5, $6)`, [sid('line-option:B'), T, B.orderLineId, B.partyId, B_HIDES.group, B_HIDES.ostrich])
    await admin(`INSERT INTO "PortalOrderRequest" (id, "tenantId", "companyId", "partyId", status, subject, "customerRef") VALUES ($1, $2, $3, $4, 'DRAFT', 'Made-up Brand Two draft', 'PO-F16-B')`, [B.draftId, T, companyA, B.partyId])
    await admin(`INSERT INTO "PortalOrderRequestLine" (id, "tenantId", "partyId", "requestId", seq, "styleId", "colourwayId", kind, "materialValueId") VALUES ($1, $2, $3, $4, 1, $5, $6, 'CATALOGUE', $7)`, [B.draftLineId, T, B.partyId, B.draftId, brands.styleId, S.blkB2, B_HIDES.ostrich])
  })
}, 900_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-b-83 F16: every Material shows the LEATHER', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('S3 + S1: the office sheet\'s ORDER row says each line\'s leather (Cowhide · null), as the office order page reads it', async () => {
    const row = await officeRow('all', P1, A.orderId)
    expect(materialsOf(row, A.orderLines)).toEqual(['Cowhide', null])
    // The office order page: the helper moved (pricing/agreed-or-list orderLineLeatherNames), the answer as it was ({ valueId, name }).
    const page = await ok('owner', 'GET', `/sales/orders/${A.orderId}`)
    expect(A.orderLines.map((lineId) => (page.order.lines as Json[]).find((line) => line.id === lineId)!.material)).toEqual([{ valueId: seeded.leather.cow, name: 'Cowhide' }, null])
  })

  it('S4: the office sheet\'s DRAFT row — a catalogue line\'s leather as Confirm reads it, none and an unknown name null; a described line keeps its words', async () => {
    const row = await officeRow('drafts', P1, A.draftId)
    expect(materialsOf(row, A.draftLines)).toEqual(['Kangaroo', null, null])
    // owr-s5-f1011 (pin moved; row 38): the lead's Q1b — a custom line's leather by its bare name, as the portal sheet (S5) says it.
    expect(materialsOf(row, [A.customLineId])).toEqual(['Kangaroo'])
  })

  it('S5: the portal sheet\'s ORDER and DRAFT rows say the same leathers, and no leather id anywhere', async () => {
    const orders = await portalSheet('PO-F16-ORDER')
    const order = (orders.items as Json[]).find((entry) => entry.id === A.orderId)!
    expect(materialsOf(order, A.orderLines)).toEqual(['Cowhide', null])
    const drafts = await portalSheet('PO-F16-DRAFT')
    const draft = (drafts.items as Json[]).find((entry) => entry.id === A.draftId)!
    expect(materialsOf(draft, A.draftLines)).toEqual(['Kangaroo', null, null])
    // A described line keeps its words (settle 4: its "Material" choice).
    expect(materialsOf(draft, [A.customLineId])).toEqual(['Kangaroo'])
    for (const answer of [orders, drafts]) for (const valueId of [seeded.leather.cow, seeded.leather.kangaroo]) expect(JSON.stringify(answer)).not.toContain(valueId)
  })

  it('what the customer may still be asked: a leather only while there is one to choose, nothing once the factory works on the line', async () => {
    const asked = async (lineIds: readonly string[] = A.orderLines): Promise<unknown[]> => {
      const row = ((await portalSheet('PO-F16-ORDER')).items as Json[]).find((entry) => entry.id === A.orderId)!
      return lineIds.map((lineId) => (row.lines as Json[]).find((line) => line.id === lineId)!.toTell)
    }
    // Two leathers to choose from: the line without one is asked, the line with one is not.
    expect(await asked()).toEqual([[], ['leather']])
    // One leather left: there is no answer to give, so nothing is asked.
    await withGuardsOff(() => h.db.admin.query(`UPDATE "OptionValue" SET status = 'ARCHIVED' WHERE id = $1`, [seeded.leather.kangaroo]))
    try {
      expect(await asked()).toEqual([[], []])
    } finally {
      await withGuardsOff(() => h.db.admin.query(`UPDATE "OptionValue" SET status = 'ACTIVE' WHERE id = $1`, [seeded.leather.kangaroo]))
    }
    expect(await asked()).toEqual([[], ['leather']])
    // On a work order: a draft of one still leaves the choice, a released one does not.
    const workOrderId = newId()
    await withGuardsOff(async () => {
      await h.db.admin.query(`INSERT INTO "WorkOrder" SELECT (jsonb_populate_record(NULL::"WorkOrder", to_jsonb(w) || jsonb_build_object('id', $2::text, 'number', 'F16-WO-1', 'batchNumber', 'F16-BATCH-1', 'status', 'DRAFT'))).* FROM "WorkOrder" w WHERE w."tenantId" = $1 AND w.kind <> 'REPAIR' ORDER BY w.id LIMIT 1`, [T, workOrderId])
      await h.db.admin.query(`INSERT INTO "WorkOrderSize" SELECT (jsonb_populate_record(NULL::"WorkOrderSize", to_jsonb(l) || jsonb_build_object('id', $2::text, 'workOrderId', $3::text, 'salesOrderLineId', $4::text, 'partyId', $5::text))).* FROM "WorkOrderSize" l WHERE l."tenantId" = $1 ORDER BY l.id LIMIT 1`, [T, newId(), workOrderId, A.orderLines[1], P1])
    })
    expect(await asked()).toEqual([[], ['leather']])
    // Started, made and closed (packed, shipped: a shipped piece is always one of a work order): the question is over, and stays over.
    for (const status of ['RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED']) {
      await withGuardsOff(() => h.db.admin.query(`UPDATE "WorkOrder" SET status = $2::"WorkOrderStatus" WHERE id = $1`, [workOrderId, status]))
      expect(await asked(), status).toEqual([[], []])
    }
    await withGuardsOff(async () => {
      await h.db.admin.query('DELETE FROM "WorkOrderSize" WHERE "workOrderId" = $1', [workOrderId])
      await h.db.admin.query('DELETE FROM "WorkOrder" WHERE id = $1', [workOrderId])
    })
  })

  it('a company that never had a price list: a customer sees only what is its own, with the price to follow; an old list, a gap day or another\'s list opens nothing', async () => {
    const list = async (): Promise<Json[]> => (await ok('buyer', 'GET', '/portal/catalogue')).styles as Json[]
    const offered = (rows: Json[]) => rows.filter((row) => !row.worksOnIt).map((row) => row.id as string)
    const jacket = async () => offered(await list()).includes(S.jkt01)
    /** What the other customer would be offered (no person of it signs in here). */
    const ofTheOther = async () => [...(await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => ownWithoutList(client, { companyId: companyA, partyId: B.partyId, day: today() })))]
    const offerOf = (partyId: string) => h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => customerOfferOf(client, { companyId: companyA, partyId, day: today() }))
    const set = (sql: string, values: unknown[]) => withGuardsOff(() => h.db.admin.query(sql, values))
    const before = offered(await list())
    const revision = await one<{ id: string; status: string }>(`SELECT id, status::text FROM "StyleRevision" WHERE "styleId" = $1 ORDER BY revision DESC LIMIT 1`, [S.jkt01])
    const style = await one<{ brand: string | null }>('SELECT "brandPartyId" AS brand FROM "Style" WHERE id = $1', [S.jkt01])
    const agreed = (await admin<{ id: string }>('SELECT id FROM "AgreedPrice" WHERE "tenantId" = $1 AND "partyId" = $2 AND "styleId" = $3', [T, P1, S.jkt01])).map((row) => row.id)
    const own = (await admin<{ id: string }>('SELECT id FROM "SalesOrderLine" WHERE "tenantId" = $1 AND "partyId" = $2 AND "styleId" = $3 AND NOT "takenOut"', [T, P1, S.jkt01])).map((row) => row.id)
    const theirs = await one<{ styleId: string }>(`SELECT "styleId" FROM "SalesOrderLine" WHERE id = $1`, [B.orderLineId])
    const versions = (await admin<{ id: string }>(`SELECT id FROM "PriceListVersion" WHERE "tenantId" = $1 AND status = 'ACTIVE'`, [T])).map((row) => row.id)
    expect([agreed.length > 0, own.length > 0, versions.length > 0], 'the seed has an agreed price, an order and lists').toEqual([true, true, true])
    const setLabel = (brand: string | null) => set('UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1', [S.jkt01, brand])
    const setBought = (bought: boolean) => set('UPDATE "SalesOrderLine" SET "takenOut" = $2 WHERE id = ANY($1::uuid[])', [own, !bought])
    const setTheirs = (styleId: string) => set('UPDATE "SalesOrderLine" SET "styleId" = $2 WHERE id = $1', [B.orderLineId, styleId])
    // A list drafted, never in force. An agreed price is a sale of its own, list or no list: here this customer has none for the jacket.
    await set(`UPDATE "PriceListVersion" SET status = 'DRAFT' WHERE id = ANY($1::uuid[])`, [versions])
    await set(`UPDATE "StyleRevision" SET status = 'RELEASED' WHERE id = $1`, [revision.id])
    await set('UPDATE "AgreedPrice" SET "styleId" = $2 WHERE id = ANY($1::uuid[])', [agreed, newId()])
    const [listId, versionId] = [newId(), newId()]
    try {
      await setBought(false)
      await setLabel(null)
      expect(await jacket(), 'no label, nobody has to do with it: offered to nobody by itself').toBe(false)
      await setTheirs(S.jkt01)
      expect(await jacket(), 'no label, another customer ordered it').toBe(false)
      expect(await ofTheOther(), 'they keep what they ordered').toContain(S.jkt01)
      // Bought before and without a label: it stays, for both of two customers who have it.
      await setBought(true)
      expect(await jacket()).toBe(true)
      expect(await ofTheOther()).toContain(S.jkt01)
      await setTheirs(theirs.styleId)
      expect(await ofTheOther()).not.toContain(S.jkt01)
      // Made for this customer: offered, and ordered like any other, its price to follow. Never what was made for another.
      await setBought(false)
      await setLabel(P1)
      const rows = await list()
      expect(offered(rows)).toContain(S.jkt01)
      expect(rows.find((row) => row.id === S.jkt01)).toMatchObject({ agreed: null, ownLabel: true })
      expect(JSON.stringify(rows)).not.toContain(brands.styleId)
      const draft = await draftWith('Made-up order without prices', 'PO-F16-NOPRICE', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
      expect((((await ok('buyer', 'GET', base(draft.id))).request.lines as Json[])[0]!).style.id).toBe(S.jkt01)
      expect(await offerOf(P1), 'the office reads: they see only their own products').toBe('OWN')
      // Any list that was in force, here another customer's: the lists say what is sold, also on a day between two lists and when it is archived.
      await set(`INSERT INTO "PriceList" (id, "tenantId", code, name, kind) VALUES ($1, $2, 'F16-THEIRS', 'Made-up list of the other customer', 'CUSTOMER')`, [listId, T])
      await set(`INSERT INTO "PriceListVersion" (id, "tenantId", "listId", revision, status, "validFrom") VALUES ($1, $2, $3, 1, 'ACTIVE', '2020-01-01')`, [versionId, T, listId])
      expect(await jacket(), 'a list whose only price was taken back again says nothing of what is sold').toBe(true)
      expect(await offerOf(P1)).toBe('OWN')
      await set(`INSERT INTO "PriceListEntry" (id, "tenantId", "versionId", "styleId", "unitPrice") VALUES ($1, $2, $3, $4, 100)`, [newId(), T, versionId, brands.styleId])
      expect(await jacket()).toBe(false)
      expect(await offerOf(P1), 'the office reads: nothing is offered to them, now that another customer has a list').toBe('NOTHING')
      // Made ready for a later day: until that day nothing is closed.
      await set(`UPDATE "PriceListVersion" SET "validFrom" = '2099-01-01' WHERE id = $1`, [versionId])
      expect(await jacket(), 'a list for a later day closes nothing today').toBe(true)
      expect(await offerOf(P1)).toBe('OWN')
      await set(`UPDATE "PriceListVersion" SET "validFrom" = '2020-01-01', "validTo" = '2020-12-31' WHERE id = $1`, [versionId])
      expect(await jacket(), 'a gap day opens nothing').toBe(false)
      await set(`UPDATE "PriceList" SET status = 'ARCHIVED' WHERE id = $1`, [listId])
      expect(await jacket()).toBe(false)
    } finally {
      await set('DELETE FROM "PriceListEntry" WHERE "versionId" = $1', [versionId])
      await set('DELETE FROM "PriceListVersion" WHERE id = $1', [versionId])
      await set('DELETE FROM "PriceList" WHERE id = $1', [listId])
      await set('UPDATE "AgreedPrice" SET "styleId" = $2 WHERE id = ANY($1::uuid[])', [agreed, S.jkt01])
      await setTheirs(theirs.styleId)
      await setBought(true)
      await setLabel(style.brand)
      await set(`UPDATE "StyleRevision" SET status = $2::"StyleRevisionStatus" WHERE id = $1`, [revision.id, revision.status])
      await set(`UPDATE "PriceListVersion" SET status = 'ACTIVE' WHERE id = ANY($1::uuid[])`, [versions])
    }
    expect(offered(await list())).toEqual(before)
  })

  it('a product another customer ordered and nobody labelled: at the customer\'s door neither it nor its leather is read, and no price is asked for it; the office picks it', async () => {
    const ref = { styleId: brands.styleId, materialValueId: B_HIDES.ostrich }
    const label = (partyId: string | null) => withGuardsOff(() => h.db.admin.query('UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1', [brands.styleId, partyId]))
    const sheet = async () => ok('buyer', 'GET', '/portal/pricing/agreed')
    const named = async () => ((await ok('buyer', 'GET', base(A.draftId))).request.materials as Json[]).map((material) => material.name as string)
    const code = (await one<{ code: string }>('SELECT code FROM "Style" WHERE id = $1', [brands.styleId])).code
    await label(null)
    try {
      const read = await sheet()
      expect((read.sheet.choices as Json[]).map((choice) => choice.styleId), 'its own products may still be asked').toContain(S.jkt01)
      expect(JSON.stringify(read)).not.toContain(brands.styleId)
      for (const word of [B_HIDES.name, code]) expect(JSON.stringify(read), word).not.toContain(word)
      expect(await named()).toEqual(expect.arrayContaining(['Cowhide', 'Kangaroo']))
      expect(await named()).not.toContain(B_HIDES.name)
      for (const [url, body] of [['/portal/pricing/agreed/rows', { year: read.year, ref }], ['/portal/pricing/agreed/asks', { year: read.year, cells: [{ ref, stepId: read.sheet.steps[0].id }] }]] as const) {
        const answer = await browsers.buyer.post(url, body)
        expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(400)
        expect(JSON.stringify(answer.body)).not.toContain(B_HIDES.name)
      }
      const office = await ok('owner', 'GET', `/pricing/agreed?year=${read.year}&partyId=${P1}`)
      expect((office.sheets[0].choices as Json[]).map((choice) => choice.styleId), 'the office may agree a price for it, or label it').toContain(brands.styleId)
      // Labelled for this customer: read and asked like its others.
      await label(P1)
      expect(((await sheet()).sheet.choices as Json[]).map((choice) => choice.styleId)).toContain(brands.styleId)
      expect(await named()).toContain(B_HIDES.name)
    } finally {
      await label(B.partyId)
    }
    expect(JSON.stringify(await sheet())).not.toContain(brands.styleId)
  })

  it('ticked "For every customer": every customer finds it and may ask for it, with the price to follow, and reads nothing of who ordered it; taken away, what is ordered stays', async () => {
    const set = (sql: string, values: unknown[]) => withGuardsOff(() => h.db.admin.query(sql, values))
    const of = async (partyId: string) => h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => (await readCatalogue(client, { companyId: companyA, partyId, day: today() })).styles.get(brands.styleId) ?? null)
    const list = async () => ((await ok('buyer', 'GET', '/portal/catalogue')).styles as Json[]).find((row) => row.id === brands.styleId && !row.worksOnIt) ?? null
    const was = await one<{ brand: string | null; status: string }>('SELECT "brandPartyId"::text AS brand, status::text FROM "Style" WHERE id = $1', [brands.styleId])
    // Made-up: the product is made in one size (the seed gives it none).
    const size = (await one<{ size: string }>('SELECT sizes[1] AS size FROM "Style" WHERE id = $1', [brands.styleId])).size
    const variant = newId()
    await admin('INSERT INTO "Variant" (id, "tenantId", "styleId", "colourwayId", size, sku) VALUES ($1, $2, $3, $4, $5, $6)', [variant, T, brands.styleId, S.blkB2, size, 'SEED-F16-EVERY'])
    // Another customer ordered it, nobody labelled it, no list names it for this customer.
    await set(`UPDATE "Style" SET "brandPartyId" = NULL, status = 'ACTIVE' WHERE id = $1`, [brands.styleId])
    try {
      expect(await list(), 'not ticked: not found').toBeNull()
      // The office reads beside the tick that one customer alone has it until now: it may be theirs, with a label somebody forgot.
      const beside = async () => (await ok('owner', 'GET', `/product/styles/${brands.styleId}/private-label`)).privateLabel.everyCustomer
      const theirs = await one<{ name: string }>('SELECT coalesce(nullif(trim("tradeName"), \'\'), "legalName") AS name FROM "Party" WHERE id = $1', [B.partyId])
      expect((await beside()).only).toEqual({ name: theirs.name })
      await set('UPDATE "Style" SET "forEveryCustomer" = true WHERE id = $1', [brands.styleId])
      const seen = await list()
      expect(seen).not.toBeNull()
      expect(seen).toMatchObject({ ownLabel: false, agreed: null })
      expect((await of(P1))!.colourways.some((colour) => colour.available && colour.price === null), 'it can be asked; no list and no agreed price: no price is said').toBe(true)
      // Nothing of the customer who ordered it, in no answer of this customer.
      const other = await one<{ code: string; name: string }>('SELECT code, "legalName" AS name FROM "Party" WHERE id = $1', [B.partyId])
      const answers = JSON.stringify([await ok('buyer', 'GET', '/portal/catalogue'), await ok('buyer', 'GET', `/portal/catalogue/${brands.styleId}`)])
      for (const secret of [B.partyId, other.code, other.name, B.orderId]) expect(answers, secret).not.toContain(secret)
      // Ordered while it was ticked; taken away: found no more, and the order keeps its line.
      const draft = await draftWith('Made-up order of a product for everybody', 'PO-F16-EVERY', [{ styleId: brands.styleId, colourwayId: S.blkB2, size }])
      const line = async () => ((await ok('buyer', 'GET', base(draft.id))).request.lines as Json[])[0]!
      expect((await line()).problems).toEqual([])
      expect((await beside()).only, 'two customers have it now').toBeNull()
      await set('UPDATE "Style" SET "forEveryCustomer" = false WHERE id = $1', [brands.styleId])
      expect(await list()).toBeNull()
      expect((await line()).style.id).toBe(brands.styleId)
      // A brand's own product is never everybody's, whatever stands in the row: the door asks it too.
      await set('UPDATE "Style" SET "forEveryCustomer" = false, "brandPartyId" = $2 WHERE id = $1', [brands.styleId, B.partyId])
      expect(await of(P1)).toBeNull()
    } finally {
      await set('UPDATE "Style" SET "forEveryCustomer" = false, "brandPartyId" = $2, status = $3::"StyleStatus" WHERE id = $1', [brands.styleId, was.brand, was.status])
    }
  })

  it('their own row of the sheet may always be asked: a price for next year only, of a product nobody labelled', async () => {
    const year = Number(today().slice(0, 4)) + 1
    const ref = { styleId: brands.styleId, materialValueId: B_HIDES.ostrich }
    const label = (partyId: string | null) => withGuardsOff(() => h.db.admin.query('UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1', [brands.styleId, partyId]))
    await label(null)
    try {
      const steps = ((await ok('owner', 'GET', `/pricing/agreed?year=${year}&partyId=${P1}`)).sheets[0].steps as Json[])
      const given = await browsers.owner.send('PUT', '/pricing/agreed/cells', { year, partyId: P1, ref, stepId: steps[0]!.id, price: '310', version: null })
      expect(given.status, JSON.stringify(given.body)).toBeLessThan(300)
      const sheet = (await ok('buyer', 'GET', `/portal/pricing/agreed?year=${year}`)).sheet
      expect((sheet.rows as Json[]).some((row) => row.styleId === brands.styleId)).toBe(true)
      expect((sheet.choices as Json[]).some((choice) => choice.styleId === brands.styleId)).toBe(true)
      // With others in one ask: one row of it stops nothing.
      const own = (sheet.rows as Json[]).find((row) => row.styleId !== brands.styleId && row.materialValueId !== null)
      const cells = [ref, ...(own ? [{ styleId: own.styleId, materialValueId: own.materialValueId }] : [])].map((cell) => ({ ref: cell, stepId: (sheet.steps as Json[]).at(-1)!.id }))
      const asked = await browsers.buyer.post('/portal/pricing/agreed/asks', { year, cells })
      expect(asked.status, JSON.stringify(asked.body)).toBe(200)
    } finally {
      await label(B.partyId)
    }
  })

  it('S6: the portal order page\'s lines carry `material: { name }` or null — the name only, never its id', async () => {
    const record = await ok('buyer', 'GET', `/portal/sales-orders/${A.orderId}`)
    const materials = A.orderLines.map((lineId) => (record.lines as Json[]).find((line) => line.id === lineId)!.material)
    expect(materials).toEqual([{ name: 'Cowhide' }, null])
    for (const valueId of [seeded.leather.cow, seeded.leather.kangaroo]) expect(JSON.stringify(record)).not.toContain(valueId)
  })

  it('S7: the request reads say the leather or null (portal and the office\'s draft page: its name and value id; the office\'s request page: the name); `material` as it was', async () => {
    const portal = await ok('buyer', 'GET', base(A.draftId))
    const office = await ok('owner', 'GET', `${door(A.draftId)}/draft`)
    for (const answer of [portal, office]) {
      const lines = A.draftLines.map((lineId) => (answer.request.lines as Json[]).find((line) => line.id === lineId)!)
      // s2-lines-tabs (PR 4; pin moved from the name alone): + the value's id, which the agreed prices' "Ask for a price" names it by.
      expect(lines.map((line) => line.leather)).toEqual([{ name: 'Kangaroo', valueId: seeded.leather.kangaroo }, null, null])
      // settle 4 unchanged: the material choice, else the colourway's name.
      expect(lines.map((line) => line.material)).toEqual(['Kangaroo', lines[1]!.colourway.name, 'Suede'])
      const custom = (answer.request.customLines as Json[]).find((line) => line.id === A.customLineId)!
      expect([custom.leather, custom.material]).toEqual([null, 'Kangaroo'])
    }
    // The office's request page (GET /sales/order-requests/:id): the same leathers.
    const page = await ok('owner', 'GET', door(A.draftId))
    expect(A.draftLines.map((lineId) => (page.request.lines as Json[]).find((line) => line.id === lineId)!.leather)).toEqual([{ name: 'Kangaroo' }, null, null])
    // The portal's leather: its own line's name and value id (one of the draft's leathers to pick), nothing more.
    for (const line of portal.request.lines as Json[]) if (line.leather) expect(Object.keys(line.leather).sort()).toEqual(['name', 'valueId'])
    expect((portal.request.materials as Json[]).map((material) => material.id)).toContain(seeded.leather.kangaroo)
  })

  it('Confirm: an OLDER Sent line with only its choice shows its choice\'s leather everywhere, and Confirm takes that same leather', async () => {
    expect((await one<{ leather: string | null }>('SELECT "materialValueId" AS leather FROM "PortalOrderRequestLine" WHERE id = $1', [A.olderLineId])).leather).toBeNull()
    const portal = await ok('buyer', 'GET', base(A.olderId))
    expect((portal.request.lines as Json[]).find((line) => line.id === A.olderLineId)!.leather).toEqual({ name: 'Cowhide', valueId: seeded.leather.cow })
    const page = await ok('owner', 'GET', door(A.olderId))
    expect((page.request.lines as Json[]).find((line) => line.id === A.olderLineId)!.leather).toEqual({ name: 'Cowhide' })
    expect(materialsOf(await officeRow('incoming', P1, A.olderId), [A.olderLineId])).toEqual(['Cowhide'])
    const sheet = await portalSheet('PO-F16-OLDER')
    expect(materialsOf((sheet.items as Json[]).find((entry) => entry.id === A.olderId)!, [A.olderLineId])).toEqual(['Cowhide'])
    // Confirm reads it the same way (office.ts orderBodyOf): the order line's MATERIAL option is Cowhide.
    await ok('owner', 'POST', `${door(A.olderId)}/accept`, { version: page.request.version, as: 'ORDER' })
    const leathers = await admin<{ valueId: string }>(
      `SELECT o."valueId" FROM "SalesOrderLineOption" o JOIN "OptionGroup" g ON g."tenantId" = o."tenantId" AND g.id = o."groupId"
        JOIN "SalesOrderLine" l ON l.id = o."lineId" JOIN "PortalOrderRequest" r ON r."salesOrderId" = l."orderId" WHERE r.id = $1 AND g.takes::text = 'MATERIAL'`,
      [A.olderId],
    )
    expect(leathers.map((row) => row.valueId)).toEqual([seeded.leather.cow])
  })

  it('BRAND: B\'s leather reaches the office; P1\'s portal sheet, order page and request reads never show B\'s rows, line ids or leather — and P1\'s still show P1\'s', async () => {
    // The office reads every customer's: B's order line and draft line in B's own leather.
    expect(materialsOf(await officeRow('all', B.partyId, B.orderId), [B.orderLineId])).toEqual([B_HIDES.name])
    expect(materialsOf(await officeRow('drafts', B.partyId, B.draftId), [B.draftLineId])).toEqual([B_HIDES.name])
    // P1's portal: the whole sheet (every chip, drafts too), its order page and its request reads.
    const sheet = await ok('buyer', 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')
    const record = await ok('buyer', 'GET', `/portal/sales-orders/${A.orderId}`)
    const request = await ok('buyer', 'GET', base(A.draftId))
    for (const answer of [sheet, record, request]) {
      const text = JSON.stringify(answer)
      for (const word of [B.orderId, B.orderLineId, B.draftId, B.draftLineId, B_HIDES.ostrich, B_HIDES.name]) expect(text).not.toContain(word)
    }
    // B's records are unknown to P1 (never "forbidden": not found).
    expect((await call('buyer', 'GET', `/portal/sales-orders/${B.orderId}`)).status).toBe(404)
    expect((await call('buyer', 'GET', base(B.draftId))).status).toBe(404)
    // P1's own lines keep P1's leathers.
    expect(A.orderLines.map((lineId) => (record.lines as Json[]).find((line) => line.id === lineId)!.material)).toEqual([{ name: 'Cowhide' }, null])
    expect(A.draftLines.map((lineId) => (request.request.lines as Json[]).find((line) => line.id === lineId)!.leather)).toEqual([{ name: 'Kangaroo', valueId: seeded.leather.kangaroo }, null, null])
  })
})
