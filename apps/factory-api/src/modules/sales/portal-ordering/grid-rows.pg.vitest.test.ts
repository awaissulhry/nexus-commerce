import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { setOrderLineLayout } from '../orders/line-layout'
import { valuedLines } from './empty-rows' // s3-files
import { acceptRequest } from './office'
import { officeSaveRows } from './rows'

/**
 * s2-grid (owner round 2026-12-17, session 2 PR 1) — the lines grid's server: many rows in one write (PUT …/order-requests/:id/rows),
 * rows with no value dropped at Send and at Confirm, the grid's layout (draft and order) and a line's own delivery address, carried at
 * Confirm. On the local stack through the real app and the real portal sign-in: the factory-db seeds up to pricing (P1 = SEED-C1, its
 * own label SEED-JKT-02 on the base list), P1's buyer and designer, another customer's buyer (customer B), the office through the
 * module's functions. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs portal-ordering/grid-rows`.
 *
 *   - ONE STEP, A VERDICT PER ROW: one write of good and bad rows moves the version once; the good rows are lines, each bad row says why
 *   - IDEMPOTENT PER ROW KEY: the same row key in a later write changes its line — never a second line
 *   - AN OLD LINE WITH SEVERAL SIZES: two rows of it in one write both count (by its id and by its key), one audit row, true before → after;
 *     a size it already has in another row is refused, the other rows are saved
 *   - A NOTE ALONE keeps the kind, sizes and price of a line whose colour is no longer offered
 *   - BRAND WALL: customer B gets plain "not found" for A's draft rows, its layout and its line addresses, and for A's order's layout;
 *     A's delivery address named in B's own row is "not found" there; an office person limited to B gets "not found" on A's draft
 *   - EMPTY ROWS: a row with no value is taken out at Send (softly, audited for the office only) and never sent
 *   - MADE TO MEASURE ONLY (PR-3, B10): a row that says only "Made to measure" has a value — it survives Send, and the Confirm asks it
 *   - CARRIED AT CONFIRM: the draft's layout onto the order, a line's own address onto its order line; the next draft starts with the
 *     last layout; either door changes the order's layout afterwards
 *   - MONEY WALL: a Designer's answer has no price (unchanged), and a Designer sends none (403)
 *   - PEOPLE BY NUMBER (session 2 PR 4): a made-to-measure row typed 3 has 3 people nobody named; fewer takes away only those, else the row
 *     is refused and says who is filled in; a size typed takes them off with it; after the send the customer's portal changes none (409)
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 's2-grid-rows'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const styleId = (code: string) => one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, code]).then((row) => row.id)
const colourwayId = (style: string, code: string) => one<{ id: string }>('SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = $3', [T, style, code]).then((row) => row.id)

const people = { buyer: 'bea.buyer@grid-rows.example.com', designer: 'dora.designer@grid-rows.example.com', other: 'oskar.buyer@grid-rows-two.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>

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

async function ok(browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer: Answer = await browser.send(method, url, method === 'GET' ? undefined : (body ?? {}))
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

const officeId = newId()
const officeAs = (permissions: string[], parties: 'all' | string[] = 'all') =>
  callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: permissions as never, companies: 'all', sites: 'all', parties }] }) as never
const manager = () => officeAs(['orders.view', 'orders.manage'])
async function thrown(work: Promise<unknown>): Promise<{ kind: string; message: string } | null> {
  try {
    await work
    return null
  } catch (error) {
    const domain = error as { code?: string; message: string }
    return { kind: domain.code ?? 'error', message: domain.message }
  }
}

let jkt02: string, blk02: string, red02: string, addressA: string
const ROAD = { name: 'Made-up Rider 7', line1: 'Via Inventata 7', postalCode: '20100', city: 'Milano', country: 'IT' }
const LAYOUT = { hidden: ['note'], order: ['product', 'size', 'pieces'], labels: { product: 'Modello', size: 'Taglia' } }

async function draft(browser: Browser, subject: string): Promise<Json> {
  return (await ok(browser, 'POST', '/portal/order-requests', { source: 'PICKER', subject }, 201)).request
}
const rowsUrl = (id: string) => `/portal/order-requests/${id}/rows`
const liveLines = (requestId: string) => admin(`SELECT id, "clientKey" AS key, kind::text AS kind, quantity, "shipTo" AS "shipTo", "shipToAddressId" AS "addressId" FROM "PortalOrderRequestLine" WHERE "requestId" = $1 AND "removedAt" IS NULL ORDER BY seq`, [requestId])

/** An old line with several sizes, as the single-row door makes it (no row key). */
async function oldLine(browser: Browser, made: Json, colour: string, sizes: [string, number][]): Promise<{ request: Json; line: Json }> {
  const added = await ok(browser, 'POST', `/portal/order-requests/${made.id}/lines`, { version: made.version, lines: [{ styleId: jkt02, colourwayId: colour, sizes: sizes.map(([size, quantity]) => ({ size, quantity })) }] })
  return { request: added.request, line: (added.request.lines as Json[])[0]! }
}
const storedLine = (lineId: string) => one(`SELECT kind::text AS kind, note, quantity, version, "unitPriceShown"::text AS price FROM "PortalOrderRequestLine" WHERE id = $1`, [lineId])
const storedSizes = async (lineId: string) => (await admin(`SELECT size, quantity FROM "PortalOrderRequestSize" WHERE "lineId" = $1 ORDER BY size`, [lineId])).map((row) => [row.size, row.quantity])

