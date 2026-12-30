import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { KIND_WORDS } from '@nexus/factory-domain/sales/incoming/rules'
import { ACCEPT_WORDS, decisionProblem } from '@nexus/factory-domain/sales/portal-ordering/office'
import { CONFIRM_WORDS, dateClearedWords } from '@nexus/factory-domain/sales/portal-ordering/office' // owr-s2-ov2a
import { ORDER_STOP_WORDS } from '@nexus/factory-domain/sales/orders/order-stops' // owr-s2-ov3
import { SIZES_TO_FOLLOW_WORDS } from '@nexus/factory-domain/sales/orders/sizes-to-follow' // owr-s2-ov2b
import { RECORD_TYPE_WORDS } from '@nexus/factory-domain/threads/summary'
import { getOrder } from '../orders/orders'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Answer, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { processFiles } from '../../../platform/files/service'
import { madeForOf } from '../../shipping/packages/made-for'
import { carryArtwork } from './accept-artwork'
import { lookAtConfirm } from '../confirm/look'
import { acceptRequest, confirmRequest, officeRequestView } from './office'
import { madeUpPng } from '../../../testing/pictures'
import { officeRestrictRequest } from './restrict' // owr-s2-fl4: full list row 10

/**
 * B-CP-077 (customer page plan C5, 12 §9 B-CP-062; lead notes 1–2; review E3, F4; walls: brand W-CP-3, money M-CP-1) on the local
 * stack, through the real app and the real portal sign-in by code, every factory-db seed: customer A = SEED-C1 (P1) with its buyer,
 * customer B = SEED-C2 (P3) with its buyer; the office decides through the module's functions (an office caller) and, for the money
 * wall, through the app as a Sales worker of the ready-made roles (no price grain since B-CP-011).
 *
 *   - held until mapped: a request with a described and a made-to-measure line is held in words — as a quote: map them first; as an
 *     order: a made-to-measure line is a quote first (GATE-MTM is off); the office record names the lines to map and why it is no
 *     order; nothing is written;
 *   - what the office sends is refused by place (400): a catalogue line in the map, a line of another request, a line mapped twice,
 *     a described total without sizes, a price on a described line's `lines` entry, a size the colourway does not offer, and the
 *     brand wall: a style of another customer's own label is never made for this customer;
 *   - the ONE line map, by id: accepted as a QUOTE — the catalogue line 1 → 1, the described line 1 → 2 (two colourways), the
 *     made-to-measure line 1 → 1 with its people's own sizes — in the answer (`made.lines`) and in the accept's audit; each mapped
 *     quote line's note names the request and the line and how many people, never a person's name; the roster stays on the request;
 *   - accepted as an ORDER (a catalogue and a described line) by a Sales worker through the app, without a price key: the order's
 *     lines by the map, the pieces the request asked and the order makes differ (said), the answer carries no price (M-CP-1); a
 *     unit price typed on the map is refused 403 by the grain filter;
 *   - ARTWORK carried: a logo on the described line lands on each line made from it (QuoteLine / SalesOrderLine), a logo on the draft
 *     on the quote / order itself — category ARTWORK, naming its source, shared with customer A only; carried again, nothing doubles;
 *   - "Portal order": the record type and Incoming's kind in words (the code stays CATALOGUE_ORDER).
 * od-ts (order start, 13-backend § 5 and § 7; addendum R1–R3): the office's Confirm of a customer's DRAFT (confirmRequest, called as the
 * office person like acceptRequest): send and accept in ONE command (WS-OD-12: the number, sent by the office person, one order, the
 * row's open choices in words on the order line, the customer's note labelled in the internal note only); a fully open row is filled
 * by the Confirm body (held in words until then); a custom-size row makes it a quote (the wanted date in its internal note); no row
 * and a decided request are refused.
 * Every name and figure is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-ordering/accept-kinds`.
 */

type Json = Record<string, any>
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'accept-kinds-cp077'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const partyA = seedUuid(NS, 'party:P1')
const partyB = seedUuid(NS, 'party:P3')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
const PRICE_KEYS = /"(unitPrice|listUnitPrice|unitPriceShown|listPriceNow|amountShown|netShown|netAmount|brandUnitPrice|draftValueAmount|priceDiff|priceMatch)":/

