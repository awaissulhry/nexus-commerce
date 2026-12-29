import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { OTHER_PRODUCT_WORDS } from '@nexus/factory-domain/sales/other-products/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor, type CommandCaller } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { STYLE_SELECT } from '../../compliance/declarations/common'
import { readDeclarationFacts } from '../../compliance/declarations/facts'
import { orderImportAdapter } from '../order-import/importer'
import { applyAmendment } from '../orders/amend'
import { planManualOrder } from '../orders/manual'
import { readCatalogue } from '../portal-ordering/catalogue'
import { confirmRequest, type SentAcceptBody } from '../portal-ordering/office'
import { otherRows } from './rows'

/**
 * s2-lines-tabs (owner round 2026-12-17, session 2 PR 3, part B; plan D3, D7, N8, N13) — "Other" rows at Confirm, on the local stack
 * through the real portal sign-in and the module's functions: every factory-db seed (P1 = customer A with its own label SEED-JKT-02, P3 =
 * customer B). Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs sales/other-products`.
 *
 *   - EQUAL WORDS ARE ONE PRODUCT of this customer, a DRAFT with its SKUs; a protective kind is PPE category II, goods are not PPE
 *   - THE CODE is the brand's letters and random digits: customer B making a product of the same name learns nothing of customer A's
 *   - the same words again: the product that is there, said in words, no second one; "Did you mean …?" offers this customer's own only
 *   - NO RIGHT to manage products: 403 in words, nothing written; an existing product still confirms
 *   - A SIZE IN WORDS is one size of the product, the words kept on the line (customer-readable) and said; never a stop
 *   - THE SAME on a line of our product ("54 long", "as the sample", a person of a team list), for who manages the products and for Sales
 *   - THE CUSTOMER'S NOTE stands where the customer reads it (customerNote), never in the line's internal note
 *   - THE FILES MOVE: the same file rows name the order line, their category kept (a measurement sheet stays one)
 *   - D7: a colour added to a product of our range is this customer's alone; a refused Confirm leaves no product behind
 *   - PR-3 (B7): a size without its SKU and no price — ONE 409 names both stops; one press with both makes the order (price to follow)
 */

type Json = Record<string, any>
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 's2-other-products'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const partyA = seedUuid(NS, 'party:P1')
const partyB = seedUuid(NS, 'party:P3')

let h: Harness
const people = { aBuyer: 'ada.buyer@other-products-one.example.com', bBuyer: 'bo.buyer@other-products-two.example.com' }
type Who = keyof typeof people
const browsers = {} as Record<Who, Browser>
const officeId = newId()
const SELLS: Permission[] = ['orders.view', 'orders.manage', 'quotes.view', 'quotes.manage', 'money.price', 'files.read', 'threads.read']
const MAKES: Permission[] = [...SELLS, 'product.styles.view', 'product.styles.manage']
const office = (permissions: Permission[] = MAKES): CommandCaller => callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] })
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!