beforeAll(async () => {
  h = await startHarness('s2_grid_rows')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedPricing({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    if (!(await client.portalSettings.findUnique({ where: { id: P1 }, select: { id: true } }))) await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
    await client.user.create({ data: { id: officeId, email: 'sam.sales@grid-rows.example.com', displayName: 'Made-up Sam Sales', locale: 'en', status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  // Customer B asks its own designs in the WALL test: a design is made for its own label, which takes a party with the BRAND role
  // (product/styles/store.ts brandProblems); portalWorld's party is a plain customer.
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, (client) => client.party.update({ where: { id: world.partyId }, data: { roles: ['CUSTOMER', 'BRAND'] }, select: { id: true } }))
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.designer, P1, ['customer-designer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  h.clock.set(new Date(Date.now() - 2_000))
  jkt02 = await styleId('SEED-JKT-02')
  blk02 = await colourwayId(jkt02, 'BLK')
  red02 = await colourwayId(jkt02, 'RED')
  addressA = (await one<{ id: string }>(`SELECT id FROM "PartyAddress" WHERE "tenantId" = $1 AND "partyId" = $2 AND status = 'ACTIVE' AND 'SHIP_TO' = ANY(kinds) ORDER BY "createdAt" LIMIT 1`, [T, P1])).id
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('s2-grid: many rows in one write', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('one write, one version step, a verdict per row: one bad row never refuses the good ones', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order, good and bad rows')
    const answer = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), {
      version: made.version,
      rows: [
        { key: 'good-cat', styleId: jkt02, colourwayId: blk02, size: '50', pieces: 2 },
        { key: 'good-own-size', styleId: jkt02, colourwayId: blk02, size: '54 long', pieces: 1 },
        { key: 'good-other', description: 'Made-up cardboard tags 5 × 9 cm', pieces: 300 },
        { key: 'bad-size', styleId: jkt02, colourwayId: blk02, size: '52' },
        { key: 'bad-line', lineId: newId(), note: 'Made-up' },
      ],
    })
    expect(answer.request.version).toBe(made.version + 1)
    const byKey = new Map((answer.rows as Json[]).map((row) => [row.key, row]))
    expect(byKey.get('good-cat')).toMatchObject({ ok: true, lineId: expect.any(String) })
    expect(byKey.get('good-own-size')).toMatchObject({ ok: true, lineId: expect.any(String) })
    expect(byKey.get('good-other')).toMatchObject({ ok: true, lineId: expect.any(String) })
    expect(byKey.get('bad-size')).toMatchObject({ ok: false, code: 'SIZE_NEEDS_PIECES', lineId: null })
    expect(byKey.get('bad-line')).toMatchObject({ ok: false, code: 'LINE_NOT_FOUND' })
    const lines = await liveLines(made.id)
    expect(lines.map((line) => [line.key, line.kind])).toEqual([
      ['good-cat', 'CATALOGUE'],
      ['good-own-size', 'DESCRIBED'],
      ['good-other', 'DESCRIBED'],
    ])
    // one row = one product in ONE size: the size row holds the pieces; a described row's total is its pieces
    expect(await admin(`SELECT size, quantity FROM "PortalOrderRequestSize" WHERE "lineId" = $1`, [byKey.get('good-own-size')!.lineId])).toEqual([{ size: '54 long', quantity: 1 }])
    expect(lines[1]!.quantity).toBe(1)
    expect(lines[2]!.quantity).toBe(300)
  })

  it('the same row key in a later write changes its line — never a second line', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order, a pasted block twice')
    const first = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: made.version, rows: [{ key: 'paste-1', styleId: jkt02, colourwayId: blk02, size: '50', pieces: 2 }] })
    const lineId = first.rows[0].lineId as string
    const again = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: first.request.version, rows: [{ key: 'paste-1', styleId: jkt02, colourwayId: blk02, size: '50', pieces: 5 }] })
    expect(again.rows[0]).toMatchObject({ key: 'paste-1', ok: true, lineId })
    expect((await liveLines(made.id)).map((line) => line.key)).toEqual(['paste-1'])
    expect(await admin(`SELECT size, quantity FROM "PortalOrderRequestSize" WHERE "lineId" = $1`, [lineId])).toEqual([{ size: '50', quantity: 5 }])
    // a key twice in ONE write is refused for both rows (nothing written for it)
    const twice = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: again.request.version, rows: [{ key: 'dup', note: 'a' }, { key: 'dup', note: 'b' }] })
    expect((twice.rows as Json[]).map((row) => row.code)).toEqual(['KEY_REPEATED', 'KEY_REPEATED'])
    expect((await liveLines(made.id)).map((line) => line.key)).toEqual(['paste-1'])
  })

  it('a line address: one of the customer’s own addresses (copied), or typed for the line only (never added to the address book)', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order, lines to other addresses')
    const books = await one<{ n: number }>(`SELECT count(*)::int AS n FROM "PartyAddress" WHERE "partyId" = $1`, [P1])
    const answer = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), {
      version: made.version,
      rows: [
        { key: 'to-book', description: 'Made-up banner', pieces: 1, shipToAddressId: addressA },
        { key: 'to-typed', description: 'Made-up flag', pieces: 2, shipTo: ROAD },
      ],
    })
    expect((answer.rows as Json[]).every((row) => row.ok)).toBe(true)
    const lines = await liveLines(made.id)
    expect(lines[0]!.addressId).toBe(addressA)
    expect(lines[0]!.shipTo.line1).toBeTruthy()
    expect(lines[1]).toMatchObject({ addressId: null, shipTo: ROAD })
    expect(await one<{ n: number }>(`SELECT count(*)::int AS n FROM "PartyAddress" WHERE "partyId" = $1`, [P1])).toEqual(books)
    // the record answers it on the line
    const typed = (answer.request.customLines as Json[]).find((line) => line.key === 'to-typed')!
    expect(typed.shipTo).toEqual(ROAD)
  })
})