let h: Harness
const people = { aBuyer: 'anna.buyer.cp077@brand-alpha.example', bBuyer: 'bruna.buyer.cp077@brand-beta.example' }
type Who = keyof typeof people
const browsers = {} as Record<Who, Browser>
let sales: Browser
const ADA = newId()
const office = () =>
  callerFor(h.database, { audience: 'office', tenantId: T, actorId: ADA, requestId: newId(), grants: [{ permissions: ['orders.view', 'orders.manage', 'quotes.view', 'quotes.manage', 'money.price', 'files.read', 'threads.read'] as Permission[], companies: 'all', sites: 'all', parties: 'all' }] })
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
let serial = 0
const call = (who: Who, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<Answer> =>
  browsers[who].send(method as 'POST', url, method === 'GET' || method === 'DELETE' ? undefined : (body ?? {}), method === 'GET' ? {} : { headers: { 'idempotency-key': `cp077-key-${++serial}` } })
async function ok(who: Who, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(who, method, url, body)
  expect(answer.status, `${who} ${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const png = (text: string): Buffer => madeUpPng(`made-up picture: ${text}`)
const base = (id: string) => `/portal/order-requests/${id}`
/** A refusal thrown by a module function: its code, words and issue paths. */
async function thrown(work: Promise<unknown>): Promise<{ code: string; message: string; paths: string[] }> {
  try {
    await work
  } catch (error) {
    const failure = error as { code?: string; message: string; issues?: { path: string }[] }
    return { code: failure.code ?? '', message: failure.message, paths: (failure.issues ?? []).map((issue) => issue.path) }
  }
  throw new Error('expected a refusal')
}

/** Announce, PUT the bytes to the local store's presigned URL, confirm: the file as the draft reads it. */
async function upload(who: Who, requestId: string, name: string, bytes: Buffer, lineId?: string, part = 'LOGO'): Promise<Json> {
  const announced = await ok(who, 'POST', `${base(requestId)}/files`, { part, originalName: name, contentType: 'image/png', sizeBytes: bytes.length, sha256: sha(bytes), ...(lineId ? { lineId } : {}) }, 201)
  const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  return (await ok(who, 'POST', `${base(requestId)}/files/${announced.file.id}/complete`)).file
}

async function partnerPerson(email: string, displayName: string, partyId: string, roleKeys: string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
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

const G = {} as Record<string, any>
const grid = (rows: [string, number][]) => rows.map(([size, quantity]) => ({ size, quantity }))

/**
 * A sent request of customer A: a catalogue line (SEED-JKT-02 black, 3 pieces), a described line (6 team jackets in words), maybe
 * a made-to-measure line (JACKET, three people with their sizes) and the logos (one on the draft, one on the described line).
 */
async function sentRequest(ref: string, withMtm: boolean): Promise<{ id: string; version: number; number: string; catalogue: string; described: string; mtm: string | null; logos: { draft: string; line: string } }> {
  const made = await ok('aBuyer', 'POST', '/portal/order-requests', { customerRef: ref }, 201)
  const id = made.request.id as string
  const catalogue = await ok('aBuyer', 'POST', `${base(id)}/lines`, { version: made.request.version, lines: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 2], ['52', 1]]) }] })
  const described = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version: catalogue.request.version, line: { kind: 'DESCRIBED', description: 'Made-up team jackets with our logo on the back', colourText: 'Half black, half red', quantity: 6 } })
  const describedId = described.request.customLines[0].id as string
  let version = described.request.version as number
  let mtm: string | null = null
  if (withMtm) {
    const tailored = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version, line: { kind: 'MADE_TO_MEASURE', garmentType: 'JACKET', description: 'Made-up race suits for our riders' } })
    mtm = tailored.request.customLines.find((line: Json) => line.kind === 'MADE_TO_MEASURE').id as string
    const roster = await ok('aBuyer', 'POST', `${base(id)}/lines/${mtm}/people`, {
      version: tailored.request.version,
      people: [
        { name: 'Made-up Rider Uno', number: '46', measureBy: 'SIZE', size: '50' },
        { name: 'Made-up Rider Due', measureBy: 'SIZE', size: '52' },
        { name: 'Made-up Rider Tre', number: '7', measureBy: 'SIZE', size: '52' },
      ],
    })
    version = roster.request.version
  }
  const draftLogo = await upload('aBuyer', id, `made-up-team-logo-${ref}.png`, png(`team logo ${ref}`))
  const lineLogo = await upload('aBuyer', id, `made-up-back-print-${ref}.png`, png(`back print ${ref}`), describedId)
  const read = await ok('aBuyer', 'GET', base(id))
  const sent = await ok('aBuyer', 'POST', `${base(id)}/send`, { version: read.request.version })
  expect(sent.request.status).toBe('SENT')
  // owr-s2-9c (the portal series wall; pin moved from the portal's `number`): the portal reads no RQ- number; the office's is the row's.
  expect(sent.request.number).toBeNull()
  const number = (await admin<{ number: string }>('SELECT number FROM "PortalOrderRequest" WHERE id = $1', [id]))[0]!.number
  return { id, version: sent.request.version, number, catalogue: catalogue.request.lines[0].id, described: describedId, mtm, logos: { draft: draftLogo.id, line: lineLogo.id } }
}

beforeAll(async () => {
  h = await startHarness('accept_kinds_cp077')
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
    await client.user.create({ data: { id: ADA, email: 'ada.office.cp077@example.com', displayName: 'Made-up Ada', locale: 'en', status: 'ACTIVE' }, select: { id: true } })
  })
  await admin('UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1', [T])
  freshGuard(h)
  await partnerPerson(people.aBuyer, 'Made-up Anna Buyer', partyA, ['customer-buyer', 'partner-comment', 'partner-upload'])
  await partnerPerson(people.bBuyer, 'Made-up Bruna Buyer', partyB, ['customer-buyer', 'partner-comment', 'partner-upload'])
  for (const who of Object.keys(people) as Who[]) browsers[who] = await signedIn(people[who])
  // A Sales worker of the ready-made roles (no price grain: B-CP-011), signed in through the app.
  const user = await addUser(h, TENANT, { email: 'sam.sales.cp077@example.com', role: 'sales' })
  sales = new Browser(h.app)
  expect((await sales.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, sales)
  // Customer A's own label (SEED-JKT-02) in black and red: its catalogue line, and what the office makes the described lines into.
  G.style = (await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [T]))[0]!.id
  G.black = (await admin<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [T, G.style]))[0]!.id
  G.red = (await admin<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'RED'`, [T, G.style]))[0]!.id
  // The sign-ins moved the harness clock ahead of the real one; the office's calls run on the real clock: a decision is never
  // before its send (the database checks decidedAt >= sentAt).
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

describe('B-CP-077: accept a described or made-to-measure request by its line map', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('held until mapped: as a quote, map the lines first; as an order, a made-to-measure line is a quote first; nothing is written', async () => {
    const request = await sentRequest('PO-CP077-Q', true)
    Object.assign(G, { quoteRequest: request })
    const view = await officeRequestView(office(), request.id)
    // The record names what the accept needs: the lines to map (in the request's order) and why it is not an order.
    expect(view.request.acceptMap).toEqual({ lineIds: [request.described, request.mtm], orderHeld: ACCEPT_WORDS.madeToMeasureOrder([3]) })
    expect(view.request.customLines.map((line) => [line.seq, line.kind, line.pieces])).toEqual([[2, 'DESCRIBED', 6], [3, 'MADE_TO_MEASURE', 3]])
    const asQuote = await thrown(acceptRequest(office(), request.id, { version: request.version, as: 'QUOTE' }))
    expect(asQuote).toEqual({ code: 'invalid_state', message: ACCEPT_WORDS.unmapped([2, 3]), paths: ['request/lines/2', 'request/lines/3'] })
    expect(asQuote.message).toMatch(/described or made to measure/)
    // Mapped or not, a made-to-measure line is never an order while made-to-measure has not started (GATE-MTM).
    const asOrder = await thrown(acceptRequest(office(), request.id, { version: request.version, as: 'ORDER', map: [{ lineId: request.mtm!, into: [{ styleId: G.style, colourwayId: G.black }] }] }))
    expect(asOrder).toEqual({ code: 'invalid_state', message: ACCEPT_WORDS.madeToMeasureOrder([3]), paths: ['request/lines/3'] })
    expect((await admin('SELECT status, version FROM "PortalOrderRequest" WHERE id = $1', [request.id]))[0]).toMatchObject({ status: 'SENT', version: request.version })
  })

  it('what the office sends is refused by place: a catalogue line, another request’s line, twice, no sizes, a size not offered, another customer’s own label', async () => {
    const request = G.quoteRequest
    const other = await sentRequest('PO-CP077-X', false)
    const mtm = { lineId: request.mtm, into: [{ styleId: G.style, colourwayId: G.black }] }
    const refusals: [Json, string, string][] = [
      [{ map: [{ lineId: request.catalogue, into: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 1]]) }] }, mtm] }, 'body/map/0/lineId', ACCEPT_WORDS.fromCatalogue(1)],
      [{ map: [{ lineId: other.described, into: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 1]]) }] }, mtm] }, 'body/map/0/lineId', ACCEPT_WORDS.notALine],
      [{ map: [mtm, mtm] }, 'body/map/1/lineId', ACCEPT_WORDS.mappedTwice(3)],
      // A described line with a total only: the office names its sizes.
      [{ map: [{ lineId: request.described, into: [{ styleId: G.style, colourwayId: G.black }] }, mtm] }, 'body/map/0/into/0/sizes', ACCEPT_WORDS.sizesOfTotal(2, 6)],
      // A line made into two style lines names the sizes of each.
      [{ map: [{ lineId: request.described, into: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 3]]) }, { styleId: G.style, colourwayId: G.red }] }, mtm] }, 'body/map/0/into/1/sizes', ACCEPT_WORDS.sizesOfEach(2)],
      // A typed price on a described line's `lines` entry: its price goes on the style line it is made into.
      [{ lines: [{ lineId: request.described, unitPrice: '100' }], map: [{ lineId: request.described, into: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 6]]) }] }, mtm] }, 'body/lines/0/lineId', ACCEPT_WORDS.priceOnMap(2)],
    ]
    for (const [body, path, words] of refusals) {
      const refused = await thrown(acceptRequest(office(), request.id, { version: request.version, as: 'QUOTE', ...body }))
      expect(refused, path).toMatchObject({ code: 'validation_failed', message: words })
      expect(refused.paths, path).toContain(path)
    }
    // Checked in the command against the style: a size of its scale its colourway does not offer (its SKU is off). s2-lines-tabs: a size
    // the scale does not have at all is no refusal any more (one size, the words kept, a warning: other-products.pg.vitest.test.ts).
    const sku = async (status: string) => admin(`UPDATE "Variant" SET status = $3 WHERE "styleId" = $1 AND "colourwayId" = $2 AND size = '56'`, [G.style, G.red, status])
    await sku('ARCHIVED')
    const notOffered = await thrown(acceptRequest(office(), request.id, { version: request.version, as: 'QUOTE', map: [{ lineId: request.described, into: [{ styleId: G.style, colourwayId: G.red, sizes: grid([['56', 6]]) }] }, mtm] }))
    await sku('ACTIVE')
    expect(notOffered).toMatchObject({ code: 'validation_failed', paths: ['body/map/0/into/0/sizes'] })
    // The brand wall: customer B's described line made into customer A's own label is refused (the office reads why).
    const theirs = await ok('bBuyer', 'POST', '/portal/order-requests', { customerRef: 'PO-CP077-B' }, 201)
    const theirLine = await ok('bBuyer', 'POST', `${base(theirs.request.id)}/custom-lines`, { version: theirs.request.version, line: { kind: 'DESCRIBED', description: 'Made-up caps for our shop', quantity: 3 } })
    const theirSent = await ok('bBuyer', 'POST', `${base(theirs.request.id)}/send`, { version: theirLine.request.version })
    const wall = await thrown(acceptRequest(office(), theirs.request.id, { version: theirSent.request.version, as: 'QUOTE', map: [{ lineId: theirLine.request.customLines[0].id, into: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 3]]) }] }] }))
    expect(wall).toMatchObject({ code: 'validation_failed', paths: ['body/map/0/into/0/styleId'] })
    expect(wall.message).toMatch(/another customer's own label/)
    // Nothing was made: both requests are still SENT.
    expect((await admin<{ status: string }>('SELECT status FROM "PortalOrderRequest" WHERE id = ANY($1::uuid[]) ORDER BY status', [[request.id, theirs.request.id]])).map((row) => row.status)).toEqual(['SENT', 'SENT'])
  })

  it('accepted as a QUOTE by its ONE line map, by id: 1 → 1, 1 → 2, the made-to-measure line with its people’s sizes; the people stay on the request', async () => {
    const request = G.quoteRequest
    const accepted = await acceptRequest(office(), request.id, {
      version: request.version,
      as: 'QUOTE',
      map: [
        { lineId: request.described, into: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 3]]) }, { styleId: G.style, colourwayId: G.red, sizes: grid([['52', 3]]) }] },
        // No sizes named: every person has a size, so the line takes them (50 × 1, 52 × 2).
        { lineId: request.mtm, into: [{ styleId: G.style, colourwayId: G.black }] },
      ],
    })
    expect(accepted.made).toMatchObject({ as: 'QUOTE', salesOrderId: null, dropped: [] })
    const quoteLines = await admin<{ id: string; seq: number; colourway: string; pieces: number; note: string | null }>(
      `SELECT l.id, l.seq, c.code AS colourway, l.quantity::int AS pieces, l.note FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" JOIN "Colourway" c ON c.id = l."colourwayId" WHERE v."quoteId" = $1 ORDER BY l.seq`,
      [accepted.made.quoteId],
    )
    expect(quoteLines.map((line) => [line.colourway, line.pieces])).toEqual([['BLK', 3], ['BLK', 3], ['RED', 3], ['BLK', 3]])
    // The map: every request line by id, each with the quote lines made from it (never by place).
    expect(accepted.made.lines).toEqual([
      { requestLineId: request.catalogue, requestSeq: 1, into: [{ lineId: quoteLines[0]!.id, seq: quoteLines[0]!.seq }] },
      { requestLineId: request.described, requestSeq: 2, into: [{ lineId: quoteLines[1]!.id, seq: quoteLines[1]!.seq }, { lineId: quoteLines[2]!.id, seq: quoteLines[2]!.seq }] },
      { requestLineId: request.mtm, requestSeq: 3, into: [{ lineId: quoteLines[3]!.id, seq: quoteLines[3]!.seq }] },
    ])
    const sizes = await admin<{ size: string; quantity: number }>('SELECT size, quantity FROM "QuoteLineSize" WHERE "lineId" = $1 ORDER BY size', [quoteLines[3]!.id])
    expect(sizes).toEqual([{ size: '50', quantity: 1 }, { size: '52', quantity: 2 }])
    // The offer is the customer's paper: their own words, how many people (never their names), and nothing of our request's number.
    expect(quoteLines[1]!.note).toContain('Made-up team jackets with our logo on the back')
    expect(quoteLines[3]!.note).toMatch(/Per 3 persone|For 3 people/)
    expect(JSON.stringify(quoteLines)).not.toContain(request.number)
    expect(JSON.stringify(quoteLines)).not.toMatch(/Rider (Uno|Due|Tre)/)
    // The accept's audit keeps the map (ids and places only).
    const [audit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1 AND action = 'portalOrdering.accept'`, [request.id])
    expect(audit!.after.lineMap).toEqual(accepted.made.lines.map((entry: Json) => ({ requestLineId: entry.requestLineId, requestSeq: entry.requestSeq, into: entry.into.map((line: Json) => line.lineId) })))
    // The people stay on the request, which the quote links: the office reads them there.
    const after = await officeRequestView(office(), request.id)
    expect(after.request).toMatchObject({ status: 'ACCEPTED', quote: { id: accepted.made.quoteId } })
    expect(after.request.customLines.find((line) => line.id === request.mtm)!.people.map((person) => person.name)).toEqual(['Made-up Rider Uno', 'Made-up Rider Due', 'Made-up Rider Tre'])
    Object.assign(G, { quoted: accepted.made, quoteLines })
  })

  it('ARTWORK carried: the line’s logo onto each quote line made from it, the draft’s onto the quote; shared with customer A only; never twice', async () => {
    const request = G.quoteRequest
    const copies = await admin<{ id: string; recordType: string; recordId: string; category: string; sourceFileId: string; partyId: string | null; visibility: string[] }>(
      `SELECT id, "recordType", "recordId", category::text, "sourceFileId", "partyId", visibility::text[] FROM "StoredFile" WHERE "sourceFileId" = ANY($1::uuid[]) ORDER BY "recordType", "recordId"`,
      [[request.logos.draft, request.logos.line]],
    )
    const described = G.quoted.lines.find((entry: Json) => entry.requestLineId === request.described).into.map((line: Json) => line.lineId).sort()
    expect(copies.filter((copy) => copy.sourceFileId === request.logos.line).map((copy) => [copy.recordType, copy.recordId])).toEqual(described.map((lineId: string) => ['QuoteLine', lineId]))
    expect(copies.filter((copy) => copy.sourceFileId === request.logos.draft).map((copy) => [copy.recordType, copy.recordId])).toEqual([['Quote', G.quoted.quoteId]])
    for (const copy of copies) expect(copy).toMatchObject({ category: 'ARTWORK', partyId: partyA })
    expect(G.quoted.artwork.carried).toHaveLength(3)
    expect(G.quoted.artwork.notCarried).toEqual([])
    // Carried again (a retry): nothing doubles.
    const again = await carryArtwork(() => processFiles(), office(), { id: request.id, companyId: companyA, partyId: partyA, number: request.number }, G.quoted)
    expect(again).toEqual({ carried: [], notCarried: [] })
    expect((await admin('SELECT id FROM "StoredFile" WHERE "sourceFileId" = ANY($1::uuid[])', [[request.logos.draft, request.logos.line]])).length).toBe(3)
    // The same Confirm pressed again while the first one still copies: both looked before either had written.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET status = 'DELETED' WHERE "sourceFileId" IN ('${request.logos.draft}', '${request.logos.line}'); COMMIT`)
    const carry = () => carryArtwork(() => processFiles(), office(), { id: request.id, companyId: companyA, partyId: partyA, number: request.number }, G.quoted)
    const both = await Promise.all([carry(), carry(), carry()])
    expect(both.map((one) => one.carried.length).sort()).toEqual([0, 0, 3])
    const live = await admin<{ target: string }>(`SELECT "sourceFileId" || ' ' || "recordId" AS target FROM "StoredFile" WHERE "sourceFileId" = ANY($1::uuid[]) AND status <> 'DELETED'`, [[request.logos.draft, request.logos.line]])
    expect([live.length, new Set(live.map((row) => row.target)).size]).toEqual([3, 3])
  })

  it('accepted as an ORDER by a Sales worker through the app, without a price key: lines by the map, the pieces said, no price in the answer (M-CP-1)', async () => {
    const request = await sentRequest('PO-CP077-O', false)
    const read = await sales.send('GET', `/sales/order-requests/${request.id}`)
    expect(read.status, JSON.stringify(read.body)).toBe(200)
    expect(JSON.stringify(read.body)).not.toMatch(PRICE_KEYS)
    expect(read.body.request.acceptMap).toEqual({ lineIds: [request.described], orderHeld: null })
    const map = [{ lineId: request.described, into: [{ styleId: G.style, colourwayId: G.red, sizes: grid([['50', 2], ['52', 3]]) }] }]
    // A unit price typed on the map is a money field: refused 403 by the grain filter, by its path; nothing is written.
    const priced = await sales.send('POST', `/sales/order-requests/${request.id}/accept`, { version: request.version, as: 'ORDER', map: [{ ...map[0], into: [{ ...map[0]!.into[0], unitPrice: '100' }] }] })
    expect(priced.status, JSON.stringify(priced.body)).toBe(403)
    expect((priced.body.error.issues as Json[]).map((issue) => issue.path)).toEqual(['map/0/into/0/unitPrice'])
    const accepted = await sales.send('POST', `/sales/order-requests/${request.id}/accept`, { version: request.version, as: 'ORDER', map })
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
    expect(JSON.stringify(accepted.body)).not.toMatch(PRICE_KEYS)
    const made = accepted.body.made
    expect(made).toMatchObject({ as: 'ORDER', quoteId: null, warnings: expect.arrayContaining([ACCEPT_WORDS.pieces(2, 6, 5, 'ORDER')]) })
    const orderLines = await admin<{ id: string; seq: number; colourway: string; pieces: number; note: string | null }>(
      `SELECT l.id, l.seq, c.code AS colourway, l.quantity::int AS pieces, l.note FROM "SalesOrderLine" l JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1 ORDER BY l.seq`,
      [made.salesOrderId],
    )
    expect(orderLines.map((line) => [line.seq, line.colourway, line.pieces])).toEqual([[10, 'BLK', 3], [20, 'RED', 5]])
    expect(made.lines).toEqual([
      { requestLineId: request.catalogue, requestSeq: 1, into: [{ lineId: orderLines[0]!.id, seq: 10 }] },
      { requestLineId: request.described, requestSeq: 2, into: [{ lineId: orderLines[1]!.id, seq: 20 }] },
    ])
    // The floor reads it: the customer's own words, not our number of the request.
    expect(orderLines[1]!.note).toMatch(/^Made-up team jackets/)
    // The logos: the line's onto the order line made from it, the draft's onto the order — s2-lines-tabs: the SAME files, no copy.
    const logos = await admin<{ id: string; recordType: string; recordId: string; category: string }>(`SELECT id, "recordType", "recordId", category::text AS category FROM "StoredFile" WHERE id = ANY($1::uuid[]) ORDER BY "recordType"`, [[request.logos.draft, request.logos.line]])
    expect(logos).toEqual([
      { id: request.logos.draft, recordType: 'SalesOrder', recordId: made.salesOrderId, category: 'ARTWORK' },
      { id: request.logos.line, recordType: 'SalesOrderLine', recordId: orderLines[1]!.id, category: 'ARTWORK' },
    ])
    expect(await admin('SELECT id FROM "StoredFile" WHERE "sourceFileId" = ANY($1::uuid[])', [[request.logos.draft, request.logos.line]])).toEqual([])
    expect(made.artwork.carried.map((entry: Json) => [entry.sourceFileId, entry.fileId])).toEqual([[request.logos.draft, request.logos.draft], [request.logos.line, request.logos.line]])
  })

  it('"Portal order": the record type and Incoming’s kind in words (the code stays CATALOGUE_ORDER)', () => {
    expect(RECORD_TYPE_WORDS.PortalOrderRequest).toEqual({ it: 'Ordine dal portale', en: 'Portal order' })
    expect(KIND_WORDS.CATALOGUE_ORDER).toEqual({ it: 'Ordine dal portale', en: 'Portal order' })
  })
})

