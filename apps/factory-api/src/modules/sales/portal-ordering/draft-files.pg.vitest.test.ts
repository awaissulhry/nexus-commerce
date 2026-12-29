import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyRequest } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { DRAFT_FILE_WORDS, DRAFT_FILES_MAX } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import { SENT_LINE_CHANGED_ACTION } from '@nexus/factory-domain/sales/order-log/faces' // owr-s5-f1011
import { OFFICE_DRAFT_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules' // owr-s5-f1011
import { PORTAL_UPLOAD_WORDS } from '@nexus/factory-domain/threads/partner/uploads'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { withContextClient, type RequestContext } from '../../../core/context' // owr-s5-f1011: an office person as a request
import { processFiles } from '../../../platform/files/service' // owr-s5-f1011
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { ScannerUnavailableError } from '../../../platform/files/scan/port'
import { useScanner } from '../../../platform/files/scan/service'
import { PARTNER_RULES } from '../../../platform/portal/notifications/rules'
import { partyReaders } from '../../../platform/portal/tasks/people'
import { officePutBackFile as officePutBackFamilyFile, officeRemoveFile as officeRemoveFamilyFile, refuseEndedRequestFile } from '../file-acts/acts' // s3-files
import { FILE_ACT_REFUSALS } from '../file-acts/rules' // s3-files
import { styleDraftOfRequest } from './style-draft'
import { listOfficeRequests, officeRequestView } from './office'
import { madeUpPng } from '../../../testing/pictures'
import { officeAnnounceFile, officeCompleteFile, officeDraftView, officeRemoveFile } from './office-drafts' // owr-s5-f1011; s3-files: + officeDraftView
import { officeRequestPreviews } from './request-previews' // s2-request-files

/**
 * B-CP-072 (customer page plan C5, 12 §2 parts 2–4; D14 — the virus scanner's spend O7 NOT approved; walls W-CP-1, W-CP-3) on the
 * local stack, through the real app and the real portal sign-in by code, every factory-db seed: customer A = SEED-C1 (P1) with a
 * buyer who may upload, a Designer who may upload and a buyer without the upload capability; customer B = SEED-C2 (P3) with its buyer.
 *
 *   - a draft takes a logo (ARTWORK), a reference (no category) and a measurement sheet (MEASUREMENTS) on itself or on one line,
 *     shared with A only; the draft read groups them; the Designer fills it too;
 *   - the office reads them; a sheet is named only for a reader with sales.measurements.view (else a lock without a name);
 *   - removed by its version (a stale one: 409); at most DRAFT_FILES_MAX on one draft, then refused in words;
 *   - W-CP-1 / W-CP-3: B uploads to, completes, removes or reads none of A's draft files; a line of another draft is never named;
 *   - refused in words: no upload capability, a sent request; on staging without the scanner the announce answers the e-mail
 *     sentence (503) and the draft read says it before a file is dropped;
 *   - a line taken out and a discarded draft take their files with them.
 *   - owr-s5-f1011 (plan-S2 F11 row 39, the lead's Q2): the OFFICE attaches a line's size sheet to a SENT order and takes it out (a Sent
 *     line write: still SENT, no "saved by", SENT_LINE_CHANGED_ACTION); the portal still 409; a logo or an order-level sheet on a SENT
 *     order 409 in words; an office person of another customer 404, without files.upload 403; a sheet measuring people stays (409).
 *   - s3-files: a renamed file shows once and counts once (its version in force), a discarded draft takes every version with it; a
 *     measurement sheet is changed by neither door's file routes (409 in words), the draft's own remove sets its people back to "later".
 *   - s2-request-files: a priced file and, at the portal, one of another customer's content are named to nobody they are not for (both doors);
 *     the files' small pictures in one call, with the same walls.
 *   - s2-draft-files: a draft's files follow the draft's read right: by address, in a list, on the Documents page and in the acts a
 *     colleague who keeps no drafts finds none, as a wrong id; the uploader opens its own at once; once Sent the colleague opens them.
 * Every name and figure is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-ordering/draft-files`.
 */

type Json = Record<string, any>
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'draft-files-cp072'
const T = seedUuid(NS, 'tenant')
const partyA = seedUuid(NS, 'party:P1')
const partyB = seedUuid(NS, 'party:P3')
const CLOSED_WORDS = 'Photos and files cannot be added here yet. Please send them to your contact at the factory.'

let h: Harness
const people = {
  aBuyer: 'anna.buyer.cp072@brand-alpha.example',
  aDesigner: 'dora.designer.cp072@brand-alpha.example',
  aNoUpload: 'aldo.buyer.cp072@brand-alpha.example',
  aQuality: 'quinn.quality.cp072@brand-alpha.example', // s2-draft-files: no draft right, may upload, reads the Documents page
  bBuyer: 'bruna.buyer.cp072@brand-beta.example',
}
type Who = keyof typeof people
const ids = {} as Record<Who, string>
const browsers = {} as Record<Who, Browser>
const ADA = newId()
const officeWith = (permissions: string[]) => callerFor(h.database, { audience: 'office', tenantId: T, actorId: ADA, requestId: newId(), grants: [{ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all' }] })
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
let serial = 0
const call = (who: Who, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<Answer> =>
  browsers[who].send(method as 'POST', url, method === 'GET' || method === 'DELETE' ? undefined : (body ?? {}), method === 'GET' ? {} : { headers: { 'idempotency-key': `cp072-key-${++serial}` } })
async function ok(who: Who, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(who, method, url, body)
  expect(answer.status, `${who} ${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const issuesOf = (answer: Answer): Json[] => answer.body?.error?.issues ?? []
/** owr-s5-f1011: an office person as a request — `withClient` reads ITS context (the files module's system caller is made from it). */
const officeRequest = (permissions: string[], parties: 'all' | string[] = 'all'): never =>
  ({
    id: newId(),
    factoryContext: { audience: 'office', tenantId: T, actorId: ADA, requestId: newId(), grants: [{ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties }] } as RequestContext,
    withClient(work: Parameters<typeof withContextClient>[2]) {
      return withContextClient(h.database, (this as { factoryContext: RequestContext }).factoryContext, work)
    },
  }) as never
/** owr-s5-f1011: a thrown error's code and words (null: nothing thrown). */
async function thrown(work: Promise<unknown>): Promise<{ kind: string; message: string } | null> {
  try {
    await work
    return null
  } catch (error) {
    const domain = error as { code?: string; message: string }
    return { kind: domain.code ?? 'error', message: domain.message }
  }
}
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const pdf = (text: string): Buffer => Buffer.from(`%PDF-1.4\n% made-up file of the CP-072 test: ${text}\n%%EOF\n`)
const png = (text: string): Buffer => madeUpPng(`made-up picture: ${text}`)
const meta = (part: string, name: string, contentType: string, bytes: Buffer, lineId?: string) => ({ part, originalName: name, contentType, sizeBytes: bytes.length, sha256: sha(bytes), ...(lineId ? { lineId } : {}) })

/** Announce, PUT the bytes to the local store's presigned URL, confirm: the file as the draft reads it. */
async function upload(who: Who, requestId: string, part: string, name: string, contentType: string, bytes: Buffer, lineId?: string): Promise<Json> {
  const base = `/portal/order-requests/${requestId}/files`
  const announced = await ok(who, 'POST', base, meta(part, name, contentType, bytes, lineId), 201)
  expect(announced.file).toMatchObject({ originalName: name, status: 'PENDING_UPLOAD', lineId: lineId ?? null })
  const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  const done = await ok(who, 'POST', `${base}/${announced.file.id}/complete`)
  expect(done.file).toMatchObject({ id: announced.file.id, status: 'AVAILABLE', lineId: lineId ?? null })
  return done.file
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

/** On staging with no scanner, for one call; FACTORY_ENV is read per call and put back. */
async function onStaging<R>(work: () => Promise<R>): Promise<R> {
  const before = process.env.FACTORY_ENV
  useScanner(null)
  process.env.FACTORY_ENV = 'staging'
  try {
    return await work()
  } finally {
    if (before === undefined) delete process.env.FACTORY_ENV
    else process.env.FACTORY_ENV = before
    useScanner(undefined)
  }
}

const G = {} as Record<string, any>

/** A new draft of customer A with one line of its own label (SEED-JKT-02, BLK, size 50). */
async function draftWithLine(who: Who = 'aBuyer'): Promise<{ id: string; lineId: string; version: number }> {
  const made = await ok(who, 'POST', '/portal/order-requests', { source: 'PICKER' }, 201)
  const filled = await ok(who, 'POST', `/portal/order-requests/${made.request.id}/lines`, { version: made.request.version, lines: [{ styleId: G.style, colourwayId: G.colour, sizes: [{ size: '50', quantity: 4 }] }] })
  return { id: made.request.id, lineId: filled.request.lines[0].id, version: filled.request.version }
}

beforeAll(async () => {
  h = await startHarness('draft_files_cp072')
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
    await client.user.create({ data: { id: ADA, email: 'ada.office.cp072@example.com', displayName: 'Made-up Ada', locale: 'en', status: 'ACTIVE' }, select: { id: true } })
  })
  await admin('UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1', [T])
  freshGuard(h)
  ids.aBuyer = await partnerPerson(people.aBuyer, partyA, ['customer-buyer', 'partner-comment', 'partner-upload'])
  ids.aDesigner = await partnerPerson(people.aDesigner, partyA, ['customer-designer', 'partner-comment', 'partner-upload'])
  ids.aNoUpload = await partnerPerson(people.aNoUpload, partyA, ['customer-buyer', 'partner-comment'])
  ids.aQuality = await partnerPerson(people.aQuality, partyA, ['customer-quality', 'partner-comment', 'partner-upload'])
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
  useScanner(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('B-CP-072: a draft order’s files', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('takes a logo, a reference and a measurement sheet — on the draft or one line — shared with A only; the read groups them', async () => {
    const draft = await draftWithLine()
    G.draft = draft
    expect((await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)).request.uploads).toEqual({ open: true, words: null })
    const logo = await upload('aBuyer', draft.id, 'LOGO', 'made-up-alpha-logo.png', 'image/png', png('alpha logo'))
    const reference = await upload('aDesigner', draft.id, 'REFERENCE', 'made-up-alpha-mood.pdf', 'application/pdf', pdf('alpha mood'))
    const sheet = await upload('aBuyer', draft.id, 'SHEET', 'made-up-alpha-sizes.pdf', 'application/pdf', pdf('alpha sizes'), draft.lineId)
    Object.assign(G, { logo, reference, sheet })
    const rows = await admin<Json>('SELECT id, "recordType", "recordId", "partyId", visibility::text[] AS visibility, category::text AS category FROM "StoredFile" WHERE id = ANY($1::uuid[]) ORDER BY "originalName"', [[logo.id, reference.id, sheet.id]])
    expect(rows).toEqual([
      { id: logo.id, recordType: 'PortalOrderRequest', recordId: draft.id, partyId: partyA, visibility: ['OFFICE', 'PARTNER'], category: 'ARTWORK' },
      { id: reference.id, recordType: 'PortalOrderRequest', recordId: draft.id, partyId: partyA, visibility: ['OFFICE', 'PARTNER'], category: null },
      { id: sheet.id, recordType: 'PortalOrderRequestLine', recordId: draft.lineId, partyId: partyA, visibility: ['OFFICE', 'PARTNER'], category: 'MEASUREMENTS' },
    ])
    const read = (await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)).request
    expect(read.files.logos.map((file: Json) => [file.id, file.lineId])).toEqual([[logo.id, null]])
    expect(read.files.references.map((file: Json) => [file.id, file.lineId])).toEqual([[reference.id, null]])
    expect(read.files.sheets.map((file: Json) => [file.id, file.lineId, file.originalName])).toEqual([[sheet.id, draft.lineId, 'made-up-alpha-sizes.pdf']])
    // Who of A added each: the draft's own audit rows (the person), and one draft_changed per file.
    const audits = await admin<{ actorId: string }>(`SELECT "actorId" FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'portalOrdering.addDraftFile' AND "recordId" = $2 ORDER BY at`, [T, draft.id])
    expect(audits.map((row) => row.actorId)).toEqual([ids.aBuyer, ids.aDesigner, ids.aBuyer])
    expect((await admin(`SELECT 1 FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'portal_order_request.draft_changed' AND subject = $2`, [T, draft.id])).length).toBeGreaterThanOrEqual(5)
  })

  it('a picture that is a reference (it has no category) goes onto a new design and onto the office’s style draft; a measurement sheet never', async () => {
    const draft = await draftWithLine()
    const picture = await upload('aBuyer', draft.id, 'REFERENCE', 'made-up-front.png', 'image/png', png('made-up front'), draft.lineId)
    const sheet = await upload('aBuyer', draft.id, 'SHEET', 'made-up-sizes.png', 'image/png', png('made-up sizes'), draft.lineId)
    expect(await admin('SELECT category::text AS category FROM "StoredFile" WHERE id = $1', [picture.id])).toEqual([{ category: null }])
    const design = await ok('aBuyer', 'POST', '/portal/catalogue/designs', { name: 'Made-up jacket with a picture', kind: 'suit', pictureFileId: picture.id }, 201)
    expect(design.pictureWords).toBeNull()
    expect(await admin('SELECT f."originalName" AS name FROM "StyleImage" i JOIN "StoredFile" f ON f.id = i."fileId" WHERE i."styleId" = $1', [design.styleId])).toEqual([{ name: 'made-up-front.png' }])
    expect((await call('aBuyer', 'POST', '/portal/catalogue/designs', { name: 'Made-up jacket of a sheet', kind: 'suit', pictureFileId: sheet.id })).status).toBe(400)
    // One that shows prices: not for who sees none, and it says no more than for a file that is not there.
    await admin('UPDATE "StoredFile" SET priced = true WHERE id = $1', [picture.id])
    expect((await call('aDesigner', 'POST', '/portal/catalogue/designs', { name: 'Made-up jacket with prices', kind: 'suit', pictureFileId: picture.id })).status).toBe(400)
    await admin('UPDATE "StoredFile" SET priced = false WHERE id = $1', [picture.id])
    const [{ scale, version }] = (await admin<{ scale: string; version: number }>('SELECT s."sizeScaleId" AS scale, r.version FROM "Style" s, "PortalOrderRequest" r WHERE s.id = $1 AND r.id = $2', [G.style, draft.id])) as [{ scale: string; version: number }]
    const office = officeWith(['orders.view', 'threads.read', 'files.read', 'files.upload', 'product.styles.view', 'product.styles.manage'])
    const body = { version, code: 'MADE-UP-PIC-1', productType: 'OTHER' as const, sizeScaleId: scale, sizes: ['50'], baseSize: '50', ppeCategory: 'CATEGORY_II' as const }
    await expect(styleDraftOfRequest(h.app, office as unknown as FastifyRequest, draft.id, { ...body, fileIds: [sheet.id] })).rejects.toThrow('Pick logos or references of this draft')
    expect((await styleDraftOfRequest(h.app, office as unknown as FastifyRequest, draft.id, { ...body, fileIds: [picture.id] })).files.notCarried).toEqual([])
  })

  it('who fills a draft and may not send it asks: whoever may order reads it in the bell, once; nothing goes to the factory; another customer finds nothing', async () => {
    const draft = await draftWithLine('aDesigner')
    await admin('UPDATE "PortalOrderRequest" SET subject = $2, version = version + 1 WHERE id = $1', [draft.id, 'Made-up race suits'])
    const url = `/portal/order-requests/${draft.id}/ask-to-send`
    expect((await call('aDesigner', 'POST', `/portal/order-requests/${draft.id}/send`, { version: draft.version + 1 })).status).toBe(403)
    const asked = await ok('aDesigner', 'POST', url)
    expect(asked).toEqual({ names: expect.arrayContaining([(await admin<{ name: string }>('SELECT "displayName" AS name FROM "User" WHERE id = $1', [ids.aBuyer]))[0]!.name]), again: false })
    expect(await ok('aDesigner', 'POST', url)).toEqual({ ...asked, again: true })
    const events = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'portal_order_request.send_asked' AND subject = $2`, [T, draft.id])
    expect(events.map((row) => row.payload)).toEqual([{ requestId: draft.id, partyId: partyA, askedById: ids.aDesigner }])
    // The news: for whoever may order here, never for the one who asks, and it names the draft by its own words.
    const rule = PARTNER_RULES.find((one) => one.events.includes('portal_order_request.send_asked'))!
    const [news] = await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => rule.drafts({ tx: client, now: h.clock.now() } as never, events[0]!.payload))
    expect(news).toMatchObject({ messageKey: 'portal.order_request.ask_to_send', record: { type: 'PortalOrderRequest', id: draft.id, label: 'Made-up race suits' }, partyId: partyA })
    const readers = await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => partyReaders(client, T, partyA, news!.companyId, h.clock.now()))
    const told = readers.filter((reader) => news!.forReader!(reader)).map((reader) => reader.personId)
    expect(told).toContain(ids.aBuyer)
    expect(told).not.toContain(ids.aDesigner)
    expect((await call('aBuyer', 'POST', url)).status, 'who may send sends').toBe(409)
    expect((await call('bBuyer', 'POST', url)).status).toBe(404)
    expect((await admin<{ status: string }>('SELECT status::text AS status FROM "PortalOrderRequest" WHERE id = $1', [draft.id]))[0]!.status).toBe('DRAFT')
  })

  it('the office reads them; a measurement sheet is named only with sales.measurements.view (else locked, no name)', async () => {
    const noSheets = officeWith(['orders.view', 'threads.read', 'files.read'])
    const listed = (await listOfficeRequests(noSheets, { status: 'DRAFT', partyId: partyA })).requests.find((row) => row.id === G.draft.id)!
    expect(listed.draft!.files.logos).toEqual([expect.objectContaining({ id: G.logo.id, originalName: 'made-up-alpha-logo.png', locked: false })])
    expect(listed.draft!.files.sheets).toEqual([expect.objectContaining({ id: G.sheet.id, lineId: G.draft.lineId, originalName: null, locked: true })])
    expect(JSON.stringify(listed)).not.toContain('made-up-alpha-sizes.pdf')
    // od-fx3: the checklist went; the logos and references are the row's own files.
    expect(listed.draft!.files.logos.length).toBeGreaterThan(0)
    expect(listed.draft!.files.references.length).toBeGreaterThan(0)
    const withSheets = officeWith(['orders.view', 'threads.read', 'files.read', 'sales.measurements.view'])
    const view = await officeRequestView(withSheets, G.draft.id)
    expect(view.request.draft!.files.sheets).toEqual([expect.objectContaining({ id: G.sheet.id, originalName: 'made-up-alpha-sizes.pdf', locked: false })])
  })

  it('removes a file by its version (a stale one: 409); the cap of DRAFT_FILES_MAX refuses the next in words', async () => {
    const stale = await call('aBuyer', 'DELETE', `/portal/order-requests/${G.draft.id}/files/${G.reference.id}?version=${G.reference.version + 5}`)
    expect(stale.status).toBe(409)
    const removed = await ok('aBuyer', 'DELETE', `/portal/order-requests/${G.draft.id}/files/${G.reference.id}?version=${G.reference.version}`)
    expect(removed.request.files.references).toEqual([])
    expect((await admin<{ status: string }>('SELECT status::text AS status FROM "StoredFile" WHERE id = $1', [G.reference.id]))[0]!.status).toBe('REMOVED') // s3-files, pin moved: a draft's file is removed (bytes kept), never deleted
    // The cap: a new draft takes DRAFT_FILES_MAX announced files (left waiting for their bytes: they count), then one more is refused.
    const capped = await draftWithLine()
    for (let index = 0; index < DRAFT_FILES_MAX; index += 1) await ok('aBuyer', 'POST', `/portal/order-requests/${capped.id}/files`, meta('REFERENCE', `made-up-${index}.pdf`, 'application/pdf', pdf(`n${index}`)), 201)
    const full = await call('aBuyer', 'POST', `/portal/order-requests/${capped.id}/files`, meta('REFERENCE', 'made-up-one-more.pdf', 'application/pdf', pdf('one more'), capped.lineId))
    expect(full.status).toBe(409)
    expect(issuesOf(full)).toEqual([expect.objectContaining({ path: 'refusal/TOO_MANY_FILES', message: DRAFT_FILE_WORDS.TOO_MANY_FILES.en.replaceAll('{max}', String(DRAFT_FILES_MAX)) })])
  })

  it('W-CP-1 / W-CP-3: customer B uploads to, completes, removes or reads none of A’s draft files; a line of another draft is never named', async () => {
    const base = `/portal/order-requests/${G.draft.id}/files`
    const bytes = pdf('beta')
    expect((await call('bBuyer', 'POST', base, meta('LOGO', 'made-up-beta.pdf', 'application/pdf', bytes))).status).toBe(404)
    for (const file of [G.logo, G.sheet]) {
      expect((await call('bBuyer', 'POST', `${base}/${file.id}/complete`)).status).toBe(404)
      expect((await call('bBuyer', 'DELETE', `${base}/${file.id}?version=${file.version}`)).status).toBe(404)
      expect((await call('bBuyer', 'GET', `/files/${file.id}`)).status).toBe(404)
    }
    expect(JSON.stringify((await call('bBuyer', 'GET', `/files?recordType=PortalOrderRequest&recordId=${G.draft.id}`)).body)).not.toMatch(/made-up-alpha/)
    // B's own draft: A's line and A's files are not B's to name (not found, as a wrong id).
    const theirs = await ok('bBuyer', 'POST', '/portal/order-requests', {}, 201)
    expect((await call('bBuyer', 'POST', `/portal/order-requests/${theirs.request.id}/files`, meta('SHEET', 'made-up-beta.pdf', 'application/pdf', bytes, G.draft.lineId))).status).toBe(404)
    expect((await call('bBuyer', 'POST', `/portal/order-requests/${theirs.request.id}/files/${G.logo.id}/complete`)).status).toBe(404)
    // A's other draft: the first draft's line is not its line; the first draft's file is not its file.
    const other = await draftWithLine()
    const wrongLine = await call('aBuyer', 'POST', `/portal/order-requests/${other.id}/files`, meta('SHEET', 'made-up-alpha-other.pdf', 'application/pdf', pdf('other'), G.draft.lineId))
    expect(wrongLine.status).toBe(404)
    expect((await call('aBuyer', 'DELETE', `/portal/order-requests/${other.id}/files/${G.logo.id}?version=${G.logo.version}`)).status).toBe(404)
    expect(await admin('SELECT id FROM "StoredFile" WHERE "tenantId" = $1 AND "partyId" = $2 AND "recordId" = ANY($3::uuid[])', [T, partyB, [G.draft.id, G.draft.lineId]])).toEqual([])
  })

  // od-ts t.6 (the Owner's picture: a "Logo" toggle on each attachment).
  it('od-ts t.6: the Logo toggle moves A’s own file between logos and references (the version moves); customer B moves none of A’s files (404); a measurement sheet stays one (409)', async () => {
    const read = await ok('aBuyer', 'GET', `/portal/order-requests/${G.draft.id}`)
    const base = `/portal/order-requests/${G.draft.id}/files`
    // Customer B: A's draft and A's files are not B's to name (not found, as a wrong id), not even through B's own draft.
    for (const file of [G.logo, G.sheet]) expect((await call('bBuyer', 'PATCH', `${base}/${file.id}`, { version: read.request.version, part: 'REFERENCE' })).status).toBe(404)
    const theirs = await ok('bBuyer', 'POST', '/portal/order-requests', {}, 201)
    expect((await call('bBuyer', 'PATCH', `/portal/order-requests/${theirs.request.id}/files/${G.logo.id}`, { version: theirs.request.version, part: 'REFERENCE' })).status).toBe(404)
    // Nothing of A's moved: the logo is still filed as artwork, the draft at its version.
    expect((await admin<{ category: string | null }>('SELECT category FROM "StoredFile" WHERE id = $1', [G.logo.id]))[0]!.category).toBe('ARTWORK')
    expect((await ok('aBuyer', 'GET', `/portal/order-requests/${G.draft.id}`)).request.version).toBe(read.request.version)
    // A's own: the logo becomes a reference (one version up), and a logo again.
    const moved = await ok('aBuyer', 'PATCH', `${base}/${G.logo.id}`, { version: read.request.version, part: 'REFERENCE' })
    expect(moved.request.version).toBe(read.request.version + 1)
    expect(moved.request.files.references.map((file: Json) => file.id)).toContain(G.logo.id)
    expect(moved.request.files.logos.map((file: Json) => file.id)).not.toContain(G.logo.id)
    expect((await admin<{ category: string | null }>('SELECT category FROM "StoredFile" WHERE id = $1', [G.logo.id]))[0]!.category).toBeNull()
    const back = await ok('aBuyer', 'PATCH', `${base}/${G.logo.id}`, { version: moved.request.version, part: 'LOGO' })
    expect(back.request.files.logos.map((file: Json) => file.id)).toContain(G.logo.id)
    // A measurement sheet is body data: it stays one (in words).
    const sheet = await call('aBuyer', 'PATCH', `${base}/${G.sheet.id}`, { version: back.request.version, part: 'LOGO' })
    expect(sheet.status).toBe(409)
    expect(issuesOf(sheet)).toEqual([{ path: 'refusal/SHEET_STAYS', message: DRAFT_FILE_WORDS.SHEET_STAYS.en }])
  })

  it('its confirm says what became of a file: here; the virus check still looks at it (`held`); or it did not arrive whole, and waits for nothing', async () => {
    const draft = await draftWithLine()
    const base = `/portal/order-requests/${draft.id}/files`
    const send = async (name: string, whole = true): Promise<Json> => {
      const announced = await ok('aBuyer', 'POST', base, meta('REFERENCE', name, 'image/png', png(name)), 201)
      await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: png(name) })
      // What lies in the store is not what was announced.
      if (!whole) await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET "sizeBytes" = "sizeBytes" + 7 WHERE id = '${announced.file.id}'; COMMIT;`)
      return (await call('aBuyer', 'POST', `${base}/${announced.file.id}/complete`)).body.file
    }
    expect(await send('made-up-good.png')).toMatchObject({ status: 'AVAILABLE', held: false })
    expect(await send('made-up-half.png', false)).toMatchObject({ status: 'QUARANTINED', held: false })
    // The scanner does not answer now: the file waits for it. It answers "not safe": nothing will show later.
    useScanner({ kind: 'clamav', scan: () => Promise.reject(new ScannerUnavailableError('made-up: busy')) })
    try {
      expect(await send('made-up-looked-at.png')).toMatchObject({ status: 'QUARANTINED', held: true })
      useScanner({ kind: 'clamav', scan: async () => ({ verdict: 'INFECTED', engine: 'made-up', finding: 'made-up' }) })
      expect(await send('made-up-not-safe.png')).toMatchObject({ status: 'QUARANTINED', held: false })
    } finally {
      useScanner(undefined)
    }
    // Only its confirm says it: a list of files does not.
    expect(JSON.stringify((await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)).request.files)).not.toContain('"held"')
  })

  it('refused in words: no upload capability (and the read says so), a sent request; closed on staging without the scanner (the e-mail way)', async () => {
    const draft = await draftWithLine()
    const held = await call('aNoUpload', 'POST', `/portal/order-requests/${draft.id}/files`, meta('LOGO', 'made-up.png', 'image/png', png('held')))
    expect(held.status).toBe(403)
    expect(issuesOf(held)).toEqual([expect.objectContaining({ path: 'refusal/NO_UPLOAD', message: PORTAL_UPLOAD_WORDS.NO_UPLOAD.en })])
    expect((await ok('aNoUpload', 'GET', `/portal/order-requests/${draft.id}`)).request.uploads).toEqual({ open: false, words: PORTAL_UPLOAD_WORDS.NO_UPLOAD.en })
    await onStaging(async () => {
      const closed = await call('aBuyer', 'POST', `/portal/order-requests/${draft.id}/files`, meta('LOGO', 'made-up-staging.png', 'image/png', png('staging')))
      expect(closed.status).toBe(503)
      expect(closed.body.error.message).toBe(CLOSED_WORDS)
      expect((await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)).request.uploads).toEqual({ open: false, words: CLOSED_WORDS })
      // The page knows it before anybody picks a file.
      expect((await ok('aBuyer', 'GET', '/portal/me')).filesOpen).toBe(false)
      // A photo picked on an empty page made a draft, and did not arrive: such a draft is no order, and is never sent as one.
      const empty = (await ok('aBuyer', 'POST', '/portal/order-requests', { source: 'PICKER' }, 201)).request
      expect((await call('aBuyer', 'POST', `/portal/order-requests/${empty.id}/files`, meta('REFERENCE', 'made-up-photo.png', 'image/png', png('photo')))).status).toBe(503)
      const nothing = await call('aBuyer', 'POST', `/portal/order-requests/${empty.id}/send`, { version: empty.version })
      expect([nothing.status, issuesOf(nothing).map((issue) => issue.path)]).toEqual([409, ['refusal/NOTHING_IN_IT']])
      // One word is enough.
      const named = (await ok('aBuyer', 'PATCH', `/portal/order-requests/${empty.id}`, { version: empty.version, subject: 'Made-up jackets' })).request
      expect((await ok('aBuyer', 'POST', `/portal/order-requests/${empty.id}/send`, { version: named.version })).request.status).toBe('SENT')
    })
    expect((await ok('aBuyer', 'GET', '/portal/me')).filesOpen).toBe(true)
    expect(await admin('SELECT id FROM "StoredFile" WHERE "tenantId" = $1 AND "recordId" = $2', [T, draft.id])).toEqual([])
    // Sent: the request takes no more files (its thread still does).
    const read = await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)
    const priced = await ok('aBuyer', 'POST', `/portal/order-requests/${draft.id}/prices`, { version: read.request.version })
    await ok('aBuyer', 'POST', `/portal/order-requests/${draft.id}/send`, { version: priced.request.version })
    const late = await call('aBuyer', 'POST', `/portal/order-requests/${draft.id}/files`, meta('LOGO', 'made-up-late.png', 'image/png', png('late')))
    expect(late.status).toBe(409)
  })

  // owr-s5-f1011 (plan-S2 F11 row 39, the lead's Q2; P sheet.js:99-101, core.js:744 sizeFile — the office fills a Sent order's sizes).
  it('owr-s5-f1011: the OFFICE attaches a line\'s size sheet to a SENT order and takes it out — a Sent line write; the portal still 409; the walls hold', async () => {
    const draft = await draftWithLine()
    const read = await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)
    const priced = await ok('aBuyer', 'POST', `/portal/order-requests/${draft.id}/prices`, { version: read.request.version })
    await ok('aBuyer', 'POST', `/portal/order-requests/${draft.id}/send`, { version: priced.request.version })
    const head = async () => (await admin<{ status: string; editedBy: string | null; editedAt: string | null }>(`SELECT status::text AS status, "lastEditedById" AS "editedBy", "lastEditedAt"::text AS "editedAt" FROM "PortalOrderRequest" WHERE id = $1`, [draft.id]))[0]!
    const sent = await head()
    expect(sent.status).toBe('SENT')
    const bytes = pdf('sent sizes')
    const sheet = (name: string, lineId?: string) => meta('SHEET', name, 'application/pdf', bytes, lineId) as never
    // The customer's portal keeps DRAFT only: a size sheet on its SENT order is 409, as before.
    expect((await call('aBuyer', 'POST', `/portal/order-requests/${draft.id}/files`, sheet('made-up-late-sizes.pdf', draft.lineId))).status).toBe(409)
    const office = officeRequest(['orders.view', 'orders.manage', 'files.upload', 'files.read'])
    // Anything but a LINE's size sheet stays a draft's: a logo, a sheet on the order itself (409 in words).
    expect(await thrown(officeAnnounceFile(processFiles(), h.app, office, draft.id, meta('LOGO', 'made-up-late.png', 'image/png', png('late')) as never))).toEqual({ kind: 'conflict', message: OFFICE_DRAFT_WORDS.FILES_CLOSED.en })
    expect(await thrown(officeAnnounceFile(processFiles(), h.app, office, draft.id, sheet('made-up-order-sizes.pdf')))).toEqual({ kind: 'conflict', message: OFFICE_DRAFT_WORDS.FILES_CLOSED.en })
    // BRAND WALL: an office person limited to customer B finds no such order (as a wrong id); without files.upload: 403 in words.
    expect((await thrown(officeAnnounceFile(processFiles(), h.app, officeRequest(['orders.view', 'orders.manage', 'files.upload'], [partyB]), draft.id, sheet('made-up-b.pdf', draft.lineId))))?.kind).toBe('not_found')
    expect(await thrown(officeAnnounceFile(processFiles(), h.app, officeRequest(['orders.view', 'orders.manage']), draft.id, sheet('made-up-no-right.pdf', draft.lineId)))).toEqual({ kind: 'forbidden', message: OFFICE_DRAFT_WORDS.NO_UPLOAD.en })
    expect(await admin('SELECT id FROM "StoredFile" WHERE "tenantId" = $1 AND "recordId" = ANY($2::uuid[])', [T, [draft.id, draft.lineId]])).toEqual([])
    // The office: a line's size sheet announced, its bytes, completed — on the SENT order.
    const told = async () => (await admin(`SELECT 1 FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'portal_order_request.draft_changed' AND subject = $2`, [T, draft.id])).length
    const toldBefore = await told()
    const announced = (await officeAnnounceFile(processFiles(), h.app, office, draft.id, sheet('made-up-sent-sizes.pdf', draft.lineId), `owr-s5-f1011-${newId()}`)) as Json
    const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
    expect(put.statusCode, put.body).toBeLessThan(300)
    const done = ((await officeCompleteFile(processFiles(), h.app, office, draft.id, announced.file.id, `owr-s5-f1011-${newId()}`)) as Json).file
    expect(done).toMatchObject({ id: announced.file.id, status: 'AVAILABLE', lineId: draft.lineId })
    expect(await admin('SELECT "recordType", "recordId", category::text AS category FROM "StoredFile" WHERE id = $1', [done.id])).toEqual([{ recordType: 'PortalOrderRequestLine', recordId: draft.lineId, category: 'MEASUREMENTS' }])
    // A Sent line write: still SENT, no "saved by" moved, the audit row SENT_LINE_CHANGED_ACTION by the office person, its pages told.
    expect(await head()).toEqual(sent)
    const audits = async () => admin<{ actorId: string; after: Json }>(`SELECT "actorId", after FROM "AuditLog" WHERE "tenantId" = $1 AND action = $2 AND "recordId" = $3 ORDER BY at, id`, [T, SENT_LINE_CHANGED_ACTION, draft.id])
    expect((await audits()).map((row) => [row.actorId, row.after.fileId, row.after.lineId, row.after.part])).toEqual([[ADA, done.id, draft.lineId, 'SHEET']])
    expect(await told()).toBeGreaterThan(toldBefore)
    // A sheet that measures a person of the order stays (the roster of a sent order is frozen): 409 in words, the file still there.
    const person = newId()
    await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "PortalOrderRequestPerson" (id, "tenantId", "partyId", "requestId", "lineId", seq, name, "measureBy", "measurementFileId") VALUES ('${person}', '${T}', '${partyA}', '${draft.id}', '${draft.lineId}', 1, 'Made-up rider', 'SHEET', '${done.id}'); COMMIT;`)
    expect(await thrown(officeRemoveFile(processFiles(), h.app, office, draft.id, done.id, done.version))).toEqual({ kind: 'conflict', message: OFFICE_DRAFT_WORDS.SENT_SHEET_PEOPLE.en })
    expect((await admin<{ status: string }>('SELECT status::text AS status FROM "StoredFile" WHERE id = $1', [done.id]))[0]!.status).toBe('AVAILABLE')
    await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "PortalOrderRequestPerson" WHERE id = '${person}'; COMMIT;`)
    // Taken out by its version: DELETED, a second Sent line write; the order still SENT, nobody "saved" it.
    await officeRemoveFile(processFiles(), h.app, office, draft.id, done.id, done.version, `owr-s5-f1011-${newId()}`)
    expect((await admin<{ status: string }>('SELECT status::text AS status FROM "StoredFile" WHERE id = $1', [done.id]))[0]!.status).toBe('DELETED')
    expect((await audits()).map((row) => [row.after.fileId, row.after.removed ?? false])).toEqual([[done.id, false], [done.id, true]])
    expect(await head()).toEqual(sent)
    // The customer's portal still files nothing on its SENT order (the office's door only).
    expect((await call('aBuyer', 'POST', `/portal/order-requests/${draft.id}/files`, sheet('made-up-later-sizes.pdf', draft.lineId))).status).toBe(409)
  })

  // owb- po1.3 (pin moved): "Take out" is a soft remove — the line keeps its files (hidden while it is out, back with "Put it back");
  // a discarded draft still takes all of its files, a taken-out line's too (a sheet is personal data).
  it('a line taken out keeps its files until it is put back; a discarded draft takes all of its files, a taken-out line’s too', async () => {
    const draft = await draftWithLine()
    const sheet = await upload('aBuyer', draft.id, 'SHEET', 'made-up-alpha-team.pdf', 'application/pdf', pdf('team sizes'), draft.lineId)
    const logo = await upload('aBuyer', draft.id, 'LOGO', 'made-up-alpha-badge.png', 'image/png', png('badge'))
    const read = await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)
    const out = await ok('aBuyer', 'DELETE', `/portal/order-requests/${draft.id}/lines/${draft.lineId}?version=${read.request.version}`)
    expect(out.request.files.sheets).toEqual([])
    expect(out.request.removedLines.map((line: Json) => line.id)).toEqual([draft.lineId])
    expect((await admin<{ status: string }>('SELECT status::text AS status FROM "StoredFile" WHERE id = $1', [sheet.id]))[0]!.status).toBe('AVAILABLE')
    const back = await ok('aBuyer', 'POST', `/portal/order-requests/${draft.id}/lines/${draft.lineId}/put-back`, { version: out.request.version })
    expect(back.request.files.sheets.map((file: Json) => file.id)).toEqual([sheet.id])
    const again = await ok('aBuyer', 'DELETE', `/portal/order-requests/${draft.id}/lines/${draft.lineId}?version=${back.request.version}`)
    expect(await ok('aBuyer', 'DELETE', `/portal/order-requests/${draft.id}?version=${again.request.version}`)).toEqual({ discarded: true, withdrawn: false })
    expect((await admin<{ status: string }>('SELECT status::text AS status FROM "StoredFile" WHERE id = $1', [sheet.id]))[0]!.status).toBe('DELETED')
    expect((await admin<{ status: string }>('SELECT status::text AS status FROM "StoredFile" WHERE id = $1', [logo.id]))[0]!.status).toBe('REMOVED') // s3-files, pin moved: only a discarded draft's sheets (body data) are deleted
  })

  it('s2-draft-files: a draft’s files follow the draft’s read right — by address, in a list, on the Documents page, in the acts; once Sent as any shared file', async () => {
    const draft = await draftWithLine()
    const onDraft = await upload('aBuyer', draft.id, 'REFERENCE', 'made-up-alpha-follows.pdf', 'application/pdf', pdf('follows'))
    const onLine = await upload('aDesigner', draft.id, 'REFERENCE', 'made-up-alpha-follows-line.pdf', 'application/pdf', pdf('follows line'), draft.lineId)
    const reads = (id: string) => [`/files/${id}`, `/files/${id}/download`, `/files/${id}/preview`, `/files/${id}/versions`]
    const lists = [`/files?recordType=PortalOrderRequest&recordId=${draft.id}`, `/files?recordType=PortalOrderRequestLine&recordId=${draft.lineId}`]
    const bare = (answer: Answer): Json => {
      const { requestId: _requestId, ...error } = (answer.body?.error ?? {}) as Json
      return { status: answer.status, ...error }
    }
    // Who keeps drafts opens them at once: the uploader its own, a colleague the other's.
    for (const who of ['aBuyer', 'aDesigner'] as const) for (const file of [onDraft, onLine]) for (const url of reads(file.id)) expect((await call(who, 'GET', url)).status, `${who} ${url}`).toBe(200)
    expect(JSON.stringify(await ok('aBuyer', 'GET', lists[0]!))).toContain(onDraft.id)
    // A colleague who keeps none: word for word a wrong id, nothing in a list, no document, no act.
    const unknown = newId()
    for (const file of [onDraft, onLine]) {
      for (const [index, url] of reads(file.id).entries()) expect(bare(await call('aQuality', 'GET', url)), url).toEqual(bare(await call('aQuality', 'GET', reads(unknown)[index]!)))
      for (const [act, body] of [['remove', {}], ['put-back', {}], ['rename', { name: 'made-up-other.pdf' }], ['versions', { originalName: 'x.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) }], ['complete', {}]] as const) {
        const answer = bare(await call('aQuality', 'POST', `/portal/files/${file.id}/${act}`, body))
        expect(answer, act).toMatchObject({ status: 404 })
        expect(answer, act).toEqual(bare(await call('aQuality', 'POST', `/portal/files/${unknown}/${act}`, body)))
      }
      expect((await call('aQuality', 'POST', `/portal/customer-documents/${file.id}/download`, { mode: 'download' })).status).toBe(404)
    }
    for (const url of [...lists, '/portal/customer-documents']) {
      const told = JSON.stringify(await ok('aQuality', 'GET', url))
      for (const word of [onDraft.id, onLine.id, 'made-up-alpha-follows']) expect(told, url).not.toContain(word)
    }
    expect(await admin(`SELECT count(*)::int AS n FROM "StoredFile" WHERE id = ANY($1::uuid[]) AND status = 'AVAILABLE'`, [[onDraft.id, onLine.id]])).toEqual([{ n: 2 }])
    // Sent: any reader of the customer opens them, as every file shared with it.
    const read = await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)
    const priced = await ok('aBuyer', 'POST', `/portal/order-requests/${draft.id}/prices`, { version: read.request.version })
    await ok('aBuyer', 'POST', `/portal/order-requests/${draft.id}/send`, { version: priced.request.version })
    for (const file of [onDraft, onLine]) expect((await call('aQuality', 'GET', `/files/${file.id}`)).status).toBe(200)
  })

  it('s3-files 3: a renamed file of a draft shows once, and counts once; a Replace not there yet changes nothing; a discarded draft takes every version', async () => {
    const draft = await draftWithLine()
    const logo = await upload('aBuyer', draft.id, 'LOGO', 'made-up-alpha-first.png', 'image/png', png('first'))
    const renamed = await ok('aBuyer', 'POST', `/portal/files/${logo.id}/rename`, { name: 'made-up-alpha-second.png' }, 201)
    const logos = async () => ((await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)).request.files.logos as Json[]).map((file) => [file.id, file.originalName])
    expect(await logos()).toEqual([[renamed.file.id, 'made-up-alpha-second.png']])
    // A new version announced, its bytes not sent: the one in force stays, alone.
    const bytes = png('third')
    await ok('aBuyer', 'POST', `/portal/files/${renamed.file.id}/versions`, { originalName: 'made-up-alpha-third.png', contentType: 'image/png', sizeBytes: bytes.length, sha256: sha(bytes) }, 201)
    expect(await logos()).toEqual([[renamed.file.id, 'made-up-alpha-second.png']])
    // The cap counts documents, not versions: DRAFT_FILES_MAX - 1 more still fit, then one is refused.
    for (let index = 1; index < DRAFT_FILES_MAX; index += 1) await ok('aBuyer', 'POST', `/portal/order-requests/${draft.id}/files`, meta('REFERENCE', `made-up-v${index}.pdf`, 'application/pdf', pdf(`v${index}`)), 201)
    expect((await call('aBuyer', 'POST', `/portal/order-requests/${draft.id}/files`, meta('REFERENCE', 'made-up-v-more.pdf', 'application/pdf', pdf('v more')))).status).toBe(409)
    const read = await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)
    await ok('aBuyer', 'DELETE', `/portal/order-requests/${draft.id}?version=${read.request.version}`)
    expect(await admin(`SELECT "versionNo", status::text AS status FROM "StoredFile" WHERE id = $1 OR "seriesId" = $1 ORDER BY "versionNo"`, [logo.id])).toEqual([
      { versionNo: 1, status: 'REMOVED' },
      { versionNo: 2, status: 'REMOVED' },
      { versionNo: 3, status: 'DELETED' },
    ])
  })

  it('s3-files: the read’s removedFiles — the customer’s and the factory’s removes, the newest first, no sheet; put back by the one who may; none offered once withdrawn; customer B reads nothing', async () => {
    const draft = await draftWithLine()
    const url = `/portal/order-requests/${draft.id}`
    const logo = await upload('aBuyer', draft.id, 'LOGO', 'made-up-alpha-gone-logo.png', 'image/png', png('gone logo'))
    const reference = await upload('aBuyer', draft.id, 'REFERENCE', 'made-up-alpha-gone-mood.pdf', 'application/pdf', pdf('gone mood'), draft.lineId)
    const sheet = await upload('aBuyer', draft.id, 'SHEET', 'made-up-alpha-gone-sizes.pdf', 'application/pdf', pdf('gone sizes'), draft.lineId)
    const kept = await upload('aBuyer', draft.id, 'REFERENCE', 'made-up-alpha-kept.pdf', 'application/pdf', pdf('kept'))
    expect((await ok('aBuyer', 'GET', url)).request.removedFiles).toEqual([])
    await ok('aBuyer', 'DELETE', `${url}/files/${sheet.id}?version=${sheet.version}`)
    await ok('aBuyer', 'POST', `/portal/files/${logo.id}/remove`)
    const office = officeRequest(['orders.view', 'orders.manage', 'files.read', 'files.upload', 'files.delete'])
    await officeRemoveFile(processFiles(), h.app, office, draft.id, reference.id, reference.version, `s3files-${newId()}`)
    const removed = (await ok('aBuyer', 'GET', url)).request.removedFiles as Json[]
    expect(removed).toEqual([
      { id: reference.id, lineId: draft.lineId, name: 'made-up-alpha-gone-mood.pdf', kind: 'ATTACHMENT', category: null, contentType: 'application/pdf', sizeBytes: reference.sizeBytes, status: 'REMOVED', removedAt: expect.any(String), removedBy: { side: 'FACTORY', name: 'The factory' }, canPutBack: false, from: { side: 'CUSTOMER', name: expect.any(String) } },
      expect.objectContaining({ id: logo.id, lineId: null, name: 'made-up-alpha-gone-logo.png', category: 'ARTWORK', removedBy: { side: 'CUSTOMER', name: people.aBuyer.split('@')[0] }, canPutBack: true }),
    ])
    expect(((await officeDraftView(h.app, office, draft.id)) as Json).request.removedFiles.map((file: Json) => [file.id, file.canPutBack, file.removedBy.side])).toEqual([[reference.id, true, 'FACTORY'], [logo.id, true, 'CUSTOMER']])
    // BRAND WALL: B finds no such order; B's own draft lists nothing of A's.
    expect((await call('bBuyer', 'GET', url)).status).toBe(404)
    const theirs = await ok('bBuyer', 'POST', '/portal/order-requests', {}, 201)
    expect(theirs.request.removedFiles).toEqual([])
    await ok('aBuyer', 'POST', `/portal/files/${logo.id}/put-back`)
    const read = (await ok('aBuyer', 'GET', url)).request
    expect(read.files.logos.map((file: Json) => file.id)).toEqual([logo.id])
    expect(read.removedFiles.map((file: Json) => file.id)).toEqual([reference.id])
    // Sent, then withdrawn: still listed, nothing to put back.
    await ok('aBuyer', 'POST', `/portal/files/${logo.id}/remove`)
    const priced = await ok('aBuyer', 'POST', `${url}/prices`, { version: read.version })
    const sent = await ok('aBuyer', 'POST', `${url}/send`, { version: priced.request.version })
    expect((sent.request.removedFiles as Json[]).find((file) => file.id === logo.id)!.canPutBack).toBe(true)
    await ok('aBuyer', 'POST', `${url}/withdraw`, { version: sent.request.version })
    const ended = (await ok('aBuyer', 'GET', url)).request
    expect((ended.removedFiles as Json[]).map((file) => file.canPutBack)).toEqual([false, false])
    expect(ended.files.references.map((file: Json) => [file.id, file.canChange])).toEqual([[kept.id, { rename: false, replace: false, remove: false }]])
    // The routes refuse as well, at both doors (409 in words).
    for (const [route, body] of [
      [`${logo.id}/put-back`, {}],
      [`${kept.id}/remove`, {}],
      [`${kept.id}/rename`, { name: 'made-up-alpha-other.pdf' }],
      [`${kept.id}/versions`, { originalName: 'x.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) }],
    ] as const) {
      const refused = await call('aBuyer', 'POST', `/portal/files/${route}`, body)
      expect([refused.status, refused.body.error?.message], route).toEqual([409, FILE_ACT_REFUSALS.ENDED_REQUEST.en])
    }
    const words = { kind: 'conflict', message: FILE_ACT_REFUSALS.ENDED_REQUEST.en }
    expect(await thrown(officePutBackFamilyFile(office, logo.id))).toEqual(words)
    expect(await thrown(officeRemoveFamilyFile(office, kept.id, {}))).toEqual(words)
    expect(await thrown(refuseEndedRequestFile(office, kept.id))).toEqual(words) // the files module's Rename, new version, Restore
    // BRAND WALL: an office person of customer B only is told "not found", never that the order ended.
    expect((await thrown(refuseEndedRequestFile(officeRequest(['orders.view', 'files.read', 'files.upload'], [partyB]), kept.id)))?.kind).toBe('not_found')
  })

  it('s3-files 4: a measurement sheet of a draft is not renamed, replaced or removed by the file routes (409 in words); the draft’s own remove sets its people back to later', async () => {
    const draft = await draftWithLine()
    // A person is measured by a sheet on a by-person row (the database's rule): a made-to-measure row of the draft carries the sheet.
    const tailored = await ok('aBuyer', 'POST', `/portal/order-requests/${draft.id}/custom-lines`, { version: draft.version, line: { sizing: 'MADE_TO_MEASURE' } })
    const mtmLine = (tailored.request.customLines as Json[]).find((line) => line.kind === 'MADE_TO_MEASURE')!.id as string
    const sheet = await upload('aBuyer', draft.id, 'SHEET', 'made-up-alpha-rider.pdf', 'application/pdf', pdf('rider sizes'), mtmLine)
    const read = await ok('aBuyer', 'GET', `/portal/order-requests/${draft.id}`)
    expect(read.request.files.sheets).toEqual([expect.objectContaining({ id: sheet.id, canChange: { rename: false, replace: false, remove: false } })])
    for (const [url, body] of [
      [`/portal/files/${sheet.id}/remove`, {}],
      [`/portal/files/${sheet.id}/rename`, { name: 'made-up-alpha-rider-2.pdf' }],
      [`/portal/files/${sheet.id}/versions`, { originalName: 'x.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) }],
    ] as const) {
      const refused = await call('aBuyer', 'POST', url, body)
      expect([refused.status, refused.body.error?.message], url).toEqual([409, FILE_ACT_REFUSALS.REQUEST_SHEET.en])
    }
    const person = newId()
    await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "PortalOrderRequestPerson" (id, "tenantId", "partyId", "requestId", "lineId", seq, name, "measureBy", "measurementFileId") VALUES ('${person}', '${T}', '${partyA}', '${draft.id}', '${mtmLine}', 1, 'Made-up rider', 'SHEET', '${sheet.id}'); COMMIT;`)
    const removed = await ok('aBuyer', 'DELETE', `/portal/order-requests/${draft.id}/files/${sheet.id}?version=${sheet.version}`)
    expect(removed.request.files.sheets).toEqual([])
    expect((await admin<{ file: string | null }>(`SELECT "measurementFileId" AS file FROM "PortalOrderRequestPerson" WHERE id = $1`, [person]))[0]).toEqual({ file: null })
    // Body data: deleted at once (as before s3-files), so there is nothing to put back.
    expect((await admin<{ status: string }>('SELECT status::text AS status FROM "StoredFile" WHERE id = $1', [sheet.id]))[0]!.status).toBe('DELETED')
    expect((await call('aBuyer', 'POST', `/portal/files/${sheet.id}/put-back`)).status).toBe(404)
    // An upload that never arrived is taken out too: deleted, nothing to put back.
    const now = (await ok('aBuyer', 'POST', `/portal/order-requests/${draft.id}/files`, meta('REFERENCE', 'made-up-never-sent.pdf', 'application/pdf', pdf('never sent')), 201)).file
    const left = await ok('aBuyer', 'DELETE', `/portal/order-requests/${draft.id}/files/${now.id}?version=${now.version}`)
    expect([left.request.files.references, left.request.removedFiles]).toEqual([[], []])
  })

  it('s2-request-files: a priced file and, at the portal, another customer’s content are named to nobody they are not for; the small pictures follow the same walls', async () => {
    const draft = await draftWithLine()
    const url = `/portal/order-requests/${draft.id}`
    const front = await upload('aBuyer', draft.id, 'LOGO', 'made-up-alpha-front.png', 'image/png', png('front'))
    const sheet = await upload('aBuyer', draft.id, 'SHEET', 'made-up-alpha-chest.pdf', 'application/pdf', pdf('chest'), draft.lineId)
    const copied = await upload('aBuyer', draft.id, 'REFERENCE', 'made-up-copied.pdf', 'application/pdf', pdf('copied'))
    // The office's paper named like a price paper is born priced (s3-files N31).
    const office = officeRequest(['orders.view', 'orders.manage', 'files.read', 'files.upload'])
    const bytes = pdf('our prices')
    const announced = (await officeAnnounceFile(processFiles(), h.app, office, draft.id, meta('REFERENCE', 'made-up price list.pdf', 'application/pdf', bytes) as never, `s2files-${newId()}`)) as Json
    expect((await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })).statusCode).toBeLessThan(300)
    await officeCompleteFile(processFiles(), h.app, office, draft.id, announced.file.id, `s2files-${newId()}`)
    const priced = announced.file.id as string
    expect((await admin<{ priced: boolean }>('SELECT priced FROM "StoredFile" WHERE id = $1', [priced]))[0]).toEqual({ priced: true })
    // Its content is customer B's: a copy of B's own file, filed on A's draft by mistake.
    // B's own draft (no line: SEED-JKT-02 is A's own label, never in B's catalogue).
    const theirs = (await ok('bBuyer', 'POST', '/portal/order-requests', {}, 201)).request as Json
    const beta = await upload('bBuyer', theirs.id, 'REFERENCE', 'made-up-beta-mood.pdf', 'application/pdf', pdf('beta mood'))
    await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET "sourceFileId" = '${beta.id}' WHERE id = '${copied.id}'; COMMIT;`)

    const portalRead = async (who: Who) => (await ok(who, 'GET', url)).request.files.references.map((file: Json) => file.id) as string[]
    expect(await portalRead('aBuyer')).toEqual([priced])
    expect(await portalRead('aDesigner')).toEqual([]) // a Designer sees no prices
    expect(JSON.stringify(await ok('aDesigner', 'GET', url))).not.toMatch(/made-up (price list|copied)|made-up-copied/)
    const withPrices = officeRequest(['orders.view', 'files.read', 'money.price'])
    const officeRead = async (caller: never) => ((await officeDraftView(h.app, caller, draft.id)) as Json).request.files.references.map((file: Json) => file.id) as string[]
    expect(await officeRead(withPrices)).toEqual([copied.id, priced])
    expect(await officeRead(office)).toEqual([copied.id])
    const listed = async (caller: never) => JSON.stringify((await listOfficeRequests(caller, { status: 'DRAFT', partyId: partyA })).requests.find((row) => row.id === draft.id)!.draft!.files)
    expect(await listed(withPrices)).toContain('made-up price list.pdf')
    expect(await listed(office)).not.toContain('price list')

    // The small pictures, one call: what the reader may open, the rest absent without a word. No preview job ran here: no address yet.
    const all = { fileIds: [front.id, sheet.id, copied.id, priced, beta.id] }
    const seen = (answer: Json) => (answer.previews as Json[]).map((one) => [one.fileId, one.kind, one.inline !== null])
    expect(seen(await ok('aBuyer', 'POST', `${url}/files/previews`, all))).toEqual([[front.id, 'PICTURE', false], [sheet.id, 'LOCKED', false], [priced, 'PDF', true]])
    expect(seen(await ok('aDesigner', 'POST', `${url}/files/previews`, all))).toEqual([[front.id, 'PICTURE', false], [sheet.id, 'LOCKED', false]])
    expect(seen((await officeRequestPreviews(h.app, office, draft.id, all)) as Json)).toEqual([[front.id, 'PICTURE', false], [copied.id, 'PDF', true]])
    // BRAND WALL: B finds no such order; an office person of customer B neither.
    expect((await call('bBuyer', 'POST', `${url}/files/previews`, { fileIds: [front.id] })).status).toBe(404)
    expect((await thrown(officeRequestPreviews(h.app, officeRequest(['orders.view', 'files.read'], [partyB]), draft.id, { fileIds: [front.id] })))?.kind).toBe('not_found')
  })
})