describe('s2-sent-lines: the number typed on a made-to-measure row is its people', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const peopleOf = (lineId: string) => admin(`SELECT id, seq, name, number, "measureBy"::text AS "measureBy", size, note FROM "PortalOrderRequestPerson" WHERE "lineId" = $1 ORDER BY seq`, [lineId])
  const rows = (id: string, version: number, ...asked: Json[]) => ok(browsers.buyer, 'PUT', rowsUrl(id), { version, rows: asked })
  const custom = (answer: Json, lineId: string) => (answer.request.customLines as Json[]).find((line) => line.id === lineId)!

  it('3 makes three people with no name yet, measured later; the same number changes nothing; more adds, fewer takes the last away', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order, three made to measure')
    const three = await rows(made.id, made.version, { key: 'mtm', styleId: jkt02, colourwayId: blk02, madeToMeasure: true, pieces: 3 })
    expect(three.rows[0]).toMatchObject({ ok: true, lineId: expect.any(String) })
    const lineId = three.rows[0].lineId as string
    const open = { name: '', number: null, measureBy: 'LATER', size: null, note: null }
    expect(await peopleOf(lineId)).toEqual([1, 2, 3].map((seq) => expect.objectContaining({ seq, ...open })))
    expect(custom(three, lineId)).toMatchObject({ kind: 'MADE_TO_MEASURE', pieces: 3, quantity: null, people: [{ name: '' }, { name: '' }, { name: '' }] })
    const ids = async () => (await peopleOf(lineId)).map((person) => person.id)
    const first = await ids()
    const same = await rows(made.id, three.request.version, { key: 'mtm', pieces: 3 })
    expect(await ids()).toEqual(first)
    const five = await rows(made.id, same.request.version, { key: 'mtm', pieces: 5 })
    expect((await ids()).slice(0, 3)).toEqual(first)
    expect(custom(five, lineId).pieces).toBe(5)
    const two = await rows(made.id, five.request.version, { key: 'mtm', pieces: 2 })
    expect(await ids()).toEqual(first.slice(0, 2))
    // another cell of the row, or "made to measure" picked again with no number: its people stay
    const note = await rows(made.id, two.request.version, { key: 'mtm', note: 'Made-up note' })
    await rows(made.id, note.request.version, { key: 'mtm', madeToMeasure: true, size: null, pieces: null })
    expect(await ids()).toEqual(first.slice(0, 2))
    // the audit row keeps how many, never who
    const audit = await one(`SELECT before, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2 AND after ->> 'people' = '5' LIMIT 1`, [T, made.id])
    expect(audit).toMatchObject({ before: { people: 3 }, after: { people: 5 } })
  })

  it('fewer than the people already filled in: the row is refused and says who, the other rows are saved; a named person goes by the people window', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order, two people named')
    const three = await rows(made.id, made.version, { key: 'mtm', styleId: jkt02, colourwayId: blk02, madeToMeasure: true, pieces: 3 })
    const lineId = three.rows[0].lineId as string
    const people = custom(three, lineId).people as Json[]
    const url = `/portal/order-requests/${made.id}/lines/${lineId}/people`
    // naming one: the people window (a size with no name is still refused there)
    expect((await browsers.buyer.send('PUT', `${url}/${people[0]!.id}`, { version: three.request.version, measureBy: 'SIZE', size: '50' })).status).toBe(400)
    const named = await ok(browsers.buyer, 'PUT', `${url}/${people[0]!.id}`, { version: three.request.version, name: 'Made-up Mario Rossi' })
    const both = await ok(browsers.buyer, 'PUT', `${url}/${people[2]!.id}`, { version: named.request.version, name: 'Made-up Sara Blu', measureBy: 'SIZE', size: '48' })
    const refused = await rows(made.id, both.request.version, { key: 'mtm', pieces: 1 }, { key: 'other', description: 'Made-up tags', pieces: 10 })
    expect(refused.rows).toEqual([expect.objectContaining({ key: 'mtm', ok: false, lineId, code: 'PEOPLE_NAMED', words: expect.objectContaining({ en: expect.stringContaining('Made-up Mario Rossi, Made-up Sara Blu') }) }), expect.objectContaining({ key: 'other', ok: true })])
    expect(await peopleOf(lineId)).toHaveLength(3)
    // two: only the person nobody filled in goes, though it stands between the named ones
    const two = await rows(made.id, refused.request.version, { key: 'mtm', pieces: 2 })
    expect((await peopleOf(lineId)).map((person) => person.name)).toEqual(['Made-up Mario Rossi', 'Made-up Sara Blu'])
    // a size typed would take the row off made to measure: its named people hold it
    const off = await rows(made.id, two.request.version, { key: 'mtm', size: '50', pieces: 2 })
    expect(off.rows[0]).toMatchObject({ ok: false, code: 'KIND_CHANGE' })
    // customer B reads and writes nothing of it
    expect((await browsers.other.send('PUT', rowsUrl(made.id), { version: off.request.version, rows: [{ key: 'mtm', lineId, pieces: 9 }] })).status).toBe(404)
  })

  it('a size typed takes the row off made to measure with the people nobody filled in; too many people is refused in words; sent, the portal changes none', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order, off made to measure')
    const three = await rows(made.id, made.version, { key: 'mtm', description: 'Made-up suits', madeToMeasure: true, pieces: 3 }, { key: 'full', description: 'Made-up team', madeToMeasure: true, pieces: 501 })
    expect(three.rows[1]).toMatchObject({ ok: false, code: 'PEOPLE_FULL' })
    const lineId = three.rows[0].lineId as string
    const off = await rows(made.id, three.request.version, { key: 'mtm', size: '50', pieces: 4 })
    expect(off.rows[0]).toMatchObject({ ok: true, lineId })
    expect(await storedLine(lineId)).toMatchObject({ kind: 'DESCRIBED' })
    expect(await storedSizes(lineId)).toEqual([['50', 4]])
    expect(await peopleOf(lineId)).toEqual([])
    const back = await rows(made.id, off.request.version, { key: 'mtm', size: null, madeToMeasure: true, pieces: 2 })
    expect(await peopleOf(lineId)).toHaveLength(2)
    const sent = await ok(browsers.buyer, 'POST', `/portal/order-requests/${made.id}/send`, { version: back.request.version })
    expect((await browsers.buyer.send('PUT', rowsUrl(made.id), { version: sent.request.version, rows: [{ key: 'mtm', lineId, pieces: 3 }] })).status).toBe(409)
    expect(await peopleOf(lineId)).toHaveLength(2)
  })
})