// ---- od-ts (order start, 13-backend § 5, § 7 WS-OD-12; addendum R1–R3): Confirm = send (a draft) + accept, in ONE command -------------
/** A row's open choice: "Leather: Cowhide · Kangaroo · Not decided yet". */
const leather = [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null }]
/** A day `days` after the harness's today (the portal checks a wanted date against it), as a business date. */
const daysOn = (days: number): string => new Date(h.clock.now().getTime() + days * 86_400_000).toISOString().slice(0, 10)
/** The request as stored (nothing written by a refusal). */
const stored = async (id: string): Promise<Json> => (await admin('SELECT status::text AS status, number, version FROM "PortalOrderRequest" WHERE id = $1', [id]))[0]!

describe('od-ts: the office confirms a customer’s draft — send and accept in one command', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('WS-OD-12 confirm sends and accepts in one command; ACCEPTED names one order; the choices are in the line’s note as words; the customer’s note is in the internal note only, labelled', async () => {
    const note = 'Made-up: the same red as last season, please.'
    // od-fx4: SEED-C1's terms ask its PO number on every order (the order rule, not the draft's): the customer types it on the draft.
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', { subject: 'Made-up team jackets', note, customerRef: 'PO-OD-WS12' }, 201)
    const id = made.request.id as string
    const row = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version: made.request.version, line: { description: 'Made-up team jackets in leather', quantity: 4, choices: leather } })
    const lineId = row.request.customLines[0].id as string
    // Never sent: a DRAFT with no number; its row has an open choice.
    expect(row.request).toMatchObject({ status: 'DRAFT', number: null, sentAt: null, note })
    expect(row.request.customLines[0]).toMatchObject({ kind: 'DESCRIBED', quantity: 4, choices: leather })
    const confirmed = await confirmRequest(office(), id, { version: row.request.version, as: 'ORDER', map: [{ lineId, into: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 2], ['52', 2]]) }] }] })
    expect(confirmed.made).toMatchObject({ as: 'ORDER', quoteId: null, salesOrderId: expect.any(String) })
    const number = confirmed.request.number!
    // The PORTAL_REQUEST series (seed/numbering: RQ-{N:4}).
    expect(number).toMatch(/^RQ-\d{4,}$/)
    expect(confirmed.request).toMatchObject({ status: 'ACCEPTED', salesOrder: { id: confirmed.made.salesOrderId }, quote: null })
    // Sent and decided by the office person, in the same command; ACCEPTED names ONE order.
    const [request] = await admin(`SELECT status::text AS status, number, "sentById", "decidedById", "salesOrderId", "quoteId", "sentAt" = "decidedAt" AS "oneMoment" FROM "PortalOrderRequest" WHERE id = $1`, [id])
    expect(request).toEqual({ status: 'ACCEPTED', number, sentById: ADA, decidedById: ADA, salesOrderId: confirmed.made.salesOrderId, quoteId: null, oneMoment: true })
    // The order says the name the customer gave it, beside the request's number.
    expect((await getOrder(office(), confirmed.made.salesOrderId!)).order.chain.portalOrder).toMatchObject({ id, number, subject: 'Made-up team jackets' })
    // The customer's note: labelled as theirs in the order's internal note (the office-only note), on no order line.
    const orders = await admin<{ id: string; internalNote: string | null }>(`SELECT id, "internalNote" FROM "SalesOrder" WHERE "internalNote" LIKE $1`, [`%(richiesta d'ordine ${number})%`])
    expect(orders).toEqual([{ id: confirmed.made.salesOrderId, internalNote: `Nota del cliente (richiesta d'ordine ${number}): ${note}` }])
    const orderLines = await admin<{ colourway: string; pieces: number; note: string | null }>(
      `SELECT c.code AS colourway, l.quantity::int AS pieces, l.note FROM "SalesOrderLine" l JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1 ORDER BY l.seq`,
      [confirmed.made.salesOrderId],
    )
    expect(orderLines.map((line) => [line.colourway, line.pieces])).toEqual([['BLK', 4]])
    // The row's open choice travels to the order line's note as words (the real option is picked later on the order).
    expect(orderLines[0]!.note).toMatch(/^Made-up team jackets in leather/)
    expect(orderLines[0]!.note).toContain('Leather: Cowhide o Kangaroo — non ancora deciso')
    expect(JSON.stringify(orderLines)).not.toContain(note)
    // The send's own audit row (by the office) and its event, beside the accept's.
    const sentAudit = await admin<{ action: string; actorId: string; after: Json }>(`SELECT action, "actorId", after FROM "AuditLog" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1 AND after->>'status' = 'SENT'`, [id])
    expect(sentAudit).toHaveLength(1)
    expect(sentAudit[0]).toMatchObject({ action: 'portalOrdering.confirm', actorId: ADA, after: { status: 'SENT', number, lines: 1, pieces: 4, byOffice: true } })
    expect(sentAudit[0]!.after).not.toHaveProperty('byPartner')
    const sent = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'portal_order_request.sent' AND subject = $1`, [id])
    expect(sent.map((event) => event.payload)).toEqual([expect.objectContaining({ requestId: id, number, partyId: partyA, lines: 1, pieces: 4 })])
    expect(await admin(`SELECT 1 FROM "OutboxEvent" WHERE type = 'portal_order_request.accepted' AND subject = $1`, [id])).toHaveLength(1)
    // The customer keeps reading its own note on its request, now accepted.
    // owr-f1-s2 (pin moved): the customer never reads the office's RQ- (the portal series wall, owr-s2-9c #2353) — it reads its own
    // "Your order n", the order's own once confirmed (owr-s2-22 #2391); the office keeps RQ- (above).
    expect((await ok('aBuyer', 'GET', base(id))).request).toMatchObject({ status: 'ACCEPTED', number: null, yourNumber: { seq: expect.any(Number) }, note })
    G.confirmed = { id, version: confirmed.request.version }
  })

  it('R3: a Confirm body fills every open cell of a fully open row', async () => {
    // od-fx4: the PO number SEED-C1's terms ask on an order (nothing else on the draft: the row is fully open).
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', { customerRef: 'PO-OD-R3' }, 201)
    const id = made.request.id as string
    // The customer's default delivery address (seed/parties: P1's workshop) is the draft's.
    expect(made.request.shipToAddressId).toBe(seedUuid(NS, 'party-address:P1:workshop'))
    const empty = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version: made.request.version, line: {} })
    const lineId = empty.request.customLines[0].id as string
    expect(empty.request.customLines[0]).toMatchObject({ seq: 1, kind: 'DESCRIBED', sizing: null, description: null, style: null, colourway: null, quantity: null, sizes: [], byPerson: false, choices: null })
    // Still open is information on the read: the row's style, sizing, colour, pieces and the date; never MISSING there.
    expect(empty.request.stillOpen).toMatchObject({ openCount: 5, confirmHeld: true })
    expect(empty.request.stillOpen.items.map((item: Json) => item.state)).not.toContain('MISSING')
    // Confirmed with nothing typed for the row: held in words (409); nothing is written. s2-grid (N3): a row with no value is no line of
    // the order (it is taken out at Confirm), so the order has no product yet.
    const held = await thrown(confirmRequest(office(), id, { version: empty.request.version, as: 'ORDER' }))
    // As a Confirm with no row (the test below).
    expect(held).toMatchObject({ code: 'conflict', message: 'Add at least one product before it is confirmed.' })
    expect(held.paths).toContain('refusal/CONFIRM_HELD')
    expect(await stored(id)).toEqual({ status: 'DRAFT', number: null, version: empty.request.version })
    // The body types the style, the colour and the pieces by size: an order of one line.
    const confirmed = await confirmRequest(office(), id, { version: empty.request.version, as: 'ORDER', map: [{ lineId, into: [{ styleId: G.style, colourwayId: G.red, sizes: grid([['50', 1], ['52', 2]]) }] }] })
    expect(confirmed.request.status).toBe('ACCEPTED')
    expect(confirmed.made).toMatchObject({ as: 'ORDER', quoteId: null, lines: [{ requestLineId: lineId, requestSeq: 1, into: [expect.objectContaining({ seq: 10 })] }] })
    const orderLines = await admin<{ colourway: string; pieces: number }>(`SELECT c.code AS colourway, l.quantity::int AS pieces FROM "SalesOrderLine" l JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1 ORDER BY l.seq`, [confirmed.made.salesOrderId])
    expect(orderLines).toEqual([{ colourway: 'RED', pieces: 3 }])
  })

  it('R3: a custom-size row makes it a quote — as an order the Confirm asks why (owr-s2-ov2a A12); as a quote its internal note keeps the customer’s note and the wanted date (S4-B2)', async () => {
    const note = 'Made-up: fitted suits for our two riders.'
    const wanted = daysOn(60)
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', { note, requestedDate: wanted }, 201)
    const id = made.request.id as string
    const tailored = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version: made.request.version, line: { sizing: 'MADE_TO_MEASURE' } })
    const lineId = tailored.request.customLines[0].id as string
    expect(tailored.request.customLines[0]).toMatchObject({ kind: 'MADE_TO_MEASURE', sizing: 'MADE_TO_MEASURE', byPerson: true, garmentType: null })
    const map = [{ lineId, into: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 1], ['52', 1]]) }] }]
    // As an order: pin moved (owr-s2-ov2a, BLOCKS A12) — a made-to-measure row as an order is a warning: the kit's 409 asks why
    // (MTM_AS_ORDER, orders.manage); without a reason nothing is written. owr-s2-ov3 (BLOCKS A17; pin moved): the draft has no PO number
    // and SEED-C1's terms want one on every order — the order's own warning, named in the same ONE 409.
    const asOrder = await thrown(confirmRequest(office(), id, { version: tailored.request.version, as: 'ORDER', map }))
    expect(asOrder).toEqual({ code: 'conflict', message: CONFIRM_WORDS.MTM_AS_ORDER([1]), paths: ['override/MTM_AS_ORDER', 'override/PO_NUMBER_REQUIRED'] })
    expect(await stored(id)).toEqual({ status: 'DRAFT', number: null, version: tailored.request.version })
    const promised = daysOn(75)
    const confirmed = await confirmRequest(office(), id, { version: tailored.request.version, as: 'QUOTE', map, promiseDate: promised })
    const number = confirmed.request.number!
    expect(confirmed.made).toMatchObject({ as: 'QUOTE', salesOrderId: null, quoteId: expect.any(String) })
    // The day typed in the window is the day the offer promises, not the one the customer wanted.
    expect(await admin(`SELECT "promiseDate"::text AS day FROM "QuoteVersion" WHERE "quoteId" = $1`, [confirmed.made.quoteId])).toEqual([{ day: promised }])
    expect(confirmed.request).toMatchObject({ status: 'ACCEPTED', quote: { id: confirmed.made.quoteId }, salesOrder: null })
    const [quote] = await admin<{ internalNote: string | null }>('SELECT "internalNote" FROM "Quote" WHERE id = $1', [confirmed.made.quoteId])
    expect(quote).toEqual({ internalNote: `Nota del cliente (richiesta d'ordine ${number}): ${note} · Lo vuole entro il ${wanted.split('-').reverse().join('/')}` })
    const quoteLines = await admin<{ colourway: string; pieces: number }>(
      `SELECT c.code AS colourway, l.quantity::int AS pieces FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" JOIN "Colourway" c ON c.id = l."colourwayId" WHERE v."quoteId" = $1 ORDER BY l.seq`,
      [confirmed.made.quoteId],
    )
    expect(quoteLines).toEqual([{ colourway: 'BLK', pieces: 2 }])
  })

  it('a customer without an address: the offer is made all the same, and asks for it on its own page before it is sent', async () => {
    const party = seedUuid(NS, 'party:P1')
    const before = await admin<{ id: string }>(`SELECT id FROM "PartyAddress" WHERE "partyId" = $1 AND "isDefaultShipTo"`, [party])
    await admin(`UPDATE "PartyAddress" SET "isDefaultShipTo" = false WHERE "partyId" = $1`, [party])
    try {
      const made = await ok('aBuyer', 'POST', '/portal/order-requests', { subject: 'Made-up: an offer first' }, 201)
      expect(made.request.shipToAddressId).toBeNull()
      const row = await ok('aBuyer', 'POST', `${base(made.request.id)}/custom-lines`, { version: made.request.version, line: {} })
      const map = [{ lineId: row.request.customLines[0].id, into: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 2]]) }] }]
      await admin(`UPDATE "PortalOrderRequestLine" SET "handUnitPrice" = 450 WHERE id = $1`, [map[0]!.lineId])
      const look = await lookAtConfirm(office(), made.request.id, { version: row.request.version, as: 'QUOTE', map })
      expect(look).toMatchObject({ held: null, heldIt: null })
      const confirmed = await confirmRequest(office(), made.request.id, { version: row.request.version, as: 'QUOTE', map })
      expect(confirmed.made).toMatchObject({ as: 'QUOTE', quoteId: expect.any(String) })
      expect(await admin(`SELECT "shipToAddressId" FROM "QuoteVersion" WHERE "quoteId" = $1`, [confirmed.made.quoteId])).toEqual([{ shipToAddressId: null }])
      // The price typed on the draft is the price of the offer's line.
      const priceOf = async (quoteId: string) => (await admin<{ price: string }>(`SELECT l."unitPrice"::text AS price FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" WHERE v."quoteId" = $1`, [quoteId])).map((line) => Number(line.price))
      expect(await priceOf(confirmed.made.quoteId!)).toEqual([450])
    } finally {
      for (const address of before) await admin(`UPDATE "PartyAddress" SET "isDefaultShipTo" = true WHERE id = $1`, [address.id])
    }
  })

  it('Confirm with no row is held in words (409); a decided request is refused (409)', async () => {
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', { subject: 'Made-up: to be filled' }, 201)
    const none = await thrown(confirmRequest(office(), made.request.id, { version: made.request.version, as: 'ORDER' }))
    expect(none).toMatchObject({ code: 'conflict', message: 'Add at least one product before it is confirmed.' })
    expect(none.paths).toContain('refusal/CONFIRM_HELD')
    expect(await stored(made.request.id)).toEqual({ status: 'DRAFT', number: null, version: made.request.version })
    // The request WS-OD-12 confirmed: already accepted, in today's words.
    const again = await thrown(confirmRequest(office(), G.confirmed.id, { version: G.confirmed.version, as: 'ORDER' }))
    expect(again).toMatchObject({ code: 'invalid_state', message: decisionProblem('ACCEPTED') })
    expect((await stored(G.confirmed.id)).status).toBe('ACCEPTED')
  })
})