const base = (id: string) => `/portal/order-requests/${id}`
/** What the order made says beside it, in English. */
const saidOf = (done: { readonly made: { readonly warnings: readonly { readonly en: string }[] } }): string => done.made.warnings.map((words) => words.en).join(' ')
async function ok(who: Who, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browsers[who].send(method, url, method === 'GET' ? undefined : (body ?? {}))
  expect(answer.status, `${who} ${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
async function partnerPerson(email: string, partyId: string): Promise<void> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const key of ['customer-buyer', 'partner-comment', 'partner-upload']) {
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
  expect((await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })).status).toBe(200)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

/** A draft of `who` with these rows in words; its id, version and the rows' ids in their order. */
async function draft(who: Who, rows: Json[]): Promise<{ id: string; version: number; lines: string[] }> {
  let read = await ok(who, 'POST', '/portal/order-requests', { customerRef: `PO-S2-${newId().slice(-6)}` }, 201)
  const id = read.request.id as string
  for (const row of rows) read = await ok(who, 'POST', `${base(id)}/custom-lines`, { version: read.request.version, line: { kind: 'DESCRIBED', ...row } })
  const lines = [...read.request.customLines].sort((a: Json, b: Json) => a.seq - b.seq).map((line: Json) => line.id as string)
  return { id, version: read.request.version, lines }
}
async function upload(id: string, lineId: string, part: string, name: string): Promise<string> {
  const bytes = Buffer.from(`%PDF-1.4\n% made-up file: ${name}\n%%EOF\n`)
  const announced = await ok('aBuyer', 'POST', `${base(id)}/files`, { part, lineId, originalName: name, contentType: 'application/pdf', sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }, 201)
  expect((await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })).statusCode).toBeLessThan(300)
  return (await ok('aBuyer', 'POST', `${base(id)}/files/${announced.file.id}/complete`)).file.id as string
}
const versionOf = async (id: string) => (await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [id])).version
async function thrown(work: Promise<unknown>): Promise<Json> {
  try {
    await work
  } catch (error) {
    return error as Json
  }
  throw new Error('expected a refusal')
}
/** Confirm as an order; every warning the factory may pass (a price to follow…) is passed with a reason, as the window does. */
async function confirm(caller: CommandCaller, id: string, body: Omit<SentAcceptBody, 'version' | 'as'>) {
  const sent: SentAcceptBody = { version: await versionOf(id), as: 'ORDER', ...body }
  try {
    return await confirmRequest(caller, id, sent)
  } catch (error) {
    const codes = ((error as Json).issues ?? []).flatMap((issue: Json) => (/^override\//.test(issue.path) ? [issue.path.slice('override/'.length)] : []))
    if (codes.length === 0) throw error
    return confirmRequest(caller, id, { ...sent, override: { codes, reason: 'Made-up: agreed on the phone.' } } as SentAcceptBody)
  }
}
const stylesNamed = (party: string, name: string) => admin(`SELECT id, code, status::text AS status, "ppeCategory"::text AS ppe, sizes FROM "Style" WHERE "brandPartyId" = $1 AND lower(name) = lower($2) ORDER BY "createdAt"`, [party, name])
const linesOf = (orderId: string) => admin(`SELECT l.id, l."styleId", l."colourwayId", c.name AS colour, l.note, l."customerNote", l."sizeText", l."materialText", (SELECT json_agg(json_build_object('size', s.size, 'quantity', s.quantity)) FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id) AS sizes FROM "SalesOrderLine" l JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1 ORDER BY l.seq`, [orderId])

beforeAll(async () => {
  h = await startHarness('s2_other_products')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: h.database, namespace: NS })
  }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    for (const party of [partyA, partyB]) await client.portalSettings.upsert({ where: { id: party }, create: { id: party, partyId: party, portalOn: true }, update: { portalOn: true }, select: { id: true } })
    await client.user.create({ data: { id: officeId, email: 'olga.office@other-products.example.com', displayName: 'Made-up Olga', locale: 'en', status: 'ACTIVE' }, select: { id: true } })
  })
  await admin('UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1', [T])
  freshGuard(h)
  await partnerPerson(people.aBuyer, partyA)
  await partnerPerson(people.bBuyer, partyB)
  for (const who of Object.keys(people) as Who[]) browsers[who] = await signedIn(people[who])
  h.clock.set(new Date(Date.now() - 2_000))
}, 900_000)
beforeEach(() => freshGuard(h))
afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('an Other row made a new product at Confirm (D3)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('equal words are ONE product; its rows keep their size words and notes; the files move with their category', async () => {
    const rows = await draft('aBuyer', [
      { description: 'Made-up paddock suit', colourText: 'Petrol blue', sizes: [{ size: '54 long', quantity: 1 }], note: 'Made-up: name on the belt.' },
      { description: 'made-up  Paddock SUIT', colourText: 'petrol blue', sizes: [{ size: '50', quantity: 2 }] },
      { description: 'Made-up mug', colourText: 'White', sizes: [{ size: 'One', quantity: 40 }] },
    ])
    const sheet = await upload(rows.id, rows.lines[0]!, 'SHEET', 'made-up-sizes.pdf')
    const logo = await upload(rows.id, rows.lines[0]!, 'LOGO', 'made-up-logo.pdf')
    const before = await otherRows(office(), rows.id)
    expect(before.mayMake).toBe(true)
    expect(before.rows.map((row) => row.close)).toEqual([[], [], []])
    expect(before.rows[0]!.group).toBe(before.rows[1]!.group)

    const done = await confirm(office(), rows.id, {
      newProducts: [
        { key: 'suit-1', name: 'Made-up paddock suit', kind: 'suit' },
        { key: 'suit-2', name: 'made-up  Paddock SUIT', kind: 'suit' },
        { key: 'tag', name: 'Made-up mug', kind: 'goods' },
      ],
      map: [
        { lineId: rows.lines[0]!, into: [{ newProductKey: 'suit-1' }] },
        { lineId: rows.lines[1]!, into: [{ newProductKey: 'suit-2' }] },
        { lineId: rows.lines[2]!, into: [{ newProductKey: 'tag' }] },
      ],
    })
    const suits = await stylesNamed(partyA, 'Made-up paddock suit')
    expect(suits).toHaveLength(1)
    expect(suits[0]).toMatchObject({ status: 'DRAFT', ppe: 'CATEGORY_II' })
    expect(suits[0]!.code).toMatch(/^[A-Z]{3}-\d{6}$/)
    expect((await stylesNamed(partyA, 'Made-up mug'))[0]).toMatchObject({ ppe: 'NOT_PPE' })
    const lines = await linesOf(done.made.salesOrderId!)
    expect(lines.map((line) => line.styleId)).toEqual([suits[0]!.id, suits[0]!.id, expect.any(String)])
    expect(new Set(lines.slice(0, 2).map((line) => line.colourwayId)).size).toBe(1)
    expect(lines[0]).toMatchObject({ colour: 'Petrol blue', sizeText: '54 long', sizes: [{ size: '54', quantity: 1 }], customerNote: 'Made-up: name on the belt.' })
    expect(lines[0]!.note).not.toContain('name on the belt')
    expect(lines[1]).toMatchObject({ sizeText: null, sizes: [{ size: '50', quantity: 2 }] })
    expect(saidOf(done)).toContain('54 long')
    // Every size of its lines has its SKU.
    expect((await admin('SELECT size FROM "Variant" WHERE "styleId" = $1 AND status = $2 ORDER BY size', [suits[0]!.id, 'ACTIVE'])).map((row) => row.size)).toEqual(['50', '54'])
    // The SAME files, on the order line, as they were filed.
    for (const [id, category] of [[sheet, 'MEASUREMENTS'], [logo, 'ARTWORK']] as const) {
      expect(await one('SELECT "recordType" AS type, "recordId" AS record, category::text AS category, "partyId" AS party FROM "StoredFile" WHERE id = $1', [id])).toEqual({ type: 'SalesOrderLine', record: lines[0]!.id, category, party: partyA })
    }
    expect(await admin('SELECT id FROM "StoredFile" WHERE "sourceFileId" = ANY($1::uuid[])', [[sheet, logo]])).toEqual([])
  })

  it('goods whose name says they can protect are made at the Confirm, and nobody said "not protective" about them', async () => {
    const rows = await draft('aBuyer', [{ description: 'Made-up shoulder protector', colourText: 'Black', sizes: [{ size: 'One', quantity: 4 }] }])
    await confirm(office(), rows.id, { newProducts: [{ key: 'pad', name: 'Made-up shoulder protector', kind: 'goods' }], map: [{ lineId: rows.lines[0]!, into: [{ newProductKey: 'pad' }] }] })
    expect(await one('SELECT "ppeCategory"::text AS ppe, "protectionSaid" AS said FROM "Style" WHERE "brandPartyId" = $1 AND name = $2', [partyA, 'Made-up shoulder protector'])).toEqual({ ppe: 'CATEGORY_II', said: false })
  })

  it('the same words again take the product that is there; close words are offered; another customer learns nothing', async () => {
    const again = await draft('aBuyer', [{ description: 'Made-up Paddock suit', colourText: 'Petrol Blue', sizes: [{ size: '50', quantity: 1 }] }, { description: 'Made-up padock suits', sizes: [{ size: '50', quantity: 1 }] }])
    const offered = await otherRows(office(), again.id)
    expect(offered.rows[0]!.close).toMatchObject([{ name: 'Made-up paddock suit', same: true }])
    expect(offered.rows[1]!.close).toMatchObject([{ name: 'Made-up paddock suit', same: false }])
    const own = offered.rows[0]!.close[0]!
    const done = await confirm(office(), again.id, { newProducts: [{ key: 'a', name: 'Made-up Paddock suit', kind: 'suit' }], map: [{ lineId: again.lines[0]!, into: [{ newProductKey: 'a' }] }, { lineId: again.lines[1]!, into: [{ styleId: own.styleId, newColour: { name: 'petrol blue' } }] }] })
    expect(await stylesNamed(partyA, 'Made-up paddock suit')).toHaveLength(1)
    expect(saidOf(done)).toContain(own.code)

    const theirs = await draft('bBuyer', [{ description: 'Made-up paddock suit', colourText: 'Red', sizes: [{ size: '50', quantity: 1 }] }])
    expect((await otherRows(office(), theirs.id)).rows[0]!.close).toEqual([])
    await confirm(office(), theirs.id, { newProducts: [{ key: 'b', name: 'Made-up paddock suit', kind: 'suit' }], map: [{ lineId: theirs.lines[0]!, into: [{ newProductKey: 'b' }] }] })
    const [made] = await stylesNamed(partyB, 'Made-up paddock suit')
    expect(made!.code).toMatch(/^[A-Z]{3}-\d{6}$/)
    expect(made!.code).not.toBe(own.code)
  })

  it('a product that is for everybody is found by its words too, after the customer\'s own', async () => {
    const everybody = newId()
    const [own] = await stylesNamed(partyA, 'Made-up paddock suit')
    await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "Style" SELECT (jsonb_populate_record(s, jsonb_build_object('id', '${everybody}', 'code', 'SEED-ALL-1', 'name', 'Made-up paddock suit', 'brandPartyId', NULL))).* FROM "Style" s WHERE s.id = '${own!.id}'; COMMIT;`)
    try {
      const closeOf = async (buyer: string) => (await otherRows(office(), (await draft(buyer, [{ description: 'Made-up Paddock suit', sizes: [{ size: '50', quantity: 1 }] }])).id)).rows[0]!.close.map((product) => [product.code, product.same])
      const [first, second] = await closeOf('aBuyer')
      expect([first, second]).toEqual([[own!.code, true], ['SEED-ALL-1', true]])
      // Who has one of their own keeps theirs first; nobody is ever offered another customer's.
      expect((await closeOf('bBuyer')).map(([code]) => code)).not.toContain(own!.code)
      expect((await closeOf('bBuyer')).at(-1)).toEqual(['SEED-ALL-1', true])
    } finally {
      await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "Style" WHERE id = '${everybody}'; COMMIT;`)
    }
  })

  it('without the right to manage products: 403 in words and nothing made; an existing product still confirms', async () => {
    const rows = await draft('aBuyer', [{ description: 'Made-up rain cape', sizes: [{ size: '50', quantity: 1 }] }])
    const refused = await thrown(confirm(office(SELLS), rows.id, { newProducts: [{ key: 'a', name: 'Made-up rain cape', kind: 'goods' }], map: [{ lineId: rows.lines[0]!, into: [{ newProductKey: 'a' }] }] }))
    expect(refused).toMatchObject({ code: 'forbidden', message: OTHER_PRODUCT_WORDS.NO_RIGHT.en })
    expect(await stylesNamed(partyA, 'Made-up rain cape')).toEqual([])
    expect(await one('SELECT status::text AS status FROM "PortalOrderRequest" WHERE id = $1', [rows.id])).toEqual({ status: 'DRAFT' })
    const [own] = await stylesNamed(partyA, 'Made-up paddock suit')
    const done = await confirm(office(SELLS), rows.id, { map: [{ lineId: rows.lines[0]!, into: [{ styleId: own!.id, newColour: { name: 'Petrol blue' } }] }] })
    expect(done.made.salesOrderId).toEqual(expect.any(String))
  })

  it('a Confirm refused after the product was made leaves no product behind', async () => {
    const rows = await draft('aBuyer', [{ description: 'Made-up knee cup', sizes: [{ size: '50', quantity: 1 }] }])
    const refused = await thrown(confirmRequest(office(), rows.id, { version: rows.version, as: 'ORDER', newProducts: [{ key: 'a', name: 'Made-up knee cup', kind: 'goods' }], map: [{ lineId: rows.lines[0]!, into: [{ newProductKey: 'a' }] }] }))
    expect((refused.issues as Json[]).map((issue) => issue.path)).toContain('override/PRICE_TO_FOLLOW')
    expect(await stylesNamed(partyA, 'Made-up knee cup')).toEqual([])
  })
})

describe('a colour added at Confirm (D7)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('on a product of our range it is this customer’s alone: no other customer’s catalogue or line has it', async () => {
    // A product of our range (no brand), active, with a size range; the seeds' range has no SKUs yet: the colour added makes its own.
    const range = await one<{ id: string; sizes: string[] }>(`SELECT id, sizes FROM "Style" WHERE "tenantId" = $1 AND "brandPartyId" IS NULL AND status = 'ACTIVE' AND cardinality(sizes) > 0 ORDER BY code LIMIT 1`, [T])
    const rows = await draft('aBuyer', [{ description: 'Made-up: your range jacket in our teal', colourText: 'Alpha teal', sizes: [{ size: range.sizes[0]!, quantity: 1 }] }])
    const done = await confirm(office(), rows.id, { map: [{ lineId: rows.lines[0]!, into: [{ styleId: range.id, newColour: { name: 'Alpha teal' } }] }] })
    const colour = await one<{ id: string; code: string; brand: string }>('SELECT id, code, "brandPartyId" AS brand FROM "Colourway" WHERE "styleId" = $1 AND name = $2', [range.id, 'Alpha teal'])
    expect(colour).toMatchObject({ brand: partyA, code: expect.stringMatching(/^ALPHA\d{3}$/) })
    expect((await linesOf(done.made.salesOrderId!))[0]!.colourwayId).toBe(colour.id)
    const seenBy = async (partyId: string) => office().withClient(async (client) => (await readCatalogue(client, { companyId: companyA, partyId, day: businessDate(h.clock.now()), styleIds: [range.id] })).colourways.has(colour.id))
    expect([await seenBy(partyA), await seenBy(partyB)]).toEqual([true, false])
    // Customer B's row is never made in it, by its id or by its words.
    const theirs = await draft('bBuyer', [{ description: 'Made-up jacket', sizes: [{ size: range.sizes[0]!, quantity: 1 }] }])
    const wall = await thrown(confirm(office(), theirs.id, { map: [{ lineId: theirs.lines[0]!, into: [{ styleId: range.id, colourwayId: colour.id }] }] }))
    expect(wall.message).toBe(OTHER_PRODUCT_WORDS.OTHER_CUSTOMER.en)
    await confirm(office(), theirs.id, { map: [{ lineId: theirs.lines[0]!, into: [{ styleId: range.id, newColour: { name: 'Alpha teal' } }] }] })
    expect(await admin('SELECT "brandPartyId" AS brand FROM "Colourway" WHERE "styleId" = $1 AND name = $2 ORDER BY "createdAt"', [range.id, 'Alpha teal'])).toEqual([{ brand: partyA }, { brand: partyB }])
  })

  it('BRAND WALL: no declaration names it, and no office order, amendment or sheet of customer B takes it', async () => {
    const own = `"styleId" = (SELECT "styleId" FROM "Colourway" WHERE "brandPartyId" = $1 LIMIT 1)`
    const teal = await one<{ id: string; styleId: string; code: string }>(`SELECT id, "styleId", code FROM "Colourway" WHERE "brandPartyId" = $1 AND name = 'Alpha teal'`, [partyA])
    const everyones = await one<{ id: string; code: string }>(`SELECT id, code FROM "Colourway" WHERE ${own} AND "brandPartyId" IS NULL AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [partyA])
    const style = await one<{ code: string; sizes: string[] }>('SELECT code, sizes FROM "Style" WHERE id = $1', [teal.styleId])
    const wall = `Line %s (${style.code}): this colour was made for another customer; it is made and sold for that customer only. Pick another colour.`
    const day = businessDate(h.clock.now())

    // The declaration of conformity of the product: one paper for every customer (the portal's certificates, the public page).
    const printed = await office().withClient(async (client) => {
      const row = await client.style.findUniqueOrThrow({ where: { id: teal.styleId }, select: STYLE_SELECT })
      return (await readDeclarationFacts(client as never, { style: row, revision: null, companyId: companyA, marketCode: null, day })).facts.colourways.map((colourway) => colourway.id)
    })
    expect(printed).toContain(everyones.id)
    expect(printed).not.toContain(teal.id)

    // An order typed by the office.
    const problems = async (partyId: string, colourwayId: string) => {
      const plan = await office().withClient((client) => planManualOrder(client as never, { companyId: companyA, partyId, lines: [{ styleId: teal.styleId, colourwayId, sizes: [{ size: style.sizes[0]!, quantity: 1 }], unitPrice: '10' }] }, h.clock.now(), null))
      const issues: readonly { readonly message: string }[] = Array.isArray(plan) ? plan : []
      return issues.map((issue) => issue.message)
    }
    expect((await problems(partyB, teal.id)).join(' ')).toContain(wall.replace('%s', '10'))
    expect((await problems(partyB, everyones.id)).join(' ')).not.toContain('made for another customer')
    expect((await problems(partyA, teal.id)).join(' ')).not.toContain('made for another customer')

    // A new line on customer B's order.
    const theirs = await draft('bBuyer', [{ description: 'Made-up belt', sizes: [{ size: style.sizes[0]!, quantity: 1 }] }])
    // The range product has no list price for customer B: the office types it (as the Confirms below).
    const made = await confirm(office(), theirs.id, { map: [{ lineId: theirs.lines[0]!, into: [{ styleId: teal.styleId, colourwayId: everyones.id, unitPrice: '10' }] }] })
    const orderId = made.made.salesOrderId!
    const version = (await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orderId])).version
    const kept = (await linesOf(orderId)).map((line) => ({ id: line.id as string }))
    const amended = await thrown(applyAmendment(office(), orderId, { version, lines: [...kept, { styleId: teal.styleId, colourwayId: teal.id, sizes: [{ size: style.sizes[0]!, quantity: 1 }], unitPrice: '10' }] } as never))
    expect(JSON.stringify(amended.issues)).toContain('this colour was made for another customer')
    expect(await linesOf(orderId)).toHaveLength(kept.length)

    // A sheet: customer B's finds no such colour, by its name or its code.
    const codes = new Map((await admin<{ id: string; code: string }>('SELECT id, code FROM "Party" WHERE id = ANY($1::uuid[])', [[partyA, partyB]])).map((row) => [row.id, row.code]))
    const sheet = async (partyId: string, colour: string) => {
      const caller = office()
      const row = { rowNumber: 1, action: 'CREATE', key: { order: 'S-1', style: style.code, colour, size: style.sizes[0] }, values: { customer: codes.get(partyId), quantity: 1, unitPrice: '10' } }
      const answers = await caller.withClient((client) => orderImportAdapter.check!(client as never, [row] as never, { companyId: companyA } as never, { audience: 'office', tenantId: T, grants: [{ permissions: MAKES, companies: 'all', sites: 'all', parties: 'all' }] }))
      return answers[0]!.map((issue) => issue.message)
    }
    // Customer B has an "Alpha teal" of its own (made in the test above): set aside while it asks, so the name can reach only customer A's.
    const bOwn = (await admin<{ id: string }>(`SELECT id FROM "Colourway" WHERE "styleId" = $1 AND "brandPartyId" = $2 AND name = 'Alpha teal' AND status = 'ACTIVE'`, [teal.styleId, partyB])).map((row) => row.id)
    const setB = async (status: 'ACTIVE' | 'ARCHIVED') => {
      for (const id of bOwn) await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Colourway" SET status = '${status}' WHERE id = '${id}'; COMMIT;`)
    }
    await setB('ARCHIVED')
    try {
      for (const colour of ['Alpha teal', teal.code]) expect(await sheet(partyB, colour)).toEqual([`${style.code} has no active colour ${colour}.`])
    } finally {
      await setB('ACTIVE')
    }
    expect((await sheet(partyA, 'Alpha teal')).join(' ')).not.toContain('has no active colour')
  })

  // PR-3 (B7 = R2 D7; the hard review's claims 3 and 4): the price stop came only after the first "Do it anyway…" fixed the product — a
  // second window, and with the web's old resend a loop. Now ONE 409 names the size stop AND the price stop; one press with both makes it.
  it('a product nobody ordered yet: its own sizes are no question to who manages the products; a size it was not made with still is', async () => {
    // A copy of a product of our range, with no SKU: as a person makes one in the window "A new product".
    const like = await one<{ id: string; sizes: string[]; colourwayId: string }>(
      `SELECT s.id, s.sizes, c.id AS "colourwayId" FROM "Style" s JOIN "Colourway" c ON c."styleId" = s.id
        WHERE s."tenantId" = $1 AND s."brandPartyId" IS NULL AND s.status = 'ACTIVE' AND c."brandPartyId" IS NULL AND c.status = 'ACTIVE' AND cardinality(s.sizes) > 2 ORDER BY s.code, c.code LIMIT 1`,
      [T],
    )
    // Its last size is the one it was not made with.
    const range = { id: newId(), colourwayId: newId(), sizes: like.sizes.slice(0, -1), outside: like.sizes.at(-1)! }
    await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "Style" SELECT (jsonb_populate_record(s, jsonb_build_object('id', '${range.id}', 'code', 'SEED-FIRST-1', 'sizes', '${JSON.stringify(range.sizes)}'::jsonb, 'baseSize', NULL))).* FROM "Style" s WHERE s.id = '${like.id}';
      INSERT INTO "Colourway" SELECT (jsonb_populate_record(c, jsonb_build_object('id', '${range.colourwayId}', 'styleId', '${range.id}'))).* FROM "Colourway" c WHERE c.id = '${like.colourwayId}'; COMMIT;`)
    const ask = async (size: string, by: CommandCaller) => {
      const rows = await draft('bBuyer', [{ description: 'Made-up: the first of these', sizes: [{ size, quantity: 1 }] }])
      const body: SentAcceptBody = { version: await versionOf(rows.id), as: 'ORDER', map: [{ lineId: rows.lines[0]!, into: [{ styleId: range.id, colourwayId: range.colourwayId, unitPrice: '10' }] }] }
      return { rows, body, by }
    }
    const pathsOf = async ({ rows, body, by }: Awaited<ReturnType<typeof ask>>) => ((((await thrown(confirmRequest(by, rows.id, body))) as Json).issues ?? []) as Json[]).map((issue) => issue.path as string).join(' ')
    expect(await pathsOf(await ask(range.outside, office()))).toMatch(/SIZE_NOT_IN_RANGE/)
    expect(await admin('SELECT id FROM "Variant" WHERE "styleId" = $1', [range.id])).toEqual([])
    // Who may not change the products is told as before, and makes nothing.
    expect(await pathsOf(await ask(range.sizes[0]!, office(SELLS)))).toMatch(/SIZE_/)
    expect(await admin('SELECT id FROM "Variant" WHERE "styleId" = $1', [range.id])).toEqual([])
    const first = await ask(range.sizes[0]!, office())
    // No question at all: the press makes the order.
    const done = await confirmRequest(office(), first.rows.id, first.body)
    expect(done.made.salesOrderId).toEqual(expect.any(String))
    const made = await admin<{ size: string; status: string }>('SELECT size, status::text AS status FROM "Variant" WHERE "styleId" = $1 AND "colourwayId" = $2', [range.id, range.colourwayId])
    expect(made.map((row) => row.size).sort()).toEqual([...range.sizes].sort())
  })

  it('a product with a version in force: its first order makes the SKUs of that version, never of a size or a colour that the version leaves out', async () => {
    const like = await one<{ id: string; sizes: string[]; colourwayId: string; revisionId: string }>(
      `SELECT s.id, s.sizes, c.id AS "colourwayId", (SELECT r.id FROM "StyleRevision" r WHERE r."tenantId" = $1 AND r.status = 'RELEASED' LIMIT 1) AS "revisionId" FROM "Style" s JOIN "Colourway" c ON c."styleId" = s.id
        WHERE s."tenantId" = $1 AND s."brandPartyId" IS NULL AND s.status = 'ACTIVE' AND c."brandPartyId" IS NULL AND c.status = 'ACTIVE' AND cardinality(s.sizes) > 2 ORDER BY s.code, c.code LIMIT 1`,
      [T],
    )
    const range = { id: newId(), colourwayId: newId(), otherColour: newId(), sizes: like.sizes, released: like.sizes.slice(0, 2) }
    await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "Style" SELECT (jsonb_populate_record(s, jsonb_build_object('id', '${range.id}', 'code', 'SEED-FIRST-2', 'baseSize', NULL))).* FROM "Style" s WHERE s.id = '${like.id}';
      INSERT INTO "Colourway" SELECT (jsonb_populate_record(c, jsonb_build_object('id', '${range.colourwayId}', 'styleId', '${range.id}'))).* FROM "Colourway" c WHERE c.id = '${like.colourwayId}';
      INSERT INTO "Colourway" SELECT (jsonb_populate_record(c, jsonb_build_object('id', '${range.otherColour}', 'styleId', '${range.id}', 'code', 'SEEDX', 'name', 'Seed other'))).* FROM "Colourway" c WHERE c.id = '${like.colourwayId}';
      INSERT INTO "StyleRevision" SELECT (jsonb_populate_record(r, jsonb_build_object('id', '${newId()}', 'styleId', '${range.id}', 'revision', 1, 'releasedColourwayIds', jsonb_build_array('${range.colourwayId}'), 'releasedSizes', '${JSON.stringify(range.released)}'::jsonb))).* FROM "StyleRevision" r WHERE r.id = '${like.revisionId}'; COMMIT;`)
    const rows = await draft('bBuyer', [{ description: 'Made-up: the first of a version', sizes: [{ size: range.released[0]!, quantity: 1 }] }])
    const body: SentAcceptBody = { version: await versionOf(rows.id), as: 'ORDER', map: [{ lineId: rows.lines[0]!, into: [{ styleId: range.id, colourwayId: range.colourwayId, unitPrice: '10' }] }] }
    const done = await confirmRequest(office(), rows.id, body)
    expect(done.made.salesOrderId).toEqual(expect.any(String))
    const made = await admin<{ size: string; colourwayId: string }>('SELECT size, "colourwayId" FROM "Variant" WHERE "styleId" = $1', [range.id])
    expect(made.map((row) => row.size).sort()).toEqual([...range.released].sort())
    expect(new Set(made.map((row) => row.colourwayId))).toEqual(new Set([range.colourwayId]))
  })

  it('a range colour with no price and a size without its SKU: ONE 409 names SIZE_NOT_OFFERED and PRICE_TO_FOLLOW; both passed, the order is made', async () => {
    // A colour of our range (no brand) and a size of the range with no active SKU in it; customer B has no price for the range product.
    const target = await one<{ styleId: string; colourwayId: string; size: string }>(
      `SELECT s.id AS "styleId", c.id AS "colourwayId", z.size FROM "Style" s JOIN "Colourway" c ON c."styleId" = s.id CROSS JOIN LATERAL unnest(s.sizes) AS z(size)
        WHERE s."tenantId" = $1 AND s."brandPartyId" IS NULL AND s.status = 'ACTIVE' AND c."brandPartyId" IS NULL AND c.status = 'ACTIVE'
          AND NOT EXISTS (SELECT 1 FROM "Variant" v WHERE v."styleId" = s.id AND v."colourwayId" = c.id AND v.size = z.size AND v.status = 'ACTIVE')
        ORDER BY s.code, c.code, z.size LIMIT 1`,
      [T],
    )
    const skuOf = () => admin('SELECT id FROM "Variant" WHERE "styleId" = $1 AND "colourwayId" = $2 AND size = $3 AND status = $4', [target.styleId, target.colourwayId, target.size, 'ACTIVE'])

    // The office's typed order plans the same: both stops, each `override/…` (the kit's 409, never a 400), no plain problem of the line.
    const planned = await office().withClient((client) => planManualOrder(client as never, { companyId: companyA, partyId: partyB, lines: [{ styleId: target.styleId, colourwayId: target.colourwayId, sizes: [{ size: target.size, quantity: 1 }] }] }, h.clock.now(), null))
    const plannedPaths = (Array.isArray(planned) ? planned : []).map((issue: { readonly path: string }) => issue.path)
    expect(plannedPaths).toEqual(expect.arrayContaining(['override/SIZE_NOT_OFFERED', 'override/PRICE_TO_FOLLOW']))
    expect(plannedPaths.filter((path) => path.startsWith('body/lines/0'))).toEqual([])

    // The Confirm: ONE refusal, every code may be passed (one "Do it anyway…" window), nothing written.
    const rows = await draft('bBuyer', [{ description: 'Made-up: your range jacket, its price later', sizes: [{ size: target.size, quantity: 1 }] }])
    const body: SentAcceptBody = { version: await versionOf(rows.id), as: 'ORDER', map: [{ lineId: rows.lines[0]!, into: [{ styleId: target.styleId, colourwayId: target.colourwayId }] }] }
    const first = await thrown(confirmRequest(office(), rows.id, body))
    const paths = ((first.issues ?? []) as Json[]).map((issue) => issue.path as string)
    expect(first.code).toBe('conflict')
    expect(paths).toEqual(expect.arrayContaining(['override/SIZE_NOT_OFFERED', 'override/PRICE_TO_FOLLOW']))
    expect(paths.every((path) => path.startsWith('override/'))).toBe(true)
    expect(await skuOf()).toEqual([])
    expect(await one('SELECT status::text AS status FROM "PortalOrderRequest" WHERE id = $1', [rows.id])).toEqual({ status: 'DRAFT' })

    // ONE press with that window's codes: the order is made — the SKU made, the line saved with its price to follow at 0.
    const codes = paths.map((path) => path.slice('override/'.length))
    const done = await confirmRequest(office(), rows.id, { ...body, override: { codes, reason: 'Made-up: size and price agreed on the phone.' } } as SentAcceptBody)
    expect(done.made.salesOrderId).toEqual(expect.any(String))
    expect(await skuOf()).toHaveLength(1)
    const lines = await admin<{ unitPrice: string; netAmount: number; priceToFollow: boolean }>(`SELECT "unitPrice"::text AS "unitPrice", "netAmount", "priceToFollow" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [done.made.salesOrderId])
    expect(lines).toEqual([{ unitPrice: '0.000000', netAmount: 0, priceToFollow: true }])
  })
})

// The lead's decision of 2026-12-17: a size the product does not have is never a 403 for a person who may not manage the products.
describe('a size the product does not have', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const product = async () => one<{ id: string; black: string; sizes: string[] }>(`SELECT s.id, c.id AS black, s.sizes FROM "Style" s JOIN "Colourway" c ON c."styleId" = s.id AND c.code = 'BLK' WHERE s."tenantId" = $1 AND s.code = 'SEED-JKT-02'`, [T])
  const skus = (styleId: string) => admin(`SELECT size, status::text AS status FROM "Variant" WHERE "styleId" = $1 ORDER BY size, id`, [styleId])
  const paths = (refused: Json) => ((refused.issues ?? []) as Json[]).map((issue) => issue.path as string)
  const reason = 'Made-up: the rider is taller than our range.'
  let orderId: string

  it('Sales goes on at Confirm: the size stays on the line only, the product as it was', async () => {
    const jacket = await product()
    expect(jacket.sizes).not.toContain('56')
    const before = await skus(jacket.id)
    const rows = await draft('aBuyer', [{ description: 'Made-up tall rider jacket', sizes: [{ size: '56', quantity: 2 }] }])
    const body: SentAcceptBody = { version: rows.version, as: 'ORDER', map: [{ lineId: rows.lines[0]!, into: [{ styleId: jacket.id, colourwayId: jacket.black, unitPrice: '10' }] }] }
    const asked = await thrown(confirmRequest(office(SELLS), rows.id, body))
    expect(paths(asked)).toContain('override/SIZE_ON_LINE_ONLY')
    expect(paths(asked).join(' ')).not.toMatch(/SIZE_NOT_/)
    expect(asked.issues.find((issue: Json) => issue.path === 'override/SIZE_ON_LINE_ONLY').message).toContain('56 is made as 54')
    const codes = paths(asked).map((path) => path.slice('override/'.length))
    const done = await confirmRequest(office(SELLS), rows.id, { ...body, override: { codes, reason } })
    orderId = done.made.salesOrderId!
    expect(await linesOf(orderId)).toMatchObject([{ styleId: jacket.id, colourwayId: jacket.black, sizeText: '56', note: expect.stringContaining('Size asked: 56'), sizes: [{ size: '54', quantity: 2 }] }])
    expect((await product()).sizes).toEqual(jacket.sizes)
    expect(await skus(jacket.id)).toEqual(before)
    const made = await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [orderId])
    expect(made.after.overridden).toMatchObject({ reason, codes: expect.arrayContaining(['SIZE_ON_LINE_ONLY']) })
  })

  it('the same for a new line of a change; another size later takes the words with it', async () => {
    const jacket = await product()
    const change = async (lines: Json[], override?: Json) => ({ version: (await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orderId])).version, reason: 'Made-up: one more rider.', lines, ...(override ? { override } : {}) }) as never
    const [first] = await linesOf(orderId)
    const lines = [{ id: first!.id }, { styleId: jacket.id, colourwayId: jacket.black, sizes: [{ size: '48', quantity: 1 }], unitPrice: '10' }]
    expect(paths(await thrown(applyAmendment(office(SELLS), orderId, await change(lines))))).toEqual(['override/SIZE_ON_LINE_ONLY'])
    await applyAmendment(office(SELLS), orderId, await change(lines, { codes: ['SIZE_ON_LINE_ONLY'], reason }))
    const added = (await linesOf(orderId)).find((line) => line.id !== first!.id)!
    expect(added).toMatchObject({ sizeText: '48', note: 'Size asked: 48', sizes: [{ size: '50', quantity: 1 }] })
    await applyAmendment(office(SELLS), orderId, await change([{ id: first!.id }, { id: added.id, sizes: [{ size: '52', quantity: 1 }] }]))
    expect((await linesOf(orderId)).find((line) => line.id === added.id)).toMatchObject({ sizeText: null, note: null, sizes: [{ size: '52', quantity: 1 }] })
    expect((await linesOf(orderId)).find((line) => line.id === first!.id)).toMatchObject({ sizeText: '56' })
    expect((await product()).sizes).toEqual(jacket.sizes)
  })

  it('who manages the products goes on as before: the size joins the range, with its SKU', async () => {
    const jacket = await product()
    const rows = await draft('aBuyer', [{ description: 'Made-up tall rider jacket', sizes: [{ size: '56', quantity: 1 }] }])
    const done = await confirm(office(MAKES), rows.id, { map: [{ lineId: rows.lines[0]!, into: [{ styleId: jacket.id, colourwayId: jacket.black, unitPrice: '10' }] }] })
    expect(await linesOf(done.made.salesOrderId!)).toMatchObject([{ sizeText: null, sizes: [{ size: '56', quantity: 1 }] }])
    expect((await product()).sizes).toEqual([...jacket.sizes, '56'])
    expect(await admin(`SELECT status::text AS status FROM "Variant" WHERE "styleId" = $1 AND "colourwayId" = $2 AND size = '56'`, [jacket.id, jacket.black])).toEqual([{ status: 'ACTIVE' }])
  })
})

// The lead's question of 2026-12-17: a customer sends a row of our product with a size in its own words; the Confirm never answers 400.
describe('a size in own words on a line of our product', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const reason = 'Made-up: agreed on the phone.'
  const product = async () => one<{ id: string; black: string; sizes: string[]; base: string | null; skus: number }>(`SELECT s.id, c.id AS black, s.sizes, s."baseSize" AS base, (SELECT count(*)::int FROM "Variant" v WHERE v."styleId" = s.id) AS skus FROM "Style" s JOIN "Colourway" c ON c."styleId" = s.id AND c.code = 'BLK' WHERE s."tenantId" = $1 AND s.code = 'SEED-JKT-02'`, [T])
  /** The Confirm as the window presses it: a size in own words is no reason's to pass, it is picked at its line (`pick`); the rest goes with one reason. */
  const onePress = async (caller: CommandCaller, id: string, more: Pick<SentAcceptBody, 'map'> = {}, pick?: string) => {
    const sent: SentAcceptBody = { version: await versionOf(id), as: 'ORDER', ...more }
    let asked: string[] = []
    let words = ''
    const done = await confirmRequest(caller, id, sent).catch(async (error: Json) => {
      asked = ((error.issues ?? []) as Json[]).map((issue) => issue.path as string)
      words = ((error.issues ?? []) as Json[]).map((issue) => issue.message as string).join(' ')
      expect(asked.length > 0 && asked.every((path) => path.startsWith('override/') || (pick !== undefined && path === 'check/SIZE_NOT_NAMED')), `${error.message} ${asked.join(', ')}`).toBe(true)
      const codes = asked.filter((path) => path.startsWith('override/')).map((path) => path.slice('override/'.length))
      const override = codes.length > 0 ? { override: { codes, reason } } : {}
      if (pick === undefined) return confirmRequest(caller, id, { ...sent, ...override })
      // A reason alone passes no size in own words: it is refused again, by the size.
      const again = (await thrown(confirmRequest(caller, id, { ...sent, override: { codes: [...codes, 'SIZE_NOT_NAMED'], reason } }))) as unknown as Json
      expect(((again.issues ?? []) as Json[]).map((issue) => issue.path)).toContain('check/SIZE_NOT_NAMED')
      const lines = await admin<{ id: string }>('SELECT id FROM "PortalOrderRequestLine" WHERE "requestId" = $1 ORDER BY seq', [id])
      return confirmRequest(caller, id, { ...sent, ...override, sizePicks: lines.map((line) => ({ lineId: line.id, words: 'as the sample', pick: { size: pick } })) })
    })
    return { asked, words, done }
  }
  /** A draft of the customer: each size one row of the black jacket, two pieces; `catalogue`: the row is a line of the catalogue itself. */
  const sizesAsked = async (sizes: { size: string; catalogue: boolean }[]) => {
    const jacket = await product()
    const made = (await ok('aBuyer', 'POST', '/portal/order-requests', { customerRef: `PO-S2-${newId().slice(-6)}` }, 201)).request
    const answer = await ok('aBuyer', 'PUT', `${base(made.id)}/rows`, { version: made.version, rows: sizes.map(({ size, catalogue }, index) => ({ key: `row-${index}`, styleId: jacket.id, colourwayId: jacket.black, size: catalogue ? '50' : size, pieces: 2 })) })
    for (const [index, { size, catalogue }] of sizes.entries()) {
      if (!catalogue) continue
      // As an older row of the catalogue keeps it: the size is another row of the line, its words as typed.
      const lineId = (answer.rows as Json[]).find((row) => row.key === `row-${index}`)!.lineId as string
      await admin(`INSERT INTO "PortalOrderRequestSize" SELECT (jsonb_populate_record(s, jsonb_build_object('id', $2::uuid, 'size', $3::text))).* FROM "PortalOrderRequestSize" s WHERE s."lineId" = $1`, [lineId, newId(), size])
      await admin(`DELETE FROM "PortalOrderRequestSize" WHERE "lineId" = $1 AND size <> $2`, [lineId, size])
    }
    return made.id as string
  }

  for (const [who, permissions] of [['who manages the products', MAKES], ['Sales', SELLS]] as const) {
    it(`${who}: "54 long" is made as 54 and said; "as the sample" is never guessed: it is made in the size picked; the words kept, the product as it was`, async () => {
      const before = await product()
      const id = await sizesAsked([{ size: '54 long', catalogue: true }, { size: 'as the sample', catalogue: true }, { size: '54 long', catalogue: false }, { size: 'as the sample', catalogue: false }])
      expect((await admin('SELECT kind::text AS kind FROM "PortalOrderRequestLine" WHERE "requestId" = $1 ORDER BY seq', [id])).map((row) => row.kind)).toEqual(['CATALOGUE', 'CATALOGUE', 'DESCRIBED', 'DESCRIBED'])
      // Not the product's base size and not its first: the size somebody picked.
      const sample = before.sizes.find((size) => size !== before.base && size !== before.sizes[0] && size !== '54')!
      const { asked, words: said, done } = await onePress(office([...permissions]), id, {}, sample)
      expect(asked.filter((path) => path.includes('SIZE'))).toEqual(['check/SIZE_NOT_NAMED'])
      expect(said).toContain('Line 2: “as the sample” is not one of our sizes. Pick the size. Line 4: “as the sample” is not one of our sizes. Pick the size.')
      expect(said).not.toContain('54 long')
      const long = { sizeText: '54 long', note: expect.stringContaining('Size asked: 54 long'), sizes: [{ size: '54', quantity: 2 }] }
      const words = { sizeText: 'as the sample', note: expect.stringContaining('Size asked: as the sample'), sizes: [{ size: sample, quantity: 2 }] }
      expect(await linesOf(done.made.salesOrderId!)).toMatchObject([long, words, long, words])
      for (const line of [1, 3]) expect(done.made.warnings).toContainEqual({ it: expect.stringMatching(new RegExp(`^Riga ${line}: la taglia “54 long”.+come taglia 54`)), en: expect.stringMatching(new RegExp(`^Line ${line}: the size “54 long”.+made as size 54`)) })
      expect(saidOf(done)).not.toContain('as the sample')
      expect(await product()).toEqual(before)
    })
  }

  it('the office types the size in the map: no question about it, the line is made in that size', async () => {
    const jacket = await product()
    const id = await sizesAsked([{ size: 'as the sample', catalogue: false }])
    const lineId = (await one<{ id: string }>('SELECT id FROM "PortalOrderRequestLine" WHERE "requestId" = $1', [id])).id
    const { asked, done } = await onePress(office(SELLS), id, { map: [{ lineId, into: [{ styleId: jacket.id, colourwayId: jacket.black, sizes: [{ size: '54', quantity: 2 }] }] }] })
    expect(asked.join(' ')).not.toContain('SIZE')
    expect(await linesOf(done.made.salesOrderId!)).toMatchObject([{ sizes: [{ size: '54', quantity: 2 }] }])
  })

  it('a person of a team list with such a size: the line says each size with its pieces; the sizes that come later leave it there', async () => {
    const jacket = await product()
    const made = (await ok('aBuyer', 'POST', '/portal/order-requests', { customerRef: `PO-S2-${newId().slice(-6)}` }, 201)).request
    const team = async (version: number, people: Json[]) => {
      const added = await ok('aBuyer', 'POST', `${base(made.id)}/custom-lines`, { version, line: { kind: 'DESCRIBED', description: 'Made-up team jackets', byPerson: true, styleId: jacket.id, colourwayId: jacket.black } })
      const line = [...added.request.customLines].sort((a: Json, b: Json) => b.seq - a.seq)[0]!.id as string
      return (await ok('aBuyer', 'POST', `${base(made.id)}/lines/${line}/people`, { version: added.request.version, people })).request.version as number
    }
    const bySize = (name: string, size: string) => ({ name, measureBy: 'SIZE', size })
    const next = await team(made.version, [bySize('Made-up Rider Uno', '50'), bySize('Made-up Rider Due', '54 long'), bySize('Made-up Rider Cinque', 'as the sample')])
    await team(next, [bySize('Made-up Rider Tre', '54 long'), { name: 'Made-up Rider Quattro', measureBy: 'LATER' }])
    const { asked, words: said, done } = await onePress(office(SELLS), made.id, {}, '50')
    expect(asked).toEqual(expect.arrayContaining(['check/SIZE_NOT_NAMED', 'override/SIZES_TO_FOLLOW']))
    expect(said).toContain('Line 1: “as the sample” is not one of our sizes. Pick the size.')
    expect(said).not.toContain('Rider')
    const orderId = done.made.salesOrderId!
    const [whole, part] = await linesOf(orderId)
    expect(whole).toMatchObject({ sizeText: '50 × 1, 54 long × 1, as the sample × 1' })
    expect((whole!.sizes as Json[]).reduce((sum, row) => sum + (row.quantity as number), 0)).toBe(3)
    expect(part).toMatchObject({ sizeText: '54 long × 1', sizes: [{ size: '54', quantity: 1 }] })
    expect(`${whole!.note} ${part!.note} ${saidOf(done)}`).not.toContain('Rider')
    // The fourth person's size comes: the words of the third stay on the line.
    const version = (await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orderId])).version
    await applyAmendment(office(SELLS), orderId, { version, lines: [{ id: whole!.id }, { id: part!.id, sizes: [{ size: '54', quantity: 1 }, { size: '50', quantity: 1 }] }] } as never)
    expect((await linesOf(orderId))[1]).toMatchObject({ sizeText: '54 long × 1', note: expect.stringContaining('Size asked: 54 long × 1'), sizes: expect.arrayContaining([{ size: '54', quantity: 1 }, { size: '50', quantity: 1 }]) })
  })
})

describe('a row without a colour, on a product that is there', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a colour is picked, named, or said to follow as "As asked"; Sales names one the product has, a new one needs the right', async () => {
    const [own] = await stylesNamed(partyA, 'Made-up paddock suit')
    const row = () => draft('aBuyer', [{ description: 'Made-up paddock suit', sizes: [{ size: own!.sizes[0], quantity: 1 }] }])
    const into = (colour: Json, lineId: string) => ({ map: [{ lineId, into: [{ styleId: own!.id, unitPrice: '10', ...colour }] }] }) as never
    const none = await row()
    expect((await thrown(confirm(office(), none.id, into({}, none.lines[0]!)))).message).toBe(OTHER_PRODUCT_WORDS.NO_COLOUR.en)
    expect((await thrown(confirm(office(SELLS), none.id, into({ newColour: { name: 'As asked' } }, none.lines[0]!)))).code).toBe('forbidden')
    const done = await confirm(office(), none.id, into({ newColour: { name: 'As asked' } }, none.lines[0]!))
    const [line] = await linesOf(done.made.salesOrderId!)
    expect(line).toMatchObject({ styleId: own!.id, colour: 'As asked' })
    // The next one takes the same colour: no right is needed for what is there.
    const next = await row()
    const again = await confirm(office(SELLS), next.id, into({ newColour: { name: 'as asked' } }, next.lines[0]!))
    expect((await linesOf(again.made.salesOrderId!))[0]!.colourwayId).toBe(line!.colourwayId)
  })
})

// The lead's decision of 2026-12-17: the customer's own "New…" design (a draft with no colour and no sizes) never ends in a 403 for Sales.
describe('the customer’s own draft design at Confirm', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  // Customer B asks its own design here: a portal design is made for the customer's own label, which takes a party with the BRAND role
  // (product/styles/store.ts brandProblems); the seeds' P3 is a plain customer. Given only now: D3 above confirms for B as a plain customer.
  beforeAll(async () => {
    await admin(`UPDATE "Party" SET roles = ARRAY['CUSTOMER', 'BRAND']::"PartyRole"[] WHERE id = $1`, [partyB])
  })
  const designOf = async (who: Who, name: string) => {
    const { styleId } = await ok(who, 'POST', '/portal/catalogue/designs', { name, kind: 'suit' }, 201)
    const sizes = (await admin<{ code: string }>(`SELECT z.code FROM "Size" z JOIN "Style" s ON s."sizeScaleId" = z."scaleId" WHERE s.id = $1 AND z.status = 'ACTIVE' ORDER BY z.seq, z.code`, [styleId])).map((size) => size.code)
    return { styleId: styleId as string, sizes }
  }
  const state = (styleId: string) => one(`SELECT status::text AS status, sizes, (SELECT coalesce(json_agg(c.name ORDER BY c."createdAt"), '[]') FROM "Colourway" c WHERE c."styleId" = s.id) AS colours, (SELECT count(*)::int FROM "Variant" v WHERE v."styleId" = s.id) AS skus FROM "Style" s WHERE s.id = $1`, [styleId])
  const paths = (refused: Json) => ((refused.issues ?? []) as Json[]).map((issue) => issue.path as string)
  const reason = 'Made-up: their own design, agreed on the phone.'

  it('Sales: one 409 says what is added, one press goes on; two rows make it once; it stays a draft; one audit row names who pressed', async () => {
    const design = await designOf('aBuyer', 'Made-up night suit')
    const [small, large] = [design.sizes[0]!, design.sizes.at(-1)!]
    const rows = await draft('aBuyer', [
      { description: 'Made-up night suit', colourText: 'Petrol blue', sizes: [{ size: small, quantity: 1 }] },
      { description: 'Made-up night suit', colourText: 'petrol BLUE', sizes: [{ size: large, quantity: 2 }] },
    ])
    // One row is named in the window, the other names its design itself (as its customer picked it).
    await admin('UPDATE "PortalOrderRequestLine" SET "styleId" = $2 WHERE id = $1', [rows.lines[1], design.styleId])
    const body: SentAcceptBody = { version: rows.version, as: 'ORDER', map: [{ lineId: rows.lines[0]!, into: [{ styleId: design.styleId, unitPrice: '10' }] }] }
    const asked = await thrown(confirmRequest(office(SELLS), rows.id, body))
    expect(asked.code).toBe('conflict')
    expect(paths(asked)[0]).toBe('override/OWN_DESIGN_COMPLETED')
    expect(paths(asked).join(' ')).not.toMatch(/SIZE_|COLOURWAY_|check\//)
    expect(asked.issues[0].message).toContain(`colour “Petrol blue” and size${small === large ? '' : 's'} `)
    expect(await state(design.styleId)).toEqual({ status: 'DRAFT', sizes: [], colours: [], skus: 0 })

    const codes = paths(asked).map((path) => path.slice('override/'.length))
    const done = await confirmRequest(office(SELLS), rows.id, { ...body, override: { codes, reason } })
    expect(await linesOf(done.made.salesOrderId!)).toMatchObject([
      { styleId: design.styleId, colour: 'Petrol blue', sizes: [{ size: small, quantity: 1 }] },
      { styleId: design.styleId, colour: 'Petrol blue', sizes: [{ size: large, quantity: 2 }] },
    ])
    expect(await state(design.styleId)).toEqual({ status: 'DRAFT', sizes: [...new Set([small, large])], colours: ['Petrol blue'], skus: new Set([small, large]).size })
    const audits = await admin<{ actor: string; after: Json }>(`SELECT "actorId" AS actor, after FROM "AuditLog" WHERE "recordType" = 'Style' AND "recordId" = $1 AND after->>'raisedFrom' = 'CONFIRM'`, [design.styleId])
    expect(audits).toMatchObject([{ actor: officeId, after: { coloursAdded: ['Petrol blue'], overridden: { reason } } }])
  })

  it('a design that has colours is not guessed: the row’s colour is picked; another customer’s design is never completed', async () => {
    const [own] = await stylesNamed(partyA, 'Made-up night suit')
    const rows = await draft('aBuyer', [{ description: 'Made-up night suit', sizes: [{ size: own!.sizes[0], quantity: 1 }] }])
    const inWindow = await thrown(confirmRequest(office(SELLS), rows.id, { version: rows.version, as: 'ORDER', map: [{ lineId: rows.lines[0]!, into: [{ styleId: own!.id }] }] }))
    expect(inWindow).toMatchObject({ code: 'validation_failed', issues: [{ path: 'body/map/0/into/0/colourwayId', message: OTHER_PRODUCT_WORDS.NO_COLOUR.en }] })
    await admin('UPDATE "PortalOrderRequestLine" SET "styleId" = $2 WHERE id = $1', [rows.lines[0], own!.id])
    expect(paths(await thrown(confirmRequest(office(SELLS), rows.id, { version: rows.version, as: 'ORDER' })))).toEqual(['refusal/CONFIRM_HELD', 'stillOpen/lines/1/COLOUR'])

    const theirs = await designOf('bBuyer', 'Made-up dawn suit')
    const other = await draft('aBuyer', [{ description: 'Made-up dawn suit', colourText: 'Red', sizes: [{ size: theirs.sizes[0]!, quantity: 1 }] }])
    await thrown(confirmRequest(office(SELLS), other.id, { version: other.version, as: 'ORDER', map: [{ lineId: other.lines[0]!, into: [{ styleId: theirs.styleId }] }] }))
    expect(await state(theirs.styleId)).toEqual({ status: 'DRAFT', sizes: [], colours: [], skus: 0 })
  })
})
