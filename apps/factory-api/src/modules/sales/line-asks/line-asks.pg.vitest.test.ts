import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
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
import { officePutBackFile, officeRemoveFile } from '../file-acts/acts'
import { FILE_ACT_REFUSALS } from '../file-acts/rules'
import { confirmAsks, officeAsks, refuseAsk } from './office'

/**
 * s2-lines-tabs (owner round 2026-12-17, session 2 PR 3, part A) — the new lines a customer asks for after Confirm (OrderLineAsk), on the
 * local stack through the real app and the real portal sign-in: the factory-db seeds up to shipping, the reasons and pricing (P1 = SEED-C1
 * with SEED-SO-0001; pricing puts P1's own label SEED-JKT-02 on the base list, so it is in P1's catalogue), P1's buyer and Designer,
 * another customer's buyer (customer B), the office through the module's functions. Every name, number and price is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs sales/line-asks`.
 *
 *   - ONE BATCH, A VERDICT PER ROW; the same row key changes its ask, never a second one
 *   - BRAND WALL: customer B gets plain "not found" for A's asks, their files and their withdrawal; A's address in B's own ask is "not found"
 *   - D9: a Designer reads the asks (no price in the answer) and may not ask, withdraw or add a file (403)
 *   - AN END STATE NEVER CHANGES: a refused or withdrawn ask stays with its words; it is asked again as a NEW ask
 *   - CONFIRM: exactly one order line, the customer's note and address on it, its files MOVED with their category, the history written;
 *     a second confirm (the same key, or another at once) makes no second line
 *   - FILES LIKE GMAIL (session 3's routes): the customer takes out, puts back and renames its own files of an ask, never what the factory
 *     took out, never on an ask refused or withdrawn and not asked again; customer B: "File not found."; a file taken out goes to the line
 *     and can be put back there
 *   - the database: an ask is never deleted, its files go to no other customer's record; session 3's file guard (…_files_removed_guards)
 *     holds every other change beside the move's own trigger (…_s2_files_move_guards)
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
const rowOf = (key: string, over: Json = {}) => ({ key, kind: 'CATALOGUE', styleId: style, colourwayId: colour, size: '52', pieces: 2, ...over })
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
const statusOf = async (id: string): Promise<string> => (await one<{ status: string }>('SELECT status::text AS status FROM "StoredFile" WHERE id = $1', [id])).status
const lineCount = async () => Number((await one<{ n: string }>(`SELECT count(*) AS n FROM "SalesOrderLine" WHERE "orderId" = $1`, [orderId])).n)

beforeAll(async () => {
  h = await startHarness('s2_line_asks')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedPricing({ db: h.database, namespace: NS })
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
    const again = await ok('buyer', 'PUT', `${asksUrl()}/rows`, { rows: [rowOf('r1', { pieces: 5, note: 'The logo on the hump' })] })
    expect(again.rows[0].askId).toBe(answer.rows[0].askId)
    expect(again.asks.filter((entry: Json) => entry.clientKey === 'r1')).toMatchObject([{ pieces: 5, version: 2, status: 'ASKED' }])
    expect(await lineCount()).toBe(before)
  })

  it('a write with every row refused answers each row in words and writes nothing', async () => {
    const written = async () => (await admin<{ asks: number; audits: number }>(`SELECT (SELECT count(*)::int FROM "OrderLineAsk") AS asks, (SELECT count(*)::int FROM "AuditLog") AS audits`))[0]
    const before = await written()
    const refused = await ok('buyer', 'PUT', `${asksUrl()}/rows`, { rows: [{ key: 'none-1', kind: 'CATALOGUE' }, { key: 'none-2', askId: newId(), pieces: 3 }, { key: 'none-3', kind: 'DESCRIBED' }] })
    expect(refused.rows.map((row: Json) => [row.key, row.ok])).toEqual([['none-1', false], ['none-2', false], ['none-3', false]])
    expect(refused.rows[1]).toMatchObject({ code: 'LINE_NOT_FOUND' })
    for (const row of refused.rows) expect(row.words.en.length + row.words.it.length).toBeGreaterThan(0)
    expect(await written()).toEqual(before)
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
    // A second click: the ask it made, and no other.
    const second = await ok('buyer', 'POST', `${asksUrl()}/${refused.id}/again`, {}, 201)
    expect(second.askId).toBe(again.askId)
    expect(second.asks.filter((entry: Json) => entry.againOfId === refused.id)).toHaveLength(1)
    expect((await call('buyer', 'POST', `${asksUrl()}/${again.askId}/again`)).status).toBe(409) // it still waits: changed, not asked again
    await expect(admin(`UPDATE "OrderLineAsk" SET note = 'changed', version = version + 1 WHERE id = $1`, [refused.id])).rejects.toThrow(/never changes again/)
    await expect(admin('DELETE FROM "OrderLineAsk" WHERE id = $1', [mine.id])).rejects.toThrow(/never deleted/)
  })
})

describe('the files of an ask (session 3: files like Gmail)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const shown = async (askId: string): Promise<Json> => (await ok('buyer', 'GET', asksUrl())).asks.find((entry: Json) => entry.id === askId)

  it('the customer takes out, puts back and renames its own; customer B finds nothing', async () => {
    const mine = await ask('files')
    const file = await upload(mine.id, 'REFERENCE', 'files.pdf')
    expect((await shown(mine.id)).files).toMatchObject([{ id: file, from: { side: 'CUSTOMER' }, canChange: { remove: true } }])
    for (const act of ['remove', 'put-back', 'rename']) {
      const refused = await call('other', 'POST', `/portal/files/${file}/${act}`, act === 'rename' ? { version: 1, name: 'x.pdf' } : {})
      expect([refused.status, refused.body.error?.message], act).toEqual([404, 'File not found.'])
    }
    await ok('buyer', 'POST', `/portal/files/${file}/remove`, {})
    expect(await shown(mine.id)).toMatchObject({ files: [], filesCount: 0, removedFiles: [{ id: file, removedBy: { side: 'CUSTOMER' }, canPutBack: true }] })
    await ok('buyer', 'POST', `/portal/files/${file}/put-back`, {})
    const back = await shown(mine.id)
    expect([back.files.map((entry: Json) => entry.id), back.removedFiles]).toEqual([[file], []])
    const renamed = await ok('buyer', 'POST', `/portal/files/${file}/rename`, { version: back.files[0].version, name: 'a better name.pdf' }, 201)
    expect((await shown(mine.id)).files).toMatchObject([{ id: renamed.file.id, originalName: 'a better name.pdf' }])
  })

  it('what the factory took out only the factory puts back; nothing changes on a refused ask until it is asked again', async () => {
    const mine = await ask('files-factory')
    const file = await upload(mine.id, 'REFERENCE', 'files-factory.pdf')
    const caller = office(['orders.view', 'orders.manage', 'files.read', 'files.upload', 'files.delete'])
    await officeRemoveFile(caller, file, { reason: 'Made-up: not for this line' })
    expect((await shown(mine.id)).removedFiles).toMatchObject([{ id: file, removedBy: { side: 'FACTORY', name: 'The factory' }, canPutBack: false }])
    const refused = await call('buyer', 'POST', `/portal/files/${file}/put-back`, {})
    expect([refused.status, refused.body.error?.message]).toEqual([409, FILE_ACT_REFUSALS.FACTORY_REMOVED.en])
    await officePutBackFile(caller, file)
    await refuseAsk(office(), orderId, mine.id, { version: mine.version, reason: 'Not this season' }, undefined, h.clock)
    const ended = await call('buyer', 'POST', `/portal/files/${file}/remove`, {})
    expect([ended.status, ended.body.error?.message]).toEqual([409, FILE_ACT_REFUSALS.ENDED_ASK.en])
    const again = await ok('buyer', 'POST', `${asksUrl()}/${mine.id}/again`, {}, 201)
    await ok('buyer', 'POST', `/portal/files/${file}/remove`, {})
    expect(await shown(again.askId)).toMatchObject({ files: [], removedFiles: [{ id: file, canPutBack: true }] })
  })
})

describe('the factory answers', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a delivery address the customer added for a new line: its words stand in the window, and only the yes that read them approves it', async () => {
    const added = newId()
    await admin(`INSERT INTO "PartyAddress" (id, "tenantId", "partyId", kinds, name, line1, "postalCode", city, country, status, "updatedAt") VALUES ($1, $2, $3, '{SHIP_TO}', 'Made-up shop', 'Made-up lane 3', '12345', 'Made-up Town', 'IT', 'ACTIVE', now())`, [added, T, P1])
    const mine = await ask('new-address', { shipToAddressId: added })
    await admin('SET session_replication_role = replica')
    await admin(`UPDATE "PartyAddress" SET "approvalStatus" = 'WAITING', "requestedAt" = now(), "requestedByUserId" = "partyId" WHERE id = $1`, [added]).finally(() => admin('SET session_replication_role = DEFAULT'))
    const state = async () => (await one<{ state: string; version: number }>(`SELECT "approvalStatus"::text AS state, version FROM "PartyAddress" WHERE id = $1`, [added]))
    const before = await state()
    expect(before.state).toBe('WAITING')
    const read = (await officeAsks(office(), orderId, h.clock.now())).asks.find((entry) => entry.id === mine.id)!
    expect(read.newAddress).toEqual({ id: added, version: before.version, words: 'Made-up shop, Made-up lane 3, 12345 Made-up Town, IT' })
    const lines = await lineCount()
    const asks = [{ askId: mine.id, version: mine.version }]
    const unread = await thrown(confirmAsks(office(), orderId, { asks }, undefined, h.clock))
    expect(unread.issues).toMatchObject([{ path: `address/${added}/${before.version}`, message: read.newAddress!.words }])
    expect([await lineCount(), await state()]).toEqual([lines, before])
    await confirmAsks(office(), orderId, { asks, addressesRead: [{ id: added, version: before.version }] }, undefined, h.clock)
    expect([await lineCount(), (await state()).state]).toEqual([lines + 1, 'APPROVED'])
  })

  it('confirm makes exactly one line with the customer\'s note and address, moves its files with their category and writes the history', async () => {
    const mine = await ask('confirm', { note: 'Name on the collar', shipToAddressId: address })
    const sheet = await upload(mine.id, 'SHEET', 'measures.pdf')
    const logo = await upload(mine.id, 'LOGO', 'logo.pdf')
    const before = await lineCount()
    const key = newId()
    const body = { asks: [{ askId: mine.id, version: mine.version }] }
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

  it('a file taken out goes to the line with the others, stays taken out, is not named as moved, and is put back there', async () => {
    const mine = await ask('confirm-out')
    const kept = await upload(mine.id, 'LOGO', 'kept.pdf')
    const out = await upload(mine.id, 'REFERENCE', 'out.pdf')
    await ok('buyer', 'POST', `/portal/files/${out}/remove`, {})
    const done = await confirmAsks(office(), orderId, { asks: [{ askId: mine.id, version: mine.version }] }, newId(), h.clock)
    const lineId = done.confirmed.lines[0]!.lineId
    expect(await fileRow(out)).toMatchObject({ type: 'SalesOrderLine', record: lineId, party: P1 })
    expect(await statusOf(out)).toBe('REMOVED')
    const row = await one<{ files: Json[] }>(`SELECT after->'files' AS files FROM "AuditLog" WHERE "recordId" = $1 AND action = 'orders.lineAskConfirmed' AND after->>'askId' = $2`, [orderId, mine.id])
    expect(row.files.map((file) => file.fileId)).toEqual([kept])
    const gone = await ok('buyer', 'GET', `/portal/sales-orders/${orderId}/files?removed=true`)
    expect(gone.groups.flatMap((group: Json) => group.files).find((file: Json) => file.id === out)).toMatchObject({ canPutBack: true })
    await ok('buyer', 'POST', `/portal/files/${out}/put-back`, {})
    expect(await statusOf(out)).toBe('AVAILABLE')
  })

  it('two confirms at once make one line', async () => {
    const mine = await ask('race')
    const before = await lineCount()
    const answers = await Promise.allSettled([1, 2].map(() => confirmAsks(office(), orderId, { asks: [{ askId: mine.id, version: mine.version }] }, newId(), h.clock)))
    expect(answers.map((answer) => answer.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await lineCount()).toBe(before + 1)
  })

  it('names every gap of a row in words, and takes what the office picks; a size in words that names none is asked first, then one size, the words kept', async () => {
    const answer = await ok('buyer', 'PUT', `${asksUrl()}/rows`, { rows: [{ key: 'other', kind: 'DESCRIBED', description: 'A made-up jacket for the kart team', size: 'between M and L', pieces: 1 }] })
    const mine = answer.asks.find((entry: Json) => entry.id === answer.rows[0].askId) as Json
    expect(mine.missing.map((gap: Json) => gap.code)).toEqual(['PRODUCT', 'COLOUR'])
    const gaps = await thrown(confirmAsks(office(), orderId, { asks: [{ askId: mine.id, version: mine.version }] }, undefined, h.clock))
    expect(gaps.code).toBe('validation_failed')
    expect(gaps.issues.map((issue: Json) => issue.path)).toEqual(['body/asks/0/styleId', 'body/asks/0/colourwayId'])
    const picked = { asks: [{ askId: mine.id, version: mine.version, styleId: style, colourwayId: colour }] }
    const asked = await thrown(confirmAsks(office(), orderId, picked, undefined, h.clock))
    expect(asked.issues.map((issue: Json) => issue.path)).toEqual(['override/SIZE_NOT_NAMED'])
    expect(asked.issues[0].message).toContain('“between M and L” names no size. Going on makes it in ')
    const done = await confirmAsks(office(), orderId, { ...picked, override: { codes: ['SIZE_NOT_NAMED'], reason: 'Made-up: the customer comes to try it on.' } }, undefined, h.clock)
    expect(done.confirmed.warnings).toEqual([]) // said before, not again after
    expect(await one(`SELECT "sizeText" AS words FROM "SalesOrderLine" WHERE id = $1`, [done.confirmed.lines[0]!.lineId])).toEqual({ words: 'between M and L' })
  })

  it('a size the product does not have, confirmed by a person who may not manage products: on the line only, the size asked kept', async () => {
    const range = await one(`SELECT sizes FROM "Style" WHERE id = $1`, [style])
    const mine = await ask('custom')
    const body = { asks: [{ askId: mine.id, version: mine.version, size: '56' }] }
    expect((await thrown(confirmAsks(office(), orderId, body, undefined, h.clock))).issues.map((issue: Json) => issue.path)).toEqual(['override/SIZE_ON_LINE_ONLY'])
    const done = await confirmAsks(office(), orderId, { ...body, override: { codes: ['SIZE_ON_LINE_ONLY'], reason: 'Made-up: the rider is tall.' } }, undefined, h.clock)
    const lineId = done.confirmed.lines[0]!.lineId
    expect(await one(`SELECT "sizeText" AS words, note FROM "SalesOrderLine" WHERE id = $1`, [lineId])).toEqual({ words: '56', note: expect.stringContaining('Size asked: 56') })
    expect(await admin(`SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [lineId])).toEqual([{ size: '54', quantity: 2 }])
    expect(await one(`SELECT sizes FROM "Style" WHERE id = $1`, [style])).toEqual(range)
    expect(await one(`SELECT after->>'size' AS size, after->>'sizeText' AS words FROM "AuditLog" WHERE "recordId" = $1 AND action = 'orders.lineAskConfirmed' AND after->>'askId' = $2`, [orderId, mine.id])).toEqual({ size: '54', words: '56' })
  })

  it('the customer\'s own draft design: its colour and size are added by the Confirm of two asks, once, by a person who may not manage products', async () => {
    const design = (await ok('buyer', 'POST', '/portal/catalogue/designs', { name: 'Made-up dusk suit', kind: 'suit' }, 201)).styleId as string
    const size = (await one<{ code: string }>(`SELECT z.code FROM "Size" z JOIN "Style" s ON s."sizeScaleId" = z."scaleId" WHERE s.id = $1 AND z.status = 'ACTIVE' ORDER BY z.seq, z.code LIMIT 1`, [design])).code
    const rows = ['design-1', 'design-2'].map((key) => ({ key, kind: 'DESCRIBED', description: 'Made-up dusk suit', colourText: 'Petrol blue', size, pieces: 1 }))
    const answer = await ok('buyer', 'PUT', `${asksUrl()}/rows`, { rows })
    const mine = answer.rows.map((row: Json) => answer.asks.find((entry: Json) => entry.id === row.askId)) as Json[]
    const state = () => one(`SELECT status::text AS status, sizes, (SELECT coalesce(json_agg(c.name), '[]') FROM "Colourway" c WHERE c."styleId" = s.id) AS colours FROM "Style" s WHERE s.id = $1`, [design])
    const body = { asks: mine.map((entry) => ({ askId: entry.id, version: entry.version, styleId: design })) }
    const asked = await thrown(confirmAsks(office(), orderId, body, undefined, h.clock))
    const paths = asked.issues.map((issue: Json) => issue.path as string) as string[]
    expect(paths[0]).toBe('override/OWN_DESIGN_COMPLETED')
    expect(paths.every((path) => path.startsWith('override/'))).toBe(true)
    expect(await state()).toEqual({ status: 'DRAFT', sizes: [], colours: [] })
    const done = await confirmAsks(office(), orderId, { ...body, override: { codes: paths.map((path) => path.slice('override/'.length)), reason: 'Made-up: their own design.' } }, undefined, h.clock)
    expect(done.confirmed.lines).toHaveLength(2)
    expect(await state()).toEqual({ status: 'DRAFT', sizes: [size], colours: ['Petrol blue'] })
    // The next ask names no colour, and the design has one now: the person picks it.
    const next = (await ok('buyer', 'PUT', `${asksUrl()}/rows`, { rows: [{ key: 'design-3', kind: 'DESCRIBED', description: 'Made-up dusk suit', size, pieces: 1 }] }))
    const third = next.asks.find((entry: Json) => entry.id === next.rows[0].askId) as Json
    const gap = await thrown(confirmAsks(office(), orderId, { asks: [{ askId: third.id, version: third.version, styleId: design }] }, undefined, h.clock))
    expect(gap.issues.map((issue: Json) => issue.path)).toEqual(['body/asks/0/colourwayId'])
  })

  it('an ask may name the customer\'s own draft design itself; another customer\'s design, and a colour made for another customer, are refused in words', async () => {
    const make = async (who: Who, name: string) => (await ok(who, 'POST', '/portal/catalogue/designs', { name, kind: 'suit' }, 201)).styleId as string
    // A design is its brand's own: customer B (portalWorld's party, a customer only) is a brand too here, so it has a design of its own.
    await admin(`UPDATE "Party" SET roles = array_append(roles, 'BRAND'), version = version + 1 WHERE id = $1 AND NOT ('BRAND' = ANY(roles))`, [world.partyId])
    const [own, theirs] = [await make('buyer', 'Made-up dawn suit'), await make('other', 'Made-up suit of customer B')]
    const [mineColour, theirColour] = [newId(), newId()]
    // The database refuses another customer's colour on this design (Colourway_brand_check); written past that guard, the read still leaves it out.
    for (const [id, code, party] of [[mineColour, 'DAWN', P1], [theirColour, 'DUSK', world.partyId]]) await admin(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "Colourway" (id, "tenantId", "styleId", code, name, status, "brandPartyId", "updatedAt") VALUES ('${id}', '${T}', '${own}', '${code}', '${code}', 'ACTIVE', '${party}', now()); COMMIT;`)
    const rows = [{ key: 'named-1', styleId: own, colourwayId: mineColour, size: '50', pieces: 1 }, { key: 'named-2', styleId: own, colourwayId: theirColour, size: '50', pieces: 1 }, { key: 'named-3', styleId: theirs, size: '50', pieces: 1 }]
    const answer = await ok('buyer', 'PUT', `${asksUrl()}/rows`, { rows })
    expect((answer.rows as Json[]).map((row) => [row.key, row.ok, (row.issues ?? []).map((issue: Json) => issue.message)])).toEqual([
      ['named-1', true, []],
      ['named-2', false, [expect.stringContaining('Not an available colour of')]],
      ['named-3', false, ['Not a style of your catalogue.']],
    ])
    expect(answer.asks.find((entry: Json) => entry.id === answer.rows[0].askId)).toMatchObject({ kind: 'DESCRIBED', style: { id: own }, colourway: { id: mineColour } })
  })

  it('needs orders.manage over the customer; an office person of another customer finds no order', async () => {
    const mine = await ask('rights')
    const body = { asks: [{ askId: mine.id, version: mine.version }] }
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

  // The trigger of …_s2_files_move_guards split in two, with session 3's function (…_files_removed_guards): the move passes beside the
  // guard, every other change of the same file, taken out or not, still meets it.
  it('a file taken out moves as it is; the guard still holds its put back, its sharing, its bytes, its delete and a new file', async () => {
    const mine = await ask('move-out')
    const file = await upload(mine.id, 'REFERENCE', 'move-out.pdf')
    const line = (await one<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [orderId])).id
    const set = (what: string, values: unknown[] = []) => admin(`UPDATE "StoredFile" SET ${what}, version = version + 1 WHERE id = $1`, [file, ...values])
    await set(`status = 'REMOVED'`)
    const wider = `visibility = ARRAY['OFFICE','PARTNER','LINK']::"FileAudience"[]`
    await expect(set(wider)).rejects.toThrow(/never shared more widely/)
    // A move that also puts the file back, or shares it, is no move: the guard refuses the record's change.
    const there = `"recordType" = 'SalesOrderLine', "recordId" = $2`
    await expect(set(`${there}, status = 'AVAILABLE'`, [line])).rejects.toThrow(/never changes/)
    await expect(set(`${there}, ${wider}`, [line])).rejects.toThrow(/never changes/)
    await set(there, [line])
    expect(await fileRow(file)).toMatchObject({ type: 'SalesOrderLine', record: line })
    expect(await statusOf(file)).toBe('REMOVED')
    await expect(set(wider)).rejects.toThrow(/never shared more widely/)
    await expect(set(`sha256 = repeat('b', 64)`)).rejects.toThrow(/never changes/)
    await set(`status = 'AVAILABLE'`)
    await expect(set(`status = 'PENDING_UPLOAD'`)).rejects.toThrow(/cannot move from/)
    await expect(admin('DELETE FROM "StoredFile" WHERE id = $1', [file])).rejects.toThrow(/never deleted/)
    // The insert side of the split: a new file is never born taken out.
    const born = `INSERT INTO "StoredFile" SELECT (jsonb_populate_record(f, jsonb_build_object('id', gen_random_uuid(), 'status', 'REMOVED', 'storageKey', f."storageKey" || '-copy'))).* FROM "StoredFile" f WHERE id = $1`
    await expect(admin(born, [file])).rejects.toThrow(/a new file is PENDING_UPLOAD or AVAILABLE/)
    const triggers = await admin<{ name: string; body: string }>(`SELECT tgname AS name, pg_get_triggerdef(oid) AS body FROM pg_trigger WHERE tgrelid = '"StoredFile"'::regclass AND tgname IN ('StoredFile_guard', 'StoredFile_guard_change') ORDER BY tgname`)
    expect(triggers.map((trigger) => [trigger.name, trigger.body.includes('factory_stored_file_guard()')])).toEqual([['StoredFile_guard', true], ['StoredFile_guard_change', true]])
  })
})

// Last: it cancels the order the other tests ask on.
describe('a Confirm and the order\'s cancel at once', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('wait for each other (the lines\' locks first in both), never a deadlock: the ask ends confirmed or refused, once', async () => {
    const mine = await ask('cancelled')
    const answers = await Promise.allSettled([
      confirmAsks(office(), orderId, { asks: [{ askId: mine.id, version: mine.version }] }, newId(), h.clock),
      cancelOrder(office(), orderId, { reason: 'Made-up: the event was called off.' }, newId()),
    ])
    // P2034 (a deadlock) and P2028 (a wait given up) are what a person reads as "busy".
    for (const answer of answers) if (answer.status === 'rejected') expect(['P2034', 'P2028'], String((answer.reason as Json).message)).not.toContain((answer.reason as Json).code)
    expect(answers.some((answer) => answer.status === 'fulfilled')).toBe(true)
    const after = await one<{ status: string }>(`SELECT status::text AS status FROM "OrderLineAsk" WHERE id = $1`, [mine.id])
    expect(after.status).toBe(answers[0]!.status === 'fulfilled' ? 'CONFIRMED' : 'REFUSED')
  })
})