// owr-s2-ov2a (design/finish-audit-2026-12-03 BLOCKS A8, A9, A12; the override kit; THE S2 LEAD'S WORD: ONE 409 for ONE press): the
// office Confirm of a draft asks every check it may pass in ONE 409 before anything is written; with the reason it confirms, every audit
// row of it carrying `overridden`; a wanted day that has passed is cleared and said; a hard stop (TOO_MANY_LINES) is never passed.
describe('owr-s2-ov2a: the Confirm passes the Send checks and a made-to-measure row as an order with a reason — ONE 409', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('no reason: ONE 409 naming every code, nothing written; a reason: confirmed, the past wanted day cleared and said, every audit row carries it', async () => {
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', { customerRef: 'PO-OV2A-1' }, 201)
    const id = made.request.id as string
    // Line 1: a described row of ours whose sizes (4) do not add up to its total (6) — the Send holds it (SIZES_NOT_TOTAL).
    const described = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version: made.request.version, line: { kind: 'DESCRIBED', description: 'Made-up team jackets', quantity: 6, styleId: G.style, colourwayId: G.black, sizes: grid([['50', 2], ['52', 2]]) } })
    // Line 2: a made-to-measure row of three people with their base sizes.
    const tailored = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version: described.request.version, line: { kind: 'MADE_TO_MEASURE', garmentType: 'JACKET', description: 'Made-up race suits' } })
    const mtm = tailored.request.customLines.find((line: Json) => line.kind === 'MADE_TO_MEASURE').id as string
    const roster = await ok('aBuyer', 'POST', `${base(id)}/lines/${mtm}/people`, {
      version: tailored.request.version,
      people: [
        { name: 'Made-up Rider Quattro', measureBy: 'SIZE', size: '50' },
        { name: 'Made-up Rider Cinque', measureBy: 'SIZE', size: '52' },
        { name: 'Made-up Rider Sei', measureBy: 'SIZE', size: '52' },
      ],
    })
    const version = roster.request.version as number
    // A wanted day that has passed since it was typed (A9: the Send refused it before; the Confirm clears it now).
    const past = daysOn(-3)
    await admin('UPDATE "PortalOrderRequest" SET "requestedDate" = $2::date WHERE id = $1', [id, past])
    const body = { version, as: 'ORDER' as const, map: [{ lineId: mtm, into: [{ styleId: G.style, colourwayId: G.black }] }] }
    const asked = await thrown(confirmRequest(office(), id, body))
    expect(asked).toEqual({ code: 'conflict', message: CONFIRM_WORDS.SIZES_NOT_TOTAL([1]), paths: ['override/SIZES_NOT_TOTAL', 'override/MTM_AS_ORDER'] })
    expect(await stored(id)).toEqual({ status: 'DRAFT', number: null, version })
    // Each stop has its own yes: one that is not named still stops, whatever is written.
    expect((await thrown(confirmRequest(office(), id, { ...body, override: { reason: 'Made-up: only the sizes', codes: ['SIZES_NOT_TOTAL'] } }))).paths).toEqual(['override/MTM_AS_ORDER'])
    const reason = 'Made-up: the riders race next week, sizes as typed'
    const confirmed = await confirmRequest(office(), id, { ...body, override: { reason, codes: ['SIZES_NOT_TOTAL', 'MTM_AS_ORDER'] } })
    expect(confirmed.request.status).toBe('ACCEPTED')
    expect(confirmed.made).toMatchObject({ as: 'ORDER', quoteId: null, salesOrderId: expect.any(String) })
    expect(confirmed.made.warnings).toContainEqual(dateClearedWords(past))
    // The made-to-measure row is a style line by its people's base sizes (50 × 1, 52 × 2); the people stay on the request.
    const lines = await admin<{ id: string; kind: string; pieces: number }>('SELECT id, kind::text AS kind, quantity::int AS pieces FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq', [confirmed.made.salesOrderId])
    expect(lines.map((line) => [line.kind, line.pieces])).toEqual([['SIZE_GRID', 4], ['SIZE_GRID', 3]])
    expect(await admin('SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1 ORDER BY size', [lines[1]!.id])).toEqual([{ size: '50', quantity: 1 }, { size: '52', quantity: 2 }])
    expect(await admin('SELECT count(*)::int AS n FROM "PortalOrderRequestPerson" WHERE "lineId" = $1', [mtm])).toEqual([{ n: 3 }])
    // The wanted day: cleared on the request (DRAFT → DRAFT, its own audit row), never on the order.
    expect((await admin<{ day: string | null }>('SELECT "requestedDate"::text AS day FROM "PortalOrderRequest" WHERE id = $1', [id]))[0]!.day).toBeNull()
    expect((await admin<{ day: string | null }>('SELECT "requestedDate"::text AS day FROM "SalesOrder" WHERE id = $1', [confirmed.made.salesOrderId]))[0]!.day).toBeNull()
    const overridden = { codes: ['SIZES_NOT_TOTAL', 'MTM_AS_ORDER'], reason }
    const audits = await admin<{ before: Json | null; after: Json; reason: string | null }>(`SELECT before, after, reason FROM "AuditLog" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1 AND action = 'portalOrdering.confirm'`, [id])
    expect(audits.find((row) => row.after.pastDayCleared === true)).toMatchObject({ before: { requestedDate: past }, after: { requestedDate: null, overridden }, reason })
    expect(audits.find((row) => row.after.status === 'SENT')?.after).toMatchObject({ overridden })
    expect(audits.find((row) => row.after.status === 'ACCEPTED')?.after).toMatchObject({ overridden })
    const [order] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [confirmed.made.salesOrderId])
    expect(order!.after).toMatchObject({ overridden })
  })

  it('a hard stop is never passed: TOO_MANY_LINES refuses with `check/…`, a reason naming it too; nothing written', async () => {
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', { customerRef: 'PO-OV2A-MANY' }, 201)
    const id = made.request.id as string
    const first = await ok('aBuyer', 'POST', `${base(id)}/lines`, { version: made.request.version, lines: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 1]]) }] })
    // 200 more of the same line, written straight (no person sends a request this long; the Send's own limit would): 201 in all.
    await admin(
      `WITH made AS (
         INSERT INTO "PortalOrderRequestLine" (id, "tenantId", "partyId", "requestId", seq, "styleId", "colourwayId")
         SELECT gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, g, $4::uuid, $5::uuid FROM generate_series(2, 201) AS g
         RETURNING id
       )
       INSERT INTO "PortalOrderRequestSize" (id, "tenantId", "partyId", "lineId", size, quantity) SELECT gen_random_uuid(), $1::uuid, $2::uuid, made.id, '50', 1 FROM made`,
      [T, partyA, id, G.style, G.black],
    )
    const version = first.request.version as number
    const tooMany = { code: 'conflict', message: CONFIRM_WORDS.TOO_MANY_LINES([]), paths: ['check/TOO_MANY_LINES'] }
    expect(await thrown(confirmRequest(office(), id, { version, as: 'ORDER' }))).toEqual(tooMany)
    expect(await thrown(confirmRequest(office(), id, { version, as: 'ORDER', override: { reason: 'Made-up: one long order', codes: ['TOO_MANY_LINES'] } }))).toEqual(tooMany)
    expect(await stored(id)).toEqual({ status: 'DRAFT', number: null, version })
  })
})

