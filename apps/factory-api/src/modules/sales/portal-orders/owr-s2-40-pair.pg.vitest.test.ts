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
import { forgetProgress } from './progress'

/**
 * owr-s2-40 (plan.md § 3 D3 a; prototype ui.js:19 orderPage, portal.js:22 the List's picture, :24 the card's, sheet.js:127-128): the
 * portal orders sheet's row says its PAIR (`pictures`: the first product line's front + back while no picture of the order's own is
 * chosen) beside each line's (owr-s2-1 P11 c) — on the local stack, through the real app and the real portal sign-in by code (the
 * harness of owr-reads.pg: the factory-db seeds up to shipping; customer P1 = SEED-C1 with its orders and SEED-JKT-01, its own label;
 * another customer B with its own portal). The pictures are planted with the database's rules off, colourless, with no small preview
 * yet (so no store call: each side's `small` is null). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs owr-s2-40-pair`.
 *
 *   PP-1  a Draft whose line names SEED-JKT-01: the row's pair = its line's (front + back); a Draft with no product: null; an ORDER of
 *         SEED-JKT-01 (BLK and RED lines): each line the colourless pair, the row its first line's
 *   PP-2  a picture of the order's own chosen (the Draft's pictureFileId): the row's pair null, its line keeps its own
 *   PP-3  WALL brand: customer B's Draft whose line names P1's own-label SEED-JKT-01 — no pair on its row or its line; B's sheet holds
 *         no P1 row; A's pair never says a file id, a name or a price key
 *   PP-4  owr-s2-pairs (the lead 12-02, after owr-s4-32; the portal sheet's rule, owr-s4-20c): the jacket's ONLY front a picture of a
 *         DRAFT revision — no line of A's sheet shows a front (its back of no revision stays); once that revision is RELEASED (the
 *         newest), the Draft's line (no revision of its own) shows it
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owr-s2-40-portal-pair'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const people = { buyer: 'pia.buyer@owr-pair.example.com', other: 'olaf.buyer@owr-pair-two.example.com' }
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

const A = { named: '', namedLine: '', plain: '', jacket: '', order: '' }
const B = { draft: '', line: '' }
const FILE = { front: newId(), back: newId(), chosen: newId(), draftFront: newId() }
const BOTH = { front: { small: null }, back: { small: null } }

beforeAll(async () => {
  h = await startHarness('owr_s240_pair') // a test database label holds at most 20 characters (factory-db testing/database.ts)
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
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])

  // A: a draft whose line will name SEED-JKT-01 (P1's own label) and a plain one; B: a draft whose line will name it too.
  const named = await draft(browsers.buyer, 'Made-up A named draft')
  A.named = named.request.id
  A.namedLine = named.request.customLines[0].id
  A.plain = (await draft(browsers.buyer, 'Made-up A plain draft')).request.id
  const other = await draft(browsers.other, 'Made-up B draft')
  B.draft = other.request.id
  B.line = other.request.customLines[0].id
  A.jacket = (await one<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-01'`, [T])).id
  A.order = (await one<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0001'`, [T])).id
  const store = (await one<{ id: string }>('SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 LIMIT 1', [T])).id
  const picture = (id: string, name: string, recordType: string, recordId: string) => ({
    sql: `INSERT INTO "StoredFile" (id, "tenantId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility)
          VALUES ($1, $2, $3, $4, 'PHOTO', $5, 'image/jpeg', 2400, repeat('0', 64), $6, $7, 'AVAILABLE', '{OFFICE}'::"FileAudience"[])`,
    values: [id, T, recordType, recordId, name, store, `test/${id}`],
  })
  await planted([
    { sql: `UPDATE "Style" SET "brandPartyId" = $1 WHERE id = $2`, values: [P1, A.jacket] },
    { sql: `UPDATE "PortalOrderRequestLine" SET "styleId" = $1 WHERE id = $2`, values: [A.jacket, A.namedLine] },
    { sql: `UPDATE "PortalOrderRequestLine" SET "styleId" = $1 WHERE id = $2`, values: [A.jacket, B.line] },
    // The jacket's front and back, of no colour in particular (every colourway falls back to them).
    picture(FILE.front, 'Made-up jacket front.jpg', 'Style', A.jacket),
    picture(FILE.back, 'Made-up jacket back.jpg', 'Style', A.jacket),
    { sql: `INSERT INTO "StyleImage" (id, "tenantId", "styleId", "colourwayId", "fileId", kind, seq, "isMain", view) VALUES ($1, $2, $3, NULL, $4, 'PHOTO', 201, false, 'FRONT'::"StyleImageView")`, values: [newId(), T, A.jacket, FILE.front] },
    { sql: `INSERT INTO "StyleImage" (id, "tenantId", "styleId", "colourwayId", "fileId", kind, seq, "isMain", view) VALUES ($1, $2, $3, NULL, $4, 'PHOTO', 202, false, 'BACK'::"StyleImageView")`, values: [newId(), T, A.jacket, FILE.back] },
    // A picture of A's named draft's own, to be chosen (PP-2).
    picture(FILE.chosen, 'Made-up order picture.jpg', 'PortalOrderRequest', A.named),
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

const sheetOf = (who: keyof typeof people) => ok(browsers[who], 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')

describe('owr-s2-40 the portal sheet\'s pair', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('PP-1: a Draft naming the jacket: the row\'s pair = its line\'s; no product: null; an ORDER: each line the colourless pair, the row its first line\'s', async () => {
    const sheet = await sheetOf('buyer')
    const named = sheet.items.find((row: Json) => row.id === A.named)
    expect(named.kind).toBe('DRAFT')
    expect(named.lines.find((line: Json) => line.id === A.namedLine).pictures).toEqual(BOTH)
    expect(named.pictures).toEqual(BOTH)
    const plain = sheet.items.find((row: Json) => row.id === A.plain)
    expect(plain.pictures).toBeNull()
    for (const line of plain.lines) expect(line.pictures).toBeNull()
    const order = sheet.items.find((row: Json) => row.id === A.order)
    expect(order.kind).toBe('ORDER')
    expect(order.lines.length).toBeGreaterThan(0)
    for (const line of order.lines) expect(line.pictures, line.id).toEqual(BOTH)
    expect(order.pictures).toEqual(order.lines[0].pictures)
  })

  it('PP-2: a picture of the order\'s own chosen — the row\'s pair null, its line keeps its own', async () => {
    await planted([{ sql: `UPDATE "PortalOrderRequest" SET "pictureFileId" = $1 WHERE id = $2`, values: [FILE.chosen, A.named] }])
    try {
      const named = (await sheetOf('buyer')).items.find((row: Json) => row.id === A.named)
      expect(named.pictures).toBeNull()
      expect(named.lines.find((line: Json) => line.id === A.namedLine).pictures).toEqual(BOTH)
    } finally {
      await planted([{ sql: `UPDATE "PortalOrderRequest" SET "pictureFileId" = NULL WHERE id = $1`, values: [A.named] }])
    }
  })

  it('PP-3 WALL brand: B\'s Draft naming P1\'s own-label jacket draws no pair; B reads no P1 row; the pair says no id, name or price', async () => {
    const theirs = await sheetOf('other')
    const row = theirs.items.find((entry: Json) => entry.id === B.draft)
    expect(row).toBeDefined()
    expect(row.pictures).toBeNull()
    for (const line of row.lines) expect(line.pictures, line.id).toBeNull()
    expect(theirs.items.map((entry: Json) => entry.id)).not.toContain(A.named)
    expect(theirs.items.map((entry: Json) => entry.id)).not.toContain(A.order)
    const body = JSON.stringify(theirs)
    for (const fileId of Object.values(FILE)) expect(body).not.toContain(fileId)
    const mine = JSON.stringify((await sheetOf('buyer')).items.map((entry: Json) => [entry.pictures, ...entry.lines.map((line: Json) => line.pictures)]))
    expect(mine).not.toMatch(/fileId|originalName|storeAccountId|price|amount|Made-up jacket/i)
    for (const fileId of Object.values(FILE)) expect(mine).not.toContain(fileId)
  })

  it('PP-4: a DRAFT revision\'s front never reaches the customer\'s pair; once released (the newest), the Draft\'s line shows it', async () => {
    const revision = newId()
    const image = newId()
    const store = (await one<{ id: string }>('SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 LIMIT 1', [T])).id
    await planted([
      // The style's own front of no revision is unmarked for this case: the draft's front is the only one.
      { sql: `UPDATE "StyleImage" SET view = NULL WHERE "fileId" = $1`, values: [FILE.front] },
      { sql: `INSERT INTO "StyleRevision" (id, "tenantId", "styleId", revision, status) VALUES ($1, $2, $3, (SELECT COALESCE(MAX(revision), 0) + 1 FROM "StyleRevision" WHERE "styleId" = $3), 'DRAFT')`, values: [revision, T, A.jacket] },
      {
        sql: `INSERT INTO "StoredFile" (id, "tenantId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility)
              VALUES ($1, $2, 'Style', $3, 'PHOTO', 'Made-up draft front.jpg', 'image/jpeg', 2400, repeat('0', 64), $4, $5, 'AVAILABLE', '{OFFICE}'::"FileAudience"[])`,
        values: [FILE.draftFront, T, A.jacket, store, `test/${FILE.draftFront}`],
      },
      { sql: `INSERT INTO "StyleImage" (id, "tenantId", "styleId", "revisionId", "colourwayId", "fileId", kind, seq, "isMain", view) VALUES ($1, $2, $3, $4, NULL, $5, 'PHOTO', 200, false, 'FRONT'::"StyleImageView")`, values: [image, T, A.jacket, revision, FILE.draftFront] },
    ])
    try {
      const sheet = await sheetOf('buyer')
      const named = sheet.items.find((row: Json) => row.id === A.named)
      expect(named.lines.find((line: Json) => line.id === A.namedLine).pictures).toEqual({ front: null, back: { small: null } })
      const order = sheet.items.find((row: Json) => row.id === A.order)
      for (const line of order.lines) expect(line.pictures?.front ?? null, line.id).toBeNull()
      expect(JSON.stringify(sheet)).not.toContain(FILE.draftFront)
      // Released (and the newest): the Draft's line, with no revision of its own, shows its front.
      await planted([{ sql: `UPDATE "StyleRevision" SET status = 'RELEASED' WHERE id = $1`, values: [revision] }])
      const released = (await sheetOf('buyer')).items.find((row: Json) => row.id === A.named)
      expect(released.lines.find((line: Json) => line.id === A.namedLine).pictures).toEqual(BOTH)
    } finally {
      await planted([
        { sql: `DELETE FROM "StyleImage" WHERE id = $1`, values: [image] },
        { sql: `DELETE FROM "StoredFile" WHERE id = $1`, values: [FILE.draftFront] },
        { sql: `DELETE FROM "StyleRevision" WHERE id = $1`, values: [revision] },
        { sql: `UPDATE "StyleImage" SET view = 'FRONT'::"StyleImageView" WHERE "fileId" = $1`, values: [FILE.front] },
      ])
    }
  })
})
