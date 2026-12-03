import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { ZIP_EMPTY_WORDS } from '../orders/files-zip'

/**
 * owr-portal-fb (PORTAL.md H8; prototype files.js:39 "Download all" on a Draft / Sent order) — POST /portal/order-requests/:requestId/files/zip
 * on the local stack, through the real app and the real portal sign-in by code, every factory-db seed: customer A = SEED-C1 (P1) with its
 * buyer, customer B = SEED-C2 (P3) with its buyer.
 *
 *   - A's draft with a reference on the draft and a mockup on its line: ONE zip of the two files the Files tab lists (a folder per place:
 *     order · lines), `x-files` 2, `x-missing` 0, named by the customer's reference (a draft has no number, D7), no-store; ONE audit row
 *     `portalOrders.requestFiles.zip` on the request, as A's buyer;
 *   - a draft with no file: refused in the order zip's words (nothing to download);
 *   - the brand wall: B's buyer asking for A's draft reads "not found" (the words of an unknown id), and no audit row is written for it.
 * Every name and figure is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-orders/request-files-zip`.
 */

type Json = Record<string, any>
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'request-zip-owrfb'
const T = seedUuid(NS, 'tenant')
const partyA = seedUuid(NS, 'party:P1')
const partyB = seedUuid(NS, 'party:P3')