// owr-s2-ov3 (design/finish-audit-2026-12-03 BLOCKS A11's address, A17, A18; the override kit; THE S2 LEAD'S WORD: ONE 409 for ONE
// press): the Confirm no longer holds an ORDER for its delivery address — "Address later" is asked with the order's other stops in the
// same 409; with the reason the order is made with its delivery address to follow (shipTo JSON null; the bill-to as always).
describe('owr-s2-ov3: the Confirm asks "Address later" and the order’s own stops in the same ONE 409', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('no delivery address and no PO number: ONE 409 naming both, nothing written; a reason: the order, its address to follow, every audit row', async () => {
    const workshop = seedUuid(NS, 'party-address:P1:workshop')
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', {}, 201)
    const id = made.request.id as string
    const line = await ok('aBuyer', 'POST', `${base(id)}/lines`, { version: made.request.version, lines: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 1], ['52', 1]]) }] })
    // The draft names no delivery address and the customer has no default one (test data; the default comes back below).
    await admin('UPDATE "PortalOrderRequest" SET "shipToAddressId" = NULL WHERE id = $1', [id])
    await admin('UPDATE "PartyAddress" SET "isDefaultShipTo" = false WHERE id = $1', [workshop])
    try {
      const version = line.request.version as number
      const asked = await thrown(confirmRequest(office(), id, { version, as: 'ORDER' }))
      expect(asked).toEqual({ code: 'conflict', message: ORDER_STOP_WORDS.addressLater, paths: ['override/ADDRESS_LATER', 'override/PO_NUMBER_REQUIRED'] })
      expect(await stored(id)).toEqual({ status: 'DRAFT', number: null, version })
      // One code named, not both: the other is asked again (nothing written).
      const reason = 'Made-up: the site address and the PO follow by e-mail'
      expect((await thrown(confirmRequest(office(), id, { version, as: 'ORDER', override: { reason, codes: ['ADDRESS_LATER'] } }))).paths).toEqual(['override/PO_NUMBER_REQUIRED'])
      const override = { reason, codes: ['ADDRESS_LATER', 'PO_NUMBER_REQUIRED'] }
      const confirmed = await confirmRequest(office(), id, { version, as: 'ORDER', override })
      expect(confirmed.request.status).toBe('ACCEPTED')
      const [order] = await admin<{ shipTo: unknown; billTo: Json; customerRef: string | null }>('SELECT "shipTo", "billTo", "customerRef" FROM "SalesOrder" WHERE id = $1', [confirmed.made.salesOrderId])
      expect(order).toMatchObject({ shipTo: null, customerRef: null, billTo: { legalName: expect.any(String), address: expect.any(Object) } })
      const [audit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [confirmed.made.salesOrderId])
      expect(audit!.after).toMatchObject({ overridden: override })
      const accepted = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1 AND after->>'status' = 'ACCEPTED'`, [id])
      expect(accepted[0]!.after).toMatchObject({ overridden: override })
    } finally {
      await admin('UPDATE "PartyAddress" SET "isDefaultShipTo" = true WHERE id = $1', [workshop])
    }
  })

  it('a hold is asked in the same 409 — a hard stop (`check/…`) for one who may not lift it, even with a reason naming it', async () => {
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', { customerRef: 'PO-OV3-HOLD' }, 201)
    const id = made.request.id as string
    const line = await ok('aBuyer', 'POST', `${base(id)}/lines`, { version: made.request.version, lines: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 1]]) }] })
    const hold = newId()
    await admin(
      `INSERT INTO "PartyHold" (id, "tenantId", "partyId", "companyId", reason, words, "placedAt", "placedById", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'CREDIT', 'Made-up: one invoice overdue.', now(), $5, now(), now())`,
      [hold, T, partyA, companyA, ADA],
    )
    try {
      const version = line.request.version as number
      const asked = await thrown(confirmRequest(office(), id, { version, as: 'ORDER', override: { reason: 'Made-up: finance said yes', codes: ['ACCOUNT_ON_HOLD'] } }))
      expect(asked.code).toBe('conflict')
      expect(asked.paths).toEqual(['check/ACCOUNT_ON_HOLD'])
      expect(await stored(id)).toEqual({ status: 'DRAFT', number: null, version })
    } finally {
      // A hold is kept for ever (never deleted): released, so the tests after this one meet the customer without it.
      await admin(`UPDATE "PartyHold" SET "releasedAt" = now(), "releasedById" = $2, "releaseWords" = 'Made-up: the test is over.' WHERE id = $1`, [hold, ADA])
    }
  })
})

// owr-s2-ov2b (design/finish-audit-2026-12-03 BLOCKS A11, A13 "Sizes to follow"; P office.js:149 "Line N: sizes come later"; THE S2
// LEAD'S WORD: ONE 409 for ONE press; by person: the KNOWN size rows + the count): a row with its count and not every size is no longer
// held for its pieces by size — the Confirm asks SIZES_TO_FOLLOW in its ONE 409; with the reason the order line keeps its count with the
// sizes known so far, priced at the count. A row with no count at all stays held (R3 above: "line 1 … its pieces by size").
describe('owr-s2-ov2b: the Confirm takes a row with its count and its sizes to follow — ONE 409, then the count and the known sizes', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a total and a by-person row: ONE 409 naming both lines, nothing written; a reason: their counts, the known sizes, priced at the count, in the audit', async () => {
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', { customerRef: 'PO-OV2B-1' }, 201)
    const id = made.request.id as string
    // Line 1: our style and colour, a total of 6, no size yet.
    const total = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version: made.request.version, line: { kind: 'DESCRIBED', description: 'Made-up team jackets', quantity: 6, styleId: G.style, colourwayId: G.black } })
    // Line 2: by person — three people, two with their size (50), one sending it later.
    const byPerson = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version: total.request.version, line: { kind: 'DESCRIBED', description: 'Made-up crew jackets', byPerson: true, styleId: G.style, colourwayId: G.black } })
    const crew = byPerson.request.customLines.find((line: Json) => line.seq === 2).id as string
    const roster = await ok('aBuyer', 'POST', `${base(id)}/lines/${crew}/people`, {
      version: byPerson.request.version,
      people: [
        { name: 'Made-up Crew Uno', measureBy: 'SIZE', size: '50' },
        { name: 'Made-up Crew Due', measureBy: 'LATER' },
        { name: 'Made-up Crew Tre', measureBy: 'SIZE', size: '50' },
      ],
    })
    const version = roster.request.version as number
    const asked = await thrown(confirmRequest(office(), id, { version, as: 'ORDER' }))
    expect(asked).toEqual({ code: 'conflict', message: SIZES_TO_FOLLOW_WORDS.confirm([1, 2]), paths: ['override/SIZES_TO_FOLLOW'] })
    expect(await stored(id)).toEqual({ status: 'DRAFT', number: null, version })
    const reason = 'Made-up: the team sends its sizes next week'
    const confirmed = await confirmRequest(office(), id, { version, as: 'ORDER', override: { reason, codes: ['SIZES_TO_FOLLOW'] } })
    expect(confirmed.request.status).toBe('ACCEPTED')
    const lines = await admin<{ id: string; seq: number; pieces: number; net: string; atCount: string; cost: string | null; unitCost: string | null }>(
      `SELECT id, seq, quantity::int AS pieces, "netAmount"::text AS net, round(quantity * "unitPrice" * 100)::text AS "atCount", "costAmount"::text AS cost, "unitCost"::text AS "unitCost" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`,
      [confirmed.made.salesOrderId],
    )
    // The count of each line: the total (6, no size row) and the people (3, the two known sizes as a size row).
    expect(lines.map((line) => [line.seq, line.pieces])).toEqual([[10, 6], [20, 3]])
    expect(await admin('SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1', [lines[0]!.id])).toEqual([])
    expect(await admin('SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1', [lines[1]!.id])).toEqual([{ size: '50', quantity: 2 }])
    // Priced at the count (the pieces without a size at the line's unit price); a cost, when known, counts every piece.
    for (const line of lines) {
      expect(line.net, `line ${line.seq}`).toBe(line.atCount)
      if (line.cost !== null) expect(Math.abs(Number(line.cost) - Math.round(Number(line.unitCost) * line.pieces * 100)), `line ${line.seq}`).toBeLessThanOrEqual(1)
    }
    const [audit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [confirmed.made.salesOrderId])
    expect(audit!.after).toMatchObject({ pieces: 9, sizesToFollow: [{ seq: 10, pieces: 6 }, { seq: 20, pieces: 1 }], overridden: { codes: ['SIZES_TO_FOLLOW'], reason } })
    const accepted = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1 AND after->>'status' = 'ACCEPTED'`, [id])
    expect(accepted[0]!.after).toMatchObject({ overridden: { codes: ['SIZES_TO_FOLLOW'], reason } })
    // The people stay on the request (their names never reach the order).
    expect(await admin('SELECT count(*)::int AS n FROM "PortalOrderRequestPerson" WHERE "lineId" = $1', [crew])).toEqual([{ n: 3 }])
  })
})