describe('s2-grid: several rows of one line in one write', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('two rows of one old line both count — the line written once, one audit row with the true before → after', async () => {
    const { request, line } = await oldLine(browsers.buyer, await draft(browsers.buyer, 'Made-up old line, two rows'), blk02, [['50', 2], ['52', 3]])
    const before = await storedLine(line.id)
    const answer = await ok(browsers.buyer, 'PUT', rowsUrl(request.id), {
      version: request.version,
      rows: [
        { key: 'r-50', lineId: line.id, lineSize: '50', pieces: 5, note: 'Made-up note' },
        { key: 'r-52', lineId: line.id, lineSize: '52', pieces: 6, shipTo: ROAD },
        { key: 'r-bad', lineId: line.id, lineSize: '52', pieces: null, note: 'Never kept' },
      ],
    })
    expect(answer.rows).toMatchObject([{ key: 'r-50', ok: true, lineId: line.id }, { key: 'r-52', ok: true, lineId: line.id }, { key: 'r-bad', ok: false, code: 'SIZE_NEEDS_PIECES' }])
    expect(await storedSizes(line.id)).toEqual([['50', 5], ['52', 6]])
    expect(await storedLine(line.id)).toEqual({ ...before, note: 'Made-up note', version: before.version + 1 })
    const audits = await admin(`SELECT before, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2 AND action = 'portalOrdering.changeLine'`, [T, request.id])
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      before: { lineId: line.id, note: null, sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 3 }], shipTo: null },
      after: { lineId: line.id, keys: ['r-50', 'r-52'], note: 'Made-up note', sizes: [{ size: '50', quantity: 5 }, { size: '52', quantity: 6 }], shipTo: ROAD },
    })
  })

  it('one row by the line’s id, another by its key: one line, both laid on it', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order, one line twice')
    const first = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: made.version, rows: [{ key: 'mine', styleId: jkt02, colourwayId: blk02, size: '50', pieces: 2 }] })
    const lineId = first.rows[0].lineId as string
    const again = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: first.request.version, rows: [{ key: 'other', lineId, note: 'Made-up note' }, { key: 'mine', pieces: 7 }] })
    expect(again.rows).toMatchObject([{ ok: true, lineId }, { ok: true, lineId }])
    expect(await liveLines(made.id)).toHaveLength(1)
    expect(await storedLine(lineId)).toMatchObject({ kind: 'CATALOGUE', note: 'Made-up note' })
    expect(await storedSizes(lineId)).toEqual([['50', 7]])
  })

  it('a size the line already has in another row is refused in words; the other rows are saved', async () => {
    const { request, line } = await oldLine(browsers.buyer, await draft(browsers.buyer, 'Made-up old line, a size twice'), blk02, [['50', 2], ['52', 3]])
    const answer = await ok(browsers.buyer, 'PUT', rowsUrl(request.id), { version: request.version, rows: [{ key: 't-52', lineId: line.id, lineSize: '52', size: '50', pieces: 3 }, { key: 't-50', lineId: line.id, lineSize: '50', pieces: 4 }] })
    expect(answer.rows[0]).toMatchObject({ ok: false, code: 'SIZE_TWICE', lineId: line.id, words: { en: 'This line already has size 50: change its pieces there.' } })
    expect(answer.rows[1]).toMatchObject({ ok: true, lineId: line.id })
    expect(await storedSizes(line.id)).toEqual([['50', 4], ['52', 3]])
  })

  it('a note alone keeps the kind, the sizes and the price shown of a line whose colour is no longer offered', async () => {
    const { request, line } = await oldLine(browsers.buyer, await draft(browsers.buyer, 'Made-up line of a colour that goes'), red02, [['50', 2], ['52', 3]])
    const before = await storedLine(line.id)
    expect(before).toMatchObject({ kind: 'CATALOGUE', price: expect.any(String) })
    await admin(`UPDATE "Colourway" SET status = 'ARCHIVED' WHERE id = $1`, [red02])
    const answer = await ok(browsers.buyer, 'PUT', rowsUrl(request.id), { version: request.version, rows: [{ key: 'n-1', lineId: line.id, lineSize: '50', note: 'Made-up note', shipTo: ROAD }] })
    expect(answer.rows[0]).toMatchObject({ ok: true, lineId: line.id })
    expect(await storedLine(line.id)).toEqual({ ...before, note: 'Made-up note', version: before.version + 1 })
    expect(await storedSizes(line.id)).toEqual([['50', 2], ['52', 3]])
  })
})

describe('s2-grid: the brand wall', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('customer B gets plain "not found" for A’s rows, layout and line addresses; A’s address in B’s own row is not found', async () => {
    const mine = await draft(browsers.buyer, 'Made-up A order with a layout and an address')
    const saved = await ok(browsers.buyer, 'PUT', rowsUrl(mine.id), { version: mine.version, lineLayout: LAYOUT, rows: [{ key: 'a-1', description: 'Made-up A thing', pieces: 1, shipTo: ROAD }] })
    expect(saved.request.lineLayout).toEqual(LAYOUT)
    // B reads nothing of A's draft (its rows, its layout, its line address) and writes none of its rows
    expect((await browsers.other.get(`/portal/order-requests/${mine.id}`)).status).toBe(404)
    const write = await browsers.other.send('PUT', rowsUrl(mine.id), { version: saved.request.version, rows: [{ key: 'b-1', note: 'Made-up' }] })
    expect(write.status).toBe(404)
    expect(JSON.stringify(write.body)).not.toContain('Via Inventata')
    // A's delivery address named in B's OWN draft: not found there (never copied)
    const theirs = await draft(browsers.other, 'Made-up B order')
    const refused = await ok(browsers.other, 'PUT', rowsUrl(theirs.id), { version: theirs.version, rows: [{ key: 'b-2', description: 'Made-up B thing', pieces: 1, shipToAddressId: addressA }] })
    expect(refused.rows[0]).toMatchObject({ ok: false, code: 'ADDRESS_NOT_FOUND' })
    expect((await liveLines(theirs.id)).map((line) => line.addressId)).toEqual([])
    // an office person limited to customer B: A's draft is "not found"
    const limited = await thrown(officeSaveRows(h.app, officeAs(['orders.view', 'orders.manage'], [world.partyId]), mine.id, { version: saved.request.version, rows: [] }))
    expect(limited?.kind).toBe('not_found')
  })
})

