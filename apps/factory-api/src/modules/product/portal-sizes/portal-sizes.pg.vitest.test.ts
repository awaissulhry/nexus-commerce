import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seed as seedSizesDepth, type SizesDepthSeed } from '../../../../../../packages/factory-db/seed/sizes-depth'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { sheetFactsOf, sheetPaper, type SheetFacts } from '@nexus/factory-domain/product/sheet/paper'
import { materialsOf, portalSheetFor } from '../sheet/sheet'
import { measurementSheetsOf, millimetres, portalSizesFor, protectorZones, sheetAnswerOf } from './sizes'
import { ordersWith } from '../../sales/portal-ordering/catalogue-pictures'

/**
 * owb-pd4s s.3 (S4 products; design § 5q "Customer"): the customer's product Sizes — GET /portal/catalogue/:styleId/sizes — on a
 * throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security and the part rule are real), the core,
 * pricing and sizes seeds: SEED-JKT-01 (P1's own label, a DRAFT style priced by P1's list; revision 1 a DRAFT with its live spec —
 * chest width, back length, sleeve length for 50, 52, 54 — and its shoulder (level 2), back and elbow (level 1) protectors) and
 * SEED-JKT-02 (P1's own label, released). The read is the route's own function (portalSizesFor), in the tenant's scope as the
 * person, as the portal's inTenant runs it (a portal session needs the sign-in flow: the route itself is checked for its walls).
 *   - brand wall: customer B (P3) gets nothing for customer A's design (the route's 404), whatever its state
 *   - only the newest RELEASED revision: a draft revision's numbers never appear (none before the release; a later draft changes
 *     nothing)
 *   - no cost, price, revision, route, worker or tolerance key in the answer
 * Every code is made up. Not run in the build (Owner rule: checks at the end).
 */

type Json = Record<string, any>

const NS = 'owb-pd4s-portal-sizes'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const companyA = idOf('company:A')
const P1 = idOf('party:P1')
const P3 = idOf('party:P3')
const jkt01 = idOf('product:style:JKT-01')
const user = newId()
const today = businessDate(new Date())

const grant = (permissions: Grant['permissions']): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const SESSIONS: Record<string, SessionContext> = {
  office: { audience: 'office', tenantId: tenant, actorId: user, grants: [grant(['product.styles.view', 'product.bom.view', 'portal.catalogue.view'])] },
  // A partner context without a portal session (the portal's sign-in makes one): the route's portal reader refuses it.
  partner: { audience: 'partner', tenantId: tenant, actorId: newId(), partyId: P1, grants: [grant(['portal.catalogue.view'])] },
}

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let sizes: SizesDepthSeed

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (set-up only: a release only time reaches). */
async function replica(text: string, values: unknown[]): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query(text, values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}
/** The Sizes of a style for a customer, read as the route reads it (the tenant's scope, as the person). */
const read = (partyId: string, styleId: string, locale = 'en') =>
  database.withScope({ audience: 'office', tenantId: tenant, actorId: user }, (client) => portalSizesFor(client, { companyId: companyA, partyId, day: today, styleId, locale }))
/** owr-s4-20c: the customer's sheet PDF's own read (the route's function), as the PDF route reads it. */
const pdfRead = (partyId: string, styleId: string, locale: string | null = 'en') =>
  database.withScope({ audience: 'office', tenantId: tenant, actorId: user }, (client) => portalSheetFor(client, { companyId: companyA, partyId, day: today, styleId, locale }))
/** Every key of an answer, at any depth. */
const keysOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap(keysOf) : value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]) : []

