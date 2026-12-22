import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { DISCARD_WORDS } from '@nexus/factory-domain/sales/portal-ordering/discard'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { SYSTEM_ACTOR_ID } from '../../../core/context'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { finishDiscard } from './discard-held'
import { refuseRequest } from './office'

/**
 * "Change it and send again" (./again.ts) and a deleted draft that can be brought back (./discard-held.ts), through the real app and the
 * real portal sign-in, on the seeds up to pricing. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs portal-ordering/draft-again`.
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'draft-again'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const styleId = (code: string) => one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, code]).then((row) => row.id)
const colourwayId = (style: string, code: string) => one<{ id: string }>('SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = $3', [T, style, code]).then((row) => row.id)

const people = { buyer: 'bea.buyer@draft-again.example.com', other: 'oskar.buyer@draft-again-two.example.com' }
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
const manager = () => callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: ['orders.view', 'orders.manage'] as never, companies: 'all', sites: 'all', parties: 'all' }] }) as never
const worker = () => callerFor(h.database, { audience: 'system', tenantId: T, actorId: SYSTEM_ACTOR_ID, requestId: newId() } as never)
/** The worker's clock, some seconds on. */
const later = (seconds: number) => ({ now: () => new Date(Date.now() + seconds * 1000) })

let jkt02: string, blk02: string

