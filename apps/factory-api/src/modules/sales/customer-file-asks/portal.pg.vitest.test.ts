import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { forgetProgress } from '../portal-orders/progress'
import { ACCEPT_WORDS, PAST_DUE_WORDS } from './portal' // owr-s2-9b: + ACCEPT_WORDS

/**
 * owr-s2-2 P10 (R5 P10; prototype files.js "Ask the factory for a file…") — the portal's side, on the local stack through the real app and
 * the real portal sign-in by code (the harness of portal-orders/portal-sheet-one-order.pg: the seeds up to shipping, the brand SEED-C1 =
 * P1 with its orders; P1's portal and another customer's on; P1's buyer and viewer, the other customer's buyer). Every name is made up.
 * owr-s2-fx9: each person holds the roles an office invitation gives by default (platform/auth/partners/office.ts invitePerson: the
 * main role's byDefault capabilities, factory-domain auth/roles/partner-templates.ts) — a Buyer also holds partner-comment,
 * partner-upload (portal.upload) and partner-approve; a Viewer none. So customer B is a real buyer: its route rights pass and the
 * brand wall alone answers it.
 * Tests WRITTEN, run at the end run (the Owner's rule): `node scripts/factory/run-pg-tests.mjs customer-file-asks/portal`.
 *
 *   ASK       on a confirmed order and on a Draft: 201, OPEN, "YOU"; the list and the order's files read show it (`from: YOU`); a due day
 *             in the past: 400 in words; the viewer (no portal.upload): 403
 *   WITHDRAW  "Cancel this ask": WITHDRAWN, out of the list; twice: refused; a stale version: 409; next round PR-11b: ONE
 *             customer_file_ask.withdrawn (ids only) for the office's bell
 *   LOG       the order's ONE log shows "File asked" and "File ask cancelled", by the customer's own person by name
 *   WALLS     customer B never asks on, lists or cancels A's (404, the words of an unknown id); no office series in any answer; who in
 *             the office would answer is never read
 *   owr-s2-9b ACCEPT / ASK AGAIN (prototype files.js:28): on the file that came (an answer planted with the database's rules off) the
 *             buyer accepts (ACCEPTED, out of the list) or asks again with a why (ASKED_AGAIN keeps its file; round 2 OPEN with
 *             again { times 1, why }); an empty why 400; the viewer 403; customer B 404 on both; twice / on the wrong state 409 in
 *             words; the ONE log shows "File asked again" (the why) and "File accepted" by the customer's own person
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owr-s2-2-portal-file-asks'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const people = { buyer: 'bea.buyer@owr-file-asks.example.com', viewer: 'vic.viewer@owr-file-asks.example.com', other: 'omar.buyer@owr-file-asks-two.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>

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

const call = (browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown): Promise<Answer> => browser.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

const A = { so: '', draft: '' }

beforeAll(async () => {
  h = await startHarness('s22_portal_fileasks') // a test database label holds at most 20 characters (factory-db testing/database.ts)
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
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
  // owr-s2-fx9: an invited Buyer's default roles (partners.pg: the invitation's roleKeys); the Viewer's default is its main role alone.
  const invitedBuyer = ['customer-buyer', 'partner-comment', 'partner-upload', 'partner-approve']
  await partnerPerson(people.buyer, P1, invitedBuyer)
  await partnerPerson(people.viewer, P1, ['customer-viewer'])
  await partnerPerson(people.other, world.partyId, invitedBuyer)
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  A.so = (await h.db.admin.query(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0002'`, [T])).rows[0]!.id
  const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject: 'Made-up draft for a file ask' }, 201)
  A.draft = made.request.id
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

describe('owr-s2-2 P10 the portal asks the factory for a file', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let asked: Json

  it('ASK on a confirmed order: 201, OPEN, YOU; the list and the files read show it', async () => {
    const answer = await ok(browsers.buyer, 'POST', `/portal/sales-orders/${A.so}/file-asks`, { what: 'Photos of the finished suit' }, 201)
    asked = answer.ask
    expect(asked).toMatchObject({ recordType: 'SalesOrder', recordId: A.so, what: 'Photos of the finished suit', dueOn: null, lateDays: 0, askedBy: { who: 'YOU', name: 'bea.buyer' }, state: 'OPEN', answered: null, may: { withdraw: true }, version: 1 })
    const list = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}/file-asks`)
    expect(list.may).toEqual({ ask: true })
    expect(list.asks.map((row: Json) => row.id)).toEqual([asked.id])
    const files = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}/files`)
    expect(files.may.ask).toBe(true)
    expect(files.asks.find((row: Json) => row.id === asked.id)).toMatchObject({ from: 'YOU', words: { en: 'Photos of the finished suit', it: 'Photos of the finished suit' }, state: 'OPEN', mayWithdraw: true, file: null })
  })

  it('ASK on a Draft; a due day in the past is refused in words; the viewer (no portal.upload) is refused', async () => {
    const draft = await ok(browsers.buyer, 'POST', `/portal/order-requests/${A.draft}/file-asks`, { what: 'The logo as a vector file', dueOn: '2099-01-15' }, 201)
    expect(draft.ask).toMatchObject({ recordType: 'PortalOrderRequest', recordId: A.draft, dueOn: '2099-01-15', state: 'OPEN' })
    expect((await ok(browsers.buyer, 'GET', `/portal/order-requests/${A.draft}/file-asks`)).asks).toHaveLength(1)
    const past = await call(browsers.buyer, 'POST', `/portal/sales-orders/${A.so}/file-asks`, { what: 'Too late', dueOn: '2001-01-01' })
    expect(past.status).toBe(400)
    expect((past.body as Json).error.message).toBe(PAST_DUE_WORDS)
    expect((await call(browsers.viewer, 'POST', `/portal/sales-orders/${A.so}/file-asks`, { what: 'Not mine to ask' })).status).toBe(403)
  })

  it('WALLS: customer B never asks on, lists or cancels A\'s asks (404); no office series anywhere', async () => {
    // owr-s2-fx9: B holds portal.upload (a real buyer), so the route's right passes and the brand wall answers: 404 in the words of an
    // id that does not exist — B learns nothing, not even that A's record is there.
    const asUnknown = async (method: 'GET' | 'POST', url: string, unknownUrl: string, body?: unknown): Promise<Answer> => {
      const unknown = await call(browsers.other, method, unknownUrl, body)
      const answer = await call(browsers.other, method, url, body)
      expect(answer.status, url).toBe(404)
      expect((answer.body as Json).error.message, url).toBe((unknown.body as Json).error.message)
      return answer
    }
    await asUnknown('POST', `/portal/sales-orders/${A.so}/file-asks`, `/portal/sales-orders/${newId()}/file-asks`, { what: 'Made-up B ask' })
    await asUnknown('GET', `/portal/sales-orders/${A.so}/file-asks`, `/portal/sales-orders/${newId()}/file-asks`)
    await asUnknown('POST', `/portal/order-requests/${A.draft}/file-asks`, `/portal/order-requests/${newId()}/file-asks`, { what: 'Made-up B ask' })
    const cancel = await asUnknown('POST', `/portal/file-asks/${asked.id}/withdraw`, `/portal/file-asks/${newId()}/withdraw`, { version: 1 })
    expect(JSON.stringify(cancel.body)).not.toContain('Photos of the finished suit')
    const list = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}/file-asks`)
    expect(JSON.stringify(list)).not.toMatch(/SEED-SO-\d|SEED-RQ-\d|RQ-\d{4}|SH-\d{4}|answeredById/)
  })

  it('WITHDRAW: "Cancel this ask" — WITHDRAWN, out of the list; a stale version 409; twice refused', async () => {
    expect((await call(browsers.buyer, 'POST', `/portal/file-asks/${asked.id}/withdraw`, { version: 9 })).status).toBe(409)
    const done = await ok(browsers.buyer, 'POST', `/portal/file-asks/${asked.id}/withdraw`, { version: 1 })
    expect(done.ask).toMatchObject({ id: asked.id, state: 'WITHDRAWN', version: 2, may: { withdraw: false } })
    expect((await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}/file-asks`)).asks).toEqual([])
    expect((await call(browsers.buyer, 'POST', `/portal/file-asks/${asked.id}/withdraw`, { version: 2 })).status).toBe(409)
    // Next round PR-11b (D3 = A): the cancel tells the office in its own command — ONE customer_file_ask.withdrawn, ids only (its notice
    // is settled: platform/notifications brand-notices.pg); the refused tries and B's 404 wrote none.
    const told = (await h.db.admin.query(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'customer_file_ask.withdrawn'`, [T])).rows as { payload: Json }[]
    expect(told.map((row) => row.payload)).toEqual([{ askId: asked.id, recordType: 'SalesOrder', recordId: A.so, partyId: P1 }])
  })

  it('LOG: the order\'s ONE log shows "File asked" and "File ask cancelled" by the customer\'s own person, with its words', async () => {
    const log = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}/log`)
    const askedRow = log.rows.find((row: Json) => row.action === 'FILE_ASKED')
    expect(askedRow).toMatchObject({ who: { face: 'PERSON', name: 'bea.buyer' }, to: { kind: 'TEXT', text: 'Photos of the finished suit' }, reason: null })
    expect(log.rows.find((row: Json) => row.action === 'FILE_ASK_CANCELLED')).toMatchObject({ from: { kind: 'TEXT', text: 'Photos of the finished suit' } })
    // Customer B never reads A's log.
    expect((await call(browsers.other, 'GET', `/portal/sales-orders/${A.so}/log`)).status).toBe(404)
  })

  it('LAST NEWS (web A\'s ask, P2): the sheet row\'s newest line the customer may read — its key and time only; B never sees A\'s', async () => {
    const sheet = await ok(browsers.buyer, 'GET', '/portal/sales-orders/sheet?chip=ALL')
    const row = sheet.items.find((item: Json) => item.id === A.so)
    expect(row.lastNews).toMatchObject({ action: 'FILE_ASK_CANCELLED', at: expect.any(String) })
    expect(Object.keys(row.lastNews).sort()).toEqual(['action', 'at'])
    const theirs = await ok(browsers.other, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')
    expect(JSON.stringify(theirs)).not.toContain(A.so)
    expect(JSON.stringify(sheet.items.map((item: Json) => item.lastNews))).not.toMatch(/SEED-SO-\d|SEED-RQ-\d|SH-\d{4}|name|worker/i)
  })
})

describe('owr-s2-9b the customer accepts the file that came, or asks again with a why', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** The office's answer of an ask, planted with the database's rules off: a file of the order shared with P1 (no store needed). */
  const plantAnswer = async (askId: string, name: string): Promise<string> => {
    const fileId = newId()
    await h.db.admin.query('BEGIN')
    try {
      await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await h.db.admin.query(
        `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt")
         VALUES ($1, $2, $3, 'SalesOrder', $4, 'DOCUMENT', $5, 'application/pdf', 100, repeat('a', 64), $6, $7, 'AVAILABLE', ARRAY['OFFICE', 'PARTNER']::"FileAudience"[], $8, now())`,
        [fileId, T, companyA, A.so, name, newId(), `t/${T}/orders/${fileId}`, P1],
      )
      await h.db.admin.query(`UPDATE "CustomerFileAsk" SET "answeredFileId" = $2, "answeredAt" = now(), "answeredById" = $3, version = version + 1 WHERE id = $1`, [askId, fileId, newId()])
      await h.db.admin.query('COMMIT')
    } catch (error) {
      await h.db.admin.query('ROLLBACK')
      throw error
    }
    return fileId
  }
  let first: Json
  let second: Json

  it('ARRIVED: the buyer may accept or ask again, the viewer may not; customer B reaches neither (404)', async () => {
    first = (await ok(browsers.buyer, 'POST', `/portal/sales-orders/${A.so}/file-asks`, { what: 'The mockup with the logo' }, 201)).ask
    await plantAnswer(first.id, 'Made-up mockup.pdf')
    const row = (await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}/file-asks`)).asks.find((ask: Json) => ask.id === first.id)
    expect(row).toMatchObject({ state: 'ARRIVED', round: 1, again: null, accepted: null, version: 2, may: { withdraw: false, accept: true, askAgain: true } })
    const viewer = (await ok(browsers.viewer, 'GET', `/portal/sales-orders/${A.so}/file-asks`)).asks.find((ask: Json) => ask.id === first.id)
    expect(viewer.may).toEqual({ withdraw: false, accept: false, askAgain: false })
    expect((await call(browsers.viewer, 'POST', `/portal/file-asks/${first.id}/accept`, { version: 2 })).status).toBe(403)
    // owr-s2-fx9: each route with its own body (accept takes { version } alone, a strict body: a `why` there is the body's 400, before
    // any wall); B, a real buyer, gets the 404 of an ask that does not exist.
    for (const [verb, body] of [['accept', { version: 2 }], ['ask-again', { version: 2, why: 'Made-up B why' }]] as const) {
      const url = `/portal/file-asks/${first.id}/${verb}`
      const unknown = await call(browsers.other, 'POST', `/portal/file-asks/${newId()}/${verb}`, body)
      const answer = await call(browsers.other, 'POST', url, body)
      expect(answer.status, url).toBe(404)
      expect((answer.body as Json).error.message, url).toBe((unknown.body as Json).error.message)
      expect(JSON.stringify(answer.body)).not.toContain('The mockup with the logo')
    }
  })

  it('ASK AGAIN: an empty why 400; the ask keeps its file (ASKED_AGAIN) and round 2 is a new OPEN ask with the why; twice 409', async () => {
    expect((await call(browsers.buyer, 'POST', `/portal/file-asks/${first.id}/ask-again`, { version: 2, why: '   ' })).status).toBe(400)
    const done = await ok(browsers.buyer, 'POST', `/portal/file-asks/${first.id}/ask-again`, { version: 2, why: 'The logo is cut off on the left' }, 201)
    second = done.ask
    expect(done.earlier).toMatchObject({ id: first.id, state: 'ASKED_AGAIN', round: 1, answered: { file: { name: 'Made-up mockup.pdf' } }, may: { accept: false, askAgain: false } })
    expect(second).toMatchObject({ what: 'The mockup with the logo', state: 'OPEN', round: 2, again: { times: 1, why: 'The logo is cut off on the left' }, askedBy: { who: 'YOU' }, version: 1 })
    const list = (await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}/file-asks`)).asks.map((ask: Json) => ask.id)
    expect(list).toContain(second.id)
    expect(list).not.toContain(first.id)
    const twice = await call(browsers.buyer, 'POST', `/portal/file-asks/${first.id}/ask-again`, { version: 3, why: 'Again' })
    expect(twice.status).toBe(409)
    expect((twice.body as Json).error.message).toBe(ACCEPT_WORDS.ASKED_AGAIN)
    // Nothing erased: round 1 keeps its file, when and who.
    const kept = (await h.db.admin.query(`SELECT "answeredFileId" IS NOT NULL AS kept, "askedAgainWhy", rounds FROM "CustomerFileAsk" WHERE id = $1`, [first.id])).rows[0]
    expect(kept).toEqual({ kept: true, askedAgainWhy: 'The logo is cut off on the left', rounds: 1 })
    // owr-s2-c6 (CHAT row 4, S1's key; P files.js:89): ONE quiet line in the order's chat — by the customer, the ask's words and the why
    // (each at most 100 characters), shared, never the refused tries.
    const quiet = (await h.db.admin.query(`SELECT m."eventArgs", m.audience::text AS audience, m."authorKind"::text AS "authorKind" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1 AND m."eventKey" = 'quiet.fileAskedAgain'`, [A.so])).rows
    expect(quiet).toEqual([{ eventArgs: expect.objectContaining({ what: 'The mockup with the logo', why: 'The logo is cut off on the left', by: 'CUSTOMER' }), audience: 'PARTNER', authorKind: 'SYSTEM' }])
  })

  it('ACCEPT: an OPEN round 409 in words; after its file came, ACCEPTED and out of the list; twice 409', async () => {
    const open = await call(browsers.buyer, 'POST', `/portal/file-asks/${second.id}/accept`, { version: 1 })
    expect(open.status).toBe(409)
    expect((open.body as Json).error.message).toBe(ACCEPT_WORDS.OPEN)
    await plantAnswer(second.id, 'Made-up mockup v2.pdf')
    const done = await ok(browsers.buyer, 'POST', `/portal/file-asks/${second.id}/accept`, { version: 2 })
    expect(done.ask).toMatchObject({ id: second.id, state: 'ACCEPTED', round: 2, accepted: { at: expect.any(String) }, answered: { file: { name: 'Made-up mockup v2.pdf' } } })
    expect((await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}/file-asks`)).asks.map((ask: Json) => ask.id)).not.toContain(second.id)
    expect((await call(browsers.buyer, 'POST', `/portal/file-asks/${second.id}/accept`, { version: 3 })).status).toBe(409)
  })

  it('LOG: "File asked again" with the customer\'s why and "File accepted", by the customer\'s own person; no office series', async () => {
    const log = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${A.so}/log`)
    expect(log.rows.find((row: Json) => row.action === 'FILE_ASKED_AGAIN')).toMatchObject({ who: { face: 'PERSON', name: 'bea.buyer' }, from: { kind: 'TEXT', text: 'The mockup with the logo' }, to: { kind: 'TEXT', text: 'The logo is cut off on the left' } })
    expect(log.rows.find((row: Json) => row.action === 'FILE_ACCEPTED')).toMatchObject({ who: { face: 'PERSON', name: 'bea.buyer' }, from: { kind: 'TEXT', text: 'The mockup with the logo' } })
    expect(JSON.stringify(log)).not.toMatch(/SEED-SO-\d|SEED-RQ-\d|SH-\d{4}|answeredById/)
  })
})