beforeAll(async () => {
  db = await migratedDatabase('pd4s_portal_sizes') // at most 20 characters (testing/database migratedDatabase)
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  sizes = await seedSizesDepth({ db: database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the pure parts', () => {
  it('a value in millimetres: centimetres × 10, millimetres as they are', () => {
    expect(millimetres('58.50', 'CM')).toBe(585)
    expect(millimetres('58.35', 'CM')).toBe(583.5)
    expect(millimetres('12.00', 'MM')).toBe(12)
    expect(millimetres('x', 'CM')).toBeNull()
  })

  it("the protector zones: each placed pocket at its highest level, the kind's usual zones at NONE, in the pockets' order", () => {
    expect(protectorZones('JACKET', [{ pocket: 'ELBOW', level: '1' }, { pocket: 'SHOULDER', level: '1' }, { pocket: 'SHOULDER', level: '2' }])).toEqual([
      { zone: 'SHOULDER', level: 'LEVEL_2' },
      { zone: 'ELBOW', level: 'LEVEL_1' },
      { zone: 'BACK', level: 'NONE' },
    ])
    expect(protectorZones('GLOVES', [])).toEqual([])
    expect(protectorZones('TROUSERS', [{ pocket: 'KNEE', level: '1' }])).toEqual([{ zone: 'HIP', level: 'NONE' }, { zone: 'KNEE', level: 'LEVEL_1' }])
  })
})

describe('GET /portal/catalogue/:styleId/sizes (portalSizesFor)', () => {
  // owr-s4-f4b (pin moved; the lead 12-05): the customer's OWN design the catalogue does not offer yet (a DRAFT of its label) reads its
  // Sizes through the catalogue's own wall (ownDesignsOf); WALL: another customer gets nothing (the route's 404) for it, draft or active.
  it('a DRAFT style: its own customer reads its Sizes (own design), customer B never (brand wall); an unknown id nothing', async () => {
    const own = await read(P1, jkt01)
    expect(own?.answer).toMatchObject({ mode: 'SIZES', sizes: ['50', '52', '54'], baseSize: '52', points: [], protectors: [], sheets: [] })
    expect(await read(P3, jkt01)).toBeNull()
    await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1`, [jkt01])
    // SEED-JKT-01 is P1's own label: another customer gets the route's 404 (null), never a number of it.
    expect(await read(P3, jkt01)).toBeNull()
    expect(await read(P3, newId())).toBeNull()
  })

  it("the newest RELEASED revision only: a draft revision's numbers never appear", async () => {
    // Revision 1 is still a DRAFT: the range and the base size, no point, no protector.
    const before = await read(P1, jkt01)
    // owr-s4-14b (item 10): no released revision → no material name either.
    // owr-s4-20c (moved pin): + `sheet`, the customer's sheet PDF's own read (no released revision: its facts with no material).
    // owr-s4-f4 (pin moved): + `sheets` — a product in sizes has none (row 5's card is for a made-to-measure product only).
    expect(before!.answer).toEqual({ mode: 'SIZES', sizes: ['50', '52', '54'], baseSize: '52', sheets: [], points: [], protectors: [], materials: [], sheet: sheetAnswerOf((await pdfRead(P1, jkt01))!) })

    // Released (as only time does it here): its live spec in millimetres, how to measure, its protectors.
    await replica(`UPDATE "StyleRevision" SET status = 'RELEASED', "releasedAt" = now(), "releasedById" = $2 WHERE id = $1`, [sizes.jacket.revisionId, user])
    const released = (await read(P1, jkt01))!.answer
    const values = await admin<{ code: string; uom: string; size: string; nominal: string }>(
      `SELECT p.code, p.uom::text AS uom, v.size, v.nominal::text AS nominal FROM "MeasurementSpecValue" v JOIN "PointOfMeasure" p ON p.id = v."pointOfMeasureId" WHERE v."specId" = $1`,
      [sizes.jacket.specId],
    )
    const expected: Record<string, Record<string, number | null>> = {}
    for (const row of values) expected[row.code] = { ...(expected[row.code] ?? {}), [row.size]: millimetres(row.nominal, row.uom) }
    expect(Object.fromEntries(released.points.map((point) => [point.code, Object.fromEntries(Object.entries(point.values).filter(([, value]) => value !== null))]))).toEqual(expected)
    expect(released.points.every((point) => Object.keys(point.values).every((size) => ['50', '52', '54'].includes(size)))).toBe(true)
    expect(released.protectors).toEqual([
      { zone: 'SHOULDER', level: 'LEVEL_2' },
      { zone: 'ELBOW', level: 'LEVEL_1' },
      { zone: 'BACK', level: 'LEVEL_1' },
    ])

    // owr-s4-14b (item 10; design prod.js:81 portal "Materials"): the released revision's material names — the SAME rule the customer's
    // product sheet PDF prints (product/sheet materialsOf), names only (strings, never an id, code or price).
    const names = await database.withScope({ audience: 'office', tenantId: tenant, actorId: user }, (client) => materialsOf(client, jkt01, sizes.jacket.revisionId))
    expect(released.materials).toEqual(names)
    expect(released.materials.every((name) => typeof name === 'string' && !name.includes('€'))).toBe(true)

    // A later DRAFT revision (planted beside it) changes nothing the customer reads.
    await replica(
      `INSERT INTO "StyleRevision" SELECT * FROM jsonb_populate_record(NULL::"StyleRevision", (SELECT to_jsonb(r) || $2::jsonb FROM "StyleRevision" r WHERE r.id = $1))`,
      [sizes.jacket.revisionId, JSON.stringify({ id: newId(), revision: 2, status: 'DRAFT', releasedAt: null, releasedById: null })],
    )
    expect((await read(P1, jkt01))!.answer).toEqual(released)
    // Customer B still reads nothing of it.
    expect(await read(P3, jkt01)).toBeNull()
  })

  it('no cost, price, revision, route, worker or tolerance in the answer; the point names in the person\'s language', async () => {
    const answer = (await read(P1, jkt01, 'it'))!.answer
    const keys = keysOf(answer).filter((key) => !['50', '52', '54'].includes(key))
    for (const word of ['cost', 'price', 'revision', 'route', 'worker', 'tolerance', 'margin', 'supplier']) expect(keys.some((key) => key.toLowerCase().includes(word)), word).toBe(false)
    expect(answer.points.length).toBeGreaterThan(0)
    expect(answer.points.every((point) => typeof point.name === 'string' && point.name.length > 0)).toBe(true)
  })

  it("is the customer portal's route: an office session or a partner context without a portal session is refused", async () => {
    const office = await app.inject({ method: 'GET', url: `/portal/catalogue/${jkt01}/sizes`, headers: { 'x-test-session': 'office' } })
    expect(office.statusCode, office.body).toBe(403)
    const partner = await app.inject({ method: 'GET', url: `/portal/catalogue/${jkt01}/sizes`, headers: { 'x-test-session': 'partner' } })
    expect(partner.statusCode, partner.body).toBe(401)
  })
})

// owr-s4-15b (look round 3 SP-5 / W67: the card said "in 4 orders", the product page "5 orders of yours" — it counted the cancelled order;
// design prod.js:36 `prodOrders` leaves a gone order out): the portal product page says THE count of the card — the catalogue's own count
// (sales/portal-ordering ordersWith, read here, never changed), which leaves a cancelled order out; another customer counts none (party wall).
describe("owr-s4-15b — the customer's order count with a product (SP-5 / W67)", () => {
  const countFor = (partyId: string) =>
    database.withScope({ audience: 'office', tenantId: tenant, actorId: user }, async (client) => (await ordersWith(client, { companyId: companyA, partyId, styleIds: [jkt01], drafts: false })).get(jkt01) ?? 0)
  it('a cancelled order is left out of the count the card and the page read; customer B counts none of customer A\'s orders', async () => {
    const orders = await admin<{ id: string; status: string }>(
      `SELECT DISTINCT o.id, o.status::text AS status FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE l."styleId" = $1 AND l."partyId" = $2 AND l."companyId" = $3 AND l.kind::text <> 'FEE' AND o.status::text <> 'CANCELLED'`,
      [jkt01, P1, companyA],
    )
    expect(await countFor(P1)).toBe(orders.length)
    if (orders.length > 0) {
      await replica(`UPDATE "SalesOrder" SET status = 'CANCELLED' WHERE id = $1`, [orders[0]!.id])
      try {
        expect(await countFor(P1)).toBe(orders.length - 1)
      } finally {
        await replica(`UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1`, [orders[0]!.id, orders[0]!.status])
      }
    }
    expect(await countFor(P3)).toBe(0)
  })
})

// owr-s4-29 (F1; S2's yes, its conditions a–c; design prod.js:36 `prodOrders` — the card :148 and the page :85 count ONE list): the card's
// count = the rows the product page lists (GET /portal/sales-orders ALL): the orders (a cancelled one left out) AND the SENT requests
// (portal-orders/store LISTED_REQUEST) with a line still in it (portal-ordering/store LIVE_LINE) naming the style.
// owr-s2-fl3 (plan row 8; design prod.js:34 `prodOrders` counts drafts): + a draft keeper's DRAFT ones (`drafts`: portal-orders/access
// isDraftKeeper, the Orders page's own rule) — the last two cases; a reader without the right (drafts: false) counts as before.
describe("owr-s4-29 — the card counts the customer's SENT requests too, by the list's own rule", () => {
  const countFor = (partyId: string, companyId = companyA, drafts = false) =>
    database.withScope({ audience: 'office', tenantId: tenant, actorId: user }, async (client) => (await ordersWith(client, { companyId, partyId, styleIds: [jkt01], drafts })).get(jkt01) ?? 0)
  const made: string[] = []
  const lines: string[] = []
  let n = 0
  const requestOf = async (partyId: string, status: string, companyId = companyA, salesOrderId: string | null = null): Promise<string> => {
    const id = newId()
    n += 1
    await replica(
      `INSERT INTO "PortalOrderRequest" (id, "tenantId", "companyId", "partyId", number, currency, status, "sentAt", "decidedAt", "salesOrderId", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'EUR', $6::"PortalOrderRequestStatus", now(), $7, $8, now(), now())`,
      [id, tenant, companyId, partyId, `RQ-S429-${n}`, status, status === 'ACCEPTED' || status === 'WITHDRAWN' ? new Date() : null, salesOrderId],
    )
    made.push(id)
    return id
  }
  const lineOf = async (requestId: string, partyId: string, styleId: string, removed = false): Promise<void> => {
    const id = newId()
    n += 1
    const [colourway] = await admin<{ id: string }>(`SELECT id FROM "Colourway" WHERE "styleId" = $1 ORDER BY code LIMIT 1`, [styleId])
    await replica(
      `INSERT INTO "PortalOrderRequestLine" (id, "tenantId", "partyId", "requestId", seq, "styleId", "colourwayId", "removedAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), now())`,
      [id, tenant, partyId, requestId, n, styleId, colourway?.id ?? null, removed ? new Date() : null],
    )
    lines.push(id)
  }

  afterAll(async () => {
    if (lines.length > 0) await replica(`DELETE FROM "PortalOrderRequestLine" WHERE id = ANY($1::uuid[])`, [lines])
    if (made.length > 0) await replica(`DELETE FROM "PortalOrderRequest" WHERE id = ANY($1::uuid[])`, [made])
  })

  it('a SENT request of the customer naming the style counts once (two lines of it too); its orders as before', async () => {
    const before = await countFor(P1)
    const sent = await requestOf(P1, 'SENT')
    await lineOf(sent, P1, jkt01)
    await lineOf(sent, P1, jkt01)
    expect(await countFor(P1)).toBe(before + 1)
  })

  // owr-s2-fl3 (moved): "a draft" is not counted for a reader WITHOUT the draft right (drafts: false); a draft keeper's case is below.
  it('not counted: a draft (a reader without the draft right), a withdrawn or refused one, an accepted one (its order is the row), a request whose lines of the style were all taken out', async () => {
    const before = await countFor(P1)
    const [order] = await admin<{ id: string }>(`SELECT "orderId" AS id FROM "SalesOrderLine" WHERE "styleId" = $1 AND "partyId" = $2 AND "companyId" = $3 LIMIT 1`, [jkt01, P1, companyA])
    for (const status of ['DRAFT', 'WITHDRAWN', 'REFUSED']) await lineOf(await requestOf(P1, status), P1, jkt01)
    await lineOf(await requestOf(P1, 'ACCEPTED', companyA, order?.id ?? null), P1, jkt01)
    const out = await requestOf(P1, 'SENT')
    await lineOf(out, P1, jkt01, true)
    expect(await countFor(P1)).toBe(before)
  })

  it('WALLS: another customer\'s SENT request of the same style is not counted for P1; P1\'s SENT request in another company is not counted in company A', async () => {
    const p1 = await countFor(P1)
    const p3 = await countFor(P3)
    const theirs = await requestOf(P3, 'SENT')
    await lineOf(theirs, P3, jkt01)
    expect(await countFor(P1)).toBe(p1)
    expect(await countFor(P3)).toBe(p3 + 1)
    const companyB = (await admin<{ id: string }>(`SELECT id FROM "Company" WHERE id <> $1 ORDER BY id LIMIT 1`, [companyA]))[0]?.id ?? newId()
    const inB = await countFor(P1, companyB)
    const elsewhere = await requestOf(P1, 'SENT', companyB)
    await lineOf(elsewhere, P1, jkt01)
    expect(await countFor(P1)).toBe(p1)
    expect(await countFor(P1, companyB)).toBe(inB + 1)
  })

  it('owr-s2-fl3: a draft keeper counts its DRAFT naming the style once (two lines too); a reader without the right does not; a draft whose lines of the style were taken out never', async () => {
    const keeper = await countFor(P1, companyA, true)
    const viewer = await countFor(P1)
    const draft = await requestOf(P1, 'DRAFT')
    await lineOf(draft, P1, jkt01)
    await lineOf(draft, P1, jkt01)
    expect(await countFor(P1, companyA, true)).toBe(keeper + 1)
    expect(await countFor(P1)).toBe(viewer)
    const emptied = await requestOf(P1, 'DRAFT')
    await lineOf(emptied, P1, jkt01, true)
    expect(await countFor(P1, companyA, true)).toBe(keeper + 1)
    expect(await countFor(P1)).toBe(viewer)
  })

  it("owr-s2-fl3 WALLS: another customer's DRAFT of the same style is never P1's (even for P1's draft keeper); P1's DRAFT in another company is not counted in company A", async () => {
    const p1 = await countFor(P1, companyA, true)
    const p3 = await countFor(P3, companyA, true)
    const theirs = await requestOf(P3, 'DRAFT')
    await lineOf(theirs, P3, jkt01)
    expect(await countFor(P1, companyA, true)).toBe(p1)
    expect(await countFor(P3, companyA, true)).toBe(p3 + 1)
    const companyB = (await admin<{ id: string }>(`SELECT id FROM "Company" WHERE id <> $1 ORDER BY id LIMIT 1`, [companyA]))[0]?.id ?? newId()
    const inB = await countFor(P1, companyB, true)
    const elsewhere = await requestOf(P1, 'DRAFT', companyB)
    await lineOf(elsewhere, P1, jkt01)
    expect(await countFor(P1, companyA, true)).toBe(p1)
    expect(await countFor(P1, companyB, true)).toBe(inB + 1)
  })
})

// owr-s4-20c (look round 4 SP-5 / W67 d: the customer's product page drew a sheet of its own — another name, TYPE "Jacket" against the PDF's
// "Seed touring jacket", Front only, "This sheet never shows a price." — while "Download the sheet" gave the PDF; design prod.js:142-143 ONE
// paper): the Sizes read sends the PDF's OWN facts and its Front / Back files; the page says them by the ONE facts function.
describe('owr-s4-20c — the Sizes read\'s `sheet` IS the customer\'s sheet PDF', () => {
  /** The facts the page builds from the answer's `sheet` (product-model portalSheetFactsOf: no code, no revision, `yours`). */
  const pageFacts = (sheet: ReturnType<typeof sheetAnswerOf>): SheetFacts => ({ ...sheet, code: '', customerName: sheet.yours ? 'yours' : null, released: null, draft: null })

  it('the same read as the PDF: its facts and its Front / Back — the paper the page draws is the PDF\'s paper, row for row', async () => {
    const answer = (await read(P1, jkt01))!.answer
    const pdf = (await pdfRead(P1, jkt01))!
    expect(answer.sheet).toEqual(sheetAnswerOf(pdf))
    expect(answer.sheet.front).toBe(pdf.front)
    expect(answer.sheet.back).toBe(pdf.back)
    const page = sheetPaper(pageFacts(answer.sheet), 'portal')
    const paper = sheetPaper(pdf.facts, 'portal')
    expect(page.title).toBe(paper.title)
    expect(page.rows).toEqual(paper.rows)
    expect(page.foot).toBe(paper.foot)
    expect(page.fileName).toBe(paper.fileName)
    expect(sheetFactsOf(pageFacts(answer.sheet), 'portal')).toEqual(sheetFactsOf(pdf.facts, 'portal'))
    // TYPE: the product type's name when it has one (the PDF's word), the foot names the factory
    expect(answer.sheet.typeName).toBe(pdf.facts.typeName)
    expect(answer.sheet.companyName).toBe(pdf.facts.companyName)
    expect(answer.sheet.yours).toBe(true)
  })

  it('never the code, a revision number or a customer\'s name in the sheet; customer B reads none of it (brand wall)', async () => {
    const answer = (await read(P1, jkt01))!.answer
    const pdf = (await pdfRead(P1, jkt01))!
    for (const key of ['code', 'released', 'draft', 'customerName', 'revision']) expect(Object.keys(answer.sheet), key).not.toContain(key)
    expect(JSON.stringify(answer.sheet)).not.toContain(pdf.facts.code)
    const parties = await admin<{ tradeName: string | null; legalName: string }>('SELECT "tradeName", "legalName" FROM "Party" WHERE id::text = ANY($1)', [[P1, P3]])
    for (const party of parties) for (const name of [party.tradeName, party.legalName]) if (name) expect(JSON.stringify(answer.sheet), name).not.toContain(name)
    expect(await read(P3, jkt01)).toBeNull()
    expect(await pdfRead(P3, jkt01)).toBeNull()
  })

  it('the name the customer reads (its language) titles the page\'s sheet AND the PDF; the office keeps the style\'s name', async () => {
    const [style] = await admin<{ name: string; nameI18n: unknown }>('SELECT name, "nameI18n" FROM "Style" WHERE id = $1', [jkt01])
    const texts = await admin<{ n: string }>(`SELECT count(*)::text AS n FROM "StyleText" WHERE "styleId" = $1`, [jkt01])
    expect(texts[0]!.n, 'the seed gives SEED-JKT-01 no text of its own: its W1 name per language names it').toBe('0')
    await admin(`UPDATE "Style" SET "nameI18n" = $2::jsonb, version = version + 1 WHERE id = $1`, [jkt01, JSON.stringify({ en: 'Seed motorcycle jacket 2' })])
    try {
      const en = (await read(P1, jkt01, 'en'))!.answer.sheet
      expect(en.name).toBe('Seed motorcycle jacket 2')
      const pdf = (await pdfRead(P1, jkt01, 'en'))!
      expect(sheetPaper(pdf.facts, 'portal').title).toBe('Seed motorcycle jacket 2')
      expect(sheetPaper(pdf.facts, 'portal').fileName).toBe('Seed-motorcycle-jacket-2-product-sheet.pdf')
      // no name in Italian: the style's own name; no language known: the style's own name
      expect((await read(P1, jkt01, 'it'))!.answer.sheet.name).toBe(style!.name)
      expect((await pdfRead(P1, jkt01, null))!.facts.name).toBe(style!.name)
    } finally {
      await admin(`UPDATE "Style" SET "nameI18n" = $2::jsonb, version = version + 1 WHERE id = $1`, [jkt01, style!.nameI18n === null ? null : JSON.stringify(style!.nameI18n)])
    }
  })
})

// owr-s4-f4 (PRODUCTS row 5; prototype prod.js:205, :211 "Your measurement sheets"): a made-to-measure product's own open order lines of the
// customer and whether each rider's sheet is here. WALL (the lead 12-05): this read runs in the tenant's scope, so it names the party itself —
// another customer reads none of them. Planted with every trigger off (set-up only) and taken back.
describe('owr-s4-f4 — the customer\'s own measurement sheets (row 5)', () => {
  const sheetsFor = (partyId: string) => database.withScope({ audience: 'office', tenantId: tenant, actorId: user }, (client) => measurementSheetsOf(client, { partyId, styleId: jkt01, locale: 'en' }))
  it('lists only this customer\'s made-to-measure lines of the product, open orders only, each "here" or "waits"; another customer sees none', async () => {
    const [source] = await admin<{ id: string; orderId: string }>(
      `SELECT l.id, l."orderId" FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE l."styleId" = $1 AND l."partyId" = $2 AND l.kind::text = 'SIZE_GRID' AND o.status::text NOT IN ('CANCELLED', 'CLOSED', 'DELIVERED') ORDER BY o."orderDate" DESC, l.seq LIMIT 1`,
      [jkt01, P1],
    )
    expect(source, 'a P1 order line of SEED-JKT-01').toBeDefined()
    const before = await sheetsFor(P1)
    const unit = { waits: newId(), here: newId() }
    const copy = `INSERT INTO "SalesOrderLine" SELECT * FROM jsonb_populate_record(NULL::"SalesOrderLine", (SELECT to_jsonb(r) || $1::jsonb FROM "SalesOrderLine" r WHERE r.id = $2))`
    const file = newId()
    try {
      await replica(copy, [JSON.stringify({ id: unit.waits, seq: 980, kind: 'MADE_TO_MEASURE', quantity: 1, measurementProfileId: null, quoteLineId: null, closedShortQuantity: null }), source!.id])
      await replica(copy, [JSON.stringify({ id: unit.here, seq: 990, kind: 'MADE_TO_MEASURE', quantity: 1, measurementProfileId: null, quoteLineId: null, closedShortQuantity: null }), source!.id])
      // The rider's sheet of the second unit is here as a file (a MEASUREMENTS file on the line).
      await replica(
        `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", kind, category, status, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, 'SalesOrderLine', $5, 'ATTACHMENT', 'MEASUREMENTS', 'AVAILABLE', 'made-up rider.pdf', 'application/pdf', 1, repeat('0', 64), $6, $7, now(), now())`,
        [file, tenant, companyA, P1, unit.here, newId(), `test/${file}`],
      )
      const mine = (await sheetsFor(P1)).filter((row) => row.orderId === source!.orderId)
      expect(mine.map((row) => row.state).sort()).toEqual(['FILE', 'MISSING'])
      for (const row of mine) expect(Object.keys(row).sort()).toEqual(['number', 'orderId', 'piece', 'state'])
      expect(new Set(mine.map((row) => row.piece)).size).toBe(2)
      // WALL: customer B (P3) reads none of P1's lines.
      expect(await sheetsFor(P3)).toEqual([])
      // A gone order is left out.
      const [order] = await admin<{ status: string }>(`SELECT status::text AS status FROM "SalesOrder" WHERE id = $1`, [source!.orderId])
      await replica(`UPDATE "SalesOrder" SET status = 'CANCELLED' WHERE id = $1`, [source!.orderId])
      try {
        expect((await sheetsFor(P1)).filter((row) => row.orderId === source!.orderId)).toEqual([])
      } finally {
        await replica(`UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1`, [source!.orderId, order!.status])
      }
    } finally {
      await replica(`DELETE FROM "StoredFile" WHERE id = $1`, [file])
      await replica(`DELETE FROM "SalesOrderLine" WHERE id = ANY($1::uuid[])`, [[unit.waits, unit.here]])
    }
    expect(await sheetsFor(P1)).toEqual(before)
  })
})