// owr-s2-fl4 (the full list row 10, the Owner's yes 2026-12-02; design rec.js:117 "Restrict on the floor" on every office order, any
// stage): the office restricts a DRAFT or SENT order before Confirm; Confirm restricts the order it makes; the customer never reads it.
describe('owr-s2-fl4: Restrict on the floor of a Draft / Sent order, carried at Confirm', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('restricted on a DRAFT (the version moves; asked again: nothing written); the customer never reads it; Confirm restricts the order', async () => {
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', { subject: 'Made-up restricted jackets', customerRef: 'PO-OD-FL4' }, 201)
    const id = made.request.id as string
    const row = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version: made.request.version, line: { description: 'Made-up secret jackets in leather', quantity: 2, choices: leather } })
    const lineId = row.request.customLines[0].id as string
    const v = row.request.version as number
    expect((await officeRestrictRequest(h.app, office() as never, id, { version: v, restricted: true })).changed).toBe(true)
    const restrictedRow = async () => (await admin(`SELECT "floorRestricted", "floorRestrictedById", "floorRestrictedAt" IS NOT NULL AS "at", version, status::text AS status FROM "PortalOrderRequest" WHERE id = $1`, [id]))[0]
    expect(await restrictedRow()).toEqual({ floorRestricted: true, floorRestrictedById: ADA, at: true, version: v + 1, status: 'DRAFT' })
    // Asked as it already is: nothing written (no version, no second audit row).
    expect((await officeRestrictRequest(h.app, office() as never, id, { version: v + 1, restricted: true })).changed).toBe(false)
    expect((await restrictedRow())?.version).toBe(v + 1)
    const audits = await admin(`SELECT before, after FROM "AuditLog" WHERE action = 'orders.restrict' AND "recordType" = 'PortalOrderRequest' AND "recordId" = $1`, [id])
    expect(audits).toEqual([{ before: { floorRestricted: false }, after: expect.objectContaining({ floorRestricted: true }) }])
    // The office reads who restricted it; THE WALL: the customer's own read never names it.
    expect((await officeRequestView(office(), id)).request.restricted).toMatchObject({ at: expect.any(String) })
    const portal = await ok('aBuyer', 'GET', base(id))
    expect(portal.request).not.toHaveProperty('restricted')
    expect(JSON.stringify(portal)).not.toContain('floorRestricted')
    // Confirm: the order made from it is restricted from its first print, by the same person and moment.
    const confirmed = await confirmRequest(office(), id, { version: v + 1, as: 'ORDER', map: [{ lineId, into: [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 2]]) }] }] })
    const orders = await admin(`SELECT o."floorRestricted", o."floorRestrictedById", o."floorRestrictedAt" = r."floorRestrictedAt" AS "same" FROM "SalesOrder" o JOIN "PortalOrderRequest" r ON r."salesOrderId" = o.id WHERE r.id = $1`, [id])
    expect(orders).toEqual([{ floorRestricted: true, floorRestrictedById: ADA, same: true }])
    expect(confirmed.made.salesOrderId).toEqual(expect.any(String))
    // A decided request never changes again (the request guard): refused.
    await expect(officeRestrictRequest(h.app, office() as never, id, { version: confirmed.request.version, restricted: false })).rejects.toThrow()
  })

  it('THE WALL: the partner role holds no grant on the three columns — a direct read and a direct write are refused', async () => {
    for (const sql of ['SELECT "floorRestricted" FROM "PortalOrderRequest" LIMIT 1', 'UPDATE "PortalOrderRequest" SET "floorRestricted" = true WHERE false']) {
      await h.db.admin.query('BEGIN')
      try {
        await h.db.admin.query('SET LOCAL ROLE factory_partner_runtime')
        await expect(h.db.admin.query(sql)).rejects.toThrow(/permission denied/)
      } finally {
        await h.db.admin.query('ROLLBACK')
      }
    }
  })
})

