import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { designerFollowed } from '../orders/designer-helps'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { forgetProgress } from './progress'

/**
 * owr-s2-1 (owr- "orders, both doors": READS, step 1 + 5; R5 P4, P8, P14, P15) on the local stack, through the real app and the real
 * portal sign-in by code — the harness of portal-sheet-one-order.pg (the factory-db seeds up to shipping: the brand SEED-C1 = P1 with
 * its orders; P1's portal and another customer's on; P1's buyer and designer, the other customer's buyer). Facts the API cannot write
 * yet are planted with the database's rules off (a copied order line, a follow of the customer's Factory designer, an open ask).
 * Every name is made up. Tests WRITTEN, run at the end run (the Owner's rule): `node scripts/factory/run-pg-tests.mjs portal-orders/owr-reads`.
 *
 *   P8   a Draft row with a line of a released product draws the bar, every department TO_COME, the product's route in order; a row
 *        with no product: null
 *   P14  an ORDER line's open asks per column: YOU for the reader's own ask, a COLLEAGUE of the customer by name, FACTORY never named
 *   P15  remakeOf (by the customer's own number) on a Draft that copies an order line; designerHelps when the customer's Factory
 *        designer follows a Sent order — a yes/no, never the designer's id or name
 *   P4   the order record says design HELP while the designer follows it and no design waits for the person
 *   WALL brand: customer B's sheet never holds A's rows, asks, remakes or bars — and B's draft with A's own-label product draws no
 *        bar; no office series (SO-, RQ-, SH-), no basket code, no office person's name in A's sheet; money: the new facts carry no
 *        money key (the customer's Designer, no price grain)
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owr-s2-1-portal-reads'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const people = { buyer: 'bea.buyer@owr-reads.example.com', designer: 'dora.designer@owr-reads.example.com', other: 'otto.buyer@owr-reads-two.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>
const OFFICE = { designer: newId(), sales: newId() }

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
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

const call = (browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<Answer> => browser.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!

/** Rows written with the database's rules off (replica): facts the API cannot write yet. */
async function planted(rows: readonly { readonly sql: string; readonly values: unknown[] }[]): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await h.db.admin.query(row.sql, row.values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}

/** A draft of the browser's party with one described line (2 pieces); its record. */
async function draft(browser: Browser, subject: string): Promise<Json> {
  const made = await ok(browser, 'POST', '/portal/order-requests', { source: 'PICKER', subject }, 201)
  return ok(browser, 'POST', `/portal/order-requests/${made.request.id}/custom-lines`, { version: made.request.version, line: { description: 'Made-up suit', quantity: 2 } })
}

const A = { routed: '', routedLine: '', plain: '', sent: '', so: '', soLine: '', soLineQty: 0, soNumber: '', soSeq: 0, jacket: '', asks: [] as string[] }
const B = { draft: '', line: '' }