describe('s2-grid: a write whose rows are all refused, and the customer’s own designs', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const auditsOf = (id: string) => one<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2`, [T, id]).then((row) => row.n)
  const design = async (browser: Browser, name: string) => (await ok(browser, 'POST', '/portal/catalogue/designs', { name, kind: 'suit' }, 201)).styleId as string
  /** A design changed behind its routes (its guards off in this statement only): what the wall must refuse. */
  const turned = (id: string, set: string, values: unknown[] = []) => h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Style" SET ${set.replace('$1', `'${String(values[0])}'`)} WHERE id = '${id}'; COMMIT;`)

  it('one row, refused: 200 with its reason; nothing changes (no version, no audit row), the same key answers the same; a stale version is told', async () => {
    const made = await draft(browsers.buyer, 'Made-up order, one refused row')
    const audits = await auditsOf(made.id)
    const body = { version: made.version, rows: [{ key: 'r-1', description: 'Made-up thing', pieces: 1, shipToAddressId: newId() }] }
    const once = { headers: { 'idempotency-key': newId() } }
    for (let call = 0; call < 2; call += 1) {
      const answer = await browsers.buyer.send('PUT', rowsUrl(made.id), body, once)
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
      expect(answer.body.rows).toEqual([expect.objectContaining({ key: 'r-1', ok: false, code: 'ADDRESS_NOT_FOUND', words: expect.any(Object) })])
      expect(answer.body.request.version).toBe(made.version)
    }
    expect(await auditsOf(made.id)).toBe(audits)
    expect(await liveLines(made.id)).toEqual([])
    expect((await browsers.buyer.send('PUT', rowsUrl(made.id), { ...body, version: made.version + 1 })).status).toBe(409)
  })

  it('all rows refused with a new layout: the layout is saved, each row has its reason; the office’s door the same', async () => {
    const made = await draft(browsers.buyer, 'Made-up order, a layout and a refused row')
    const answer = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: made.version, lineLayout: LAYOUT, rows: [{ key: 'r-1', lineId: newId(), note: 'Made-up' }] })
    expect(answer.rows[0]).toMatchObject({ ok: false, code: 'LINE_NOT_FOUND' })
    expect(answer.request).toMatchObject({ version: made.version + 1, lineLayout: LAYOUT })
    const office = (await officeSaveRows(h.app, manager(), made.id, { version: made.version + 1, rows: [{ key: 'r-2', lineId: newId(), note: 'Made-up' }] })) as Json
    expect(office.rows[0]).toMatchObject({ ok: false, code: 'LINE_NOT_FOUND' })
    expect(office.request.version).toBe(made.version + 1)
  })

  it('a design made with New… stands on a row at once: a described line, no price, no "no longer sold"; it is sent', async () => {
    const own = await design(browsers.buyer, 'Made-up race suit 27')
    const made = await draft(browsers.buyer, 'Made-up order of an own design')
    const saved = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: made.version, rows: [{ key: 'own', styleId: own, size: '48', pieces: 2 }] })
    expect(saved.rows[0]).toMatchObject({ key: 'own', ok: true })
    const line = (saved.request.customLines as Json[])[0]!
    expect(line).toMatchObject({ kind: 'DESCRIBED', style: { id: own }, problems: [] })
    expect(await storedLine(line.id)).toMatchObject({ kind: 'DESCRIBED', price: null })
    await ok(browsers.buyer, 'POST', `/portal/order-requests/${made.id}/send`, { version: saved.request.version })
  })

  it('WALL: another customer’s design, an archived one, another company’s and a draft of our range have the words of an unknown style', async () => {
    const made = await draft(browsers.buyer, 'Made-up order, styles that are not its own')
    const companyB = (await one<{ id: string }>('SELECT id FROM "Company" WHERE "tenantId" = $1 AND id <> $2 LIMIT 1', [T, companyA])).id
    const [archived, elsewhere, range] = [await design(browsers.buyer, 'Made-up archived suit'), await design(browsers.buyer, 'Made-up suit of company B'), await design(browsers.buyer, 'Made-up range draft')]
    await turned(archived!, `status = 'ARCHIVED'`)
    await turned(elsewhere!, `"companyId" = $1`, [companyB])
    await turned(range!, `"brandPartyId" = NULL`)
    const ids = [await design(browsers.other, 'Made-up suit of customer B'), archived, elsewhere, range, newId()]
    const answer = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: made.version, rows: ids.map((id, index) => ({ key: `w-${index}`, styleId: id })) })
    expect((answer.rows as Json[]).map((row) => [row.ok, row.code, row.issues.map((issue: Json) => issue.message)])).toEqual(ids.map(() => [false, 'INVALID', ['Not a style of your catalogue.']]))
    expect(answer.request.version).toBe(made.version)
  })

  // PR-25 (the Owner's R3: a business check is a warning, never a stop; R1: the brand wall is never overridable).
  it('PR-25: the office names a style of our range the customer is not offered — taken, with STYLE_NOT_SOLD; the portal is refused in words; another customer’s design stays refused at the office, in words', async () => {
    const made = await draft(browsers.buyer, 'Made-up order, a style of our range not offered')
    const range = await design(browsers.buyer, 'Made-up team hoodie of our range')
    await turned(range!, `"brandPartyId" = NULL`) // a style of our open range (as the office's Product list offers it), in no customer's catalogue
    const theirs = await design(browsers.other, 'Made-up suit of customer B, PR-25')
    // The portal: refused, and its words say why (never only "This row is not valid.").
    const portal = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: made.version, rows: [{ key: 'p-1', styleId: range, size: '52', pieces: 2 }] })
    expect(portal.rows[0]).toMatchObject({ ok: false, code: 'INVALID', words: { en: 'This product is not in your catalogue: pick one from the list, or write it in your own words.' } })
    expect(portal.request.version).toBe(made.version)
    // The office: our range is taken (a described line that keeps STYLE_NOT_SOLD — the Product cell's warning, the Confirm's question);
    // another customer's own design is refused, in the office's words, naming no one.
    const office = (await officeSaveRows(h.app, manager(), made.id, { version: made.version, rows: [{ key: 'o-1', styleId: range, size: '52', pieces: 2 }, { key: 'o-2', styleId: theirs, size: '52', pieces: 1 }] })) as Json
    expect(office.rows[0]).toMatchObject({ key: 'o-1', ok: true })
    expect(office.rows[1]).toMatchObject({ key: 'o-2', ok: false, code: 'INVALID', words: { en: 'This customer cannot order this product: pick one from the list, or write it in words.' } })
    expect(JSON.stringify(office.rows[1])).not.toContain('customer B')
    const line = (office.request.customLines as Json[]).find((entry) => entry.style?.id === range)!
    expect(line).toMatchObject({ kind: 'DESCRIBED', style: { id: range } })
    expect((line.problems as Json[]).map((problem) => problem.code)).toContain('STYLE_NOT_SOLD')
    expect((await liveLines(made.id)).map((entry) => entry.key)).toEqual(['o-1'])
    // What it lacks stands in the same answer: it is a draft, and nobody gave it a price. Nobody here holds the rights for it.
    const lacks = (request: Json) => (request.missing as Json[]).map(({ what, may, who, lineIds, style }) => [style.id, lineIds, what, may, who])
    expect(lacks(office.request)).toEqual([[range, [line.id], 'NOT_IN_USE', false, null], [range, [line.id], 'NO_PRICE', false, null]])
    // In use now, and still without a colour that has a size: that is the next thing. Who holds the right does it.
    await turned(range!, `status = 'ACTIVE'`)
    const again = async (permissions: Parameters<typeof officeAs>[0], note: string) => {
      const { version } = (await h.db.admin.query<{ version: number }>(`SELECT version FROM "PortalOrderRequest" WHERE id = $1`, [made.id])).rows[0]!
      return ((await officeSaveRows(h.app, officeAs(permissions), made.id, { version, rows: [{ key: 'o-1', lineId: line.id, note }] })) as Json).request as Json
    }
    expect(lacks(await again(['orders.view', 'orders.manage', 'product.styles.view', 'product.styles.manage', 'pricelists.view', 'pricelists.manage', 'money.price'], 'Made-up 1'))).toEqual([[range, [line.id], 'NO_SIZES', true, null], [range, [line.id], 'NO_PRICE', true, null]])
    // Keeping price lists without the price right types no price.
    expect(lacks(await again(['orders.view', 'orders.manage', 'pricelists.view', 'pricelists.manage'], 'Made-up 2'))[1]).toEqual([range, [line.id], 'NO_PRICE', false, null])
    // Who can put it right is named, and only who really can: somebody held to another customer is never named here:
    // their name says whose person they are.
    const holds = async (name: string, key: string, parties: string[], over: { userId?: string; companyIds?: string[] } = {}) => {
      const id = over.userId ?? newId()
      await h.database.withScope({ audience: 'office', tenantId: T, actorId: officeId }, async (client) => {
        if (!over.userId) await client.user.create({ data: { id, email: `${id}@example.test`, displayName: name, locale: 'en', status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } })
        const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
        await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: !over.companyIds, companyIds: over.companyIds ?? [], partyIds: parties, validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
      })
      return id
    }
    const who = async (note: string) => ((await again(['orders.view', 'orders.manage'], note)).missing as Json[]).map((entry) => entry.who)
    const { partyId: here } = await one<{ partyId: string }>(`SELECT "partyId" FROM "PortalOrderRequest" WHERE id = $1`, [made.id])
    const { partyId: elsewhere } = await one<{ partyId: string }>(`SELECT "brandPartyId" AS "partyId" FROM "Style" WHERE id = $1`, [theirs])
    expect(elsewhere).not.toBe(here)
    // Made-up roles: one keeps the price lists and sees the price; one keeps them and sees no price, so it types none; one changes customers too.
    const LISTS = ['pricelists.manage', 'pricelists.view']
    await h.database.withScope({ audience: 'office', tenantId: T, actorId: officeId }, async (client) => {
      const roles = [['custom.lists', LISTS, ['price']], ['custom.blind', LISTS, []], ['custom.keeper', [...LISTS, 'parties.manage'].sort(), ['price']], ['custom.price', [], ['price']]] as const
      for (const [key, permissions, grains] of roles) await client.role.create({ data: { id: newId(), key, name: `Made-up ${key}`, audience: 'OFFICE', permissions: [...permissions], grains: [...grains] }, select: { id: true } })
    })
    const blind = await holds('Made-up blind', 'custom.blind', [])
    // The same person sees prices, at another company alone: that is no price seen here.
    await holds('Made-up blind', 'custom.price', [], { userId: blind, companyIds: [newId()] })
    await holds('Made-up of the other', 'production_manager', [elsewhere])
    await holds('Made-up prices of the other', 'custom.lists', [elsewhere])
    expect(await who('Made-up 3')).toEqual([null, null])
    // This customer has a price list: who keeps it for them types the price in it.
    await holds('Made-up lists of this one', 'custom.lists', [here])
    expect(await who('Made-up 4')).toEqual([null, 'Made-up lists of this one'])
    // Held to this customer alone, a person types their price: in a list of theirs with the right to it, without a list with the right to change customers too.
    const rights = ['orders.view', 'orders.manage', 'product.styles.view', 'product.styles.manage', 'pricelists.view', 'pricelists.manage', 'money.price']
    const may = async (permissions: string[], note: string) => {
      const { version } = await one<{ version: number }>(`SELECT version FROM "PortalOrderRequest" WHERE id = $1`, [made.id])
      const answer = (await officeSaveRows(h.app, officeAs(permissions, [here]), made.id, { version, rows: [{ key: 'o-1', lineId: line.id, note }] })) as Json
      return (answer.request.missing as Json[]).map((entry) => entry.may)
    }
    expect(await may(rights, 'Made-up 4a')).toEqual([true, true])
    // The standard list given to them by name is everybody's: nobody held to this customer writes there, whatever they may do with the customer.
    const listed = async (listId: string | null) => h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Party" SET "priceListId" = ${listId ? `'${listId}'` : 'NULL'} WHERE id = '${here}'; COMMIT`)
    await holds('Made-up prices of this one', 'custom.keeper', [here])
    await listed((await one<{ id: string }>(`SELECT id FROM "PriceList" WHERE kind = 'BASE' AND status = 'ACTIVE' AND ("companyId" IS NULL OR "companyId" = $1) ORDER BY id LIMIT 1`, [companyA])).id)
    expect(await who('Made-up 4b')).toEqual([null, null])
    expect(await may([...rights, 'parties.manage'], 'Made-up 4c')).toEqual([true, false])
    // Without a list a price for them alone makes one, which is a change of the customer.
    await listed(null)
    // Our range is every customer's. Somebody held to this one may change it as the server stands, and is named while nobody else is there.
    await holds('Made-up range of this one', 'production_manager', [here])
    expect(await who('Made-up 5')).toEqual(['Made-up range of this one', 'Made-up prices of this one'])
    await holds('Made-up planner', 'production_manager', [])
    expect(await who('Made-up 5b')).toEqual(['Made-up planner', 'Made-up prices of this one'])
    expect(await may(rights, 'Made-up 6')).toEqual([true, false])
    expect(await may([...rights, 'parties.manage'], 'Made-up 7')).toEqual([true, true])
    // The customer reads that it is not sold to them, and nothing of the reason.
    const own = await ok(browsers.buyer, 'GET', `/portal/order-requests/${made.id}`)
    expect(JSON.stringify(own)).not.toMatch(/"missing"|NOT_IN_USE|NO_PRICE|NO_SIZES/)
  })
})

