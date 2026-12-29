import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seed as seedCapa } from '../../../../../../packages/factory-db/seed/capa'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { seedReturnsGrid, type ReturnsGridFixture } from '../../../../../../packages/factory-db/src/testing/returns-grid'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { useServerClock } from '../../../core/time'
import { readableText } from '../../../testing/readable'

/**
 * s4 (session 4 of the Owner round 2026-12-17, N28-N30; plan S11 portal tests 1, 2, 3, 6, 7): the customer's returns grid, the
 * two amounts of a row and the photo order, through the real app and the real portal sign-in by code, on the factory-db seeds up
 * to the CAPA wave plus the wave's fixture (testing/returns-grid.ts: SEED-RMA-0091 REQUESTED from the portal with two FREE rows,
 * 10 "the zip pulls off" wish REPAIR, 20 "a stitch came loose" wish NOTICE_ONLY; P1's amount on SEED-RMA-0001's line; the
 * factory's amount on row 10 and P1's accept of it). The customer P1's buyer (the price grain, may ask and upload) and quality
 * person (no price grain), another brand's buyer (Brand Alpha of portalWorld: the brand wall), an office person who decides with
 * the price grain. Every name, number and amount is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/portal-returns`.
 */

let h: Harness
let grid: ReturnsGridFixture
const NS = 'portal-returns-grid'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const count = async (sql: string, values: unknown[] = []): Promise<number> => (await admin<{ n: number }>(sql, values))[0]!.n

const people = { buyer: 'bruna.buyer@seed-grid.example', quality: 'quirino.quality@seed-grid.example', other: 'olga.buyer@brand-alpha-grid.example' }
const browsers = {} as Record<keyof typeof people, Browser>
let office: Browser

let keyCount = 0
const key = () => `s4-grid-${process.pid}-${++keyCount}-${Date.now()}`
const send = (browser: Browser, method: 'POST' | 'PUT', url: string, body: unknown = {}) =>
  method === 'POST' ? browser.post(url, body, { headers: { 'idempotency-key': key() } }) : browser.put(url, body, { headers: { 'idempotency-key': key() } })

/** The office person's role: the returns' rights; the price grain is the role's `grains`. */
const OFFICE: Permission[] = ['sales.returns.view', 'sales.returns.manage', 'sales.returns.decide', 'sales.returns.inspect', 'files.read', 'files.upload', 'files.manage', 'audit.read']

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  return id
}

/** One sign-in by the mailed code: a new session each time. */
async function codeIn(email: string): Promise<Browser> {
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return browser
}

/** A person's first sign-in, with the terms read. */
async function signedIn(email: string): Promise<Browser> {
  const browser = await codeIn(email)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await browser.get(url)
  expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}

/** Every entry of every `photos` list in an answer, however deep. */
function photosIn(value: unknown): Json[] {
  if (Array.isArray(value)) return value.flatMap(photosIn)
  if (!value || typeof value !== 'object') return []
  return Object.entries(value as Json).flatMap(([key, inner]) => (key === 'photos' && Array.isArray(inner) ? [...(inner as Json[]), ...inner.flatMap(photosIn)] : photosIn(inner)))
}

async function written(browser: Browser, method: 'POST' | 'PUT', url: string, body: unknown, status = 200): Promise<Json> {
  const answer = await send(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

/** A made-up photo without location data: JFIF, a comment, then the image. */
function photo(label: string): Buffer {
  const segment = (marker: number, data: number[]): number[] => [0xff, marker, ((data.length + 2) >> 8) & 0xff, (data.length + 2) & 0xff, ...data]
  const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0))
  return Buffer.from([0xff, 0xd8, ...segment(0xe0, [...ascii('JFIF\0'), 1, 2, 0, 0, 1, 0, 1, 0, 0]), ...segment(0xfe, ascii(`made-up ${label}`)), ...segment(0xc0, [8, 0, 2, 0, 2, 1, 1, 0x11, 0]), ...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x11, 0x22, 0xff, 0x00, 0x33, 0xff, 0xd9])
}
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/** One photo through the door's announce, the store and the door's complete: its id. */
async function sendPhoto(browser: Browser, url: string, label: string, extra: Json = {}): Promise<string> {
  const bytes = photo(label)
  const announced = await written(browser, 'POST', url, { originalName: `${label}.jpg`, contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: sha(bytes), ...extra }, 201)
  const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  const done = await written(browser, 'POST', `${url}/${announced.file.id}/complete`, {})
  return (done.file?.id ?? announced.file.id) as string
}