beforeAll(async () => {
  h = await startHarness('owr_s2_portal_reads') // a test database label holds at most 20 characters (factory-db testing/database.ts)
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  // P8 reads the jacket's RELEASED revision and its routing: the production seed releases SEED-JKT-02's revision 1 (SEED-JKT-01 stays DRAFT).
  await seedProduction({ db: h.database, namespace: NS })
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
    const settings = await client.portalSettings.findUnique({ where: { id: P1 }, select: { id: true, version: true } })
    if (settings) await client.portalSettings.update({ where: { id: P1 }, data: { portalOn: true, version: settings.version + 1 }, select: { id: true } })
    else await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.designer, P1, ['customer-designer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])

  // A: a draft that will carry the seeded jacket (a released product with its routing), a plain draft, a sent order; B: a draft.
  const routed = await draft(browsers.buyer, 'Made-up A routed draft')
  A.routed = routed.request.id
  A.routedLine = routed.request.customLines[0].id
  A.plain = (await draft(browsers.buyer, 'Made-up A plain draft')).request.id
  const toSend = await draft(browsers.buyer, 'Made-up A sent order')
  A.sent = toSend.request.id
  await ok(browsers.buyer, 'POST', `/portal/order-requests/${A.sent}/send`, { version: toSend.request.version })
  const other = await draft(browsers.other, 'Made-up B draft')
  B.draft = other.request.id
  B.line = other.request.customLines[0].id

  // The released jacket (SEED-JKT-02, the production seed's) is made A's own label; A's seeded order SEED-SO-0002 and its first line.
  A.jacket = (await one<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [T])).id
  const so = await one<{ id: string; number: string; customerSeq: number }>(`SELECT id, number, "customerSeq" FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0002'`, [T])
  A.so = so.id
  A.soNumber = so.number
  A.soSeq = so.customerSeq
  const line = await one<{ id: string; quantity: number }>(`SELECT id, quantity FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' ORDER BY seq LIMIT 1`, [A.so])
  A.soLine = line.id
  A.soLineQty = line.quantity
  const buyer = await one<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [people.buyer])
  const colleague = await one<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [people.designer])
  A.asks = [newId(), newId(), newId()]
  await planted([
    { sql: `UPDATE "Style" SET "brandPartyId" = $1 WHERE id = $2`, values: [P1, A.jacket] },
    // P8: the routed draft's line names the jacket; B's draft line names it too (another brand's product for B).
    { sql: `UPDATE "PortalOrderRequestLine" SET "styleId" = $1 WHERE id = $2`, values: [A.jacket, A.routedLine] },
    { sql: `UPDATE "PortalOrderRequestLine" SET "styleId" = $1 WHERE id = $2`, values: [A.jacket, B.line] },
    // P15: the routed draft copies SEED-SO-0002's first line (a remake of it).
    { sql: `UPDATE "PortalOrderRequestLine" SET "sourceOrderLineId" = $1 WHERE id = $2`, values: [A.soLine, A.routedLine] },
    // Office people: the customer's Factory designer, and a sales person (who asks on the customer's behalf: FACTORY).
    ...Object.entries(OFFICE).map(([key, userId]) => ({ sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, $3, $4, 'ACTIVE', 'OFFICE')`, values: [userId, T, `owr.${key}@example.com`, `Made-up office ${key}`] })),
    { sql: `UPDATE "PortalSettings" SET "factoryDesignerId" = $1, "factoryDesignerSetAt" = now() WHERE id = $2`, values: [OFFICE.designer, P1] },
    // P15 + P4: the designer follows A's Sent order and SEED-SO-0002 ("Give to the designer").
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'ADDED')`, values: [newId(), T, A.sent, OFFICE.designer] },
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'ADDED')`, values: [newId(), T, A.so, OFFICE.designer] },
    // P14: three open asks on SEED-SO-0002 — the buyer's (pieces), a colleague's (cancel), the office's (pieces again, COUNTERED).
    ...[
      { askId: A.asks[0]!, kind: 'CHANGE', status: 'OPEN', by: buyer.id, quantity: A.soLineQty + 1 },
      { askId: A.asks[1]!, kind: 'CANCEL', status: 'OPEN', by: colleague.id, quantity: null },
      { askId: A.asks[2]!, kind: 'CHANGE', status: 'COUNTERED', by: OFFICE.sales, quantity: A.soLineQty + 2 },
    ].flatMap((ask) => [
      {
        // A COUNTERED ask carries the office's counter (its approval, when, who, words), as the counter command writes it.
        sql: `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status, "reasonCode", "createdById", "counterApprovalId", "counteredAt", "counteredById", "counterNote")
              SELECT $1, "tenantId", "companyId", "partyId", id, $2::"OrderChangeRequestKind", $3::"OrderChangeRequestStatus", $5, $4, $7, $10::timestamptz, $8, $9 FROM "SalesOrder" WHERE id = $6`,
        values: [ask.askId, ask.kind, ask.status, ask.by, ask.kind === 'CANCEL' ? 'OTHER' : null, A.so, ask.status === 'COUNTERED' ? newId() : null, ask.status === 'COUNTERED' ? OFFICE.sales : null, ask.status === 'COUNTERED' ? 'Made-up counter' : null, ask.status === 'COUNTERED' ? h.clock.now().toISOString() : null],
      },
      ...(ask.quantity === null
        ? []
        : [{ sql: `INSERT INTO "OrderChangeRequestLine" (id, "tenantId", "partyId", "requestId", "orderLineId", size, "quantityBefore", quantity, "createdById") VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8)`, values: [newId(), T, P1, ask.askId, A.soLine, A.soLineQty, ask.quantity, ask.by] }]),
    ]),
  ])
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  forgetProgress()
  await h?.close()
})

describe('owr-s2-1 the portal sheet\'s new facts', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('P8: a Draft with a released product draws its route, every department TO_COME; a Draft with no product: null', async () => {
    // owr-s2-21 (pin moved): the departments are read from the share level PROGRESS on (a new PortalSettings row starts at STATUS: none).
    await admin(`UPDATE "PortalSettings" SET "productionLevel" = 'PROGRESS'::"ProductionShareLevel", version = version + 1 WHERE "partyId" = $1`, [P1])
    const sheet = await ok(browsers.buyer, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')
    const routed = sheet.items.find((row: Json) => row.id === A.routed)
    const plain = sheet.items.find((row: Json) => row.id === A.plain)
    const released = await one<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'RELEASED'`, [A.jacket])
    const route = await admin<{ number: number }>(`SELECT d.number FROM "RoutingOperation" r JOIN "Department" d ON d.id = r."departmentId" WHERE r."revisionId" = $1 ORDER BY r.seq`, [released.id])
    const numbers = [...new Set(route.map((row) => row.number))]
    expect(numbers.length).toBeGreaterThan(0)
    expect(routed.departments).toEqual(numbers.map((no) => ({ no, state: 'TO_COME' })))
    expect(plain.departments).toBeNull()
  })

  it('P14: an ORDER line\'s open asks — YOU, a COLLEAGUE by name, FACTORY never named; COUNTERED marked', async () => {
    const sheet = await ok(browsers.buyer, 'GET', '/portal/sales-orders/sheet?chip=ALL')
    const order = sheet.items.find((row: Json) => row.id === A.so)
    const line = order.lines.find((entry: Json) => entry.id === A.soLine)
    const mine = line.asks.find((ask: Json) => ask.askId === A.asks[0])
    expect(mine).toMatchObject({ column: 'pieces', from: String(A.soLineQty), to: String(A.soLineQty + 1), countered: false, by: { who: 'YOU', name: 'bea.buyer' } })
    const colleague = line.asks.find((ask: Json) => ask.askId === A.asks[1])
    expect(colleague).toMatchObject({ column: 'cancel', to: '0', by: { who: 'COLLEAGUE', name: 'dora.designer' } })
    const factory = line.asks.find((ask: Json) => ask.askId === A.asks[2])
    expect(factory).toMatchObject({ countered: true, by: { who: 'FACTORY', name: null } })
    expect(JSON.stringify(sheet)).not.toContain('Made-up office')
    // A Draft's lines are typed, not asked.
    const routed = (await ok(browsers.buyer, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')).items.find((row: Json) => row.id === A.routed)
    expect(routed.lines.every((entry: Json) => Array.isArray(entry.asks) && entry.asks.length === 0)).toBe(true)
  })

  it('P15: remakeOf by the customer\'s own number; designerHelps a yes/no — never the designer\'s id or name', async () => {
    const sheet = await ok(browsers.buyer, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')
    const routed = sheet.items.find((row: Json) => row.id === A.routed)
    expect(routed.remakeOf).toEqual({ id: A.so, yourNumber: { seq: A.soSeq, words: { en: `Your order ${A.soSeq}`, it: expect.any(String) } } })
    const sent = sheet.items.find((row: Json) => row.id === A.sent)
    expect(sent.designerHelps).toBe(true)
    expect(sheet.items.find((row: Json) => row.id === A.plain).designerHelps).toBe(false)
    const text = JSON.stringify(sheet)
    expect(text).not.toContain(OFFICE.designer)
    expect(text).not.toContain('Made-up office designer')
  })

  it('P4: the order record says design HELP while the designer follows it and no design waits for the person', async () => {
    const waiting = await one<{ n: number }>(`SELECT count(*)::int AS n FROM "ApprovalRequest" WHERE "partyId" = $1 AND status = 'OPEN' AND kind IN ('ARTWORK', 'PROOF') AND ("recordId" = $2 OR "recordId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $2))`, [P1, A.so])
    const approved = await one<{ n: number }>(`SELECT count(*)::int AS n FROM "ApprovalRequest" WHERE status IN ('APPROVED', 'APPROVED_WITH_CHANGES') AND kind IN ('ARTWORK', 'PROOF') AND ("recordId" = $1 OR "recordId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1))`, [A.so])
    expect(waiting.n + approved.n, 'the seed holds no design approval on SEED-SO-0002').toBe(0)
    // The seed printed it already, so nobody draws for it any more. Taken off its work orders, it waits for its design.
    expect((await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}`)).order.design).toBeNull()
    await planted([{ sql: `UPDATE "WorkOrderSize" SET "salesOrderLineId" = NULL WHERE "salesOrderLineId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1)`, values: [A.so] }])
    const record = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}`)
    expect(record.order.design).toBe('HELP')
    expect(JSON.stringify(record)).not.toContain(OFFICE.designer)
  })

  it('after the customer\'s yes to the design nobody works on it and no help is offered: at once, also while the yes can still be undone', async () => {
    const order = async () => (await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}`)).order
    expect(await order()).toMatchObject({ design: 'HELP', designApproved: false })
    const [ask, hold] = [newId(), newId()]
    try {
      await planted([{ sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "partyId", kind, "recordType", "recordId", question, status, "dueAt", "updatedAt") SELECT $1, "tenantId", "companyId", "partyId", 'ARTWORK', 'SalesOrder', id, 'Made up?', 'OPEN', now() + interval '9 days', now() FROM "SalesOrder" WHERE id = $2`, values: [ask, A.so] }])
      expect(await order()).toMatchObject({ design: 'WAITING_YOU', designApproved: false })
      await planted([{ sql: `INSERT INTO "ApprovalAnswerHold" (id, "tenantId", "companyId", "partyId", "requestId", decision, "heldById", "signedAs", "requestVersion", "finalAt", "updatedAt") SELECT $1, "tenantId", "companyId", "partyId", id, 'APPROVED', $3, 'Made up', version, now() + interval '9 seconds', now() FROM "ApprovalRequest" WHERE id = $2`, values: [hold, ask, OFFICE.sales] }])
      expect(await order()).toMatchObject({ design: null, designApproved: true })
      // A no that can still be undone is no yes.
      await planted([{ sql: `UPDATE "ApprovalAnswerHold" SET decision = 'REFUSED', answer = 'Made up: larger, please' WHERE id = $1`, values: [hold] }])
      expect(await order()).toMatchObject({ design: 'HELP', designApproved: false })
      await planted([{ sql: `DELETE FROM "ApprovalAnswerHold" WHERE id = $1`, values: [hold] }, { sql: `UPDATE "ApprovalRequest" SET status = 'APPROVED' WHERE id = $1`, values: [ask] }])
      expect(await order()).toMatchObject({ design: null, designApproved: true })
      await planted([{ sql: `UPDATE "ApprovalRequest" SET status = 'REFUSED' WHERE id = $1`, values: [ask] }])
      expect(await order()).toMatchObject({ design: 'HELP', designApproved: false })
    } finally {
      await planted([{ sql: `DELETE FROM "ApprovalAnswerHold" WHERE id = $1`, values: [hold] }, { sql: `DELETE FROM "ApprovalRequest" WHERE id = $1`, values: [ask] }])
    }
  })

  it('the design is settled once every garment of it is printed and in work, or it left: nobody "works on your design" any more, until the office gives it again', async () => {
    const design = async () => (await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}`)).order.design ?? null
    const listed = async () => (await ok(browsers.buyer, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')).items.find((row: Json) => row.id === A.so).designerHelps
    // The office's order, its list and its band read the same rule.
    const office = () => h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => designerFollowed(client, [{ id: A.so, partyId: P1, orderId: A.so, requestIds: [] }])).then((found) => found.has(A.so))
    const lines = (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' AND "closedShortAt" IS NULL ORDER BY seq`, [A.so])).map((row) => row.id)
    const status = (await one<{ status: string }>('SELECT status::text FROM "SalesOrder" WHERE id = $1', [A.so])).status
    const [wo] = await admin<{ id: string }>(`SELECT id FROM "WorkOrder" WHERE "tenantId" = $1 ORDER BY number, id LIMIT 1`, [T])
    const [size] = await admin<{ id: string }>(`SELECT id FROM "WorkOrderSize" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [T])
    const own = lines.map((lineId) => ({ lineId, id: newId(), sizeId: newId() }))
    const copy = (table: string, from: string, changes: Json) => ({ sql: `INSERT INTO "${table}" SELECT (jsonb_populate_record(NULL::"${table}", to_jsonb(t) || $2::jsonb)).* FROM "${table}" t WHERE t.id = $1`, values: [from, JSON.stringify(changes)] })
    const at = new Date(h.clock.now().getTime() - 3_600_000)
    try {
      // A draft of a work order for each line: planned, not printed. The factory still works on the design.
      await planted(own.flatMap((row, index) => [copy('WorkOrder', wo!.id, { id: row.id, number: `MADE-UP-${index}`, batchNumber: null, status: 'DRAFT', releasedAt: null, startedAt: null, kind: 'SIZE_GRID' }), copy('WorkOrderSize', size!.id, { id: row.sizeId, workOrderId: row.id, salesOrderLineId: row.lineId })]))
      expect([await design(), await listed()]).toEqual(['HELP', true])
      // All but the last line printed: its design may still be drawn.
      const print = (rows: typeof own) => planted([{ sql: `UPDATE "WorkOrder" SET status = 'IN_PROGRESS', "releasedAt" = $2, "startedAt" = $2 WHERE id = ANY($1::uuid[])`, values: [rows.map((row) => row.id), at] }])
      if (own.length > 1) {
        await print(own.slice(0, -1))
        expect([await design(), await listed()]).toEqual(['HELP', true])
      }
      await print(own)
      expect([await design(), await listed(), await office()]).toEqual([null, false, false])
      // A first piece of one line, made to ask the customer: only their yes settles the design.
      const [piece, last] = [newId(), own.at(-1)!]
      const says = (state: string) => planted([{ sql: `UPDATE "FirstPiece" SET state = $2::"FirstPieceState", "answeredAt" = $3 WHERE id = $1`, values: [piece, state, state === 'MAKING' ? null : h.clock.now()] }])
      await planted([{ sql: `INSERT INTO "FirstPiece" (id, "tenantId", "companyId", "partyId", "salesOrderId", "salesOrderLineId", size, "siteId", "workOrderId", "updatedAt") SELECT $1, o."tenantId", o."companyId", o."partyId", o.id, $3, 'M', w."siteId", w.id, now() FROM "SalesOrder" o, "WorkOrder" w WHERE o.id = $2 AND w.id = $4`, values: [piece, A.so, last.lineId, last.id] }])
      expect([await design(), await listed(), await office()]).toEqual(['HELP', true, true])
      await says('CHANGE')
      expect(await design()).toBe('HELP')
      await says('SAID_YES')
      expect([await design(), await listed(), await office()]).toEqual([null, false, false])
      await planted([{ sql: `DELETE FROM "FirstPiece" WHERE id = $1`, values: [piece] }])
      // Printed, given to the designer after it, printed again after that: settled again. A draft of a second work order says nothing yet.
      const day = (hours: number) => new Date(h.clock.now().getTime() - hours * 3_600_000)
      const [between, second, secondSize] = [newId(), newId(), newId()]
      const [oldest] = await admin<{ id: string }>(`SELECT id FROM "AuditLog" WHERE "tenantId" = $1 ORDER BY at LIMIT 1`, [T])
      await planted([copy('AuditLog', oldest!.id, { id: between, at: day(0.5).toISOString(), action: 'orders.designer.give', recordType: 'SalesOrder', recordId: A.so, before: null, after: { userId: OFFICE.designer } })])
      expect(await design()).toBe('HELP')
      await planted([copy('WorkOrder', wo!.id, { id: second, number: 'MADE-UP-SECOND', batchNumber: null, status: 'DRAFT', releasedAt: null, startedAt: null, kind: 'SIZE_GRID' }), copy('WorkOrderSize', size!.id, { id: secondSize, workOrderId: second, salesOrderLineId: last.lineId })])
      expect(await design()).toBe('HELP')
      await planted([{ sql: `UPDATE "WorkOrder" SET status = 'RELEASED', "releasedAt" = $2 WHERE id = $1`, values: [second, day(0.25)] }])
      expect([await design(), await office()]).toEqual([null, false])
      await planted([{ sql: `DELETE FROM "AuditLog" WHERE id = $1`, values: [between] }, { sql: `DELETE FROM "WorkOrderSize" WHERE id = $1`, values: [secondSize] }, { sql: `DELETE FROM "WorkOrder" WHERE id = $1`, values: [second] }])
      // The customer asks for help after that: it is said, not lost.
      const [asked, given] = [newId(), newId()]
      const [mark] = await admin<{ id: string }>(`SELECT id FROM "AuditLog" WHERE "tenantId" = $1 ORDER BY at LIMIT 1`, [T])
      await planted([copy('AuditLog', mark!.id, { id: asked, at: h.clock.now().toISOString(), action: 'orders.designer.ask', recordType: 'SalesOrder', recordId: A.so, before: null, after: { by: 'CUSTOMER' } })])
      expect(await design()).toBe('ASKED')
      expect(await office()).toBe(false)
      // The office gives its graphics to the designer after that: they help again.
      await planted([copy('AuditLog', mark!.id, { id: given, at: new Date(h.clock.now().getTime() + 1_000).toISOString(), action: 'orders.designer.give', recordType: 'SalesOrder', recordId: A.so, before: null, after: { userId: OFFICE.designer } })])
      expect([await design(), await listed(), await office()]).toEqual(['HELP', true, true])
      // All of it is made: nothing is left to draw, whoever has the graphics.
      await planted([{ sql: `UPDATE "SalesOrder" SET status = 'READY' WHERE id = $1`, values: [A.so] }])
      expect([await design(), await listed(), await office()]).toEqual([null, false, false])
      // And when it left.
      await planted([{ sql: `UPDATE "SalesOrder" SET status = 'SHIPPED' WHERE id = $1`, values: [A.so] }])
      expect([await design(), await listed(), await office()]).toEqual([null, false, false])
      await planted([{ sql: `DELETE FROM "AuditLog" WHERE id = $1`, values: [asked] }, { sql: `DELETE FROM "AuditLog" WHERE id = $1`, values: [given] }])
    } finally {
      await planted([
        { sql: `UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1`, values: [A.so, status] },
        { sql: `DELETE FROM "WorkOrderSize" WHERE id = ANY($1::uuid[])`, values: [own.map((row) => row.sizeId)] },
        { sql: `DELETE FROM "WorkOrder" WHERE id = ANY($1::uuid[])`, values: [own.map((row) => row.id)] },
      ])
    }
    expect(await design()).toBe('HELP')
  })
})

describe('owr-s2-1 walls', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('BRAND: B\'s sheet never holds A\'s rows, asks, remakes or bars; B\'s draft with A\'s own-label product draws no bar', async () => {
    const theirs = await ok(browsers.other, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')
    const text = JSON.stringify(theirs)
    for (const id of [A.routed, A.plain, A.sent, A.so, A.soLine, ...A.asks]) expect(text, id).not.toContain(id)
    const own = theirs.items.find((row: Json) => row.id === B.draft)
    expect(own.departments).toBeNull()
    expect(own.remakeOf ?? null).toBeNull()
    expect(own.designerHelps).toBe(false)
  })

  it('MONEY: the customer\'s Designer (no price grain) reads the new facts with no money key at all', async () => {
    const sheet = await ok(browsers.designer, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')
    const keys = new Set<string>()
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk)
      else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) (keys.add(key), walk(inner))
    }
    for (const row of sheet.items) walk({ remakeOf: row.remakeOf, designerHelps: row.designerHelps, departments: row.departments, lines: row.lines.map((line: Json) => ({ asks: line.asks, pictures: line.pictures })) })
    expect([...keys].filter((key) => /price|amount|cost|margin|total/i.test(key))).toEqual([])
    expect(sheet.items.every((row: Json) => !('netAmount' in row) || row.netAmount === null)).toBe(true)
  })

  it('no office series, no basket code, no worker in A\'s sheet; the bars carry numbers and states only', async () => {
    const sheet = await ok(browsers.buyer, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')
    const text = JSON.stringify(sheet)
    expect(text).not.toMatch(/SEED-SO-\d|SEED-RQ-\d|RQ-\d{4}|SH-\d{4}|BN-|"basket/i)
    expect(text).not.toContain(A.soNumber)
    for (const row of sheet.items) for (const entry of row.departments ?? []) expect(Object.keys(entry).sort()).toEqual(['no', 'state'])
  })
})

// owr-s1-ordwait (FINISH PORTAL H5 + H6 on the ORDER; the lead 12-05): each line of the portal order read says the pieces whose sizes
// come later (S2's ONE rule, factory-domain sizes-to-follow) and — ONLY to a reader who sees prices — S4's "price to follow" mark. Runs
// last in this file: it plants the two facts on a size-grid line of SEED-SO-0002 (the database's rules off, as above).
describe('owr-s1-ordwait the order line\'s piecesToFollow and priceToFollow', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the buyer (prices) reads both; the Designer (no prices) reads the pieces only; another customer gets nothing of A\'s lines', async () => {
    const line = await one<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind = 'SIZE_GRID' ORDER BY seq LIMIT 1`, [A.so])
    await planted([
      { sql: `UPDATE "SalesOrderLine" SET quantity = (SELECT COALESCE(SUM(quantity), 0) FROM "SalesOrderLineSize" WHERE "lineId" = $1) + 3, "priceToFollow" = true WHERE id = $1`, values: [line.id] },
    ])
    forgetProgress()
    const buyer = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}`)
    expect(buyer.seesPrices).toBe(true)
    const mine = (buyer.lines as Json[]).find((entry) => entry.id === line.id)!
    expect(mine.piecesToFollow).toBe(3)
    expect(mine.priceToFollow).toBe(true)
    for (const other of (buyer.lines as Json[]).filter((entry) => entry.id !== line.id)) {
      expect(other.priceToFollow).toBe(false)
      expect(other.piecesToFollow).toBe(0)
    }
    const designer = await ok(browsers.designer, 'GET', `/portal/sales-orders/${A.so}`)
    expect(designer.seesPrices).toBe(false)
    const seen = (designer.lines as Json[]).find((entry) => entry.id === line.id)!
    expect(seen.piecesToFollow).toBe(3)
    expect('priceToFollow' in seen).toBe(false)
    for (const entry of designer.lines as Json[]) expect('priceToFollow' in entry).toBe(false)
    // WALL: another customer's buyer opens A's order: refused, and nothing of A's line is in the answer.
    const refused = await call(browsers.other, 'GET', `/portal/sales-orders/${A.so}`)
    expect(refused.status).not.toBe(200)
    expect(JSON.stringify(refused.body ?? {})).not.toContain(line.id)
  })
})
