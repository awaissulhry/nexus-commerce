import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { cancelOrder } from '../orders/moves'
import { confirmAsks, officeAsks, refuseAsk } from './office'

/**
 * s2-lines-tabs (owner round 2026-12-17, session 2 PR 3, part A) — the new lines a customer asks for after Confirm (OrderLineAsk), on the
 * local stack through the real app and the real portal sign-in: the factory-db seeds up to shipping and the reasons (P1 = SEED-C1 with
 * SEED-SO-0001), P1's buyer and Designer, another customer's buyer (customer B), the office through the module's functions. Every name,
 * number and price is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs sales/line-asks`.
 *
 *   - ONE BATCH, A VERDICT PER ROW; the same row key changes its ask, never a second one
 *   - BRAND WALL: customer B gets plain "not found" for A's asks, their files and their withdrawal; A's address in B's own ask is "not found"
 *   - D9: a Designer reads the asks (no price in the answer) and may not ask, withdraw or add a file (403)
 *   - AN END STATE NEVER CHANGES: a refused or withdrawn ask stays with its words; it is asked again as a NEW ask
 *   - CONFIRM: exactly one order line, the customer's note and address on it, its files MOVED with their category, the history written;
 *     a second confirm (the same key, or another at once) makes no second line
 *   - the database: an ask is never deleted, its files go to no other customer's record
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 's2-line-asks'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!

const people = { buyer: 'bea.buyer@line-asks.example.com', designer: 'dora.designer@line-asks.example.com', other: 'oskar.buyer@line-asks-two.example.com' }
type Who = keyof typeof people
const browsers = {} as Record<Who, Browser>
const officeId = newId()
const office = (permissions: Permission[] = ['orders.view', 'orders.manage', 'sales.measurements.view'], parties: 'all' | string[] = 'all') =>
  callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions, companies: 'all', sites: 'all', parties }] }) as never

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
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

const call = (who: Who, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => browsers[who].send(method, url, method === 'GET' ? undefined : (body ?? {}))
async function ok(who: Who, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(who, method, url, body)
  expect(answer.status, `${who} ${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
async function thrown(work: Promise<unknown>): Promise<Json> {
  try {
    await work
  } catch (error) {
    return error as Json
  }
  throw new Error('expected a refusal')
}

let orderId: string, style: string, colour: string, address: string
const asksUrl = () => `/portal/sales-orders/${orderId}/line-asks`
const rowOf = (key: string, over: Json = {}) => ({ key, kind: 'CATALOGUE', styleId: style, colourwayId: colour, size: '52', quantity: 2, ...over })
const ask = async (key: string, over: Json = {}): Promise<Json> => {
  const answer = await ok('buyer', 'PUT', `${asksUrl()}/rows`, { rows: [rowOf(key, over)] })
  expect(answer.rows, JSON.stringify(answer.rows)).toMatchObject([{ key, ok: true }])
  return answer.asks.find((entry: Json) => entry.id === answer.rows[0].askId) as Json
}
const pdf = (text: string): Buffer => Buffer.from(`%PDF-1.4\n% made-up file: ${text}\n%%EOF\n`)
async function upload(askId: string, part: string, name: string): Promise<string> {
  const bytes = pdf(name)
  const announced = await ok('buyer', 'POST', `${asksUrl()}/${askId}/files`, { part, originalName: name, contentType: 'application/pdf', sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }, 201)
  const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  await ok('buyer', 'POST', `${asksUrl()}/${askId}/files/${announced.file.id}/complete`)
  return announced.file.id as string
}
const fileRow = (id: string) => one(`SELECT "recordType" AS type, "recordId" AS record, category::text AS category, "partyId" AS party, visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1`, [id])
const lineCount = async () => Number((await one<{ n: string }>(`SELECT count(*) AS n FROM "SalesOrderLine" WHERE "orderId" = $1`, [orderId])).n)

beforeAll(async () => {
  h = await startHarness('s2_line_asks')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    await client.user.create({ data: { id: officeId, email: 'otto.office@line-asks.example.com', displayName: 'Made-up Otto', locale: 'en', status: 'ACTIVE' }, select: { id: true } })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.portalSettings.upsert({ where: { id: P1 }, create: { id: P1, partyId: P1, portalOn: true }, update: { portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-comment', 'partner-upload'])
  await partnerPerson(people.designer, P1, ['customer-designer', 'partner-comment', 'partner-upload'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer', 'partner-comment', 'partner-upload'])
  for (const who of Object.keys(people) as Who[]) browsers[who] = await signedIn(people[who])
  orderId = (await one<{ id: string }>('SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2', [T, 'SEED-SO-0001'])).id
  style = (await one<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [T])).id
  colour = (await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [T, style])).id
  address = (await one<{ id: string }>(`SELECT id FROM "PartyAddress" WHERE "tenantId" = $1 AND "partyId" = $2 ORDER BY "createdAt" LIMIT 1`, [T, P1])).id
}, 240_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the customer asks (O1, N10)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('one batch, a verdict per row; the same key changes its ask; the order itself does not change', async () => {
    const before = await lineCount()
    const answer = await ok('buyer', 'PUT', `${asksUrl()}/rows`, { rows: [rowOf('r1', { note: 'The logo on the hump' }), { key: 'r2', kind: 'DESCRIBED', description: 'A made-up bag' }, { key: 'r3', kind: 'CATALOGUE' }] })
    expect(answer.rows.map((row: Json) => [row.key, row.ok])).toEqual([['r1', true], ['r2', true], ['r3', false]])
    expect(JSON.stringify(answer)).not.toMatch(/price/i)
    const again = await ok('buyer', 'PUT', `${asksUrl()}/rows`, { rows: [rowOf('r1', { quantity: 5, note: 'The logo on the hump' })] })
    expect(again.rows[0].askId).toBe(answer.rows[0].askId)
    expect(again.asks.filter((entry: Json) => entry.clientKey === 'r1')).toMatchObject([{ pieces: 5, version: 2, status: 'ASKED' }])
    expect(await lineCount()).toBe(before)
  })

  it('BRAND WALL: customer B finds nothing of A, and A\'s address is not found in B\'s own ask', async () => {
    const mine = await ask('wall')
    const file = await upload(mine.id, 'LOGO', 'logo.pdf')
    for (const [method, url, body] of [
      ['GET', asksUrl(), undefined],
      ['PUT', `${asksUrl()}/rows`, { rows: [rowOf('x')] }],
      ['POST', `${asksUrl()}/${mine.id}/withdraw`, { version: mine.version }],
      ['POST', `${asksUrl()}/${mine.id}/files/${file}/complete`, {}],
    ] as const) {
      const answer = await call('other', method, url, body)
      expect(answer.status, `${method} ${url}`).toBe(404)
      expect(JSON.stringify(answer.body)).not.toContain('SEED')
    }
    expect((await admin('SELECT id FROM "OrderLineAsk" WHERE "partyId" <> $1', [P1]))).toEqual([])
  })

  it('D9: a Designer reads the asks and may not ask, withdraw or add a file', async () => {
    const mine = await ask('designer')
    const read = await ok('designer', 'GET', asksUrl())
    expect(read.asks.map((entry: Json) => entry.id)).toContain(mine.id)
    expect(JSON.stringify(read)).not.toMatch(/price/i)
    expect((await call('designer', 'PUT', `${asksUrl()}/rows`, { rows: [rowOf('d1')] })).status).toBe(403)
    expect((await call('designer', 'POST', `${asksUrl()}/${mine.id}/withdraw`, { version: mine.version })).status).toBe(403)
    expect((await call('designer', 'POST', `${asksUrl()}/${mine.id}/files`, { part: 'LOGO', originalName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) })).status).toBe(403)
  })

  it('a withdrawn and a refused ask stay as they are; asking again makes a new one, once', async () => {
    const mine = await ask('withdrawn')
    const after = await ok('buyer', 'POST', `${asksUrl()}/${mine.id}/withdraw`, { version: mine.version })
    expect(after.asks.find((entry: Json) => entry.id === mine.id)).toMatchObject({ status: 'WITHDRAWN', canAskAgain: true })
    expect((await call('buyer', 'POST', `${asksUrl()}/${mine.id}/withdraw`, { version: mine.version + 1 })).status).toBe(409)
    const refused = await ask('refused')
    expect((await thrown(refuseAsk(office(), orderId, refused.id, { version: refused.version, reason: '  ' }, undefined, h.clock))).code).toBe('validation_failed')
    await refuseAsk(office(), orderId, refused.id, { version: refused.version, reason: 'Not this season' }, undefined, h.clock)
    const read = await ok('buyer', 'GET', asksUrl())
    expect(read.asks.find((entry: Json) => entry.id === refused.id)).toMatchObject({ status: 'REFUSED', refuseReason: 'Not this season', canAskAgain: true })
    const again = await ok('buyer', 'POST', `${asksUrl()}/${refused.id}/again`, {}, 201)
    expect(again.asks.find((entry: Json) => entry.id === again.askId)).toMatchObject({ status: 'ASKED', againOfId: refused.id, size: '52', pieces: 2 })
    expect((await call('buyer', 'POST', `${asksUrl()}/${refused.id}/again`)).status).toBe(409)
    await expect(admin(`UPDATE "OrderLineAsk" SET note = 'changed', version = version + 1 WHERE id = $1`, [refused.id])).rejects.toThrow(/never changes again/)
    await expect(admin('DELETE FROM "OrderLineAsk" WHERE id = $1', [mine.id])).rejects.toThrow(/never deleted/)
  })
})

describe('the factory answers', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('confirm makes exactly one line with the customer\'s note and address, moves its files with their category and writes the history', async () => {
    const mine = await ask('confirm', { note: 'Name on the collar', shipToAddressId: address })
    const sheet = await upload(mine.id, 'SHEET', 'measures.pdf')
    const logo = await upload(mine.id, 'LOGO', 'logo.pdf')
    const before = await lineCount()
    const key = newId()
    const body = { askCustomer: false, asks: [{ askId: mine.id, version: mine.version }] }
    const done = await confirmAsks(office(), orderId, body, key, h.clock)
    expect(done.confirmed.lines).toMatchObject([{ askId: mine.id }])
    const lineId = done.confirmed.lines[0]!.lineId
    expect(await lineCount()).toBe(before + 1)
    expect(await one(`SELECT "customerNote" AS note, "shipToAddressId" AS address, note AS floor FROM "SalesOrderLine" WHERE id = $1`, [lineId])).toMatchObject({ note: 'Name on the collar', address, floor: expect.not.stringContaining('Name on the collar') })
    expect(await admin(`SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [lineId])).toEqual([{ size: '52', quantity: 2 }])
    expect(await fileRow(sheet)).toMatchObject({ type: 'SalesOrderLine', record: lineId, category: 'MEASUREMENTS', party: P1 })
    expect((await fileRow(sheet)).visibility).not.toContain('FLOOR')
    expect(await fileRow(logo)).toMatchObject({ type: 'SalesOrderLine', record: lineId, category: 'ARTWORK', party: P1 })
    expect(await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1 AND action = 'orders.lineAskConfirmed' AND after->>'askId' = $2`, [orderId, mine.id])).toHaveLength(1)
    expect(await one(`SELECT status::text AS status, "salesOrderLineId" AS line FROM "OrderLineAsk" WHERE id = $1`, [mine.id])).toEqual({ status: 'CONFIRMED', line: lineId })
    // The same request again answers the same; another one finds the ask answered.
    expect((await confirmAsks(office(), orderId, body, key, h.clock)).confirmed.lines).toEqual(done.confirmed.lines)
    expect((await thrown(confirmAsks(office(), orderId, body, newId(), h.clock))).code).toBe('invalid_state')
    expect(await lineCount()).toBe(before + 1)
  })

  it('two confirms at once make one line', async () => {
    const mine = await ask('race')
    const before = await lineCount()
    const answers = await Promise.allSettled([1, 2].map(() => confirmAsks(office(), orderId, { askCustomer: false, asks: [{ askId: mine.id, version: mine.version }] }, newId(), h.clock)))
    expect(answers.map((answer) => answer.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await lineCount()).toBe(before + 1)
  })

  it('names every gap of a row in words, and takes what the office picks; a size in words is one size, the words kept and said', async () => {
    const answer = await ok('buyer', 'PUT', `${asksUrl()}/rows`, { rows: [{ key: 'other', kind: 'DESCRIBED', description: 'A made-up jacket for the kart team', size: 'between M and L', quantity: 1 }] })
    const mine = answer.asks.find((entry: Json) => entry.id === answer.rows[0].askId) as Json
    expect(mine.missing.map((gap: Json) => gap.code)).toEqual(['PRODUCT', 'COLOUR'])
    const gaps = await thrown(confirmAsks(office(), orderId, { askCustomer: false, asks: [{ askId: mine.id, version: mine.version }] }, undefined, h.clock))
    expect(gaps.code).toBe('validation_failed')
    expect(gaps.issues.map((issue: Json) => issue.path)).toEqual(['body/asks/0/styleId', 'body/asks/0/colourwayId'])
    const done = await confirmAsks(office(), orderId, { askCustomer: false, asks: [{ askId: mine.id, version: mine.version, styleId: style, colourwayId: colour }] }, undefined, h.clock)
    expect(done.confirmed.warnings).toHaveLength(1)
    expect(await one(`SELECT "sizeText" AS words FROM "SalesOrderLine" WHERE id = $1`, [done.confirmed.lines[0]!.lineId])).toEqual({ words: 'between M and L' })
  })

  it('needs orders.manage over the customer; an office person of another customer finds no order', async () => {
    const mine = await ask('rights')
    const body = { askCustomer: false, asks: [{ askId: mine.id, version: mine.version }] }
    expect((await thrown(confirmAsks(office(['orders.view']), orderId, body, undefined, h.clock))).code).toBe('forbidden')
    expect((await thrown(confirmAsks(office(undefined, [world.partyId]), orderId, body, undefined, h.clock))).code).toBe('not_found')
    expect((await thrown(officeAsks(office(undefined, [world.partyId]), orderId, h.clock.now()))).code).toBe('not_found')
    const locked = await upload(mine.id, 'SHEET', 'body.pdf')
    const read = await officeAsks(office(['orders.view', 'orders.manage']), orderId, h.clock.now())
    expect(read.asks.find((entry) => entry.id === mine.id)!.files).toMatchObject([{ id: locked, locked: true, originalName: null }])
  })
})

describe('the database holds the move of a file', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('only to an order or a line of the same customer, with nothing else of the file changed', async () => {
    const mine = await ask('move')
    const file = await upload(mine.id, 'SHEET', 'move.pdf')
    const line = (await one<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [orderId])).id
    const foreign = await one<{ id: string } | undefined>(`SELECT id FROM "SalesOrderLine" WHERE "tenantId" = $1 AND "partyId" <> $2 LIMIT 1`, [T, P1])
    const move = (type: string, record: string, more = '') => admin(`UPDATE "StoredFile" SET "recordType" = $2, "recordId" = $3, version = version + 1${more} WHERE id = $1`, [file, type, record])
    await expect(move('SalesOrderLine', line, `, category = NULL`)).rejects.toThrow(/never changes/)
    await expect(move('Style', style)).rejects.toThrow(/never changes/)
    if (foreign) await expect(move('SalesOrderLine', foreign.id)).rejects.toThrow(/never changes/)
    await move('SalesOrderLine', line)
    await expect(move('OrderLineAsk', mine.id)).rejects.toThrow(/never changes/)
  })
})

// Last: it cancels the order the other tests ask on.
describe('a Confirm and the order\'s cancel at once', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('wait for each other (the lines\' locks first in both), never a deadlock: the ask ends confirmed or refused, once', async () => {
    const mine = await ask('cancelled')
    const answers = await Promise.allSettled([
      confirmAsks(office(), orderId, { askCustomer: false, asks: [{ askId: mine.id, version: mine.version }] }, newId(), h.clock),
      cancelOrder(office(), orderId, { reason: 'Made-up: the event was called off.' }, newId()),
    ])
    // P2034 (a deadlock) and P2028 (a wait given up) are what a person reads as "busy".
    for (const answer of answers) if (answer.status === 'rejected') expect(['P2034', 'P2028'], String((answer.reason as Json).message)).not.toContain((answer.reason as Json).code)
    expect(answers.some((answer) => answer.status === 'fulfilled')).toBe(true)
    const after = await one<{ status: string }>(`SELECT status::text AS status FROM "OrderLineAsk" WHERE id = $1`, [mine.id])
    expect(after.status).toBe(answers[0]!.status === 'fulfilled' ? 'CONFIRMED' : 'REFUSED')
  })
})