/** The grid as one browser reads it, every tab. */
const readGrid = (browser: Browser, query = 'tab=ALL') => ok(browser, `/portal/returns/grid?${query}`)
const caseIn = (answer: Json, returnId: string): Json | undefined => (answer.cases as Json[]).find((entry) => entry.id === returnId)
const rowIn = (answer: Json, returnId: string, lineId: string): Json | undefined => (caseIn(answer, returnId)?.rows as Json[] | undefined)?.find((row) => row.id === lineId)

beforeAll(async () => {
  h = await startHarness('portal_returns_grid')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedCapa({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  grid = await seedReturnsGrid({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  const world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-comment', 'partner-upload'])
  await partnerPerson(people.quality, P1, ['customer-quality'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer', 'partner-upload'])
  for (const name of Object.keys(people) as (keyof typeof people)[]) browsers[name] = await signedIn(people[name])
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, grains, "requireMfa") VALUES ($1, $2, 'returns-desk-s4', 'Returns desk (test)', $3, $4, false)`, [newId(), T, ['home.view', ...OFFICE], ['price']])
  await addUser(h, tenant, { email: 'rita.returns.s4@example.com', role: 'returns-desk-s4' })
  office = new Browser(h.app)
  const signed = await office.signIn(NS, 'rita.returns.s4@example.com', 'quiet-harbour-lantern-58')
  expect(signed.status, JSON.stringify(signed.body)).toBe(200)
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the customer’s returns grid (s4 N28-N30)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('brand B sees nothing of brand A: grid rows, removed rows, amounts and their history, photos, pictures — an id of A is 404 like an unknown one', async () => {
    // The owner of the cases reads them: one row per line, the free rows in its words with their wish.
    const own = await readGrid(browsers.buyer, 'tab=ALL&removed=1')
    expect(caseIn(own, grid.freeReturnId)).toMatchObject({ type: 'RETURN', number: expect.stringMatching(/^#\d+$/), yourRef: 'SEED-GRID-1', status: 'REQUESTED' })
    expect(rowIn(own, grid.freeReturnId, grid.freeLineIds.repair)).toMatchObject({ kind: 'FREE', item: { order: null, style: null }, wish: { code: 'REPAIR' } })
    expect(rowIn(own, grid.freeReturnId, grid.freeLineIds.noticeOnly)).toMatchObject({ kind: 'FREE', wish: { code: 'NOTICE_ONLY' } })
    // The office's series never reaches the portal.
    expect(JSON.stringify(own)).not.toMatch(/SEED-RMA-\d/)

    // Another brand: none of P1's cases, rows or amounts, removed ones included.
    const other = await readGrid(browsers.other, 'tab=ALL&removed=1')
    const text = JSON.stringify(other)
    for (const id of [grid.freeReturnId, grid.soldReturnId, grid.soldLineId, grid.freeLineIds.repair, grid.freeLineIds.noticeOnly, ...Object.values(grid.proposalIds)]) expect(text).not.toContain(id)
    expect(text).not.toContain('SEED-GRID-1')

    // An id of P1's is as unknown as a made-up one: the same 404 and the same words.
    const theirs = await browsers.other.get(`/portal/returns/${grid.freeReturnId}/lines/${grid.freeLineIds.repair}/amounts`)
    const unknown = await browsers.other.get(`/portal/returns/${newId()}/lines/${newId()}/amounts`)
    expect(theirs.status).toBe(404)
    expect(unknown.status).toBe(404)
    expect(theirs.body.error.message).toBe(unknown.body.error.message)
    // A row of another return of the owner's: not found either (the row of THIS return only).
    expect((await browsers.buyer.get(`/portal/returns/${grid.soldReturnId}/lines/${grid.freeLineIds.repair}/amounts`)).status).toBe(404)

    // The pictures: P1's ids asked by another brand are simply absent (no error, nothing that says they exist).
    const pictures = await written(browsers.other, 'POST', '/portal/returns/pictures', { returnIds: [grid.freeReturnId, grid.soldReturnId] })
    expect(pictures).toMatchObject({ photos: [], products: [] })
  })

  it('brand B writes nothing on A: rows, amount, accept, photo order → 404, nothing written, no audit', async () => {
    const proposals = () => count(`SELECT count(*)::int AS n FROM "ReturnPriceProposal" WHERE "tenantId" = $1`, [T])
    const audits = () => count(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND ("recordId" = ANY($2::uuid[]))`, [T, [grid.freeReturnId, grid.freeLineIds.repair, grid.freeLineIds.noticeOnly]])
    const lineVersion = () => admin<{ version: number; removedAt: Date | null }>(`SELECT version, "removedAt" FROM "ReturnLine" WHERE id = $1`, [grid.freeLineIds.noticeOnly])
    const before = { proposals: await proposals(), audits: await audits(), line: await lineVersion() }
    const base = `/portal/returns/${grid.freeReturnId}/lines/${grid.freeLineIds.repair}`
    const attempts: [string, 'POST' | 'PUT', string, unknown][] = [
      ['amount', 'PUT', `${base}/amount`, { amount: 1_000 }],
      ['accept', 'POST', `${base}/amount/accept`, { factoryAmount: 4_000 }],
      ['take back', 'POST', `${base}/amount/take-back`, { reason: 'Changed our mind' }],
      ['take out a row', 'POST', `/portal/returns/${grid.freeReturnId}/lines/${grid.freeLineIds.noticeOnly}/take-out`, { version: 1, reason: 'Not ours' }],
      ['photo order', 'PUT', `/portal/returns/${grid.freeReturnId}/photos/order`, { lineId: grid.freeLineIds.repair, ids: [newId()] }],
    ]
    for (const [what, method, url, body] of attempts) {
      const answer = await send(browsers.other, method, url, body)
      expect(answer.status, `${what}: ${JSON.stringify(answer.body)}`).toBe(404)
    }
    expect(await proposals()).toBe(before.proposals)
    expect(await audits()).toBe(before.audits)
    expect(await lineVersion()).toEqual(before.line)
  })

  it('without the price grain: no money field, no NOT_EQUAL count, amounts history 403, an amount write 403', async () => {
    const read = await readGrid(browsers.quality)
    expect(read.seesPrices).toBe(false)
    expect(read).not.toHaveProperty('notEqualCount')
    const sold = caseIn(read, grid.soldReturnId)!
    expect(sold).toBeDefined()
    expect(sold).not.toHaveProperty('sums')
    for (const row of sold.rows as Json[]) expect(row).not.toHaveProperty('money')
    expect(JSON.stringify(read)).not.toMatch(/"(brandAmount|factoryAmount|agreedAmount|lineValue|amountDiff)"/)
    expect(readableText(read)).not.toContain('24000')
    // The row says why its amount is not open to this person, in words, without a figure.
    expect(rowIn(read, grid.soldReturnId, grid.soldLineId)?.may.amount).toMatchObject({ allowed: false, held: { en: 'Shown to people who see prices.' } })

    expect((await browsers.quality.get('/portal/returns/grid?tab=NOT_EQUAL')).status).toBe(403)
    expect((await browsers.quality.get(`/portal/returns/${grid.soldReturnId}/lines/${grid.soldLineId}/amounts`)).status).toBe(403)
    const before = await count(`SELECT count(*)::int AS n FROM "ReturnPriceProposal" WHERE "tenantId" = $1`, [T])
    expect((await send(browsers.quality, 'PUT', `/portal/returns/${grid.soldReturnId}/lines/${grid.soldLineId}/amount`, { amount: 1_000 })).status).toBe(403)
    expect(await count(`SELECT count(*)::int AS n FROM "ReturnPriceProposal" WHERE "tenantId" = $1`, [T])).toBe(before)

    // The price holder reads the same row with its money.
    const priced = await readGrid(browsers.buyer)
    expect(priced.seesPrices).toBe(true)
    expect(rowIn(priced, grid.soldReturnId, grid.soldLineId)?.money).toMatchObject({ brandAmount: 24_000, currency: grid.soldCurrency })
  })

  it('a credit note that is out says the sum for its row, to who sees prices; a draft says nothing yet', async () => {
    const cellOf = async (browser: Browser) => rowIn(await readGrid(browser), grid.soldReturnId, grid.soldLineId)!
    expect((await cellOf(browsers.buyer)).money).toMatchObject({ factoryAmount: null })
    expect(((await cellOf(browsers.buyer)).money as Json).credited ?? null).toBeNull()
    // A made-up credit note of the row, copied from the invoice it was sold with (test data past the guards).
    const [note, line, other, otherLine] = [newId(), newId(), newId(), newId()]
    const copy = async (table: string, from: string, changes: Json) =>
      admin(`INSERT INTO "${table}" SELECT (jsonb_populate_record(NULL::"${table}", to_jsonb(t) || $2::jsonb)).* FROM "${table}" t WHERE t.id = $1`, [from, JSON.stringify(changes)])
    const [sold] = await admin<{ line: string; invoice: string }>(`SELECT i.id AS line, i."invoiceId" AS invoice FROM "ReturnLine" r JOIN "InvoiceLine" i ON i.id = r."invoiceLineId" WHERE r.id = $1`, [grid.soldLineId])
    await admin('SET session_replication_role = replica')
    try {
      await copy('Invoice', sold!.invoice, { id: note, docType: 'TD04', status: 'DRAFT', number: null })
      await copy('InvoiceLine', sold!.line, { id: line, invoiceId: note, returnLineId: grid.soldLineId, netAmount: 18_000 })
      expect(((await cellOf(browsers.buyer)).money as Json).credited ?? null).toBeNull()
      await admin(`UPDATE "Invoice" SET status = 'ISSUED', number = 'FT-MADE-UP-7' WHERE id = $1`, [note])
      expect((await cellOf(browsers.buyer)).money).toMatchObject({ factoryAmount: null, credited: 18_000, creditNote: 'FT-MADE-UP-7' })
      // A second note of the same row: both sums, both numbers.
      await copy('Invoice', note, { id: other, number: 'FT-MADE-UP-8' })
      await copy('InvoiceLine', line, { id: otherLine, invoiceId: other, netAmount: 1_000 })
      expect((await cellOf(browsers.buyer)).money).toMatchObject({ credited: 19_000, creditNote: 'FT-MADE-UP-7, FT-MADE-UP-8' })
      const blind = await browsers.quality.get('/portal/returns/grid')
      expect(readableText(blind.body)).not.toMatch(/credited|FT-MADE-UP|18000|19000/)
      expect(readableText(await readGrid(browsers.other))).not.toMatch(/FT-MADE-UP|18000|19000/)
    } finally {
      await admin('DELETE FROM "InvoiceLine" WHERE id = ANY($1::uuid[])', [[line, otherLine]])
      await admin('DELETE FROM "Invoice" WHERE id = ANY($1::uuid[])', [[note, other]])
      await admin('SET session_replication_role = DEFAULT')
    }
  })

  it('Equal / ≠ / Agreed / — on read; Take the factory amount → Agreed; a new factory amount reopens it; take back; above the value warns, never refuses', async () => {
    const soldRow = `/portal/returns/${grid.soldReturnId}/lines/${grid.soldLineId}`
    const officeRow = `/sales/returns/${grid.soldReturnId}/lines/${grid.soldLineId}`
    const cellOf = async () => rowIn(await readGrid(browsers.buyer), grid.soldReturnId, grid.soldLineId)!.money as Json
    // The seed: the free row 10 is Agreed (P1 took the factory's 40.00), row 20 and the sold line hold one side or none: —.
    const start = await readGrid(browsers.buyer)
    expect(rowIn(start, grid.freeReturnId, grid.freeLineIds.repair)!.money).toMatchObject({ amountMatch: 'AGREED', agreedAmount: 4_000, currency: grid.freeCurrency })
    expect(rowIn(start, grid.freeReturnId, grid.freeLineIds.noticeOnly)!.money).toMatchObject({ amountMatch: 'NONE', brandAmount: null, factoryAmount: null })
    expect(await cellOf()).toMatchObject({ amountMatch: 'NONE', brandAmount: 24_000, factoryAmount: null })

    // The factory gives the same amount: Equal.
    await written(office, 'PUT', `${officeRow}/amount`, { amount: 24_000, note: 'Seed: the invoice price.' })
    expect(await cellOf()).toMatchObject({ amountMatch: 'EQUAL', agreedAmount: 24_000, amountDiff: 0 })
    // Another amount: Not equal, the difference factory − brand; the tab and its count (the price grain).
    await written(office, 'PUT', `${officeRow}/amount`, { amount: 20_000, note: 'Seed: a worn garment.' })
    expect(await cellOf()).toMatchObject({ amountMatch: 'NOT_EQUAL', amountDiff: -4_000, agreedAmount: null })
    const differ = await readGrid(browsers.buyer, 'tab=NOT_EQUAL')
    expect(differ.notEqualCount).toBeGreaterThanOrEqual(1)
    expect((differ.cases as Json[]).map((entry) => entry.id)).toContain(grid.soldReturnId)
    // The next step says nothing of the amounts (review #14): the same as before the amounts differed.
    expect(caseIn(differ, grid.soldReturnId)!.next).toEqual(caseIn(start, grid.soldReturnId)!.next)

    // "Take the factory amount" as read: Agreed. As read only: another figure is stale (409), nothing written.
    expect((await send(browsers.buyer, 'POST', `${soldRow}/amount/accept`, { factoryAmount: 19_000 })).status).toBe(409)
    const took = await written(browsers.buyer, 'POST', `${soldRow}/amount/accept`, { factoryAmount: 20_000 })
    expect(took).toMatchObject({ lineId: grid.soldLineId, changed: true, money: { amountMatch: 'AGREED', agreedAmount: 20_000 } })

    // The customer takes it back: no amount of theirs on the row until they give one; the history keeps it, in their words.
    const back = await written(browsers.buyer, 'POST', `${soldRow}/amount/take-back`, { reason: 'We spoke to our client first.' })
    expect(back.money).toMatchObject({ amountMatch: 'NONE', brandAmount: null, factoryAmount: 20_000 })
    const history = await ok(browsers.buyer, `${soldRow}/amounts`)
    expect((history.amounts as Json[]).filter((row) => row.by === 'YOU' && !row.inForce).length).toBeGreaterThanOrEqual(2)
    for (const row of (history.amounts as Json[]).filter((entry) => entry.by === 'THE_FACTORY')) {
      // Review #7: of the factory's rows only that it gave an amount and when; never its words.
      expect(row.note).toBeNull()
      expect(row.withdrawnWords).toBeNull()
    }
    expect(JSON.stringify(history)).not.toContain('a worn garment')

    // Agreed again, then a new factory amount reopens the row: a warning, never a refusal.
    await written(browsers.buyer, 'POST', `${soldRow}/amount/accept`, { factoryAmount: 20_000 })
    const reopened = await written(office, 'PUT', `${officeRow}/amount`, { amount: 21_000 })
    expect((reopened.warnings as Json[]).map((warning) => warning.code)).toContain('REOPENED')
    expect(await cellOf()).toMatchObject({ amountMatch: 'NOT_EQUAL', factoryAmount: 21_000 })

    // Above what the row is worth: warned, kept.
    const value = (await cellOf()).lineValue as number
    expect(value).toBeGreaterThan(0)
    const above = await written(browsers.buyer, 'PUT', `${soldRow}/amount`, { amount: value + 100, note: 'Seed: with the shipping.' })
    expect((above.warnings as Json[]).map((warning) => warning.code)).toContain('ABOVE_VALUE')
    await written(office, 'PUT', `${officeRow}/amount`, { amount: value + 100 })
    expect(await cellOf()).toMatchObject({ amountMatch: 'EQUAL', agreedAmount: value + 100, aboveValue: true })

    // Every act is one audit row under the price-held record, and one event with ids only.
    expect(await count(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'ReturnPriceProposal' AND "recordId" = $2`, [T, grid.soldLineId])).toBeGreaterThanOrEqual(7)
    const changes = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'return.amounts_changed' AND subject = $2`, [T, grid.soldReturnId])
    expect(changes.length).toBeGreaterThanOrEqual(7)
    for (const change of changes) expect(Object.keys(change.payload).sort()).toEqual(['partyId', 'returnId'])
  })

  it('photo order: first = main; only photos the customer sees; office-only ones keep their place after; a photo’s place (seq) in no answer; one audit row per act, unchanged when nothing moved; StoredFile update as the person passes RLS', async () => {
    const returnId = grid.freeReturnId
    const lineId = grid.freeLineIds.repair
    const p1 = await sendPhoto(browsers.buyer, `/portal/returns/${returnId}/photos`, 'zip-front', { lineId })
    const p2 = await sendPhoto(browsers.buyer, `/portal/returns/${returnId}/photos`, 'zip-side', { lineId })
    const p3 = await sendPhoto(browsers.buyer, `/portal/returns/${returnId}/photos`, 'zip-close', { lineId })
    // The office's own photo of the row: the customer never sees it, and cannot name it.
    const mine = await sendPhoto(office, `/sales/returns/${returnId}/lines/${lineId}/photos`, 'office-bench')
    const url = `/portal/returns/${returnId}/photos/order`
    expect((await send(browsers.buyer, 'PUT', url, { lineId, ids: [mine, p1] })).status).toBe(404)

    const ordered = await written(browsers.buyer, 'PUT', url, { lineId, ids: [p3, p1, p2] })
    expect(ordered).toEqual({ photos: [{ id: p3 }, { id: p1 }, { id: p2 }], unchanged: false })
    expect(JSON.stringify(ordered)).not.toContain('"seq"')
    // The grid: the first is the main one; the office's photo keeps its place after the customer's.
    const read = await readGrid(browsers.buyer)
    expect(rowIn(read, returnId, lineId)!.photos).toEqual([{ id: p3 }, { id: p1 }, { id: p2 }])
    expect(JSON.stringify(read)).not.toContain(mine)
    // A photo is its id only, everywhere in the read: its place (StoredFile.seq) never leaves. (A row's `seq` is its line
    // number, and `yourNumber.seq` the customer's own order number: both are the customer's to read.)
    const photos = photosIn(read)
    expect(photos.length).toBeGreaterThanOrEqual(3)
    for (const photo of photos) expect(Object.keys(photo)).toEqual(['id'])
    const places = await admin<{ id: string; seq: number | null }>(`SELECT id, seq FROM "StoredFile" WHERE id = ANY($1::uuid[])`, [[p1, p2, p3, mine]])
    const seqOf = new Map(places.map((row) => [row.id, row.seq]))
    // Written as the person (row-level security let the update through): the new places are stored.
    expect(seqOf.get(p3)).toBe(0)
    expect(seqOf.get(p3)! < seqOf.get(p1)! && seqOf.get(p1)! < seqOf.get(p2)!).toBe(true)
    expect(seqOf.get(mine) ?? Number.MAX_SAFE_INTEGER).toBeGreaterThan(seqOf.get(p2)!)
    const officeGrid = await ok(office, `/sales/returns/grid?tab=ALL`)
    const officeRow = ((officeGrid.cases as Json[]).find((entry) => entry.id === returnId)!.rows as Json[]).find((row) => row.id === lineId)!
    expect(officeRow.photos).toEqual([{ id: p3, shared: true }, { id: p1, shared: true }, { id: p2, shared: true }, { id: mine, shared: false }])

    // The same order again: answered unchanged; one audit row per act.
    expect(await written(browsers.buyer, 'PUT', url, { lineId, ids: [p3, p1, p2] })).toMatchObject({ unchanged: true })
    const acts = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'files.order' AND "recordId" = $2 ORDER BY at, id`, [T, lineId])
    expect(acts).toHaveLength(2)
    expect(acts[0]!.after).toMatchObject({ byPartner: true })
    expect(acts[1]!.after).toMatchObject({ unchanged: true })
    // No event for an order (review #25).
    expect(await count(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'file.reordered'`, [T])).toBe(0)
  })

  it('photos taken out and put back: gone from the cell, the pictures and the count; the customer changes only its own; what the factory took out, the factory puts back', async () => {
    const returnId = grid.freeReturnId
    const lineId = grid.freeLineIds.repair
    const mine = await sendPhoto(browsers.buyer, `/portal/returns/${returnId}/photos`, 'zip-again', { lineId })
    const bench = await sendPhoto(office, `/sales/returns/${returnId}/lines/${lineId}/photos`, 'office-bench-2')
    const listUrl = `/portal/returns/${returnId}/photos?lineId=${lineId}`
    const cellIds = async () => (rowIn(await readGrid(browsers.buyer), returnId, lineId)!.photos as Json[]).map((photo) => photo.id as string)
    const listed = async (browser: Browser, url: string, id: string) => ((await ok(browser, url)).photos as Json[]).find((photo) => photo.id === id)

    // Listed with its name; the customer may take it out; the office's own photo is not there at all.
    expect(await listed(browsers.buyer, listUrl, mine)).toMatchObject({ name: 'zip-again.jpg', removed: null, held: null })
    expect(await listed(browsers.buyer, listUrl, bench)).toBeUndefined()

    await written(browsers.buyer, 'POST', `/portal/files/${mine}/remove`, {})
    expect(await cellIds()).not.toContain(mine)
    expect(JSON.stringify(await written(browsers.buyer, 'POST', '/portal/returns/pictures', { returnIds: [returnId] }))).not.toContain(mine)
    const gone = await listed(browsers.buyer, listUrl, mine)
    expect(gone).toMatchObject({ held: null, removed: { by: { side: 'CUSTOMER' } } })
    expect((await send(browsers.buyer, 'PUT', `/portal/returns/${returnId}/photos/order`, { lineId, ids: [mine] })).status).toBe(404)
    // The bytes stay: the row of the file is REMOVED, never DELETED.
    expect((await admin<{ status: string }>(`SELECT status FROM "StoredFile" WHERE id = $1`, [mine]))[0]!.status).toBe('REMOVED')
    await written(browsers.buyer, 'POST', `/portal/files/${mine}/put-back`, {})
    expect(await cellIds()).toContain(mine)

    // The office takes it out: the customer reads "the factory", and does not put it back; the office does.
    // One clock, as in the app: the customer's rows above are dated by the harness clock (ahead of the system's: every sign-in
    // moves it), so the office writes on it too, a second later; on the system clock its remove would read as the older one.
    useServerClock(h.clock)
    try {
      h.clock.advance(1_000)
      await written(office, 'POST', `/files/${mine}/remove`, {})
      expect(await listed(browsers.buyer, listUrl, mine)).toMatchObject({ removed: { by: { side: 'FACTORY', name: 'The factory' } }, held: { en: 'The factory removed this file: ask the factory.' } })
      expect((await send(browsers.buyer, 'POST', `/portal/files/${mine}/put-back`)).status).toBe(409)
      expect(await listed(office, `/sales/returns/${returnId}/photos?lineId=${lineId}`, mine)).toMatchObject({ removed: { by: { side: 'FACTORY' } }, held: null })
      h.clock.advance(1_000)
      await written(office, 'POST', `/files/${mine}/put-back`, {})
    } finally {
      useServerClock(undefined)
    }
    expect(await cellIds()).toContain(mine)

    // Whose photo it is, for the office (who pays hangs on it): the customer's person by name, ours, each with its moment; the portal says none.
    const whose = async (id: string) => (await listed(office, `/sales/returns/${returnId}/photos?lineId=${lineId}`, id))!.from
    expect(await whose(mine)).toMatchObject({ side: 'CUSTOMER', name: expect.stringMatching(/\S/), at: expect.stringMatching(/^20\d\d-/) })
    // Ours from before the goods came is no word of our dock (Sales adds what a customer mailed); one from after the receipt is.
    expect(await whose(bench)).toMatchObject({ side: 'FACTORY', at: expect.stringMatching(/^20\d\d-/), beforeGoods: true })
    const docked = await sendPhoto(office, `/sales/returns/${returnId}/lines/${lineId}/photos`, 'office-dock')
    const goodsCame = (at: string | null) => h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET "createdAt" = now() + interval '2 hours' WHERE id = '${docked}'; UPDATE "ReturnAuthorisation" SET "receivedAt" = ${at ?? 'NULL'} WHERE id = '${returnId}'; COMMIT;`)
    await goodsCame(`now() + interval '1 hour'`)
    expect([await whose(mine), await whose(bench), await whose(docked)]).toMatchObject([{ side: 'CUSTOMER', beforeGoods: false }, { side: 'FACTORY', beforeGoods: true }, { side: 'FACTORY', beforeGoods: false }])
    await goodsCame(null)
    expect(JSON.stringify(await ok(browsers.buyer, listUrl))).not.toContain('"from"')

    // The brand wall: another customer reads, takes out and puts back nothing; the office's own photo is unknown to the customer.
    expect((await browsers.other.get(listUrl)).status).toBe(404)
    for (const act of ['remove', 'put-back']) expect((await send(browsers.other, 'POST', `/portal/files/${mine}/${act}`)).status).toBe(404)
    expect((await send(browsers.buyer, 'POST', `/portal/files/${bench}/remove`)).status).toBe(404)
    expect(await cellIds()).toContain(mine)
  })

  it('one Send, two sign-ins: the same key and body after a new sign-in answer the first case; another body with that key is refused, and no second case is made', async () => {
    const offer = await ok(browsers.buyer, '/portal/returns/returnable')
    const reason = (offer.reasons as Json[]).find((entry) => !entry.needsNote) ?? offer.reasons[0]
    const body = { lines: [{ kind: 'FREE', description: 'A made-up glove with a loose thumb', quantity: 1, reasonCode: reason.code, reasonNote: 'Made up.', wish: 'REPAIR' }], customerRef: 'S4-TWICE', note: null }
    const once = { headers: { 'idempotency-key': key() } }
    const first = await browsers.buyer.post('/portal/returns', body, once)
    expect(first.status, JSON.stringify(first.body)).toBe(201)
    const later = await codeIn(people.buyer)
    const again = await later.post('/portal/returns', body, once)
    expect(again.status, JSON.stringify(again.body)).toBe(201)
    expect(again.body.return.id).toBe(first.body.return.id)
    expect(again.body.lineIds).toEqual(first.body.lineIds)
    expect((await later.post('/portal/returns', { ...body, note: 'Another one' }, once)).status).toBe(409)
    expect(await count(`SELECT count(*)::int AS n FROM "ReturnAuthorisation" WHERE "tenantId" = $1 AND "customerRef" = 'S4-TWICE'`, [T])).toBe(1)
  })
})
