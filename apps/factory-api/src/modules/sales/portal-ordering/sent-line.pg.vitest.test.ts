import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SENT_LINE_ADDED_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import { OFFICE_DRAFT_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules'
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
import { acceptRequest } from './office'
import { officeAddCustomLine, officeChangeCustomLine, officeRemoveLine } from './office-drafts'

/**
 * owb-of-wf3 — WALK FIX: "+" on a SENT order, as the design (the Owner 2026-11-30 06:11Z, "Follow the design"; prototype core.js:496
 * canEditOrder: the office adds a piece to a draft, a sent or a confirmed order). The office's POST /sales/order-requests/:id/custom-lines
 * on a SENT request (office-drafts.ts officeAddCustomLine → requests.ts addSentLine), with the confirmed order's right (writer.ts
 * officeAddLineWriter: access.ts assertSees + orders.manage) and its guards; the database's last word (…_owb_wf3_sent_line_guards).
 * On the local stack, through the real app and the real portal sign-in by code: the factory-db seeds up to pricing (the brand SEED-C1
 * = P1, its own label SEED-JKT-02 on the base list), its portal and another customer's on; P1's buyer, the other customer's buyer; the
 * office through the module's functions. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs portal-ordering/sent-line`.
 *
 *   - ALLOWED with the right: the office adds a described line to P1's SENT order — the order stays SENT under its number, only its
 *     version moves; the audit row is SENT_LINE_ADDED_ACTION (the office), never "saved by" on the sent request
 *   - THE CUSTOMER sees its own new line: its order (GET /portal/order-requests/:id) holds it; its log reads "Lines added" by "The
 *     factory" (the ONE faces allow-list), never a name
 *   - BRAND WALL: customer B never reads A's order, its new line or its log (404), and its own sheet never names it; an office person
 *     limited to customer B gets "not found" on A's order (404), as a wrong id
 *   - REFUSED without the right: orders.view only → 403; the designer scope (on-the-order.ts): a designer not on the order → 404; on it
 *     but without orders.manage → 403; on it with orders.manage → allowed (the confirmed order's right exactly)
 *   - GUARDS: the customer's own price (400, the money wall), a stale version (409); owb-of-wf5 moved these to the new truth (the
 *     Owner's "Follow the design": the office edits a sent order's cells and takes a line out): the new line takes its sizes (was:
 *     400 "typed in the Confirm window"), the office changes and takes out its own new line (was: 409, OFFICE_DRAFT_WORDS.SENT),
 *     the database lets the office change a sent line's note and add a size row (was: refused) and still refuses a DELETE and a new
 *     line with a price; a confirmed request takes no line (409)
 *   - the Confirm maps the added line into the order (it is the customer's request's line like any other)
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owb-of-wf3-sent-line'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const styleId = (code: string) => one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, code]).then((row) => row.id)
const colourwayId = (style: string, code: string) => one<{ id: string }>('SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = $3', [T, style, code]).then((row) => row.id)

const people = { buyer: 'bea.buyer@sent-line.example.com', other: 'oskar.buyer@sent-line-two.example.com' }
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

const call = (browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown): Promise<Answer> => browser.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

const officeId = newId()
const designerId = newId()
const officeAs = (permissions: string[], parties: 'all' | string[] = 'all', actorId: string = officeId) =>
  callerFor(h.database, { audience: 'office', tenantId: T, actorId, requestId: newId(), grants: [{ permissions: permissions as never, companies: 'all', sites: 'all', parties }] }) as never
const manager = () => officeAs(['orders.view', 'orders.manage'])
/** The thrown error's code (a DomainError's: forbidden, not_found, validation_failed, conflict, invalid_state) and words, or null. */
async function thrown(work: Promise<unknown>): Promise<{ kind: string; message: string } | null> {
  try {
    await work
    return null
  } catch (error) {
    const domain = error as { code?: string; message: string }
    return { kind: domain.code ?? 'error', message: domain.message }
  }
}

let jkt02: string, blk02: string, red02: string

/** A sent order of P1 with one catalogue line (SEED-JKT-02 black, 2 × 50), its record after the send. */
async function sentOrder(subject: string): Promise<Json> {
  const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject }, 201)
  const url = `/portal/order-requests/${made.request.id}`
  const added = await ok(browsers.buyer, 'POST', `${url}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }] }] })
  const sent = (await ok(browsers.buyer, 'POST', `${url}/send`, { version: added.request.version })).request
  // owr-s2-9c (the portal series wall; pin moved from the portal's `number`): the portal reads no RQ- number; the office's is the row's.
  expect(sent.number).toBeNull()
  return { ...sent, number: (await one<{ number: string }>('SELECT number FROM "PortalOrderRequest" WHERE id = $1', [sent.id])).number }
}
const EXTRA = { description: 'Made-up extra rain jacket', quantity: 2 }

beforeAll(async () => {
  h = await startHarness('owb_of_wf3_sent_line')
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
    for (const [id, email, name] of [
      [officeId, 'sam.sales@sent-line.example.com', 'Made-up Sam Sales'],
      [designerId, 'dina.designer@sent-line.example.com', 'Made-up Dina Designer'],
    ] as const)
      await client.user.create({ data: { id, email, displayName: name, locale: 'en', status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  // The office's decisions (callerFor) run on the real clock: the harness just behind it (a decision is never before the send).
  h.clock.set(new Date(Date.now() - 2_000))
  jkt02 = await styleId('SEED-JKT-02')
  blk02 = await colourwayId(jkt02, 'BLK')
  red02 = await colourwayId(jkt02, 'RED')
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owb-of-wf3: the office adds a piece to a SENT order', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('allowed with orders.manage: the order stays SENT under its number, one line more, only its version moved; the audit names the office', async () => {
    const sent = await sentOrder('Made-up sent order, one more piece')
    const before = await one(`SELECT status::text AS status, number, version, "lastEditedById" AS "editedBy", "lastEditedAt" AS "editedAt" FROM "PortalOrderRequest" WHERE id = $1`, [sent.id])
    const answer = (await officeAddCustomLine(h.app, manager(), sent.id, { version: sent.version, line: EXTRA })) as Json
    expect(answer.request.status).toBe('SENT')
    expect(answer.request.number).toBe(sent.number)
    expect(answer.request.version).toBe(sent.version + 1)
    const added = (answer.request.customLines as Json[]).find((line) => line.description === EXTRA.description)!
    expect(added).toMatchObject({ kind: 'DESCRIBED', quantity: 2, sizes: [] })
    const after = await one(`SELECT status::text AS status, number, version, "lastEditedById" AS "editedBy", "lastEditedAt" AS "editedAt" FROM "PortalOrderRequest" WHERE id = $1`, [sent.id])
    expect(after).toEqual({ ...before, version: before.version + 1 })
    const audit = await admin(`SELECT audience::text AS audience, "actorId" AS actor, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'PortalOrderRequest' AND "recordId" = $2 AND action = $3`, [T, sent.id, SENT_LINE_ADDED_ACTION])
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ audience: 'OFFICE', actor: officeId, after: { added: added.id, afterSend: true, kind: 'DESCRIBED' } })
    // no price of either side on the office's line (the money wall; the factory's price is the order's, made at Confirm)
    expect(await one(`SELECT "brandUnitPrice" AS own, "unitPriceShown" AS shown FROM "PortalOrderRequestLine" WHERE id = $1`, [added.id])).toEqual({ own: null, shown: null })
  })

  it('the customer sees its own new line on its order, and its log says "Lines added" by "The factory"; customer B reads nothing of it', async () => {
    const sent = await sentOrder('Made-up sent order the customer reads')
    const answer = (await officeAddCustomLine(h.app, manager(), sent.id, { version: sent.version, line: EXTRA })) as Json
    const addedId = (answer.request.customLines as Json[]).find((line) => line.description === EXTRA.description)!.id as string
    // A: its own order holds the line (the same request: its order page, sheet and lines read it)
    const own = await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.id}`)
    expect(own.request.status).toBe('SENT')
    expect((own.request.customLines as Json[]).map((line) => line.id)).toContain(addedId)
    const log = (await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.id}/log?limit=100`)).rows as Json[]
    const row = log.find((entry) => entry.action === 'LINES_ADDED' && entry.who?.face === 'THE_FACTORY')
    expect(row, JSON.stringify(log)).toBeTruthy()
    expect(row!.who).toEqual({ face: 'THE_FACTORY', name: null, departmentNo: null })
    expect(JSON.stringify(log)).not.toContain('Made-up Sam Sales')
    // B: never A's order, its line or its log; its own sheet never names it
    expect((await call(browsers.other, 'GET', `/portal/order-requests/${sent.id}`)).status).toBe(404)
    expect((await call(browsers.other, 'GET', `/portal/order-requests/${sent.id}/log`)).status).toBe(404)
    const theirs = await ok(browsers.other, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')
    expect(JSON.stringify(theirs)).not.toContain(sent.id)
    expect(JSON.stringify(theirs)).not.toContain(addedId)
    expect(JSON.stringify(theirs)).not.toContain(EXTRA.description)
  })

  it('refused without the right: orders.view only 403; an office person limited to customer B 404 (the brand wall, as a wrong id)', async () => {
    const sent = await sentOrder('Made-up sent order out of reach')
    expect(await thrown(officeAddCustomLine(h.app, officeAs(['orders.view']), sent.id, { version: sent.version, line: EXTRA }))).toMatchObject({ kind: 'forbidden' })
    const outOfReach = await thrown(officeAddCustomLine(h.app, officeAs(['orders.view', 'orders.manage'], [world.partyId]), sent.id, { version: sent.version, line: EXTRA }))
    expect(outOfReach?.message).toMatch(/not found/)
    expect(outOfReach?.message).not.toContain(sent.number)
    expect(await one(`SELECT count(*)::int AS n FROM "PortalOrderRequestLine" WHERE "requestId" = $1`, [sent.id])).toEqual({ n: 1 })
  })

  it('the designer scope (on-the-order.ts), as on a confirmed order: not on it 404; on it without orders.manage 403; on it with orders.manage allowed', async () => {
    const sent = await sentOrder('Made-up sent order with the designer')
    const designer = (permissions: string[]) => officeAs(permissions, 'all', designerId)
    expect((await thrown(officeAddCustomLine(h.app, designer(['orders.view.own', 'orders.manage']), sent.id, { version: sent.version, line: EXTRA })))?.message).toMatch(/not found/)
    await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, version, "createdAt", "updatedAt") VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'CHOSE', 1, now(), now())`, [newId(), T, sent.id, designerId])
    expect(await thrown(officeAddCustomLine(h.app, designer(['orders.view.own']), sent.id, { version: sent.version, line: EXTRA }))).toMatchObject({ kind: 'forbidden' })
    const answer = (await officeAddCustomLine(h.app, designer(['orders.view.own', 'orders.manage']), sent.id, { version: sent.version, line: EXTRA })) as Json
    expect((answer.request.customLines as Json[]).some((line) => line.description === EXTRA.description)).toBe(true)
  })

  it('guards: never the customer’s own price, a stale version 409; owb-of-wf5: its sizes taken, the office changes its own new line; a confirmed one takes no line', async () => {
    const sent = await sentOrder('Made-up sent order, the guards')
    expect((await thrown(officeAddCustomLine(h.app, manager(), sent.id, { version: sent.version, line: { ...EXTRA, brandUnitPrice: '10' } })))?.message).toBe(OFFICE_DRAFT_WORDS.OWN_PRICE.en)
    expect(await thrown(officeAddCustomLine(h.app, manager(), sent.id, { version: sent.version - 1, line: EXTRA }))).toMatchObject({ kind: 'conflict' })
    // owb-of-wf5 (moved: was 400 OFFICE_DRAFT_WORDS.SENT_SIZES "typed in the Confirm window"): the new line takes its sizes.
    const sized = (await officeAddCustomLine(h.app, manager(), sent.id, { version: sent.version, line: { description: 'Made-up sized rain jacket', sizing: 'STANDARD', sizes: [{ size: '50', quantity: 1 }] } })) as Json
    const sizedLine = (sized.request.customLines as Json[]).find((line) => line.description === 'Made-up sized rain jacket')!
    expect(sizedLine).toMatchObject({ sizes: [{ size: '50', quantity: 1 }] })
    const answer = (await officeAddCustomLine(h.app, manager(), sent.id, { version: sized.request.version, line: EXTRA })) as Json
    const added = (answer.request.customLines as Json[]).find((line) => line.description === EXTRA.description)!
    // owb-of-wf5 (moved: was 409 OFFICE_DRAFT_WORDS.SENT): the office changes and takes out its own new line on a sent order.
    const changed = (await officeChangeCustomLine(h.app, manager(), sent.id, added.id, { version: answer.request.version, quantity: 3 })) as Json
    expect((changed.request.customLines as Json[]).find((line) => line.id === added.id)).toMatchObject({ quantity: 3 })
    // The database's last word (…_owb_wf3_sent_line_guards; owb-of-wf5 …_owb_wf5_sent_edit_guards): the office runtime changes a sent
    // line's note and adds a size row now (moved: was refused), deletes no line and adds none with a price; the customer's portal adds
    // none either (its wall test: packages/factory-db customer-page D6).
    const asOffice = <R>(work: (client: any) => Promise<R>) => h.database.withScope({ audience: 'office', tenantId: T, actorId: officeId }, work)
    await asOffice((client) => client.portalOrderRequestLine.update({ where: { id: added.id }, data: { note: 'Made-up later note', version: { increment: 1 } }, select: { id: true } }))
    await expect(asOffice((client) => client.portalOrderRequestLine.delete({ where: { id: added.id }, select: { id: true } }))).rejects.toThrow(/change only while it is a DRAFT/)
    await asOffice((client) => client.portalOrderRequestSize.create({ data: { id: newId(), partyId: P1, lineId: sizedLine.id, size: '52', quantity: 1, createdById: officeId, createdAt: new Date(), updatedAt: new Date() }, select: { id: true } }))
    await expect(asOffice((client) => client.portalOrderRequestLine.create({ data: { id: newId(), partyId: P1, requestId: sent.id, seq: 9, kind: 'DESCRIBED', description: 'Made-up priced line', brandUnitPrice: '10', createdById: officeId, createdAt: new Date(), updatedAt: new Date() }, select: { id: true } }))).rejects.toThrow(/change only while it is a DRAFT/)
    expect(await one(`SELECT note, quantity FROM "PortalOrderRequestLine" WHERE id = $1`, [added.id])).toEqual({ note: 'Made-up later note', quantity: 3 })
    expect(await one(`SELECT count(*)::int AS n FROM "PortalOrderRequestLine" WHERE "requestId" = $1`, [sent.id])).toEqual({ n: 3 })
    // the office's sized new line taken out again (two others stay live)
    const out = (await officeRemoveLine(h.app, manager(), sent.id, sizedLine.id, await one<{ version: number }>(`SELECT version FROM "PortalOrderRequest" WHERE id = $1`, [sent.id]).then((row) => row.version))) as Json
    expect((out.request.customLines as Json[]).map((line) => line.id)).not.toContain(sizedLine.id)
    // The Confirm maps the added line into the order like any line of the request; then the order takes no line here (409).
    const current = await one<{ version: number }>(`SELECT version FROM "PortalOrderRequest" WHERE id = $1`, [sent.id])
    await acceptRequest(manager(), sent.id, { version: current.version, as: 'ORDER', map: [{ lineId: added.id, into: [{ styleId: jkt02, colourwayId: red02, sizes: [{ size: '50', quantity: 2 }] }] }] } as never)
    const decided = await one<{ status: string; version: number; order: string | null }>(`SELECT status::text AS status, version, "salesOrderId" AS order FROM "PortalOrderRequest" WHERE id = $1`, [sent.id])
    expect(decided.status).toBe('ACCEPTED')
    expect(decided.order).not.toBeNull()
    const late = await thrown(officeAddCustomLine(h.app, manager(), sent.id, { version: decided.version, line: EXTRA }))
    expect(late?.kind).toMatch(/invalid_state|conflict/)
  })
})