/** A draft of P1: one catalogue line (2 × 50) and one line in its own words for two named people. */
async function draftOf(subject: string, more: Json = {}): Promise<Json> {
  const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject, ...more }, 201)
  const url = `/portal/order-requests/${made.request.id}`
  const added = await ok(browsers.buyer, 'POST', `${url}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }] }] })
  const custom = await ok(browsers.buyer, 'POST', `${url}/custom-lines`, { version: added.request.version, line: { kind: 'DESCRIBED', description: 'Made-up team gloves', byPerson: true } })
  const line = (custom.request.customLines as Json[])[0]!
  const named = await ok(browsers.buyer, 'POST', `${url}/lines/${line.id}/people`, { version: custom.request.version, people: [{ name: 'Seed Rider One', number: '7', measureBy: 'SIZE', size: 'M' }, { name: 'Seed Rider Two', number: '19', measureBy: 'SIZE', size: 'L' }] })
  return named.request as Json
}
/** A file of the draft, as the page sends it: announced, put into the store, confirmed. */
async function fileOn(requestId: string, part: string, name: string, bytes: Buffer, lineId?: string): Promise<Json> {
  const base = `/portal/order-requests/${requestId}/files`
  const announced = await ok(browsers.buyer, 'POST', base, { part, originalName: name, contentType: 'application/pdf', sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...(lineId ? { lineId } : {}) }, 201)
  const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  return (await ok(browsers.buyer, 'POST', `${base}/${announced.file.id}/complete`)).file
}
const pdf = (text: string): Buffer => Buffer.from(`%PDF-1.4\n% made-up ${text}\n%%EOF\n`)
const sheetIds = async (browser: Browser): Promise<string[]> => ((await ok(browser, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')).items as Json[]).map((row) => row.id)

beforeAll(async () => {
  h = await startHarness('draft_again')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedPricing({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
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
      [officeId, 'sam.sales@draft-again.example.com', 'Made-up Sam Sales'],
    ] as const)
      await client.user.create({ data: { id, email, displayName: name, locale: 'en', status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-upload'])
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

describe('"Change it and send again" on a refused order', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('makes a new draft with the same words, lines, sizes and people; the refused order stays with its reason', async () => {
    const draft = await draftOf('Made-up race jackets', { customerRef: 'SEED-PO-AGAIN', note: 'Made-up note' })
    await fileOn(draft.id, 'LOGO', 'made-up-logo.pdf', pdf('logo'))
    await fileOn(draft.id, 'REFERENCE', 'made-up-photo.pdf', pdf('photo'), (draft.lines as Json[])[0]!.id)
    const withFiles = (await ok(browsers.buyer, 'GET', `/portal/order-requests/${draft.id}`)).request as Json
    // a sent order is not copied: it is changed or taken back
    const sent = (await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.id}/send`, { version: withFiles.version })).request as Json
    expect((await call(browsers.buyer, 'POST', `/portal/order-requests/${draft.id}/again`)).status).toBe(409)
    await refuseRequest(manager(), draft.id, { version: sent.version, reason: 'We do not make this size.' })

    // another customer knows nothing of it
    expect((await call(browsers.other, 'POST', `/portal/order-requests/${draft.id}/again`)).status).toBe(404)

    const again = await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.id}/again`, {}, 201)
    expect(again.filesLeft).toBe(0)
    expect(again.request).toMatchObject({ status: 'DRAFT', subject: 'Made-up race jackets', customerRef: 'SEED-PO-AGAIN', note: 'Made-up note' })
    expect(again.request.id).not.toBe(draft.id)
    expect((again.request.lines as Json[]).map((line) => [line.style?.id ?? line.styleId, line.sizes.map((size: Json) => [size.size, size.quantity])])).toEqual([[jkt02, [['50', 2]]]])
    const own = (again.request.customLines as Json[])[0]!
    expect(own.description).toBe('Made-up team gloves')
    expect((own.people as Json[]).map((person) => [person.name, person.number, person.size])).toEqual([['Seed Rider One', '7', 'M'], ['Seed Rider Two', '19', 'L']])

    // its files came along as copies: the logo on the order, the picture on the same line; the first order keeps its own
    const files = await admin(`SELECT "originalName" AS name, "recordType" AS type, "recordId"::text AS record, category::text AS category, "sourceFileId" IS NOT NULL AS copy FROM "StoredFile" WHERE "tenantId" = $1 AND "recordId" IN ($2, $3) ORDER BY 1`, [T, again.request.id, (again.request.lines as Json[])[0]!.id])
    expect(files).toEqual([
      { name: 'made-up-logo.pdf', type: 'PortalOrderRequest', record: again.request.id, category: 'ARTWORK', copy: true },
      { name: 'made-up-photo.pdf', type: 'PortalOrderRequestLine', record: (again.request.lines as Json[])[0]!.id, category: null, copy: true },
    ])
    expect(await admin(`SELECT id FROM "StoredFile" WHERE "tenantId" = $1 AND "recordId" IN ($2, $3) AND status = 'AVAILABLE'`, [T, draft.id, (draft.lines as Json[])[0]!.id])).toHaveLength(2)

    const first = (await ok(browsers.buyer, 'GET', `/portal/order-requests/${draft.id}`)).request as Json
    expect(first).toMatchObject({ status: 'REFUSED', refuseReason: 'We do not make this size.' })
    // and the new one can go
    expect((await ok(browsers.buyer, 'POST', `/portal/order-requests/${again.request.id}/send`, { version: again.request.version })).request.status).toBe('SENT')
  })
})

describe('a deleted draft can be brought back for some seconds', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('is gone for its people at once, comes back whole with Undo, and is deleted when nobody brings it back', async () => {
    const draft = await draftOf('Made-up draft to delete')
    // another customer cannot delete it
    expect((await ok(browsers.other, 'POST', '/portal/order-requests/discard', { items: [{ id: draft.id, version: draft.version }] })).results[0]).toMatchObject({ ok: false })
    expect(await sheetIds(browsers.buyer)).toContain(draft.id)

    expect((await ok(browsers.buyer, 'POST', '/portal/order-requests/discard', { items: [{ id: draft.id, version: draft.version }] })).results).toEqual([{ id: draft.id, ok: true, words: null }])
    expect(await sheetIds(browsers.buyer)).not.toContain(draft.id)
    expect((await call(browsers.buyer, 'GET', `/portal/order-requests/${draft.id}`)).status).toBe(404)
    // before its time the worker does nothing
    expect(await finishDiscard(worker(), draft.id)).toBe(false)

    // Undo: not by another customer; by its own people it is back as it was
    expect((await ok(browsers.other, 'POST', '/portal/order-requests/bring-back', { ids: [draft.id] })).results[0].ok).toBe(false)
    expect((await ok(browsers.buyer, 'POST', '/portal/order-requests/bring-back', { ids: [draft.id] })).results[0].ok).toBe(true)
    const back = (await ok(browsers.buyer, 'GET', `/portal/order-requests/${draft.id}`)).request as Json
    expect(back).toMatchObject({ status: 'DRAFT', subject: 'Made-up draft to delete' })
    expect(((back.customLines as Json[])[0]!.people as Json[])).toHaveLength(2)
    // brought back: the worker's late job finds nothing to delete
    expect(await finishDiscard(worker(), draft.id, later(60))).toBe(false)

    expect((await ok(browsers.buyer, 'POST', '/portal/order-requests/discard', { items: [{ id: draft.id, version: back.version }] })).results[0].ok).toBe(true)
    expect(await finishDiscard(worker(), draft.id, later(60))).toBe(true)
    expect(await admin('SELECT id FROM "PortalOrderRequest" WHERE id = $1', [draft.id])).toEqual([])
    expect(await admin('SELECT id FROM "PortalOrderRequestPerson" WHERE "requestId" = $1', [draft.id])).toEqual([])
    // too late: said in words, nothing breaks
    expect((await ok(browsers.buyer, 'POST', '/portal/order-requests/bring-back', { ids: [draft.id] })).results[0].ok).toBe(false)
  })

  it('a draft that was sent once and taken back is kept as withdrawn, never deleted', async () => {
    const draft = await draftOf('Made-up draft with a number')
    const sent = (await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.id}/send`, { version: draft.version })).request as Json
    const taken = (await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.id}/take-back`, { version: sent.version })).request as Json
    await ok(browsers.buyer, 'POST', '/portal/order-requests/discard', { items: [{ id: draft.id, version: taken.version }] })
    expect(await finishDiscard(worker(), draft.id, later(60))).toBe(true)
    expect(await one('SELECT status::text AS status, "discardAt" FROM "PortalOrderRequest" WHERE id = $1', [draft.id])).toEqual({ status: 'WITHDRAWN', discardAt: null })
    const late = (await ok(browsers.buyer, 'POST', '/portal/order-requests/bring-back', { ids: [draft.id] })).results[0] as Json
    expect(late.ok).toBe(false)
    expect(late.words.en).toBe(DISCARD_WORDS.GONE.en)
  })
})
