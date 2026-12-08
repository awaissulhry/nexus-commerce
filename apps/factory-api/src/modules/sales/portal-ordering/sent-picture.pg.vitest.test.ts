import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SENT_LINE_CHANGED_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import { OFFICE_DRAFT_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { PORTAL_UPLOAD_WORDS } from '@nexus/factory-domain/threads/partner/uploads'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, START, startHarness, type Answer, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../../platform/search/partner/testing/world'

/**
 * owr-s1-r5-6 (no-stops wave 3, S1 row 5; the Owner 12-05 "the workflow must not stop at all": the smallest door) — the office files the
 * order's picture onto a SENT order whose customer added no image before Send, so "Send the design for approval" has its mockup. On the
 * local stack with every base seed (a throwaway PostgreSQL 17 from the migrations: row-level security, the partner role's grants, the
 * file, request and picture guards are real), office people of the ready-made roles signed in through the app, the customers' people
 * signed in to the portal by e-mail code. Customer A (P1) sends a new order with one line and no file; P3 is customer B. Every name is
 * made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-ordering/sent-picture`.
 *
 *   R5-6a  Sales uploads an image (a reference on the request itself) onto the SENT order: 201, the request's own file, shared with its
 *          customer; the order still SENT, nobody "saved" it, the draft's audit row (no line changed); the general file doors stay
 *          closed; it is chosen as the order's picture and "Send the design for approval" sends it (ARTWORK opens)
 *   R5-6b  everything else stays closed on the SENT order: the customer's portal upload, a measurement sheet or a logo on the order, a
 *          reference that is no picture, a picture on a line
 *   R5-6c  a confirmed or refused order stays closed for the office; Sales of customer B and customer B's buyer never reach A's order
 */

let h: Harness
let world: PartnerWorld
let buyerA: Browser
let buyerB: Browser
let sales: Desk
let salesB: Desk
const NS = 'r56pic'
const P3 = seedUuid(NS, 'party:P3')
const betaBuyer: Person = { id: newId(), email: `berta.buyer.${NS}@brand-beta.example`, name: 'Berta Buyer' }
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('made-up mockup of the race suits')])
const PDF = Buffer.from('%PDF-1.4\n% made-up file of the r5-6 test\n%%EOF\n')
const TEXT = Buffer.from('made-up notes, no picture')

