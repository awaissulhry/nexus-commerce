import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { orderLinesPrinted } from '../configurator/printed'
import { addUser, Browser, enrolTotp, startHarness, type Answer, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-b-78 (the lead, 12-05 — a data bug: a Draft / Sent line's leather picked as a choice was dropped at Confirm) on the local stack,
 * through the real app: the customer's portal by the real sign-in by code (P1's Buyer, and its Designer without the price grain), the
 * office as an Owner of the ready-made roles signed in through the app (its can() and grain filter). Every factory-db seed (the brand
 * SEED-C1 = P1; the Leather group Cowhide · Kangaroo, takes MATERIAL, offered by SEED-JKT-01 and SEED-JKT-02: seed/agreed-prices.ts);
 * SEED-JKT-01 made active (as pricing/confirm.pg: a DRAFT style is in no catalogue); P1's agreed price of THIS year for SEED-JKT-01 in
 * Cowhide, 405.00 from 1 piece (the seed's grid is next year's; the list prices the jacket higher); and a second MATERIAL group offered
 * by SEED-JKT-02 only, "Made-up hides": Kangaroo again and Suede. What it checks: the ONE resolver (choice-leather.ts choiceLeatherOf),
 * the line's leather written with its choices or product (requests.ts changeLine, both doors), the older line's leather at Confirm
 * (office.ts orderBodyOf) and the database's last word (…_owr_b78_request_line_leather_guards). Every name, number and address is made
 * up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-ordering/choice-leather`. Written, not run (the Owner's rule:
 * checks at the end).
 *
 *   - "  cowhide " picked on a catalogue line: its leather is Cowhide (trimmed, any case); the line's price is the agreed one (portal
 *     priceNow, PRICE_CHANGED until today's prices are taken; the office's listPriceNow); Send; Confirm: the order line carries the
 *     MATERIAL option Cowhide, AGREED at the agreed price, no surcharge
 *   - a name two MATERIAL values of the style share: no leather (never a guess); a unique name on the same style: its leather
 *   - a name only another style offers: no leather; an Italian topic and name (nameI18n): its leather
 *   - the office's own draft: the office starts it, picks the leather on its line (PUT …/lines/:lineId with choices), Confirm keeps it
 *   - choices: null clears the leather; a change without choices or product leaves it as it is
 *   - an older SENT line (no leather written, the guards off): Confirm takes its choice's leather; a written leather wins over its choice
 *   - the Designer (no price grain): reads the leather's word, no price key at all; the Buyer reads the agreed price
 *   - on a SENT request the office changes a line's product and colour: no trigger error, the line's leather is the new style's of its
 *     choice's name, or none; the customer never changes a sent line's leather (her portal 409, her database runtime refused)
 */

type Json = Record<string, any>
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'owr-b78-choice-leather'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
const sid = (key: string): string => seedUuid(NS, `owr-b78:${key}`)
/** The second MATERIAL group, offered by SEED-JKT-02 only: a Kangaroo of its own (the name the Leather group has too) and Suede. */
const HIDES = { group: sid('option-group:HIDES'), kangaroo: sid('option-value:HIDES:KANGAROO'), suede: sid('option-value:HIDES:SUEDE'), offer: sid('style-option:JKT-02:HIDES') }
/** P1's agreed price of this year for SEED-JKT-01 in Cowhide (from 1 piece). */
const AGREED = 405
const thisYear = Number.parseInt(businessDate(new Date()).slice(0, 4), 10)
/** The money keys of the draft's record: gone, never null-but-present, without the price grain (portal-ordering.pg's). */
const RECORD_PRICE_KEYS = /"(unitPriceShown|priceNow|amount|net|brandUnitPrice|draftValueAmount)":/

let h: Harness
let seeded: AgreedPricesSeed
const people = { buyer: 'bea.buyer@choice-leather.example.com', designer: 'dora.designer@choice-leather.example.com' }
type Who = keyof typeof people | 'owner'
const browsers = {} as Record<Who, Browser>
let buyerId: string
let ownerId: string
const S = { jkt01: '', blk01: '', red01: '', jkt02: '', blk02: '', red02: '', size01: '' }

const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
let serial = 0
const call = (who: Who, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<Answer> =>
  browsers[who].send(method, url, method === 'GET' ? undefined : (body ?? {}), method === 'GET' ? {} : { headers: { 'idempotency-key': `owr-b78-key-${++serial}` } })
async function ok(who: Who, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(who, method, url, body)
  expect(answer.status, `${who} ${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const base = (id: string) => `/portal/order-requests/${id}`
const door = (id: string) => `/sales/order-requests/${id}`
const lineIn = (answer: Json, lineId: string): Json => (answer.request.lines as Json[]).find((line) => line.id === lineId)!
/** The line's leather as stored (PortalOrderRequestLine.materialValueId). */
const leatherOf = async (lineId: string): Promise<string | null> => (await one<{ leather: string | null }>('SELECT "materialValueId" AS leather FROM "PortalOrderRequestLine" WHERE id = $1', [lineId])).leather
/** A row's material choice (names only): `picked` among `options`. */
const leatherChoice = (picked: string, options: string[], topic = 'Leather') => [{ topic, options, picked }]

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

let refs = 0
/**
 * A draft of P1 started in the portal by `who` (with its PO number: SEED-C1's terms ask one on every order, od-fx4) with catalogue
 * lines of 2 pieces each: its id, its version, its line ids (in the order asked) and the price each was shown when added.
 */
async function draftWith(who: Who, subject: string, lines: { readonly styleId: string; readonly colourwayId: string; readonly size: string }[]): Promise<{ id: string; version: number; lineIds: string[]; shown: (string | null | undefined)[] }> {
  const made = await ok(who, 'POST', '/portal/order-requests', { source: 'PICKER', subject, customerRef: `PO-B78-${++refs}` }, 201)
  const added = await ok(who, 'POST', `${base(made.request.id)}/lines`, { version: made.request.version, lines: lines.map((line) => ({ styleId: line.styleId, colourwayId: line.colourwayId, sizes: [{ size: line.size, quantity: 2 }] })) })
  const rows = lines.map((line) => (added.request.lines as Json[]).find((row) => row.style.id === line.styleId && row.colourway.id === line.colourwayId)!)
  return { id: made.request.id, version: added.request.version, lineIds: rows.map((row) => row.id as string), shown: rows.map((row) => row.unitPriceShown as string | null | undefined) }
}

/** Today's prices taken (a leather moves a line's price: PRICE_CHANGED holds a Send), then sent by the Buyer: the request's version. */
async function sendAsBuyer(requestId: string, version: number): Promise<number> {
  const priced = await ok('buyer', 'POST', `${base(requestId)}/prices`, { version })
  const sent = await ok('buyer', 'POST', `${base(requestId)}/send`, { version: priced.request.version })
  expect(sent.request.status).toBe('SENT')
  return sent.request.version as number
}

/** The order a request became: its lines in order, with their MATERIAL options (value ids) and those options' surcharges. */
const orderLinesOf = (requestId: string) =>
  admin<{ seq: number; styleId: string; colourwayId: string; unitPrice: string; priceSource: string | null; agreedUnitPrice: string | null; leathers: string[] | null; surcharges: (string | null)[] | null }>(
    `SELECT l.seq, l."styleId", l."colourwayId", l."unitPrice"::text AS "unitPrice", l."priceSource"::text AS "priceSource", l."agreedUnitPrice"::text AS "agreedUnitPrice",
            (SELECT array_agg(o."valueId"::text ORDER BY o."valueId") FROM "SalesOrderLineOption" o JOIN "OptionGroup" g ON g."tenantId" = o."tenantId" AND g.id = o."groupId" WHERE o."lineId" = l.id AND g.takes::text = 'MATERIAL') AS leathers,
            (SELECT array_agg(o."surchargeAmount"::text ORDER BY o."valueId") FROM "SalesOrderLineOption" o JOIN "OptionGroup" g ON g."tenantId" = o."tenantId" AND g.id = o."groupId" WHERE o."lineId" = l.id AND g.takes::text = 'MATERIAL') AS surcharges
       FROM "SalesOrderLine" l JOIN "PortalOrderRequest" r ON r."salesOrderId" = l."orderId"
      WHERE r.id = $1 ORDER BY l.seq`,
    [requestId],
  )

/** A SENT line is frozen: an older line's state is put in place with the guards off (as pricing/confirm.pg). */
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

const asPartner = <R>(work: (client: any) => Promise<R>) => h.database.withScope({ audience: 'partner', tenantId: T, actorId: buyerId, partyId: P1 } as never, work)

beforeAll(async () => {
  h = await startHarness('owr_b78_leather') // a test database label holds at most 20 characters
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: h.database, namespace: NS })
  }
  seeded = await seedAgreedPrices({ db: h.database, namespace: NS }) // idempotent: the ids of the Leather group and the jackets
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    await client.portalSettings.upsert({ where: { id: P1 }, create: { id: P1, partyId: P1, portalOn: true }, update: { portalOn: true }, select: { id: true } })
  })
  await admin('UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1', [T])
  freshGuard(h)
  buyerId = await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.designer, P1, ['customer-designer'])
  for (const who of Object.keys(people) as (keyof typeof people)[]) browsers[who] = await signedIn(people[who])
  // The office: an Owner of the ready-made roles (orders.manage and the price grain), signed in through the app.
  const owner = await addUser(h, TENANT, { email: 'olga.owner@choice-leather.example.com', role: 'owner' })
  ownerId = owner.id
  browsers.owner = new Browser(h.app)
  expect((await browsers.owner.signIn(NS, owner.email, owner.password)).status).toBe(200)
  await enrolTotp(h, browsers.owner)

  S.jkt01 = seeded.styles.jkt01
  S.jkt02 = seeded.styles.jkt02
  S.blk01 = seedUuid(NS, 'product:colourway:JKT-01:BLK')
  S.red01 = seedUuid(NS, 'product:colourway:JKT-01:RED')
  S.blk02 = (await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [T, S.jkt02])).id
  S.red02 = (await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'RED'`, [T, S.jkt02])).id
  // A second MATERIAL group of SEED-JKT-02 only (as the agreed prices seed writes the Leather group): "Kangaroo" twice on that style,
  // "Suede" on no other style.
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: ownerId }, async (client) => {
    await client.optionGroup.create({ data: { id: HIDES.group, code: 'OWR-B78-HIDES', name: 'Made-up hides', nameI18n: { it: 'Pelli inventate', en: 'Made-up hides' }, description: 'Made-up hides of one jacket only.', kind: 'SINGLE', minPicks: 0, maxPicks: 1, takes: 'MATERIAL', createdById: ownerId }, select: { id: true } })
    await client.optionValue.create({ data: { id: HIDES.kangaroo, groupId: HIDES.group, code: 'B78-KANGAROO', name: 'Kangaroo', nameI18n: { it: 'Canguro', en: 'Kangaroo' }, seq: 1, createdById: ownerId }, select: { id: true } })
    await client.optionValue.create({ data: { id: HIDES.suede, groupId: HIDES.group, code: 'B78-SUEDE', name: 'Suede', nameI18n: { it: 'Camoscio', en: 'Suede' }, seq: 2, createdById: ownerId }, select: { id: true } })
    await client.styleOptionGroup.create({ data: { id: HIDES.offer, styleId: S.jkt02, groupId: HIDES.group, seq: 91, status: 'ACTIVE', createdById: ownerId }, select: { id: true } })
  })
  // P1's agreed price of THIS year (the seed's grid is next year's), as pricing/confirm.pg: SEED-JKT-01 in Cowhide, 405.00 from 1 piece.
  const step = newId()
  await admin(`INSERT INTO "AgreedPriceStep" (id, "tenantId", "partyId", year, "fromQty", seq, version, "createdById") VALUES ($1, $2, $3, $4, 1, 0, 1, $5)`, [step, T, P1, thisYear, ownerId])
  await admin(
    `INSERT INTO "AgreedPrice" (id, "tenantId", "companyId", "partyId", year, "styleId", "materialValueId", "stepId", "unitPrice", currency, state, "offeredAt", "offeredById", "agreedAt", "agreedById", version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 405.00, 'EUR', 'AGREED', now() - interval '1 hour', $9, now(), $9, 1)`,
    [newId(), T, companyA, P1, thisYear, S.jkt01, seeded.leather.cow, step, ownerId],
  )
  // pricing/confirm.pg F1: the seed keeps SEED-JKT-01 a DRAFT style, which no customer's catalogue offers: the office makes it active.
  await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1`, [S.jkt01])
  S.size01 = (await admin<{ size: string }>(`SELECT DISTINCT size FROM "Variant" WHERE "styleId" = $1 AND "colourwayId" = ANY($2::uuid[]) AND status = 'ACTIVE' GROUP BY size HAVING count(DISTINCT "colourwayId") = 2 ORDER BY size`, [S.jkt01, [S.blk01, S.red01]]))[0]!.size
  // The sign-ins moved the harness clock ahead of the real one: back just behind it (a decision is never before its send).
  h.clock.set(new Date(Date.now() - 2_000))
}, 900_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-b-78: a catalogue line\'s leather follows its material choice, to Confirm', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('"  cowhide " picked: the line\'s leather is Cowhide, its price the agreed one (portal and office reads); Send; Confirm carries the MATERIAL option Cowhide, AGREED', async () => {
    const draft = await draftWith('buyer', 'Made-up jackets in cowhide', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
    const [lineId] = draft.lineIds as [string]
    const list = Number(draft.shown[0])
    expect(list, 'the list price is not the agreed one').not.toBe(AGREED)
    expect(await leatherOf(lineId)).toBeNull()
    // The pick, padded and in lower case: the contract trims it, the resolver ignores case.
    const picked = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${lineId}`, { version: draft.version, choices: leatherChoice('  cowhide ', ['cowhide ', 'Kangaroo']) })
    expect(await leatherOf(lineId)).toBe(seeded.leather.cow)
    const line = lineIn(picked, lineId)
    expect(line.choices).toEqual([{ topic: 'Leather', options: ['cowhide', 'Kangaroo'], picked: 'cowhide' }])
    // The one price function reads the leather: today's price is the agreed one, the price shown waits for "take today's prices".
    expect(Number(line.priceNow)).toBe(AGREED)
    expect(Number(line.unitPriceShown)).toBe(list)
    expect((line.problems as Json[]).map((problem) => problem.code)).toContain('PRICE_CHANGED')
    const version = await sendAsBuyer(draft.id, picked.request.version)
    // The office's read of the SENT request: the line's price now is the agreed one for its leather.
    const view = await ok('owner', 'GET', door(draft.id))
    expect(Number(lineIn(view, lineId).listPriceNow)).toBe(AGREED)
    // Confirm (accept as an ORDER): the order line's leather is its MATERIAL option, priced AGREED, the option adding nothing.
    const accepted = await ok('owner', 'POST', `${door(draft.id)}/accept`, { version, as: 'ORDER' })
    expect(accepted.request.status).toBe('ACCEPTED')
    const lines = await orderLinesOf(draft.id)
    expect(lines.map((row) => [row.styleId, row.colourwayId, row.leathers, row.priceSource])).toEqual([[S.jkt01, S.blk01, [seeded.leather.cow], 'AGREED']])
    expect([Number(lines[0]!.unitPrice), Number(lines[0]!.agreedUnitPrice)]).toEqual([AGREED, AGREED])
    expect(lines[0]!.surcharges).toEqual([null])
  })

  it('made an offer: its line takes the price agreed for that leather, beside the list price; a private customer reads it with VAT', async () => {
    const offered = async (words: string) => {
      const draft = await draftWith('buyer', words, [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
      const picked = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${draft.lineIds[0]!}`, { version: draft.version, choices: leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']) })
      const version = await sendAsBuyer(draft.id, picked.request.version)
      const made = await ok('owner', 'POST', `${door(draft.id)}/accept`, { version, as: 'QUOTE' })
      const [line] = await admin<{ unit: string; list: string | null }>(`SELECT l."unitPrice"::text AS unit, l."listUnitPrice"::text AS list FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" WHERE v."quoteId" = $1`, [made.request.quote.id])
      return { unit: Number(line!.unit), list: Number(line!.list), shown: Number(draft.shown[0]) }
    }
    const business = await offered('Made-up jackets in cowhide, an offer first')
    expect(business).toEqual({ unit: AGREED, list: business.shown, shown: business.shown })
    // The leather is on the offer's line as its option, once: the order that comes of it is cut in it.
    expect(await admin(`SELECT o."valueId"::text AS leather, o."surchargeAmount"::text AS adds, l.note FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" JOIN "PortalOrderRequest" r ON r."quoteId" = v."quoteId" LEFT JOIN "QuoteLineOption" o ON o."lineId" = l.id WHERE r."partyId" = $1 ORDER BY r."createdAt" DESC LIMIT 1`, [P1])).toEqual([{ leather: seeded.leather.cow, adds: null, note: null }])
    await admin(`UPDATE "PartyTaxIdentity" SET "taxMode" = 'IT_B2C' WHERE "partyId" = $1`, [P1])
    try {
      expect((await offered('Made-up jacket for a private rider')).unit).toBeCloseTo(AGREED * 1.22, 2)
      // Our own price is typed without VAT, like every price beside it: the order and the offer take it with VAT, and the office reads so before the press.
      for (const as of ['ORDER', 'QUOTE'] as const) {
        const draft = await draftWith('buyer', `Made-up jacket at our own price, ${as}`, [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
        const version = await sendAsBuyer(draft.id, draft.version)
        expect((await ok('owner', 'GET', door(draft.id))).vatOnTop).toBe('22.00')
        const typed = { version, as, lines: [{ lineId: draft.lineIds[0]!, unitPrice: '450' }] }
        const look = await ok('owner', 'POST', `${door(draft.id)}/confirm/look`, typed)
        expect(look.vatOnTop).toBe('22.00')
        await ok('owner', 'POST', `${door(draft.id)}/accept`, typed)
        const [line] = await admin<{ unit: string }>(
          as === 'ORDER'
            ? `SELECT l."unitPrice"::text AS unit FROM "SalesOrderLine" l JOIN "PortalOrderRequest" r ON r."salesOrderId" = l."orderId" WHERE r.id = $1`
            : `SELECT l."unitPrice"::text AS unit FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" JOIN "PortalOrderRequest" r ON r."quoteId" = v."quoteId" WHERE r.id = $1`,
          [draft.id],
        )
        expect([as, Number(line!.unit)]).toEqual([as, 549])
      }
    } finally {
      await admin(`UPDATE "PartyTaxIdentity" SET "taxMode" = 'IT_B2B' WHERE "partyId" = $1`, [P1])
    }
  })

  const offeredLine = (requestId: string) =>
    one<{ leather: string | null; note: string | null }>(`SELECT o."valueId"::text AS leather, l.note FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" JOIN "PortalOrderRequest" r ON r."quoteId" = v."quoteId" LEFT JOIN "QuoteLineOption" o ON o."lineId" = l.id AND o."valueId" = ANY($2::uuid[]) WHERE r.id = $1`, [requestId, [seeded.leather.cow]])

  /** A suit to measure of this product in cowhide, for one rider in a known size, sent by the Buyer. */
  async function sentSuit(subject: string): Promise<{ id: string; lineId: string; version: number }> {
    const made = await ok('buyer', 'POST', '/portal/order-requests', { subject, customerRef: `PO-B78-${++refs}` }, 201)
    const row = await ok('buyer', 'POST', `${base(made.request.id)}/custom-lines`, { version: made.request.version, line: { kind: 'MADE_TO_MEASURE', garmentType: 'JACKET', description: 'Made-up race suit', styleId: S.jkt01, colourwayId: S.blk01, choices: leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']) } })
    const lineId = row.request.customLines[0].id as string
    const roster = await ok('buyer', 'POST', `${base(made.request.id)}/lines/${lineId}/people`, { version: row.request.version, people: [{ name: 'Made-up Rider', measureBy: 'SIZE', size: S.size01 }] })
    const sent = await ok('buyer', 'POST', `${base(made.request.id)}/send`, { version: roster.request.version })
    return { id: made.request.id as string, lineId, version: sent.request.version as number }
  }

  it('made an offer: a suit to measure keeps its leather, as the option of its line', async () => {
    const suit = await sentSuit('Made-up suit to measure in cowhide')
    await ok('owner', 'POST', `${door(suit.id)}/accept`, { version: suit.version, as: 'QUOTE', map: [{ lineId: suit.lineId, into: [{ styleId: S.jkt01, colourwayId: S.blk01, sizes: [{ size: S.size01, quantity: 1 }] }] }] })
    const line = await offeredLine(suit.id)
    expect(line.leather).toBe(seeded.leather.cow)
    expect(line.note ?? '').not.toContain('Cowhide')
  })

  it('made an order: the same suit has the same leather and the price agreed for it', async () => {
    const suit = await sentSuit('Made-up suit to measure, an order at once')
    await ok('owner', 'POST', `${door(suit.id)}/accept`, { version: suit.version, as: 'ORDER', map: [{ lineId: suit.lineId, into: [{ styleId: S.jkt01, colourwayId: S.blk01 }] }], override: { reason: 'Made-up: they race next week', codes: ['MTM_AS_ORDER'] } })
    expect((await orderLinesOf(suit.id)).map((row) => [Number(row.unitPrice), row.priceSource, row.leathers])).toEqual([[AGREED, 'AGREED', [seeded.leather.cow]]])
  })

  /** The one line an order, or an offer, was made with: what it costs, and what its options add. */
  const madeLine = (as: 'ORDER' | 'QUOTE', requestId: string) =>
    one<{ unit: string; options: string[] | null; adds: string | null }>(
      as === 'ORDER'
        ? `SELECT l."unitPrice"::text AS unit, array_agg(o."valueId"::text ORDER BY o."valueId") AS options, sum(o."surchargeAmount")::text AS adds FROM "SalesOrderLine" l JOIN "PortalOrderRequest" r ON r."salesOrderId" = l."orderId" JOIN "SalesOrderLineOption" o ON o."lineId" = l.id WHERE r.id = $1 GROUP BY l.id`
        : `SELECT l."unitPrice"::text AS unit, array_agg(o."valueId"::text ORDER BY o."valueId") AS options, sum(o."surchargeAmount")::text AS adds FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" JOIN "PortalOrderRequest" r ON r."quoteId" = v."quoteId" JOIN "QuoteLineOption" o ON o."lineId" = l.id WHERE r.id = $1 GROUP BY l.id`,
      [requestId],
    )
  /** SEED-JKT-01 takes one more group for the time of `work`: a lining, with one that comes by itself when `byItself`. Leathers and that lining cost more. */
  const LINING = { group: sid('option-group:LINING'), mesh: sid('option-value:LINING:MESH'), warm: sid('option-value:LINING:WARM'), offer: sid('style-option:JKT-01:LINING') }
  const [LEATHER_ADDS, MESH_ADDS] = [40, 25]
  async function withLining(byItself: boolean, work: () => Promise<void>): Promise<void> {
    await h.database.withScope({ audience: 'office', tenantId: T, actorId: ownerId }, async (client) => {
      if ((await client.optionGroup.count({ where: { id: LINING.group } })) > 0) return
      await client.optionGroup.create({ data: { id: LINING.group, code: 'OWR-B78-LINING', name: 'Made-up lining', nameI18n: { it: 'Fodera inventata', en: 'Made-up lining' }, kind: 'SINGLE', minPicks: 0, maxPicks: 1, createdById: ownerId }, select: { id: true } })
      await client.optionValue.create({ data: { id: LINING.mesh, groupId: LINING.group, code: 'B78-MESH', name: 'Mesh', nameI18n: { it: 'Rete', en: 'Mesh' }, seq: 1, createdById: ownerId }, select: { id: true } })
      await client.optionValue.create({ data: { id: LINING.warm, groupId: LINING.group, code: 'B78-WARM', name: 'Warm', nameI18n: { it: 'Calda', en: 'Warm' }, seq: 2, createdById: ownerId }, select: { id: true } })
      await client.styleOptionGroup.create({ data: { id: LINING.offer, styleId: S.jkt01, groupId: LINING.group, seq: 92, status: 'ACTIVE', createdById: ownerId }, select: { id: true } })
    })
    const added = [newId(), newId(), newId()]
    for (const [place, [valueId, adds]] of ([[seeded.leather.cow, LEATHER_ADDS], [seeded.leather.kangaroo, LEATHER_ADDS], [LINING.mesh, MESH_ADDS]] as const).entries())
      await admin(`INSERT INTO "OptionEffect" (id, "tenantId", "valueId", kind, "priceDelta", currency, version) VALUES ($1, $2, $3, 'PRICE', $4, 'EUR', 1)`, [added[place], T, valueId, adds])
    await admin('UPDATE "StyleOptionGroup" SET status = \'ACTIVE\', "defaultValueId" = $2, "minPicks" = $3 WHERE id = $1', [LINING.offer, byItself ? LINING.mesh : null, byItself ? null : 1])
    try {
      await work()
    } finally {
      await admin('DELETE FROM "OptionEffect" WHERE id = ANY($1::uuid[])', [added])
      await admin('UPDATE "StyleOptionGroup" SET status = \'ARCHIVED\', "defaultValueId" = NULL, "minPicks" = NULL WHERE id = $1', [LINING.offer])
    }
  }

  it('a price that was typed or agreed is the price: the leather and what the product brings by itself add nothing, on an order as on an offer; at the list price they add', async () => {
    await withLining(true, async () => {
      const met: Json = {}
      let listed = 0
      for (const as of ['ORDER', 'QUOTE'] as const)
        for (const [name, leather, typed] of [['agreed', 'Cowhide', null], ['typed', 'Cowhide', '890'], ['typed, no price agreed', 'Kangaroo', '890'], ['list', 'Kangaroo', null]] as const) {
          const draft = await draftWith('buyer', `Made-up jacket, ${name}, ${as}`, [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
          listed = Number(draft.shown[0])
          const picked = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${draft.lineIds[0]!}`, { version: draft.version, choices: leatherChoice(leather, ['Cowhide', 'Kangaroo']) })
          const version = await sendAsBuyer(draft.id, picked.request.version)
          await ok('owner', 'POST', `${door(draft.id)}/accept`, { version, as, ...(typed === null ? {} : { lines: [{ lineId: draft.lineIds[0]!, unitPrice: typed }] }) })
          const line = await madeLine(as, draft.id)
          expect(line.options, `${name}, ${as}`).toEqual([leather === 'Cowhide' ? seeded.leather.cow : seeded.leather.kangaroo, LINING.mesh].sort())
          met[`${name}, ${as}`] = [Number(line.unit), Number(line.adds ?? 0)]
        }
      const adds = LEATHER_ADDS + MESH_ADDS
      const each = (as: string) => ({ [`agreed, ${as}`]: [AGREED, 0], [`typed, ${as}`]: [890, 0], [`typed, no price agreed, ${as}`]: [890, 0], [`list, ${as}`]: [listed + adds, adds] })
      expect(met).toEqual({ ...each('ORDER'), ...each('QUOTE') })
      // A suit to measure is no other case: a price typed for it stays as it was typed.
      for (const as of ['ORDER', 'QUOTE'] as const) {
        const suit = await sentSuit(`Made-up suit at our own price, ${as}`)
        await ok('owner', 'POST', `${door(suit.id)}/accept`, { version: suit.version, as, map: [{ lineId: suit.lineId, into: [{ styleId: S.jkt01, colourwayId: S.blk01, unitPrice: '890', ...(as === 'QUOTE' ? { sizes: [{ size: S.size01, quantity: 1 }] } : {}) }] }], ...(as === 'ORDER' ? { override: { reason: 'Made-up: they race next week', codes: ['MTM_AS_ORDER'] } } : {}) })
        expect([as, Number((await madeLine(as, suit.id)).unit)]).toEqual([as, 890])
      }
    })
  })

  it('an order that waits for a second person keeps its leather: made at once, and the same after the yes', async () => {
    const second = await addUser(h, TENANT, { email: 'sam.second@choice-leather.example.com', role: 'owner' })
    const reader = new Browser(h.app)
    expect((await reader.signIn(NS, second.email, second.password)).status).toBe(200)
    await enrolTotp(h, reader)
    h.clock.set(new Date(Date.now() - 2_000)) // the sign-in moved it ahead: a decision is never in the future
    const rule = newId()
    await admin(
      `INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") VALUES ($1, $2, $3, 'SALES_ORDER', 'Made-up: every order', $4, $5, true, now() - interval '30 days', now())`,
      [rule, T, companyA, JSON.stringify({ combinator: 'and', rows: [{ id: 'r1', field: 'orderValue', operator: 'gt', value: '1' }] }), second.id],
    )
    try {
      const suit = await sentSuit('Made-up suit that a second person reads')
      await ok('owner', 'POST', `${door(suit.id)}/accept`, { version: suit.version, as: 'ORDER', map: [{ lineId: suit.lineId, into: [{ styleId: S.jkt01, colourwayId: S.blk01 }] }], override: { reason: 'Made-up: they race next week', codes: ['MTM_AS_ORDER'] } })
      const order = () => one<{ id: string; status: string }>(`SELECT o.id, o.status::text AS status FROM "SalesOrder" o JOIN "PortalOrderRequest" r ON r."salesOrderId" = o.id WHERE r.id = $1`, [suit.id])
      const lines = async () => (await orderLinesOf(suit.id)).map((row) => [Number(row.unitPrice), row.priceSource, row.leathers])
      const { id, status } = await order()
      expect([status, await lines()]).toEqual(['PENDING_APPROVAL', [[AGREED, 'AGREED', [seeded.leather.cow]]]])
      const task = await one<{ id: string; version: number }>(`SELECT id, version FROM "ApprovalTask" WHERE "recordId" = $1 AND status = 'PENDING'`, [id])
      const yes = await reader.send('POST', `/approvals/tasks/${task.id}/approve`, { version: task.version }, { headers: { 'idempotency-key': `owr-b78-yes-${id}` } })
      expect(yes.status, JSON.stringify(yes.body)).toBe(200)
      expect([(await order()).status, await lines()]).toEqual(['CONFIRMED', [[AGREED, 'AGREED', [seeded.leather.cow]]]])
    } finally {
      await admin('UPDATE "ApprovalRule" SET active = false WHERE id = $1', [rule])
    }
  })

  it('a product that wants another choice first asks it in the window at its line; nobody passes it, and what was picked is on the order', async () => {
    await withLining(false, async () => {
      const draft = await draftWith('buyer', 'Made-up jacket whose lining nobody chose', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
      const picked = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${draft.lineIds[0]!}`, { version: draft.version, choices: leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']) })
      const version = await sendAsBuyer(draft.id, picked.request.version)
      const look = await ok('owner', 'POST', `${door(draft.id)}/confirm/look`, { version, as: 'ORDER' })
      expect(look.choices).toEqual([
        { lineId: draft.lineIds[0]!, seq: 1, groupId: LINING.group, group: { en: 'Made-up lining', it: 'Fodera inventata' }, atLeast: 1, values: [{ id: LINING.mesh, name: { en: 'Mesh', it: 'Rete' } }, { id: LINING.warm, name: { en: 'Warm', it: 'Calda' } }] },
      ])
      // Asked once, at its line: it is no stop without a place to answer it.
      expect([look.held, look.questions, look.ahead.filter((entry: Json) => entry.stops === 'CONFIRM')]).toEqual([null, [], []])
      // The press without it: said with its line, in both languages; no order.
      const refused = await call('owner', 'POST', `${door(draft.id)}/accept`, { version, as: 'ORDER' })
      expect(refused.status).toBe(400)
      expect((refused.body.error.issues as Json[]).map((issue) => issue.words)).toEqual([{ en: expect.stringMatching(/^Line 1: Made-up lining/), it: expect.stringMatching(/^Riga 1: Fodera inventata/) }])
      const optionPicks = [{ lineId: draft.lineIds[0]!, groupId: LINING.group, valueIds: [LINING.warm] }]
      const answered = await ok('owner', 'POST', `${door(draft.id)}/confirm/look`, { version, as: 'ORDER', optionPicks })
      expect([answered.choices, answered.held, Number(answered.prices.lines[0].price)]).toEqual([[], null, AGREED])
      await ok('owner', 'POST', `${door(draft.id)}/accept`, { version, as: 'ORDER', optionPicks })
      const line = await madeLine('ORDER', draft.id)
      expect([Number(line.unit), line.options]).toEqual([AGREED, [seeded.leather.cow, LINING.warm].sort()])
    })
  })

  it('a product of two materials that must both be chosen: its leather is the one that stands first on it, for the office and the customer; the other stays on the line under its own name', async () => {
    const first = (await one<{ seq: number }>(`SELECT seq FROM "StyleOptionGroup" WHERE "styleId" = $1 AND "groupId" = $2`, [S.jkt02, seeded.leather.groupId])).seq
    await admin('UPDATE "StyleOptionGroup" SET "minPicks" = 1 WHERE id = $1', [HIDES.offer])
    try {
      // The other hide stands after the leather on the product, then before it: by its place, never by chance of an id.
      for (const [place, leather] of [[first + 1, 'Cowhide'], [first - 1, 'Suede']] as const) {
        await admin('UPDATE "StyleOptionGroup" SET seq = $2 WHERE id = $1', [HIDES.offer, place])
        const draft = await draftWith('buyer', `Made-up jacket of two hides, ${leather} first`, [{ styleId: S.jkt02, colourwayId: S.blk02, size: S.size01 }])
        const picked = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${draft.lineIds[0]!}`, { version: draft.version, choices: leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']) })
        const version = await sendAsBuyer(draft.id, picked.request.version)
        const look = await ok('owner', 'POST', `${door(draft.id)}/confirm/look`, { version, as: 'ORDER' })
        expect(look.choices.map((choice: Json) => [choice.group.it, choice.values.map((value: Json) => value.id)])).toEqual([['Pelli inventate', [HIDES.kangaroo, HIDES.suede]]])
        await ok('owner', 'POST', `${door(draft.id)}/accept`, { version, as: 'ORDER', optionPicks: [{ lineId: draft.lineIds[0]!, groupId: HIDES.group, valueIds: [HIDES.suede] }] })
        const { id } = await one<{ id: string }>(`SELECT "salesOrderId" AS id FROM "PortalOrderRequest" WHERE id = $1`, [draft.id])
        const order = await ok('owner', 'GET', `/sales/orders/${id}`)
        expect(order.order.lines.map((line: Json) => line.material?.name)).toEqual([leather])
        expect((await ok('buyer', 'GET', `/portal/sales-orders/${id}`)).lines.map((line: Json) => line.material)).toEqual([{ name: leather }])
        const lineId = order.order.lines[0].id as string
        const printed = await h.database.withScope({ audience: 'office', tenantId: T, actorId: ownerId }, (client) => orderLinesPrinted(client as never, [lineId], 'en'))
        expect((printed.get(lineId) ?? []).map((option) => [option.group, option.value])).toEqual(expect.arrayContaining([['Leather', 'Cowhide'], ['Made-up hides', 'Suede']]))
      }
    } finally {
      await admin('UPDATE "StyleOptionGroup" SET "minPicks" = NULL, seq = $2 WHERE id = $1', [HIDES.offer, 91])
    }
  })

  it('made an offer: only the leather that is the option leaves the words; a second material stays in them', async () => {
    const draft = await draftWith('buyer', 'Made-up jacket in cowhide with a stretch', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
    const picked = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${draft.lineIds[0]!}`, { version: draft.version, choices: [...leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']), { topic: 'Fabric', options: ['Made-up stretch', 'Made-up mesh'], picked: 'Made-up stretch' }] })
    const version = await sendAsBuyer(draft.id, picked.request.version)
    await ok('owner', 'POST', `${door(draft.id)}/accept`, { version, as: 'QUOTE' })
    const line = await offeredLine(draft.id)
    expect(line.leather).toBe(seeded.leather.cow)
    expect(line.note).toContain('Made-up stretch')
    expect(line.note).not.toContain('Cowhide')
  })

  it('made an offer: a product that wants another choice first takes no option, so the words keep the leather, and it is said at the line', async () => {
    await admin('UPDATE "StyleOptionGroup" SET "minPicks" = 1 WHERE id = $1', [HIDES.offer])
    try {
      const draft = await draftWith('buyer', 'Made-up jackets whose other hide nobody chose', [{ styleId: S.jkt02, colourwayId: S.blk02, size: S.size01 }])
      const picked = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${draft.lineIds[0]!}`, { version: draft.version, choices: leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']) })
      const version = await sendAsBuyer(draft.id, picked.request.version)
      const made = await ok('owner', 'POST', `${door(draft.id)}/accept`, { version, as: 'QUOTE' })
      const line = await offeredLine(draft.id)
      expect(line.leather).toBeNull()
      expect(line.note).toContain('Cowhide')
      expect(JSON.stringify(made)).toContain('Riga 1: la pelle resta scritta nella nota')
    } finally {
      await admin('UPDATE "StyleOptionGroup" SET "minPicks" = NULL WHERE id = $1', [HIDES.offer])
    }
  })

  it('a name two MATERIAL values of the style share is no leather (never a guess); a name it offers once is', async () => {
    const draft = await draftWith('buyer', 'Made-up jackets, which kangaroo', [{ styleId: S.jkt02, colourwayId: S.blk02, size: '50' }])
    const [lineId] = draft.lineIds as [string]
    const url = `${base(draft.id)}/lines/${lineId}`
    const cow = await ok('buyer', 'PUT', url, { version: draft.version, choices: leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']) })
    expect(await leatherOf(lineId)).toBe(seeded.leather.cow)
    // SEED-JKT-02 offers the Leather group's Kangaroo and the hides' Kangaroo: two values of that name, so none.
    await ok('buyer', 'PUT', url, { version: cow.request.version, choices: leatherChoice('Kangaroo', ['Cowhide', 'Kangaroo']) })
    expect(await leatherOf(lineId)).toBeNull()
  })

  it('a name only ANOTHER style offers is no leather; an Italian topic and name (the value\'s nameI18n) is its leather', async () => {
    const draft = await draftWith('buyer', 'Made-up jackets, a leather of another jacket', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
    const [lineId] = draft.lineIds as [string]
    const url = `${base(draft.id)}/lines/${lineId}`
    // "Pelle: Vacchetta" (Cowhide's Italian name), on the line's own style.
    const italian = await ok('buyer', 'PUT', url, { version: draft.version, choices: leatherChoice('Vacchetta', ['Vacchetta', 'Canguro'], 'Pelle') })
    expect(await leatherOf(lineId)).toBe(seeded.leather.cow)
    // "Material: Suede": a MATERIAL value of SEED-JKT-02 only (the customer orders that jacket too, but not on this line).
    await ok('buyer', 'PUT', url, { version: italian.request.version, choices: leatherChoice('Suede', ['Suede', 'Cowhide'], 'Material') })
    expect(await leatherOf(lineId)).toBeNull()
  })

  it('the office\'s own draft: started by the office, the leather picked by the office on its line, kept through Confirm', async () => {
    const started = await ok('owner', 'POST', '/sales/order-requests', { companyId: companyA, partyId: P1, subject: 'Made-up office draft in cowhide', customerRef: `PO-B78-${++refs}` }, 201)
    const id = started.request.id as string
    // The office door adds described and made-to-measure rows only (office-drafts.ts: office Pick styles is not this round): the
    // customer's portal adds the catalogue row to the draft the office started (ONE draft, both doors).
    const added = await ok('buyer', 'POST', `${base(id)}/lines`, { version: started.request.version, lines: [{ styleId: S.jkt01, colourwayId: S.blk01, sizes: [{ size: S.size01, quantity: 2 }] }] })
    const lineId = (added.request.lines as Json[]).find((line) => line.style.id === S.jkt01)!.id as string
    expect(await leatherOf(lineId)).toBeNull()
    // The office's Draft page: PUT …/lines/:lineId with the row's choices.
    const picked = await ok('owner', 'PUT', `${door(id)}/lines/${lineId}`, { version: added.request.version, choices: leatherChoice('Cowhide', ['Kangaroo', 'Cowhide'], 'Material') })
    expect(await leatherOf(lineId)).toBe(seeded.leather.cow)
    expect(Number(lineIn(picked, lineId).priceNow)).toBe(AGREED)
    // Confirm of the draft (send + accept in one command).
    const confirmed = await ok('owner', 'POST', `${door(id)}/confirm`, { version: picked.request.version, as: 'ORDER' })
    expect(confirmed.request.status).toBe('ACCEPTED')
    const lines = await orderLinesOf(id)
    expect(lines.map((row) => [row.styleId, row.leathers, row.priceSource])).toEqual([[S.jkt01, [seeded.leather.cow], 'AGREED']])
    expect(Number(lines[0]!.unitPrice)).toBe(AGREED)
  })

  it('choices: null clears the leather; a change without choices or product leaves it as it is', async () => {
    const draft = await draftWith('buyer', 'Made-up jackets, leather cleared', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
    const [lineId] = draft.lineIds as [string]
    const url = `${base(draft.id)}/lines/${lineId}`
    let answer = await ok('buyer', 'PUT', url, { version: draft.version, choices: leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']) })
    expect(await leatherOf(lineId)).toBe(seeded.leather.cow)
    answer = await ok('buyer', 'PUT', url, { version: answer.request.version, note: 'Made-up: long sleeves, please.' })
    expect(await leatherOf(lineId)).toBe(seeded.leather.cow)
    answer = await ok('buyer', 'PUT', url, { version: answer.request.version, choices: null })
    expect(await one(`SELECT "materialValueId" AS leather, choices FROM "PortalOrderRequestLine" WHERE id = $1`, [lineId])).toEqual({ leather: null, choices: null })
    expect(lineIn(answer, lineId).choices).toBeNull()
    // No leather: the list price again.
    expect(Number(lineIn(answer, lineId).priceNow)).toBe(Number(draft.shown[0]))
  })

  it('an older SENT line (no leather written) takes its choice\'s leather at Confirm; a written leather wins over its choice', async () => {
    const draft = await draftWith('buyer', 'Made-up older lines', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }, { styleId: S.jkt01, colourwayId: S.red01, size: S.size01 }])
    const [older, written] = draft.lineIds as [string, string]
    const cowhide = leatherChoice('Cowhide', ['Cowhide', 'Kangaroo'])
    let answer = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${older}`, { version: draft.version, choices: cowhide })
    answer = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${written}`, { version: answer.request.version, choices: cowhide })
    const version = await sendAsBuyer(draft.id, answer.request.version)
    // A line written before owr-b-78 kept its leather only in its choice; the other line's written leather (Kangaroo) differs from its
    // choice (Cowhide).
    await withGuardsOff(async () => {
      await h.db.admin.query(`UPDATE "PortalOrderRequestLine" SET "materialValueId" = NULL WHERE id = $1`, [older])
      await h.db.admin.query(`UPDATE "PortalOrderRequestLine" SET "materialValueId" = $1 WHERE id = $2`, [seeded.leather.kangaroo, written])
    })
    expect([await leatherOf(older), await leatherOf(written)]).toEqual([null, seeded.leather.kangaroo])
    await ok('owner', 'POST', `${door(draft.id)}/accept`, { version, as: 'ORDER' })
    const lines = await orderLinesOf(draft.id)
    // Cowhide (its choice) priced AGREED; Kangaroo (written) has no agreed price: the list (no price source).
    expect(lines.map((row) => [row.colourwayId, row.leathers, row.priceSource])).toEqual([
      [S.blk01, [seeded.leather.cow], 'AGREED'],
      [S.red01, [seeded.leather.kangaroo], null],
    ])
    expect(Number(lines[0]!.unitPrice)).toBe(AGREED)
  })

  it('the Designer (no price grain) reads the leather\'s word and no price key at all; the Buyer reads the agreed price', async () => {
    const draft = await draftWith('designer', 'Made-up designer draft in cowhide', [{ styleId: S.jkt01, colourwayId: S.blk01, size: S.size01 }])
    const [lineId] = draft.lineIds as [string]
    const noPrice = (body: Json) => {
      for (const line of body.request.lines as Json[]) for (const key of ['unitPriceShown', 'priceNow', 'amount', 'brandUnitPrice']) expect(line, key).not.toHaveProperty(key)
      expect(body.request.summary).not.toHaveProperty('net')
      expect(body.seesPrices).toBe(false)
      expect(JSON.stringify(body)).not.toMatch(RECORD_PRICE_KEYS)
    }
    const picked = await ok('designer', 'PUT', `${base(draft.id)}/lines/${lineId}`, { version: draft.version, choices: leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']) })
    noPrice(picked)
    expect(lineIn(picked, lineId)).toMatchObject({ material: 'Cowhide', choices: [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: 'Cowhide' }] })
    const read = await ok('designer', 'GET', base(draft.id))
    noPrice(read)
    expect(lineIn(read, lineId).material).toBe('Cowhide')
    // Written: the leather, and no price shown (the Designer never had one to see; the pick stamped none).
    expect(await one(`SELECT "materialValueId" AS leather, "unitPriceShown" AS shown FROM "PortalOrderRequestLine" WHERE id = $1`, [lineId])).toEqual({ leather: seeded.leather.cow, shown: null })
    // The Buyer (the price grain) reads the same draft: today's price is the agreed one for the leather.
    expect(Number(lineIn(await ok('buyer', 'GET', base(draft.id)), lineId).priceNow)).toBe(AGREED)
  })

  it('on a SENT request the office changes a line\'s product and colour: no trigger error, the new style\'s leather of its choice\'s name or none; the customer never changes a sent line\'s leather', async () => {
    const draft = await draftWith('buyer', 'Made-up sent jackets, new product', [{ styleId: S.jkt02, colourwayId: S.blk02, size: '50' }, { styleId: S.jkt02, colourwayId: S.red02, size: '50' }])
    const [suede, kangaroo] = draft.lineIds as [string, string]
    let answer = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${suede}`, { version: draft.version, choices: leatherChoice('Suede', ['Suede', 'Cowhide']) })
    answer = await ok('buyer', 'PUT', `${base(draft.id)}/lines/${kangaroo}`, { version: answer.request.version, choices: leatherChoice('Kangaroo', ['Kangaroo', 'Cowhide']) })
    // On SEED-JKT-02: Suede is the hides' value; Kangaroo is two values there, so none.
    expect([await leatherOf(suede), await leatherOf(kangaroo)]).toEqual([HIDES.suede, null])
    const version = await sendAsBuyer(draft.id, answer.request.version)
    const lineRow = (lineId: string) => one(`SELECT "styleId", "colourwayId", "materialValueId" AS leather FROM "PortalOrderRequestLine" WHERE id = $1`, [lineId])
    // The office: SEED-JKT-01 in black (its own size run) — it offers no Suede: no leather, in the SAME update as the product.
    const first = await ok('owner', 'PUT', `${door(draft.id)}/lines/${suede}`, { version, styleId: S.jkt01, colourwayId: S.blk01, sizes: [{ size: S.size01, quantity: 2 }] })
    expect(first.request.status).toBe('SENT')
    expect(await lineRow(suede)).toEqual({ styleId: S.jkt01, colourwayId: S.blk01, leather: null })
    // SEED-JKT-01 in red: Kangaroo is ONE value there (the Leather group's): that leather.
    const second = await ok('owner', 'PUT', `${door(draft.id)}/lines/${kangaroo}`, { version: first.request.version, styleId: S.jkt01, colourwayId: S.red01, sizes: [{ size: S.size01, quantity: 2 }] })
    expect(second.request.status).toBe('SENT')
    expect(await lineRow(kangaroo)).toEqual({ styleId: S.jkt01, colourwayId: S.red01, leather: seeded.leather.kangaroo })
    // The customer: her portal changes no sent line (409), its leather neither; her database runtime is refused by the line guard.
    const refused = await call('buyer', 'PUT', `${base(draft.id)}/lines/${kangaroo}`, { version: second.request.version, choices: leatherChoice('Cowhide', ['Kangaroo', 'Cowhide']) })
    expect(refused.status, JSON.stringify(refused.body)).toBe(409)
    await expect(asPartner((client) => client.portalOrderRequestLine.update({ where: { id: kangaroo }, data: { materialValueId: seeded.leather.cow, version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/change only while it is a DRAFT/)
    expect(await leatherOf(kangaroo)).toBe(seeded.leather.kangaroo)
    expect((await one<{ status: string }>(`SELECT status::text AS status FROM "PortalOrderRequest" WHERE id = $1`, [draft.id])).status).toBe('SENT')
  })
})

// ---- owr-s1-f4s (F4, b-78 parity; the lead 2026-12-05): a TEXT line (DESCRIBED) given its product by the office keeps its leather.
describe('owr-s1-f4s: a described line given a product keeps its leather choice through Confirm', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** A text order of P1 sent by the Buyer: one described line with a leather choice; its id, version and line id. */
  async function sentTextOrder(subject: string, choice: ReturnType<typeof leatherChoice>): Promise<{ id: string; version: number; lineId: string }> {
    const made = await ok('buyer', 'POST', '/portal/order-requests', { subject, customerRef: `PO-B78-${++refs}` }, 201)
    const row = await ok('buyer', 'POST', `${base(made.request.id)}/custom-lines`, { version: made.request.version, line: { kind: 'DESCRIBED', description: `${subject}: as in our message`, quantity: 2, choices: choice } })
    const lineId = row.request.customLines[0].id as string
    const sent = await ok('buyer', 'POST', `${base(made.request.id)}/send`, { version: row.request.version })
    expect(sent.request.status).toBe('SENT')
    return { id: made.request.id as string, version: sent.request.version as number, lineId }
  }
  const lineRow = (lineId: string) => one(`SELECT kind::text AS kind, "styleId", "materialValueId" AS leather FROM "PortalOrderRequestLine" WHERE id = $1`, [lineId])

  it('"Cowhide" chosen on a text line: the office picks SEED-JKT-01 in black (custom-lines) → its leather is Cowhide in the same update; Confirm carries the MATERIAL option Cowhide', async () => {
    const order = await sentTextOrder('Made-up text order in cowhide', leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']))
    expect(await lineRow(order.lineId)).toEqual({ kind: 'DESCRIBED', styleId: null, leather: null }) // no product: no leather
    const picked = await ok('owner', 'PUT', `${door(order.id)}/custom-lines/${order.lineId}`, { version: order.version, styleId: S.jkt01, colourwayId: S.blk01, quantity: 2, sizes: [{ size: S.size01, quantity: 2 }] })
    expect(picked.request.status).toBe('SENT')
    expect(await lineRow(order.lineId)).toEqual({ kind: 'DESCRIBED', styleId: S.jkt01, leather: seeded.leather.cow })
    await ok('owner', 'POST', `${door(order.id)}/accept`, { version: picked.request.version, as: 'ORDER' })
    const lines = await orderLinesOf(order.id)
    expect(lines.map((row) => [row.styleId, row.colourwayId, row.leathers])).toEqual([[S.jkt01, S.blk01, [seeded.leather.cow]]])
  })

  it('a leather the new style does not offer gives none: "Suede" is SEED-JKT-02\'s (its leather), then SEED-JKT-01 (none, in the same update); Confirm carries no leather', async () => {
    const order = await sentTextOrder('Made-up text order in suede', leatherChoice('Suede', ['Suede', 'Cowhide']))
    const first = await ok('owner', 'PUT', `${door(order.id)}/custom-lines/${order.lineId}`, { version: order.version, styleId: S.jkt02, colourwayId: S.blk02, quantity: 2, sizes: [{ size: '50', quantity: 2 }] })
    expect(await lineRow(order.lineId)).toEqual({ kind: 'DESCRIBED', styleId: S.jkt02, leather: HIDES.suede })
    const second = await ok('owner', 'PUT', `${door(order.id)}/custom-lines/${order.lineId}`, { version: first.request.version, styleId: S.jkt01, colourwayId: S.blk01, quantity: 2, sizes: [{ size: S.size01, quantity: 2 }] })
    expect(await lineRow(order.lineId)).toEqual({ kind: 'DESCRIBED', styleId: S.jkt01, leather: null })
    await ok('owner', 'POST', `${door(order.id)}/accept`, { version: second.request.version, as: 'ORDER' })
    const lines = await orderLinesOf(order.id)
    expect(lines.map((row) => [row.styleId, row.colourwayId, row.leathers])).toEqual([[S.jkt01, S.blk01, null]])
  })

  // owr-s1-f4s G2 (S2's "Add a line" on a Sent order): the office still adds a line to a SENT request, so its read carries the same
  // garment types and leathers to pick as a draft's (one rule); the customer's read of the sent request carries none.
  it('G2: the office\'s read of a SENT request carries the garment types and the leathers, as a draft\'s; the customer\'s read none', async () => {
    const order = await sentTextOrder('Made-up text order, one more line', leatherChoice('Cowhide', ['Cowhide', 'Kangaroo']))
    const draft = await ok('owner', 'POST', '/sales/order-requests', { companyId: companyA, partyId: P1, subject: 'Made-up office draft beside it', customerRef: `PO-B78-${++refs}` }, 201)
    const asDraft = draft.request as Json
    // The office's Draft / Sent page reads …/draft (the draft writer's read, office door).
    const office = (await ok('owner', 'GET', `${door(order.id)}/draft`)).request as Json
    expect(office.status).toBe('SENT')
    expect(office.materials).toEqual(asDraft.materials)
    expect((office.materials as unknown[]).length).toBeGreaterThan(0)
    expect(office.madeToMeasure).toEqual(asDraft.madeToMeasure)
    const portal = (await ok('buyer', 'GET', base(order.id))).request as Json
    expect(portal.materials).toEqual([])
    expect(portal.madeToMeasure).toBeNull()
  })
})