describe('s2-grid: rows with no value, and what Confirm carries', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('s3-files 5: a file is a row’s value while it is there; once removed the row has none, and it is taken out at Send', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order, a file on a row')
    const saved = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: made.version, rows: [{ key: 'real', styleId: jkt02, colourwayId: blk02, size: '50', pieces: 1 }, { key: 'file-only' }] })
    const [real, fileOnly] = (await liveLines(made.id)).map((line) => line.id as string)
    const fileId = newId()
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt")
      VALUES ('${fileId}', '${T}', '${companyA}', 'PortalOrderRequestLine', '${fileOnly}', 'DOCUMENT', 'made-up-row.pdf', 'application/pdf', 10, '${'a'.repeat(64)}', '${newId()}', 't/${T}/c/${companyA}/2026/${newId()}', 'AVAILABLE', '{OFFICE,PARTNER}', '${P1}', now()); COMMIT;`)
    const valued = async () => (await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => valuedLines(client, made.id))).map((line) => line.id)
    expect(await valued()).toEqual([real, fileOnly])
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET status = 'REMOVED' WHERE id = '${fileId}'; COMMIT;`)
    expect(await valued()).toEqual([real])
    await ok(browsers.buyer, 'POST', `/portal/order-requests/${made.id}/send`, { version: saved.request.version })
    expect((await liveLines(made.id)).map((line) => line.key)).toEqual(['real'])
  })

  it('a row with no value is taken out at Send (never sent); the layout and a line’s address go onto the order at Confirm', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order to confirm')
    const saved = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), {
      version: made.version,
      lineLayout: LAYOUT,
      rows: [{ key: 'real', styleId: jkt02, colourwayId: blk02, size: '50', pieces: 2, shipTo: ROAD }, { key: 'empty-1' }, { key: 'empty-2' }],
    })
    expect((await liveLines(made.id)).map((line) => line.key)).toEqual(['real', 'empty-1', 'empty-2'])
    const sent = (await ok(browsers.buyer, 'POST', `/portal/order-requests/${made.id}/send`, { version: saved.request.version })).request
    expect((await liveLines(made.id)).map((line) => line.key)).toEqual(['real'])
    expect(await one<{ n: number }>(`SELECT count(*)::int AS n FROM "PortalOrderRequestLine" WHERE "requestId" = $1 AND "removedAt" IS NOT NULL`, [made.id])).toEqual({ n: 2 })
    const dropped = await admin(`SELECT audience::text AS audience, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2 AND action = 'portalOrdering.dropEmptyRows'`, [T, made.id])
    expect(dropped).toHaveLength(1)
    // the customer's log never shows it
    const log = (await ok(browsers.buyer, 'GET', `/portal/order-requests/${made.id}/log?limit=100`)).rows as Json[]
    expect(log.filter((row) => row.action === 'LINE_TAKEN_OUT')).toHaveLength(0)

    const current = await one<{ version: number }>(`SELECT version FROM "PortalOrderRequest" WHERE id = $1`, [sent.id])
    await acceptRequest(manager(), sent.id, { version: current.version, as: 'ORDER' } as never)
    const order = await one<{ id: string; lineLayout: Json }>(`SELECT o.id, o."lineLayout" AS "lineLayout" FROM "SalesOrder" o JOIN "PortalOrderRequest" r ON r."salesOrderId" = o.id WHERE r.id = $1`, [sent.id])
    expect(order.lineLayout).toEqual(LAYOUT)
    expect(await admin(`SELECT "shipTo" AS "shipTo", "shipToAddressId" AS "addressId" FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind = 'SIZE_GRID'`, [order.id])).toEqual([{ shipTo: ROAD, addressId: null }])
    // both doors read it: the portal's order record and the office's
    const portal = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${order.id}`)
    expect(portal.order.lineLayout).toEqual(LAYOUT)
    expect((portal.lines as Json[])[0]!.shipTo).toEqual(ROAD)
    // B: A's order and its layout are not found; B cannot change it
    expect((await browsers.other.get(`/portal/sales-orders/${order.id}`)).status).toBe(404)
    expect((await browsers.other.send('PUT', `/portal/sales-orders/${order.id}/line-layout`, { lineLayout: { hidden: [] } })).status).toBe(404)
    // either door changes the order's layout afterwards (the order's, for both)
    const changed = await ok(browsers.buyer, 'PUT', `/portal/sales-orders/${order.id}/line-layout`, { lineLayout: { hidden: ['note', 'files'] } })
    expect(changed.lineLayout).toEqual({ hidden: ['note', 'files'] })
    expect((await setOrderLineLayout(manager(), order.id, { lineLayout: LAYOUT })).lineLayout).toEqual(LAYOUT)
    // the next draft starts with the last layout
    const next = await draft(browsers.buyer, 'Made-up next order')
    expect(next.lineLayout).toEqual(LAYOUT)
  })

  it('PR-3 (B10): a row that says only "Made to measure" has a value — it survives Send; the Confirm asks it, never drops it', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order, made to measure only')
    const saved = await ok(browsers.buyer, 'PUT', rowsUrl(made.id), { version: made.version, rows: [{ key: 'real', styleId: jkt02, colourwayId: blk02, size: '50', pieces: 1 }, { key: 'mtm-only', madeToMeasure: true }, { key: 'empty' }] })
    expect((saved.rows as Json[]).map((row) => row.ok)).toEqual([true, true, true])
    const lines = await liveLines(made.id)
    expect(lines.map((line) => line.key)).toEqual(['real', 'mtm-only', 'empty'])
    expect(lines[1]).toMatchObject({ kind: 'MADE_TO_MEASURE' })
    const [real, mtmOnly, empty] = lines.map((line) => line.id as string)
    // The Confirm's checks read the rule its command drops by (valuedLines).
    const valued = async () => (await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => valuedLines(client, made.id))).map((line) => line.id)
    expect(await valued()).toEqual([real, mtmOnly])
    // Send: only the row with no value is taken out (it was the made-to-measure row too).
    const sent = (await ok(browsers.buyer, 'POST', `/portal/order-requests/${made.id}/send`, { version: saved.request.version })).request
    expect((await liveLines(made.id)).map((line) => line.key)).toEqual(['real', 'mtm-only'])
    const dropped = await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2 AND action = 'portalOrdering.dropEmptyRows'`, [T, made.id])
    expect((dropped.after.takenOut as Json[]).map((entry) => entry.lineId)).toEqual([empty])
    // Confirm: unmapped, the Confirm names the row (a made-to-measure row is mapped first); mapped, the quote has its line.
    const quoter = () => officeAs(['orders.view', 'orders.manage', 'quotes.view', 'quotes.manage'])
    const version = async () => (await one<{ version: number }>(`SELECT version FROM "PortalOrderRequest" WHERE id = $1`, [sent.id])).version
    const unmapped = await thrown(acceptRequest(quoter(), sent.id, { version: await version(), as: 'QUOTE' } as never))
    expect(unmapped?.message).toMatch(/described or made to measure/)
    expect((await liveLines(made.id)).map((line) => line.key)).toEqual(['real', 'mtm-only'])
    const accepted = (await acceptRequest(quoter(), sent.id, { version: await version(), as: 'QUOTE', map: [{ lineId: mtmOnly, into: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }] }] }] } as never)) as Json
    expect(accepted.made).toMatchObject({ as: 'QUOTE', quoteId: expect.any(String) })
    const quoteLines = await admin<{ pieces: number }>(`SELECT l.quantity::int AS pieces FROM "QuoteLine" l JOIN "QuoteVersion" v ON v.id = l."versionId" WHERE v."quoteId" = $1 ORDER BY l.seq`, [accepted.made.quoteId])
    expect(quoteLines.map((line) => line.pieces)).toEqual([1, 2])
  })
})

describe('s2-grid: the money wall', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a Designer’s answer has no price, and a Designer sends none', async () => {
    const made = await draft(browsers.buyer, 'Made-up grid order a designer fills')
    const answer = await ok(browsers.designer, 'PUT', rowsUrl(made.id), { version: made.version, rows: [{ key: 'd-1', styleId: jkt02, colourwayId: blk02, size: '50', pieces: 2 }] })
    const line = (answer.request.lines as Json[])[0]!
    expect(line).not.toHaveProperty('unitPriceShown')
    expect(line).not.toHaveProperty('priceNow')
    expect(line).not.toHaveProperty('brandUnitPrice')
    expect(JSON.stringify(answer.rows)).not.toMatch(/price/i)
    const priced = await browsers.designer.send('PUT', rowsUrl(made.id), { version: answer.request.version, rows: [{ key: 'd-1', brandUnitPrice: '10.00' }] })
    expect(priced.status).toBe(403)
    // and the office never types the customer's own price (400)
    const office = await thrown(officeSaveRows(h.app, manager(), made.id, { version: answer.request.version, rows: [{ key: 'd-1', brandUnitPrice: '10.00' }] }))
    expect(office?.kind).toBe('validation_failed')
  })
})
