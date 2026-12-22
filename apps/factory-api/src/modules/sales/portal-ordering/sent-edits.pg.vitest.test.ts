import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SENT_HEADER_CHANGED_ACTION, SENT_LINE_CHANGED_ACTION, SENT_LINE_PUT_BACK_ACTION, SENT_LINE_REMOVED_ACTION, SENT_PEOPLE_CHANGED_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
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
import { officeSaveRows } from './rows'
import { officeAddCustomLine, officeChangeCustomLine, officeChangeHeader, officeChangeLine, officePutBackLine, officeRemoveLine } from './office-drafts'

/**
 * owb-of-wf5 — WALK FIX: cell edits + take-out on a SENT office order, as the design (the Owner 2026-11-30, "Follow the design";
 * prototype core.js:496 canEditOrder — the office edits a draft, a sent or a confirmed order; sheet.js `can`: subject, wanted, product,
 * material, sizes, pieces; rec.js mayOut / oplus.js lineRemove: take-out on draft · sent, never the last line). The office's routes
 * on a SENT request (office-drafts.ts officeChangeLine / officeChangeCustomLine / officeRemoveLine / officeChangeHeader → requests.ts
 * editableRequest + onEdit), with the confirmed order's right (writer.ts officeAddLineWriter: access.ts assertSees + orders.manage);
 * the database's last word (…_owb_wf5_sent_edit_guards). On the local stack, through the real app and the real portal sign-in by
 * code: the factory-db seeds up to pricing (the brand SEED-C1 = P1, its own label SEED-JKT-02 on the base list), its portal and
 * another customer's on; P1's buyer, the other customer's buyer; the office through the module's functions. Every name and number is
 * made up. Run with `node scripts/factory/run-pg-tests.mjs portal-ordering/sent-edits`.
 *
 *   - ALLOWED with the right: the office changes a sent catalogue line's sizes and note, a sent described line's pieces, the order's
 *     subject and wanted day, and takes a line out — the order stays SENT under its number, only its version moves (no "saved by"),
 *     the price it was shown stays; the audit rows are SENT_LINE_CHANGED_ACTION / SENT_LINE_REMOVED_ACTION / SENT_HEADER_CHANGED_ACTION
 *     by the office; anything else of the head: 400 in words
 *   - THE CUSTOMER sees each change honestly: its order holds the new sizes, note, pieces, subject and day, the line taken out is gone;
 *     its log reads "Line changed" and "Line taken out" by "The factory" (the ONE faces allow-list), never a name, and no row of the
 *     head (the design's "Subject" / "Wanted date" are not the customer's log)
 *   - BRAND WALL: customer B never reads A's order or its log (404), its own sheet never names it; an office person limited to customer
 *     B gets "not found" (404), as a wrong id
 *   - REFUSED without the right: orders.view only → 403 on each route; the designer scope (on-the-order.ts): not on it → 404; on it
 *     without orders.manage → 403; on it with orders.manage → allowed (the confirmed order's right exactly)
 *   - GUARDS: never the last line (409, the design's words), never the customer's own price (400, the money wall), a stale version
 *     (409); the customer's portal still changes no sent line; the database lets the office change a live sent line's cells, its size
 *     rows, the subject and the day — never a price, the line's place, a line taken out, a DELETE, another head column; once confirmed,
 *     nothing (409)
 *   - PUT IT BACK (session 2 PR 4; …_s2_sent_lines_guards): the office puts a line it took out of a SENT order back, as it was; the
 *     office's read lists it (`removedLines`), the customer's never; the customer's log says "Line put back" by "The factory"; the
 *     customer's portal puts none back on a SENT order (409; the database by the role's name), and nothing else changes with it
 *   - PEOPLE BY NUMBER (session 2 PR 4): the office types another number on a SENT made-to-measure row; people nobody named come and go, a
 *     named one never (the row is refused and says who); the customer's log says "People changed", 3 → 5, by "The factory", with no name
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owb-of-wf5-sent-edits'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const styleId = (code: string) => one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, code]).then((row) => row.id)
const colourwayId = (style: string, code: string) => one<{ id: string }>('SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = $3', [T, style, code]).then((row) => row.id)

const people = { buyer: 'bea.buyer@sent-edits.example.com', other: 'oskar.buyer@sent-edits-two.example.com' }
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

const call = (browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<Answer> => browser.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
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

let jkt02: string, blk02: string

/** A sent order of P1 with one catalogue line (SEED-JKT-02 black, 2 × 50, shown at today's price), its record after the send. */
async function sentOrder(subject: string): Promise<Json> {
  const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject }, 201)
  const url = `/portal/order-requests/${made.request.id}`
  const added = await ok(browsers.buyer, 'POST', `${url}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }] }] })
  return (await ok(browsers.buyer, 'POST', `${url}/send`, { version: added.request.version })).request
}
/** The sent order's catalogue line (its id) and a described line the office added to it (wf3's "+"), with the request's version now. */
async function sentWithTwoLines(subject: string): Promise<{ id: string; number: string; catalogue: string; extra: string; version: number }> {
  const sent = await sentOrder(subject)
  const catalogue = (sent.lines as Json[])[0]!.id as string
  const answer = (await officeAddCustomLine(h.app, manager(), sent.id, { version: sent.version, line: EXTRA })) as Json
  const extra = (answer.request.customLines as Json[]).find((line) => line.description === EXTRA.description)!.id as string
  // owr-f1-s2 (pin moved): "its number" is the office's RQ- — the office's answer reads it; the customer's send answer says none
  // (the portal series wall, owr-s2-9c #2353; its own "Your order n" since owr-s2-22 #2391).
  expect(sent).toMatchObject({ number: null, yourNumber: { seq: expect.any(Number) } })
  expect(answer.request.number).toMatch(/^RQ-\d{4,}$/)
  return { id: sent.id, number: answer.request.number as string, catalogue, extra, version: answer.request.version }
}
const versionOf = (requestId: string) => one<{ version: number }>(`SELECT version FROM "PortalOrderRequest" WHERE id = $1`, [requestId]).then((row) => row.version)
const EXTRA = { description: 'Made-up extra rain jacket', quantity: 2 }
const HEAD = `SELECT status::text AS status, number, "lastEditedById" AS "editedBy", "lastEditedAt" AS "editedAt" FROM "PortalOrderRequest" WHERE id = $1`

beforeAll(async () => {
  h = await startHarness('owb_wf5_sent_edits')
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
      [officeId, 'sam.sales@sent-edits.example.com', 'Made-up Sam Sales'],
      [designerId, 'dina.designer@sent-edits.example.com', 'Made-up Dina Designer'],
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
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owb-of-wf5: the office edits a SENT order’s cells and takes a line out', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('allowed with orders.manage: sizes, note, pieces, subject and day, a line out — SENT under its number, only its version moved, the price shown kept', async () => {
    const sent = await sentWithTwoLines('Made-up sent order, edited by the office')
    const before = await one(HEAD, [sent.id])
    const shownBefore = await one(`SELECT "unitPriceShown"::text AS shown, "brandUnitPrice"::text AS own FROM "PortalOrderRequestLine" WHERE id = $1`, [sent.catalogue])
    // a catalogue line's sizes and note
    let answer = (await officeChangeLine(h.app, manager(), sent.id, sent.catalogue, { version: sent.version, sizes: [{ size: '50', quantity: 4 }], note: 'Made-up: the long sleeves' })) as Json
    expect(answer.request).toMatchObject({ status: 'SENT', number: sent.number, version: sent.version + 1 })
    expect((answer.request.lines as Json[]).find((line) => line.id === sent.catalogue)).toMatchObject({ sizes: [{ size: '50', quantity: 4 }], note: 'Made-up: the long sleeves' })
    expect(await one(`SELECT "unitPriceShown"::text AS shown, "brandUnitPrice"::text AS own FROM "PortalOrderRequestLine" WHERE id = $1`, [sent.catalogue])).toEqual(shownBefore)
    // a described line's pieces
    answer = (await officeChangeCustomLine(h.app, manager(), sent.id, sent.extra, { version: answer.request.version, quantity: 5 })) as Json
    expect((answer.request.customLines as Json[]).find((line) => line.id === sent.extra)).toMatchObject({ quantity: 5 })
    // the head's two cells
    answer = (await officeChangeHeader(h.app, manager(), sent.id, { version: answer.request.version, subject: 'Made-up renamed sent order', requestedDate: '2099-03-31' })) as Json
    expect(answer.request).toMatchObject({ status: 'SENT', subject: 'Made-up renamed sent order', requestedDate: '2099-03-31' })
    // a line out (two live lines: the take-out is allowed)
    answer = (await officeRemoveLine(h.app, manager(), sent.id, sent.extra, answer.request.version)) as Json
    expect((answer.request.customLines as Json[]).map((line) => line.id)).not.toContain(sent.extra)
    expect(answer.request).toMatchObject({ status: 'SENT', number: sent.number, version: sent.version + 4 })
    // nothing else of the request moved (no "saved by" on a sent request)
    expect(await one(HEAD, [sent.id])).toEqual(before)
    const audit = await admin(`SELECT action, audience::text AS audience, "actorId" AS actor FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'PortalOrderRequest' AND "recordId" = $2 AND action = ANY($3)`, [T, sent.id, [SENT_LINE_CHANGED_ACTION, SENT_LINE_REMOVED_ACTION, SENT_HEADER_CHANGED_ACTION]])
    expect(audit.map((row) => row.action as string).sort()).toEqual([SENT_LINE_CHANGED_ACTION, SENT_LINE_CHANGED_ACTION, SENT_HEADER_CHANGED_ACTION, SENT_LINE_REMOVED_ACTION].sort())
    expect(audit.every((row) => row.audience === 'OFFICE' && row.actor === officeId)).toBe(true)
    // anything else of the head is the Confirm window's (400 in words); nothing written
    const head = await thrown(officeChangeHeader(h.app, manager(), sent.id, { version: answer.request.version, note: 'Made-up later words' }))
    expect(head).toMatchObject({ kind: 'validation_failed', message: OFFICE_DRAFT_WORDS.SENT_HEADER.en })
    expect(await versionOf(sent.id)).toBe(answer.request.version)
  })

  it('the customer sees each change on its order, and its log says "Line changed" / "Line taken out" by "The factory" — no head row; customer B reads nothing', async () => {
    const sent = await sentWithTwoLines('Made-up sent order the customer reads')
    let answer = (await officeChangeLine(h.app, manager(), sent.id, sent.catalogue, { version: sent.version, sizes: [{ size: '50', quantity: 3 }] })) as Json
    answer = (await officeChangeHeader(h.app, manager(), sent.id, { version: answer.request.version, subject: 'Made-up subject by the factory' })) as Json
    answer = (await officeRemoveLine(h.app, manager(), sent.id, sent.extra, answer.request.version)) as Json
    // A: its own order holds the change (the same request: its order page, sheet and lines read it)
    const own = await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.id}`)
    expect(own.request).toMatchObject({ status: 'SENT', subject: 'Made-up subject by the factory' })
    expect((own.request.lines as Json[]).find((line) => line.id === sent.catalogue)).toMatchObject({ sizes: [expect.objectContaining({ size: '50', quantity: 3 })] })
    expect((own.request.customLines as Json[]).map((line) => line.id)).not.toContain(sent.extra)
    const log = (await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.id}/log?limit=100`)).rows as Json[]
    for (const action of ['LINE_CHANGED', 'LINE_TAKEN_OUT']) {
      const row = log.find((entry) => entry.action === action)
      expect(row, `${action}: ${JSON.stringify(log)}`).toBeTruthy()
      expect(row!.who).toEqual({ face: 'THE_FACTORY', name: null, departmentNo: null })
    }
    expect(log.some((entry) => entry.action === 'OTHER')).toBe(false)
    expect(JSON.stringify(log)).not.toContain('Made-up Sam Sales')
    // B: never A's order or its log; its own sheet never names it
    expect((await call(browsers.other, 'GET', `/portal/order-requests/${sent.id}`)).status).toBe(404)
    expect((await call(browsers.other, 'GET', `/portal/order-requests/${sent.id}/log`)).status).toBe(404)
    const theirs = await ok(browsers.other, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')
    expect(JSON.stringify(theirs)).not.toContain(sent.id)
    expect(JSON.stringify(theirs)).not.toContain('Made-up subject by the factory')
  })

  it('refused without the right: orders.view only 403 on each route; an office person limited to customer B 404 (the brand wall, as a wrong id); nothing written', async () => {
    const sent = await sentWithTwoLines('Made-up sent order out of reach')
    const viewer = () => officeAs(['orders.view'])
    expect(await thrown(officeChangeLine(h.app, viewer(), sent.id, sent.catalogue, { version: sent.version, sizes: [{ size: '50', quantity: 9 }] }))).toMatchObject({ kind: 'forbidden' })
    expect(await thrown(officeChangeCustomLine(h.app, viewer(), sent.id, sent.extra, { version: sent.version, quantity: 9 }))).toMatchObject({ kind: 'forbidden' })
    expect(await thrown(officeRemoveLine(h.app, viewer(), sent.id, sent.extra, sent.version))).toMatchObject({ kind: 'forbidden' })
    expect(await thrown(officeChangeHeader(h.app, viewer(), sent.id, { version: sent.version, subject: 'Made-up no' }))).toMatchObject({ kind: 'forbidden' })
    const limited = () => officeAs(['orders.view', 'orders.manage'], [world.partyId])
    for (const work of [
      officeChangeLine(h.app, limited(), sent.id, sent.catalogue, { version: sent.version, sizes: [{ size: '50', quantity: 9 }] }),
      officeRemoveLine(h.app, limited(), sent.id, sent.extra, sent.version),
      officeChangeHeader(h.app, limited(), sent.id, { version: sent.version, subject: 'Made-up no' }),
    ]) {
      const outOfReach = await thrown(work)
      expect(outOfReach?.message).toMatch(/not found/)
      expect(outOfReach?.message).not.toContain(sent.number)
    }
    expect(await versionOf(sent.id)).toBe(sent.version)
    expect(await one(`SELECT count(*)::int AS n FROM "PortalOrderRequestLine" WHERE "requestId" = $1 AND "removedAt" IS NULL`, [sent.id])).toEqual({ n: 2 })
  })

  it('the designer scope (on-the-order.ts), as on a confirmed order: not on it 404; on it without orders.manage 403; on it with orders.manage allowed', async () => {
    const sent = await sentWithTwoLines('Made-up sent order with the designer')
    const designer = (permissions: string[]) => officeAs(permissions, 'all', designerId)
    expect((await thrown(officeChangeCustomLine(h.app, designer(['orders.view.own', 'orders.manage']), sent.id, sent.extra, { version: sent.version, quantity: 3 })))?.message).toMatch(/not found/)
    await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, version, "createdAt", "updatedAt") VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'CHOSE', 1, now(), now())`, [newId(), T, sent.id, designerId])
    expect(await thrown(officeChangeCustomLine(h.app, designer(['orders.view.own']), sent.id, sent.extra, { version: sent.version, quantity: 3 }))).toMatchObject({ kind: 'forbidden' })
    const answer = (await officeChangeCustomLine(h.app, designer(['orders.view.own', 'orders.manage']), sent.id, sent.extra, { version: sent.version, quantity: 3 })) as Json
    expect((answer.request.customLines as Json[]).find((line) => line.id === sent.extra)).toMatchObject({ quantity: 3 })
  })

  it('guards: never the last line, never her own price, a stale version 409; her portal changes no sent line; the database’s last word; once confirmed, nothing', async () => {
    const sent = await sentWithTwoLines('Made-up sent order, the guards')
    // the money wall (before) and a stale version (the colleague named)
    expect((await thrown(officeChangeLine(h.app, manager(), sent.id, sent.catalogue, { version: sent.version, brandUnitPrice: '10' } as never)))?.message).toBe(OFFICE_DRAFT_WORDS.OWN_PRICE.en)
    expect(await thrown(officeChangeCustomLine(h.app, manager(), sent.id, sent.extra, { version: sent.version - 1, quantity: 4 }))).toMatchObject({ kind: 'conflict' })
    // never the last line: one out, then the last one stays (409, the design's words)
    const out = (await officeRemoveLine(h.app, manager(), sent.id, sent.extra, sent.version)) as Json
    expect(await thrown(officeRemoveLine(h.app, manager(), sent.id, sent.catalogue, out.request.version))).toMatchObject({ kind: 'invalid_state', message: OFFICE_DRAFT_WORDS.SENT_LAST_LINE.en })
    expect(await one(`SELECT "removedAt" IS NULL AS live FROM "PortalOrderRequestLine" WHERE id = $1`, [sent.catalogue])).toEqual({ live: true })
    // the customer's portal still changes no sent line (it withdraws the order or asks)
    expect((await call(browsers.buyer, 'PUT', `/portal/order-requests/${sent.id}/lines/${sent.catalogue}`, { version: out.request.version, sizes: [{ size: '50', quantity: 1 }] })).status).toBe(409)
    // the database (…_owb_wf5_sent_edit_guards): the office runtime changes a live sent line's cells and its size rows, the subject and
    // the day — never a price, the line's place, a line taken out, a DELETE, another column of the head; the customer's portal nothing
    const asOffice = <R>(work: (client: any) => Promise<R>) => h.database.withScope({ audience: 'office', tenantId: T, actorId: officeId }, work)
    const asPartner = <R>(work: (client: any) => Promise<R>) => h.database.withScope({ audience: 'partner', tenantId: T, actorId: newId(), partyId: P1 }, work)
    await asOffice((client) => client.portalOrderRequestLine.update({ where: { id: sent.catalogue }, data: { note: 'Made-up office note', version: { increment: 1 } }, select: { id: true } }))
    await asOffice((client) => client.portalOrderRequestSize.create({ data: { id: newId(), partyId: P1, lineId: sent.catalogue, size: '52', quantity: 1, createdById: officeId, createdAt: new Date(), updatedAt: new Date() }, select: { id: true } }))
    for (const data of [{ unitPriceShown: '1' }, { brandUnitPrice: '1' }, { seq: 9 }, { handUnitPrice: '1', note: 'Made-up both' }]) {
      await expect(asOffice((client) => client.portalOrderRequestLine.update({ where: { id: sent.catalogue }, data: { ...data, version: { increment: 1 } }, select: { id: true } })), JSON.stringify(data)).rejects.toThrow(/change only while it is a DRAFT/)
    }
    // s2-sent-lines: put back with another cell in the same write is refused, for the office too; the portal's role puts none back at all
    await expect(asOffice((client) => client.portalOrderRequestLine.update({ where: { id: sent.extra }, data: { removedAt: null, removedById: null, note: 'Made-up with a note', version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/change only while it is a DRAFT/)
    await expect(asOffice((client) => client.portalOrderRequestLine.update({ where: { id: sent.extra }, data: { removedAt: null, version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/change only while it is a DRAFT/)
    await expect(asPartner((client) => client.portalOrderRequestLine.update({ where: { id: sent.extra }, data: { removedAt: null, removedById: null, version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/which is SENT, is put back by the factory only/)
    await expect(asOffice((client) => client.portalOrderRequestLine.update({ where: { id: sent.extra }, data: { note: 'Made-up on a line taken out', version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/change only while it is a DRAFT/)
    await expect(asOffice((client) => client.portalOrderRequestLine.delete({ where: { id: sent.catalogue }, select: { id: true } }))).rejects.toThrow(/change only while it is a DRAFT/)
    await asOffice((client) => client.portalOrderRequest.update({ where: { id: sent.id }, data: { subject: 'Made-up subject by the database', version: { increment: 1 } }, select: { id: true } }))
    await expect(asOffice((client) => client.portalOrderRequest.update({ where: { id: sent.id }, data: { note: 'Made-up later words', version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/\(SENT → SENT\) changes only styleIds, pictureFileId, pictureSetAt, pictureSetById, version, updatedAt, subject, requestedDate/)
    expect(await one(`SELECT note, "unitPriceShown" IS NOT NULL AS shown FROM "PortalOrderRequestLine" WHERE id = $1`, [sent.catalogue])).toEqual({ note: 'Made-up office note', shown: true })
    expect(await admin(`SELECT size, quantity FROM "PortalOrderRequestSize" WHERE "lineId" = $1 ORDER BY size`, [sent.catalogue])).toEqual([{ size: '50', quantity: 2 }, { size: '52', quantity: 1 }])
  })

  it('s2-sent-lines: the office puts a line it took out of a sent order back as it was; the customer reads it on its order and in its log, and puts none back itself', async () => {
    const sent = await sentWithTwoLines('Made-up sent order, a line put back')
    // The office takes it out after the send (the harness clock does not run by itself: a take-out at the send's very instant is the
    // Send's own drop of empty rows, which never comes back).
    h.clock.advance(1_000)
    const line = () => one(`SELECT quantity, description, seq, "removedAt" IS NULL AS live, "removedById" AS by FROM "PortalOrderRequestLine" WHERE id = $1`, [sent.extra])
    const before = await line()
    const out = (await officeRemoveLine(h.app, manager(), sent.id, sent.extra, sent.version)) as Json
    // the office reads it, to put back; the customer's read of its sent order never lists it, and its own put back is refused
    expect(out.request.removedLines).toEqual([expect.objectContaining({ id: sent.extra, words: EXTRA.description })])
    expect((await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.id}`)).request.removedLines).toEqual([])
    expect((await call(browsers.buyer, 'POST', `/portal/order-requests/${sent.id}/lines/${sent.extra}/put-back`, { version: out.request.version })).status).toBe(409)
    // the same walls as the take-out: view only 403, limited to customer B not found, a stale version 409
    expect(await thrown(officePutBackLine(h.app, officeAs(['orders.view']), sent.id, sent.extra, out.request.version))).toMatchObject({ kind: 'forbidden' })
    expect((await thrown(officePutBackLine(h.app, officeAs(['orders.view', 'orders.manage'], [world.partyId]), sent.id, sent.extra, out.request.version)))?.message).toMatch(/not found/)
    expect(await thrown(officePutBackLine(h.app, manager(), sent.id, sent.extra, sent.version))).toMatchObject({ kind: 'conflict' })
    const back = (await officePutBackLine(h.app, manager(), sent.id, sent.extra, out.request.version)) as Json
    expect(back.request).toMatchObject({ status: 'SENT', version: out.request.version + 1, removedLines: [] })
    expect(await line()).toEqual(before)
    expect((await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.id}`)).request.customLines).toEqual([expect.objectContaining({ id: sent.extra, quantity: EXTRA.quantity })])
    // once on the order there is nothing to put back (409)
    expect(await thrown(officePutBackLine(h.app, manager(), sent.id, sent.extra, back.request.version))).toMatchObject({ kind: 'invalid_state' })
    const audit = await admin(`SELECT audience::text AS audience, "actorId" AS actor, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2 AND action = $3`, [T, sent.id, SENT_LINE_PUT_BACK_ACTION])
    expect(audit).toEqual([{ audience: 'OFFICE', actor: officeId, after: expect.objectContaining({ lineId: sent.extra, line: EXTRA.description }) }])
    const log = (await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.id}/log?limit=100`)).rows as Json[]
    expect(log.find((entry) => entry.action === 'LINE_PUT_BACK')).toMatchObject({ who: { face: 'THE_FACTORY', name: null }, subject: { kind: 'LINE', label: String(before.seq) }, to: { kind: 'TEXT', text: EXTRA.description } })
  })

  it('s2-sent-lines: a line the customer took out of its own draft before the send is not the office’s to put back: not listed, and not found by its address; nor an empty row the send dropped', async () => {
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject: 'Made-up order, a line out before the send' }, 201)
    const url = `/portal/order-requests/${made.request.id}`
    const added = await ok(browsers.buyer, 'POST', `${url}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }] }] })
    const described = await ok(browsers.buyer, 'POST', `${url}/custom-lines`, { version: added.request.version, line: EXTRA })
    const outId = (described.request.customLines as Json[])[0]!.id as string
    const out = await browsers.buyer.send('DELETE', `${url}/lines/${outId}?version=${described.request.version}`)
    expect((out.body as Json).request.removedLines).toHaveLength(1)
    const empty = await ok(browsers.buyer, 'PUT', `${url}/rows`, { version: (out.body as Json).request.version, rows: [{ key: 'empty' }] })
    const emptyId = empty.rows[0].lineId as string
    const sent = await ok(browsers.buyer, 'POST', `${url}/send`, { version: empty.request.version })
    const read = (await officeChangeLine(h.app, manager(), sent.request.id, (sent.request.lines as Json[])[0]!.id, { version: sent.request.version, note: 'Made-up office note' })) as Json
    expect(read.request.removedLines).toEqual([])
    for (const lineId of [outId, emptyId]) {
      expect(await one(`SELECT "removedAt" IS NULL AS live FROM "PortalOrderRequestLine" WHERE id = $1`, [lineId])).toEqual({ live: false })
      expect(await thrown(officePutBackLine(h.app, manager(), sent.request.id, lineId, read.request.version))).toMatchObject({ kind: 'not_found', message: 'Line not found.' })
      expect(await one(`SELECT "removedAt" IS NULL AS live FROM "PortalOrderRequestLine" WHERE id = $1`, [lineId])).toEqual({ live: false })
    }
    expect((await one(`SELECT version FROM "PortalOrderRequest" WHERE id = $1`, [sent.request.id])).version).toBe(read.request.version)
  })

  it('s2-sent-lines: the office changes how many people a sent made-to-measure row is for; the customer reads from → to; a named person never goes', async () => {
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject: 'Made-up sent order, made to measure' }, 201)
    const url = `/portal/order-requests/${made.request.id}`
    const typed = await ok(browsers.buyer, 'PUT', `${url}/rows`, { version: made.request.version, rows: [{ key: 'mtm', description: 'Made-up race suits', madeToMeasure: true, pieces: 3 }] })
    const lineId = typed.rows[0].lineId as string
    const people = (typed.request.customLines as Json[])[0]!.people as Json[]
    const named = await ok(browsers.buyer, 'PUT', `${url}/lines/${lineId}/people/${people[0]!.id}`, { version: typed.request.version, name: 'Made-up Mario Rossi' })
    const sent = (await ok(browsers.buyer, 'POST', `${url}/send`, { version: named.request.version })).request as Json
    const names = async () => (await admin(`SELECT name FROM "PortalOrderRequestPerson" WHERE "lineId" = $1 ORDER BY seq`, [lineId])).map((row) => row.name)
    const write = (version: number, pieces: number, as = manager()) => officeSaveRows(h.app, as, sent.id, { version, rows: [{ key: 'mtm', lineId, pieces }] }) as Promise<Json>
    const five = await write(sent.version, 5)
    expect(five.rows).toEqual([{ key: 'mtm', ok: true, lineId }])
    expect(five.request).toMatchObject({ status: 'SENT', version: sent.version + 1 })
    expect(await names()).toEqual(['Made-up Mario Rossi', '', '', '', ''])
    const fewer = await write(five.request.version, 1)
    expect(await names()).toEqual(['Made-up Mario Rossi'])
    // two named people (the second one by the database: nobody names a person after the send) and 1 typed: refused, saying who
    const again = await write(fewer.request.version, 2)
    await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "PortalOrderRequestPerson" SET name = 'Made-up Luca Neri' WHERE "lineId" = '${lineId}' AND name = ''; COMMIT;`)
    const refused = await write(again.request.version, 1)
    expect(refused.rows[0]).toMatchObject({ ok: false, code: 'PEOPLE_NAMED_SENT', words: { en: expect.stringContaining('Made-up Mario Rossi, Made-up Luca Neri') } })
    expect(refused.request.version).toBe(again.request.version)
    expect(await names()).toHaveLength(2)
    // the walls of every office write on a sent order
    expect(await thrown(write(refused.request.version, 4, officeAs(['orders.view'])))).toMatchObject({ kind: 'forbidden' })
    expect((await thrown(write(refused.request.version, 4, officeAs(['orders.view', 'orders.manage'], [world.partyId]))))?.kind).toBe('not_found')
    // one audit row each, counts only; the customer's log: from → to by "The factory", and customer B's none of it
    const audit = await admin(`SELECT before, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2 AND action = $3 ORDER BY before ->> 'people'`, [T, sent.id, SENT_PEOPLE_CHANGED_ACTION])
    expect(audit.map((row) => [row.before.people, row.after.people])).toEqual([[1, 2], [3, 5], [5, 1]])
    expect(JSON.stringify(audit)).not.toContain('Mario')
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2 AND action = $3`, [T, sent.id, SENT_LINE_CHANGED_ACTION])).toEqual([])
    const log = (await ok(browsers.buyer, 'GET', `${url}/log?limit=100`)).rows as Json[]
    expect(log.find((entry) => entry.action === 'PEOPLE_CHANGED' && entry.to?.n === 5)).toMatchObject({ who: { face: 'THE_FACTORY', name: null }, subject: { kind: 'LINE' }, from: { kind: 'COUNT', n: 3 }, to: { kind: 'COUNT', n: 5 } })
    expect((await call(browsers.other, 'GET', `${url}/log?limit=100`)).status).toBe(404)
  })

  it('once confirmed the order is the amendment’s: the request takes no change, no take-out, no new subject (409)', async () => {
    const sent = await sentOrder('Made-up sent order, then confirmed')
    const line = (sent.lines as Json[])[0]!.id as string
    await acceptRequest(manager(), sent.id, { version: sent.version, as: 'ORDER', map: [] } as never)
    const decided = await one<{ status: string; version: number }>(`SELECT status::text AS status, version FROM "PortalOrderRequest" WHERE id = $1`, [sent.id])
    expect(decided.status).toBe('ACCEPTED')
    for (const work of [
      officeChangeLine(h.app, manager(), sent.id, line, { version: decided.version, sizes: [{ size: '50', quantity: 1 }] }),
      officeRemoveLine(h.app, manager(), sent.id, line, decided.version),
      officeChangeHeader(h.app, manager(), sent.id, { version: decided.version, subject: 'Made-up too late' }),
    ]) {
      expect((await thrown(work))?.kind).toMatch(/invalid_state|conflict/)
    }
    expect(await versionOf(sent.id)).toBe(decided.version)
  })
})