type Json = Record<string, any>
interface Desk {
  readonly browser: Browser
  readonly id: string
}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const requestId = async (number: string): Promise<string> => (await one<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND number = $2`, [world.tenantId, number])).id
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const meta = (part: string, name: string, contentType: string, bytes: Buffer, lineId?: string) => ({ part, originalName: name, contentType, sizeBytes: bytes.length, sha256: sha(bytes), ...(lineId ? { lineId } : {}) })

function send(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown): Promise<Answer> {
  return browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': `r5-6-${newId()}` } })
}
async function as(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await send(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

/** An office person of a ready-made role signed in through the app (its can()); `parties` limits the role to those customers. */
async function officeDesk(email: string, roleKey: string, parties: string[] = []): Promise<Desk> {
  const user = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email })
  await inTenant(h, world, async (client) => {
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key: roleKey } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: user.id, roleId: role.id, allCompanies: true, partyIds: parties, validFrom: new Date(START) }, select: { id: true } })
  })
  const browser = new Browser(h.app)
  const signed = await browser.signIn(NS, user.email, user.password)
  expect(signed.status, JSON.stringify(signed.body)).toBe(200)
  await enrolTotp(h, browser)
  return { browser, id: user.id }
}

/** The office's upload of one file onto the request: announced (201), its bytes to the store's presigned URL, completed. */
async function officeUpload(requestId: string, part: string, name: string, contentType: string, bytes: Buffer): Promise<Json> {
  const announced = await as(sales.browser, 'POST', `/sales/order-requests/${requestId}/files`, meta(part, name, contentType, bytes), 201)
  expect(announced.file).toMatchObject({ originalName: name, status: 'PENDING_UPLOAD', lineId: null })
  const put = await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
  expect(put.statusCode, put.body).toBeLessThan(300)
  const done = await as(sales.browser, 'POST', `/sales/order-requests/${requestId}/files/${announced.file.id}/complete`)
  expect(done.file).toMatchObject({ id: announced.file.id, status: 'AVAILABLE', lineId: null })
  return done.file
}

const head = async (id: string) =>
  one<{ status: string; version: number; editedBy: string | null; editedAt: string | null; picture: string | null }>(
    `SELECT status::text AS status, version, "lastEditedById" AS "editedBy", "lastEditedAt"::text AS "editedAt", "pictureFileId" AS picture FROM "PortalOrderRequest" WHERE id = $1`,
    [id],
  )
const filesOn = async (ids: string[]) => admin<{ id: string }>(`SELECT id FROM "StoredFile" WHERE "tenantId" = $1 AND "recordId" = ANY($2::uuid[]) ORDER BY id`, [world.tenantId, ids])

let sent = ''
let sentLine = ''

beforeAll(async () => {
  h = await startHarness('r5_6_sent_picture')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  // The FAKE file store's gateway account: room for this file's uploads (as approvals-out.pg sets it).
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [world.tenantId])
  await inTenant(h, world, async (client) => {
    // Customer B: the seed's second customer, its portal on, one buyer who may upload.
    await client.portalSettings.upsert({ where: { id: P3 }, create: { id: P3, partyId: P3, portalOn: true }, update: { portalOn: true }, select: { id: true } })
    await client.user.create({ data: { id: betaBuyer.id, email: betaBuyer.email, displayName: betaBuyer.name, status: 'ACTIVE', audience: 'PARTNER', partyId: P3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    const give = async (userId: string, partyId: string, keys: readonly string[]) => {
      for (const key of keys) {
        const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key } }, select: { id: true } })
        await client.roleAssignment.create({ data: { id: newId(), userId, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
      }
    }
    await give(betaBuyer.id, P3, ['customer-buyer', 'partner-upload'])
    // Customer A's buyer may upload too (so its refusal on the Sent order is the order's, not a missing right).
    await give(world.people.buyer.id, world.p1, ['partner-upload'])
  })
  sales = await officeDesk(`sara.sales.${NS}@seed-a.example.com`, 'sales')
  salesB = await officeDesk(`bruno.sales.${NS}@seed-a.example.com`, 'sales', [P3])
  buyerA = await signIn(h, world, world.people.buyer)
  buyerB = await signIn(h, world, betaBuyer)
  // Customer A sends a new order of one line (its own label's jacket) and no file at all.
  const style = (await one<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [world.tenantId])).id
  const colour = (await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [world.tenantId, style])).id
  const made = await as(buyerA, 'POST', '/portal/order-requests', { source: 'PICKER' }, 201)
  const filled = await as(buyerA, 'POST', `/portal/order-requests/${made.request.id}/lines`, { version: made.request.version, lines: [{ styleId: style, colourwayId: colour, sizes: [{ size: '50', quantity: 4 }] }] })
  const priced = await as(buyerA, 'POST', `/portal/order-requests/${made.request.id}/prices`, { version: filled.request.version })
  await as(buyerA, 'POST', `/portal/order-requests/${made.request.id}/send`, { version: priced.request.version })
  sent = made.request.id
  sentLine = filled.request.lines[0].id
}, 900_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s1-r5-6 the office files the picture of a Sent order (no stops: the design approval has its mockup)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('R5-6a Sales uploads an image onto the SENT order: the request’s own file, still SENT; chosen as its picture, the design is sent', async () => {
    const before = await head(sent)
    expect(before).toMatchObject({ status: 'SENT', picture: null })
    expect(await filesOn([sent, sentLine])).toEqual([])
    // No picture yet: the band's "Send the design for approval" has nothing to send (the door says "choose the order's picture first").
    expect((await as(sales.browser, 'GET', `/sales/orders/requests/${sent}/band`)).send).toBeNull()

    const file = await officeUpload(sent, 'REFERENCE', 'Made-up race suit mockup.png', 'image/png', PNG)
    // The request's own file (no line, no category), shared with its own customer as an office upload onto its draft.
    expect(await one('SELECT "recordType", "recordId"::text AS "recordId", category::text AS category, visibility::text[] AS visibility, "partyId"::text AS "partyId" FROM "StoredFile" WHERE id = $1', [file.id])).toEqual({
      recordType: 'PortalOrderRequest',
      recordId: sent,
      category: null,
      visibility: ['OFFICE', 'PARTNER'],
      partyId: world.p1,
    })
    // Still SENT, its version and "saved by" as they were; the draft's audit row by the office person (no line changed).
    expect(await head(sent)).toEqual(before)
    expect((await admin<{ actorId: string; after: Json }>(`SELECT "actorId", after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'portalOrdering.addDraftFile' AND "recordId" = $2`, [world.tenantId, sent])).map((row) => [row.actorId, row.after.fileId, row.after.lineId, row.after.part])).toEqual([[sales.id, file.id, null, 'REFERENCE']])
    expect(await admin(`SELECT id FROM "AuditLog" WHERE "tenantId" = $1 AND action = $2 AND "recordId" = $3`, [world.tenantId, SENT_LINE_CHANGED_ACTION, sent])).toEqual([])
    // Both doors read it among the order's references; the general file doors of a Sent order stay closed (a picture only).
    const office = await as(sales.browser, 'GET', `/sales/order-requests/${sent}/draft`)
    expect(office.request.files.references.map((entry: Json) => entry.id)).toEqual([file.id])
    expect(office.request.uploads).toEqual({ open: false, words: OFFICE_DRAFT_WORDS.FILES_CLOSED.en })
    const portal = await as(buyerA, 'GET', `/portal/order-requests/${sent}`)
    expect(portal.request.files.references.map((entry: Json) => entry.id)).toEqual([file.id])

    // Chosen as the order's picture; the band's send now carries it, and the design approval opens with it (ARTWORK).
    const band = await as(sales.browser, 'GET', `/sales/orders/requests/${sent}/band`)
    const chosen = await as(sales.browser, 'POST', `/sales/order-requests/${sent}/picture`, { fileId: file.id, version: band.version })
    expect(chosen.pictureFileId).toBe(file.id)
    const ready = await as(sales.browser, 'GET', `/sales/orders/requests/${sent}/band`)
    expect(ready.send).toEqual({ pictureFileId: file.id, language: expect.stringMatching(/^(it|en)$/) })
    const made = await as(sales.browser, 'POST', '/approvals-out', { kind: 'ARTWORK', recordType: 'PortalOrderRequest', recordId: sent, question: 'Made-up: is the design of your race suits right?', fileIds: [ready.send.pictureFileId], send: false }, 201)
    expect(made.request).toMatchObject({ kind: 'ARTWORK', status: 'OPEN', record: { type: 'PortalOrderRequest', id: sent }, party: { id: world.p1 } })
    expect(await one('SELECT "recordType", "sourceFileId"::text AS "sourceFileId", "partyId"::text AS "partyId" FROM "StoredFile" WHERE id = $1', [made.request.files[0].id])).toEqual({ recordType: 'ApprovalRequest', sourceFileId: file.id, partyId: world.p1 })

    // A PDF may be the picture too (the picture's ONE type rule).
    const sheet = await officeUpload(sent, 'REFERENCE', 'Made-up race suit mockup.pdf', 'application/pdf', PDF)
    expect((await one<{ recordId: string }>('SELECT "recordId"::text AS "recordId" FROM "StoredFile" WHERE id = $1', [sheet.id])).recordId).toBe(sent)
  })

  it('R5-6b everything else stays closed on the SENT order: the customer’s upload, a sheet or a logo, a file that is no picture, a line', async () => {
    const before = (await filesOn([sent, sentLine])).map((row) => row.id)
    // The customer's portal keeps DRAFT only (its read says why, in the seed buyer's Italian).
    const late = await send(buyerA, 'POST', `/portal/order-requests/${sent}/files`, meta('REFERENCE', 'made-up-late.png', 'image/png', PNG))
    expect(late.status, JSON.stringify(late.body)).toBe(409)
    expect((await as(buyerA, 'GET', `/portal/order-requests/${sent}`)).request.uploads).toEqual({ open: false, words: PORTAL_UPLOAD_WORDS.REQUEST_CLOSED.it })
    // The office: a measurement sheet or a logo on the order, a reference that is no picture, a picture on a line — 409 in words.
    for (const body of [
      meta('SHEET', 'made-up-order-sizes.pdf', 'application/pdf', PDF),
      meta('LOGO', 'made-up-logo.png', 'image/png', PNG),
      meta('REFERENCE', 'made-up-notes.txt', 'text/plain', TEXT),
      meta('REFERENCE', 'made-up-line-mockup.png', 'image/png', PNG, sentLine),
    ]) {
      const refused = await send(sales.browser, 'POST', `/sales/order-requests/${sent}/files`, body)
      expect(refused.status, `${body.part} ${body.originalName}: ${JSON.stringify(refused.body)}`).toBe(409)
      expect(refused.body.error.message).toBe(OFFICE_DRAFT_WORDS.FILES_CLOSED.en)
    }
    expect((await filesOn([sent, sentLine])).map((row) => row.id)).toEqual(before)
  })

  it('R5-6c a confirmed or refused order stays closed for the office; Sales of customer B and B’s buyer never reach A’s order', async () => {
    for (const number of ['SEED-RQ-0002', 'SEED-RQ-0003']) {
      const decided = await requestId(number)
      const held = await filesOn([decided])
      const closed = await send(sales.browser, 'POST', `/sales/order-requests/${decided}/files`, meta('REFERENCE', 'made-up-decided.png', 'image/png', PNG))
      expect(closed.status, `${number}: ${JSON.stringify(closed.body)}`).toBe(409)
      expect(await filesOn([decided])).toEqual(held)
    }
    const before = (await filesOn([sent, sentLine])).map((row) => row.id)
    // BRAND WALL: another customer's Sales and another customer's buyer find no such order (as a wrong id).
    expect((await send(salesB.browser, 'POST', `/sales/order-requests/${sent}/files`, meta('REFERENCE', 'made-up-b.png', 'image/png', PNG))).status).toBe(404)
    expect((await send(buyerB, 'POST', `/portal/order-requests/${sent}/files`, meta('REFERENCE', 'made-up-b.png', 'image/png', PNG))).status).toBe(404)
    expect((await filesOn([sent, sentLine])).map((row) => row.id)).toEqual(before)
  })
})