// Whose garment it is: every garment made to measure is a line of its own person, and the sheet of that person's measures is on it.
describe('made to measure: each line has its own person, that person’s sheet, and their name', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const sheet = (requestId: string, lineId: string, name: string) => upload('aBuyer', requestId, `made-up-${name}.png`, png(`measures ${name}`), lineId, 'SHEET')
  /** A draft with one row made to measure, its sheets by name, and its people. */
  async function rowOf(ref: string, sheets: readonly string[], people: (files: Record<string, string>) => Json[]): Promise<{ id: string; version: number; lineId: string; files: Record<string, string> }> {
    const made = await ok('aBuyer', 'POST', '/portal/order-requests', { customerRef: ref }, 201)
    const id = made.request.id as string
    const row = await ok('aBuyer', 'POST', `${base(id)}/custom-lines`, { version: made.request.version, line: { kind: 'MADE_TO_MEASURE', garmentType: 'JACKET', description: 'Made-up race suits' } })
    const lineId = row.request.customLines[0].id as string
    const files: Record<string, string> = {}
    for (const name of sheets) files[name] = (await sheet(id, lineId, name)).id as string
    const read = await ok('aBuyer', 'GET', base(id))
    const roster = await ok('aBuyer', 'POST', `${base(id)}/lines/${lineId}/people`, { version: read.request.version, people: people(files) })
    return { id, version: roster.request.version, lineId, files }
  }
  /** What the office reads with the order made: how many sheets lie on no line. */
  let said: string[] = []
  const confirmedOf = async (draft: { id: string; version: number; lineId: string }, into: Json[] = [{ styleId: G.style, colourwayId: G.black }], more: string[] = []): Promise<string> => {
    const confirmed = await confirmRequest(office(), draft.id, { version: draft.version, as: 'ORDER', map: [draft.lineId, ...more].map((lineId) => ({ lineId, into: into as never })), override: { reason: 'Made-up: they race next week', codes: ['MTM_AS_ORDER'] } })
    expect(confirmed.made!.artwork?.notCarried ?? []).toEqual([])
    said = confirmed.made!.warnings.map((words) => words.en).filter((words) => words.includes('of measures'))
    return confirmed.made!.salesOrderId!
  }
  /** Each line of the order: its size, the sheets on it by name, and the name the customer reads on its garment. */
  async function garments(orderId: string): Promise<[string, string[], string | null | undefined][]> {
    const lines = await admin<{ id: string; size: string }>(`SELECT l.id, (SELECT string_agg(s.size, ' ' ORDER BY s.size) FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id) AS size FROM "SalesOrderLine" l WHERE l."orderId" = $1 ORDER BY l.seq`, [orderId])
    const names = await office().withClient((client) => madeForOf(client, partyA, lines.map((line) => line.id)))
    const files = await admin<{ line: string; name: string }>(`SELECT "recordId" AS line, "originalName" AS name FROM "StoredFile" WHERE "recordType" = 'SalesOrderLine' AND category = 'MEASUREMENTS' AND "recordId" = ANY($1::uuid[]) ORDER BY "originalName"`, [lines.map((line) => line.id)])
    return lines.map((line) => [line.size, files.filter((file) => file.line === line.id).map((file) => file.name.replace(/^made-up-|\.png$/g, '')), names.get(line.id)?.person])
  }

  it('two riders with a sheet each and one in a known size: each measured line has its own sheet and its own name, the size 50 has none', async () => {
    const draft = await rowOf('PO-WHOSE-1', ['sette', 'otto'], (files) => [
      { name: 'Made-up Sette', measureBy: 'SHEET', measurementFileId: files.sette },
      { name: 'Made-up Otto', measureBy: 'SHEET', measurementFileId: files.otto },
      { name: 'Made-up Nove', measureBy: 'SIZE', size: '50' },
    ])
    const orderId = await confirmedOf(draft)
    expect(await garments(orderId)).toEqual([['50', [], 'Made-up Nove'], ['MTM', ['sette'], 'Made-up Sette'], ['MTM', ['otto'], 'Made-up Otto']])
    expect(said).toEqual([])
    // The very files moved: nothing of the measures is left behind or doubled, and nobody's name is in the history.
    expect(await admin(`SELECT count(*)::int AS n FROM "StoredFile" WHERE id = ANY($1::uuid[]) AND "recordType" = 'SalesOrderLine'`, [Object.values(draft.files)])).toEqual([{ n: 2 }])
    const [accept] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND after ? 'lineMap'`, [draft.id])
    expect(Object.values(accept!.after.madeFor as Json).map((ids) => (ids as string[]).length)).toEqual([1, 1, 1])
    expect(JSON.stringify(accept!.after)).not.toMatch(/Sette|Otto|Nove/)
  })

  it('one sheet for two riders is on the line of each; a sheet nobody names is on no line: it lies on the order, and that is said', async () => {
    const both = await rowOf('PO-WHOSE-2', ['pair', 'team'], (files) => [
      { name: 'Made-up Dieci', measureBy: 'SIZE', size: '52' },
      { name: 'Made-up Undici', measureBy: 'SHEET', measurementFileId: files.pair },
      { name: 'Made-up Dodici', measureBy: 'SHEET', measurementFileId: files.pair },
      { name: 'Made-up Tredici', measureBy: 'LATER' },
    ])
    const orderId = await confirmedOf(both)
    expect(await garments(orderId)).toEqual([
      ['52', [], 'Made-up Dieci'],
      ['MTM', ['pair'], 'Made-up Undici'],
      ['MTM', ['pair'], 'Made-up Dodici'],
      ['MTM', [], 'Made-up Tredici'],
    ])
    expect(said).toEqual(['A sheet of measures lies on the order and on no line: no garment is cut to it. Put it on the line of its person.'])
    // A copy stays what it was: a sheet of measures that names its source, shared as the first one.
    const copies = await admin<{ visibility: string[]; partyId: string }>(`SELECT visibility, "partyId" FROM "StoredFile" WHERE "sourceFileId" = ANY($1::uuid[]) AND category = 'MEASUREMENTS'`, [Object.values(both.files)])
    expect(copies).toHaveLength(1)
    const first = await admin<{ visibility: string[]; partyId: string }>(`SELECT visibility, "partyId" FROM "StoredFile" WHERE id = ANY($1::uuid[])`, [Object.values(both.files)])
    for (const copy of copies) expect(copy).toEqual(first[0])
  })

  it('the office divided the row by hand: nobody can know whose is whose, so no sheet lies on a line and no name is said', async () => {
    const draft = await rowOf('PO-WHOSE-3', ['quattordici', 'quindici'], (files) => [
      { name: 'Made-up Quattordici', measureBy: 'SHEET', measurementFileId: files.quattordici },
      { name: 'Made-up Quindici', measureBy: 'SHEET', measurementFileId: files.quindici },
    ])
    const orderId = await confirmedOf(draft, [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 1]]) }, { styleId: G.style, colourwayId: G.red, sizes: grid([['50', 1]]) }])
    expect(await garments(orderId)).toEqual([['50', [], null], ['50', [], null]])
    expect(said).toEqual(['2 sheets of measures lie on the order and on no line: no garment is cut to them. Put each on the line of its person.'])
    expect(await admin(`SELECT count(*)::int AS n FROM "StoredFile" WHERE id = ANY($1::uuid[]) AND "recordType" = 'SalesOrder' AND "recordId" = $2`, [Object.values(draft.files), orderId])).toEqual([{ n: 2 }])
  })

  it('one piece typed for a row of two people, and a sheet that nobody names: nobody knows whose, so it lies on the order', async () => {
    const two = await rowOf('PO-WHOSE-5', ['nobody'], () => [{ name: 'Made-up Diciannove', measureBy: 'LATER' }, { name: 'Made-up Venti', measureBy: 'LATER' }])
    expect(await garments(await confirmedOf(two, [{ styleId: G.style, colourwayId: G.black, sizes: grid([['50', 1]]) }]))).toEqual([['50', [], null]])
    expect(said).toHaveLength(1)
    // A row of one person: it is theirs, named or not.
    const one = await rowOf('PO-WHOSE-6', ['ventuno'], () => [{ name: 'Made-up Ventuno', measureBy: 'LATER' }])
    expect(await garments(await confirmedOf(one))).toEqual([['MTM', ['ventuno'], 'Made-up Ventuno']])
    expect(said).toEqual([])
  })

  it('a sheet is of who names it, wherever it lies: a jacket and trousers of one rider, a rider of another row, one on the draft itself', async () => {
    const draft = await rowOf('PO-WHOSE-4', ['sedici'], (files) => [
      { name: 'Made-up Sedici', measureBy: 'SHEET', measurementFileId: files.sedici },
      { name: 'Made-up Diciassette', measureBy: 'LATER' },
    ])
    const onDraft = (await upload('aBuyer', draft.id, 'made-up-diciotto.png', png('measures diciotto'), undefined, 'SHEET')).id as string
    const second = await ok('aBuyer', 'POST', `${base(draft.id)}/custom-lines`, { version: (await ok('aBuyer', 'GET', base(draft.id))).request.version, line: { kind: 'MADE_TO_MEASURE', garmentType: 'TROUSERS', description: 'Made-up trousers' } })
    const trousers = second.request.customLines.at(-1).id as string
    const roster = await ok('aBuyer', 'POST', `${base(draft.id)}/lines/${trousers}/people`, {
      version: second.request.version,
      people: [
        { name: 'Made-up Sedici', measureBy: 'SHEET', measurementFileId: draft.files.sedici },
        { name: 'Made-up Diciotto', measureBy: 'SHEET', measurementFileId: onDraft },
      ],
    })
    const orderId = await confirmedOf({ ...draft, version: roster.request.version }, undefined, [trousers])
    expect(await garments(orderId)).toEqual([
      ['MTM', ['sedici'], 'Made-up Sedici'],
      ['MTM', [], 'Made-up Diciassette'],
      ['MTM', ['sedici'], 'Made-up Sedici'],
      ['MTM', ['diciotto'], 'Made-up Diciotto'],
    ])
    expect(said).toEqual([])
  })
})