let h: Harness
const people = { aBuyer: 'anna.buyer.owrfb@brand-alpha.example', bBuyer: 'bruna.buyer.owrfb@brand-beta.example' }
type Who = keyof typeof people
const ids = {} as Record<Who, string>
const browsers = {} as Record<Who, Browser>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
let serial = 0
const call = (who: Who, method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown): Promise<Answer> => browsers[who].send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}), method === 'GET' ? {} : { headers: { 'idempotency-key': `owrfb-key-${++serial}` } })
async function ok(who: Who, method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(who, method, url, body)
  expect(answer.status, `${who} ${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const pdf = (text: string): Buffer => Buffer.from(`%PDF-1.4\n% made-up file of the owr-portal-fb test: ${text}\n%%EOF\n`)
const png = (text: string): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`made-up picture: ${text}`)])

/** Announce, PUT the bytes to the local store's presigned URL, confirm: the file as the draft reads it. */
async function upload(requestId: string, part: string, name: string, contentType: string, bytes: Buffer, lineId?: string): Promise<Json> {
  const base = `/portal/order-requests/${requestId}/files`
  const announced = await ok('aBuyer', 'POST', base, { part, originalName: name, contentType, sizeBytes: bytes.length, sha256: sha(bytes), ...(lineId ? { lineId } : {}) }, 201)
  const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  return (await ok('aBuyer', 'POST', `${base}/${announced.file.id}/complete`)).file
}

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

const G = {} as Record<string, any>

/** A new draft of customer A (its reference made up) with one line of its own label (SEED-JKT-02, BLK, size 50). */
async function draftWithLine(): Promise<{ id: string; lineId: string }> {
  const made = await ok('aBuyer', 'POST', '/portal/order-requests', { source: 'PICKER' }, 201)
  const named = await ok('aBuyer', 'PATCH', `/portal/order-requests/${made.request.id}`, { version: made.request.version, customerRef: 'PO-ALPHA-OWRFB' })
  const filled = await ok('aBuyer', 'POST', `/portal/order-requests/${made.request.id}/lines`, { version: named.request.version, lines: [{ styleId: G.style, colourwayId: G.colour, sizes: [{ size: '50', quantity: 4 }] }] })
  return { id: made.request.id, lineId: filled.request.lines[0].id }
}

beforeAll(async () => {
  h = await startHarness('request_zip_owrfb')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: h.database, namespace: NS })
  }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    for (const party of [partyA, partyB]) await client.portalSettings.upsert({ where: { id: party }, create: { id: party, partyId: party, portalOn: true }, update: { portalOn: true }, select: { id: true } })
  })
  await admin('UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1', [T])
  freshGuard(h)
  ids.aBuyer = await partnerPerson(people.aBuyer, partyA, ['customer-buyer', 'partner-comment', 'partner-upload'])
  ids.bBuyer = await partnerPerson(people.bBuyer, partyB, ['customer-buyer', 'partner-comment', 'partner-upload'])
  for (const who of Object.keys(people) as Who[]) browsers[who] = await signedIn(people[who])
  G.style = (await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [T]))[0]!.id
  G.colour = (await admin<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [T, G.style]))[0]!.id
  h.clock.set(new Date(Date.now() - 2_000))
}, 900_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

const zipOf = (requestId: string) => `/portal/order-requests/${requestId}/files/zip`
const audits = async (requestId: string) => admin<{ actorId: string; after: Json }>(`SELECT "actorId", after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'portalOrders.requestFiles.zip' AND "recordId" = $2`, [T, requestId])

describe('owr-portal-fb H8: "Download all" on a Draft / Sent order', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('ONE zip of what the Files tab lists — the draft’s own file and its line’s, a folder per place — and its audit row', async () => {
    const draft = await draftWithLine()
    G.draft = draft
    const reference = await upload(draft.id, 'REFERENCE', 'made-up-alpha-mood.pdf', 'application/pdf', pdf('alpha mood'))
    const mockup = await upload(draft.id, 'LOGO', 'made-up-alpha-mockup.png', 'image/png', png('alpha mockup'), draft.lineId)
    const answer = await call('aBuyer', 'POST', zipOf(draft.id))
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(String(answer.response.headers['content-type'])).toMatch(/application\/zip/)
    expect(answer.response.headers['x-files']).toBe('2')
    expect(answer.response.headers['x-missing']).toBe('0')
    expect(answer.response.headers['cache-control']).toBe('no-store')
    // A draft has no number of its own (D7): the zip is named by the customer's reference, never an office series.
    const disposition = String(answer.response.headers['content-disposition'])
    expect(disposition).toContain('order-PO-ALPHA-OWRFB-files.zip')
    expect(disposition).not.toMatch(/RQ-|SO-/)
    const bytes = answer.response.rawPayload
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK')
    expect(bytes.includes(Buffer.from('order/made-up-alpha-mood.pdf'))).toBe(true)
    expect(bytes.includes(Buffer.from('lines/made-up-alpha-mockup.png'))).toBe(true)
    const rows = await audits(draft.id)
    expect(rows.map((row) => row.actorId)).toEqual([ids.aBuyer])
    expect(rows[0]!.after).toMatchObject({ files: 2, missing: 0, byPartner: true })
    expect([...(rows[0]!.after.fileIds as string[])].sort()).toEqual([reference.id, mockup.id].sort())
  })

  it('a draft with no file: refused in the order zip’s words (nothing to download), no audit row', async () => {
    const empty = await ok('aBuyer', 'POST', '/portal/order-requests', { source: 'PICKER' }, 201)
    const answer = await call('aBuyer', 'POST', zipOf(empty.request.id))
    expect(answer.status).toBe(409)
    expect(JSON.stringify(answer.body)).toContain(ZIP_EMPTY_WORDS.en)
    expect(await audits(empty.request.id)).toEqual([])
  })

  it('the brand wall: B’s buyer asking for A’s draft reads "not found" (no file, no name), and no audit row is written for it', async () => {
    const before = (await audits(G.draft.id)).length
    const answer = await call('bBuyer', 'POST', zipOf(G.draft.id))
    expect(answer.status).toBe(404)
    const text = JSON.stringify(answer.body)
    for (const leak of ['made-up-alpha', 'PO-ALPHA-OWRFB', G.draft.lineId]) expect(text).not.toContain(leak)
    expect((await audits(G.draft.id)).length).toBe(before)
  })
})
