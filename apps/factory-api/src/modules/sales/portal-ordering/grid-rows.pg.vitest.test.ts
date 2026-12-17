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
 *   - BRAND WALL: customer B gets plain "not found" for A's draft rows, its layout and its line addresses, and for A's order's layout;
 *     A's delivery address named in B's own row is "not found" there; an office person limited to B gets "not found" on A's draft
 *   - EMPTY ROWS: a row with no value is taken out at Send (softly, audited for the office only) and never sent
 *   - CARRIED AT CONFIRM: the draft's layout onto the order, a line's own address onto its order line; the next draft starts with the
 *     last layout; either door changes the order's layout afterwards
 *   - MONEY WALL: a Designer's answer has no price (unchanged), and a Designer sends none (403)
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

let jkt02: string, blk02: string, addressA: string
const ROAD = { name: 'Made-up Rider 7', line1: 'Via Inventata 7', postalCode: '20100', city: 'Milano', country: 'IT' }
const LAYOUT = { hidden: ['note'], order: ['product', 'size', 'pieces'], labels: { product: 'Modello', size: 'Taglia' } }

async function draft(browser: Browser, subject: string): Promise<Json> {
  return (await ok(browser, 'POST', '/portal/order-requests', { source: 'PICKER', subject }, 201)).request
}
const rowsUrl = (id: string) => `/portal/order-requests/${id}/rows`
const liveLines = (requestId: string) => admin(`SELECT id, "clientKey" AS key, kind::text AS kind, quantity, "shipTo" AS "shipTo", "shipToAddressId" AS "addressId" FROM "PortalOrderRequestLine" WHERE "requestId" = $1 AND "removedAt" IS NULL ORDER BY seq`, [requestId])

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
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.designer, P1, ['customer-designer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  h.clock.set(new Date(Date.now() - 2_000))
  jkt02 = await styleId('SEED-JKT-02')
  blk02 = await colourwayId(jkt02, 'BLK')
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

describe('s2-grid: rows with no value, and what Confirm carries', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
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
    expect(await admin(`SELECT "shipTo" AS "shipTo", "shipToAddressId" AS "addressId" FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind = 'GOODS'`, [order.id])).toEqual([{ shipTo: ROAD, addressId: null }])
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
