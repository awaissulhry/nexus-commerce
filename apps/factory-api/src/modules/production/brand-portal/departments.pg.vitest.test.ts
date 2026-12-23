import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { forbiddenKeysIn } from '@nexus/factory-domain/production-brand/portal-read'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { forgetProgress } from '../../sales/portal-orders/progress'
import { basketFacts } from '../baskets/board-store'
import { productionTwoBrands, twoBrandIds, twoBrandSessions, type ProductionTwoBrands } from '../testing/two-brands'

/**
 * owr-s2-where-tiles (the Owner's picture of "Where your order is", 2026-12-02; prototype ui.js:70 deptStrip) — GET /portal/production/
 * :orderId carries, at the share level + Progress or higher ONLY, `departments` (the order's departments in route order, the pieces of
 * its own baskets in each, up to four small line pictures) and `stage.department` (the department of its basket least far on). On the
 * local stack through the real app and the real portal sign-in by code: the seeds up to shipping and production (brand A = P1 with its
 * SEED-SO-0002 in work: the seed's work order SEED-WO-0001 IN_PROGRESS with its two baskets of sleeves), the production two-brand
 * harness (brand B, another customer).
 *
 *   (1) own order only: B reads A's order as an unknown id (404, the same words as a made-up id); A reads its own tiles
 *   (2) below + Progress (A at Status) the field is ABSENT — `departments` and `stage.department` are not in the answer
 *   (3) the answer's keys are exactly those of the contract; no worker, team, basket code or id, site, work order or office key
 *   (4) a picture the portal may not see never appears: a priced picture, a picture of another customer's own label; the line's
 *       allowed picture does (its small address only, never its file id or storage key)
 *
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/production/brand-portal/departments`.
 */

let h: Harness
let officeApp: FastifyInstance
let w: ProductionTwoBrands
let tenant: TestTenant
const NS = 'owr-s2-tiles'
const ids = twoBrandIds(NS)
const T = ids.tenantId
const companyA = seedUuid(NS, 'company:A')
const OFFICE_PERMISSIONS = FACTORY_PERMISSIONS.all.filter((definition) => definition.link === undefined && definition.partner === undefined).map((definition) => definition.name) as Permission[]
const SESSIONS = twoBrandSessions(T, ids.a, ids.b, OFFICE_PERMISSIONS)

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
async function replica(statements: readonly { readonly sql: string; readonly values?: unknown[] }[]): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query('SET LOCAL session_replication_role = replica')
    for (const statement of statements) await h.db.admin.query(statement.sql, statement.values ?? [])
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}

const people = { alpha: 'anna.buyer@tiles-alpha.example.com', beta: 'bruno.production@tiles-beta.example.com', /* N20 */ finance: 'franca.finance@tiles-alpha.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>
const A = { order: '', line: '', style: '', colourway: '', store: '', bundles: [] as { id: string; code: string }[], workOrder: { id: '', number: '' }, site: '' }

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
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

async function get(who: keyof typeof people, url: string, status = 200): Promise<Json> {
  const answer = await browsers[who].get(url)
  expect(answer.status, `${who} ${url}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(status)
  return answer.body as Json
}
const setLevel = (partyId: string, level: string) => admin(`UPDATE "PortalSettings" SET "productionLevel" = $2::"ProductionShareLevel", version = version + 1 WHERE "partyId" = $1`, [partyId, level])

/** A picture file of the line's style (AVAILABLE, with its small preview), and its gallery row for the line's colourway (the line's picture). */
async function plantPicture(input: { priced: boolean }): Promise<{ id: string; storageKey: string; thumbnailKey: string; imageId: string }> {
  const id = newId()
  const imageId = newId()
  const storageKey = `t/${T}/c/${companyA}/2026/${newId()}`
  const thumbnailKey = `t/${T}/c/${companyA}/2026/${newId()}`
  await replica([
    {
      sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, "availableAt", "thumbnailKey", "exifStrippedAt", priced, "createdAt", "updatedAt")
            VALUES ($1, $2, $3, 'Style', $4, 'PHOTO', 'Made-up tiles picture.jpg', 'image/jpeg', 1000, $5, $6, $7, 'AVAILABLE', now(), $8, now(), $9, now(), now())`,
      values: [id, T, companyA, A.style, createHash('sha256').update(id).digest('hex'), A.store, storageKey, thumbnailKey, input.priced],
    },
    {
      sql: `INSERT INTO "StyleImage" (id, "tenantId", "styleId", "colourwayId", "fileId", kind, seq, "isMain", version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'PHOTO', 0, true, 1, now(), now())`,
      values: [imageId, T, A.style, A.colourway, id],
    },
  ])
  return { id, storageKey, thumbnailKey, imageId }
}
const dropPicture = (picture: { id: string; imageId: string }) => replica([{ sql: 'DELETE FROM "StyleImage" WHERE id = $1', values: [picture.imageId] }, { sql: 'DELETE FROM "StoredFile" WHERE id = $1', values: [picture.id] }])

const TILE_KEYS = ['icon', 'name', 'no', 'pictures', 'pieces', 'shortName', 'tone']
const LOOK_KEYS = ['icon', 'name', 'no', 'shortName', 'tone']

beforeAll(async () => {
  h = await startHarness('owr_s2_tiles')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedProduction({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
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
  })
  officeApp = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session']) as keyof typeof SESSIONS] ?? null) },
  )
  w = await productionTwoBrands({ db: h.db, database: h.database, app: officeApp, namespace: NS })
  expect([w.a.partyId, w.b.partyId]).toEqual([ids.a, ids.b])
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    for (const partyId of [ids.a, ids.b]) {
      const settings = await client.portalSettings.findUnique({ where: { id: partyId }, select: { id: true, version: true } })
      if (settings) await client.portalSettings.update({ where: { id: partyId }, data: { portalOn: true, version: settings.version + 1 }, select: { id: true } })
      else await client.portalSettings.create({ data: { id: partyId, partyId, portalOn: true }, select: { id: true } })
    }
  })
  await setLevel(ids.a, 'PROGRESS')
  await setLevel(ids.b, 'QUALITY')

  // A's SEED-SO-0002 in work: its line of BLK, the line's style, the seed's work order and baskets, a store account for the pictures.
  A.order = (await one<{ id: string }>('SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2', [T, 'SEED-SO-0002'])).id
  const line = await one<{ id: string; styleId: string; colourwayId: string }>(`SELECT l.id, l."styleId", l."colourwayId" FROM "SalesOrderLine" l JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1 AND c.code = 'BLK' ORDER BY l.seq LIMIT 1`, [A.order])
  Object.assign(A, { line: line.id, style: line.styleId, colourway: line.colourwayId })
  A.store = (await one<{ id: string }>('SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 ORDER BY code LIMIT 1', [T])).id
  A.bundles = await admin<{ id: string; code: string }>(`SELECT b.id::text, b.code FROM "Bundle" b JOIN "WorkOrderSize" s ON s.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE l."orderId" = $1`, [A.order])
  A.workOrder = await one<{ id: string; number: string }>(`SELECT DISTINCT w.id::text, w.number FROM "WorkOrder" w JOIN "Bundle" b ON b."workOrderId" = w.id WHERE b.id = $1`, [A.bundles[0]!.id])
  A.site = (await one<{ siteId: string }>('SELECT "siteId"::text FROM "WorkOrder" WHERE id = $1', [A.workOrder.id])).siteId

  await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.alpha, ids.a, ['customer-buyer'])
  await partnerPerson(people.beta, ids.b, ['customer-production'])
  await partnerPerson(people.finance, ids.a, ['customer-finance']) // N20
  for (const person of Object.keys(people) as (keyof typeof people)[]) browsers[person] = await signedIn(people[person])
}, 360_000)

beforeEach(() => {
  freshGuard(h)
  forgetProgress()
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  forgetProgress()
  await officeApp?.close()
  await h?.close()
}, 60_000)

describe('owr-s2-where-tiles — the order’s departments in the portal’s production read', () => {
  it('(1) own order only: B reads A’s order as an unknown id; A reads its tiles in route order, the pieces of its baskets there', async () => {
    const unknown = await browsers.beta.get(`/portal/production/${newId()}`)
    const theirs = await browsers.beta.get(`/portal/production/${A.order}`)
    expect(theirs.status).toBe(404)
    expect(theirs.status).toBe(unknown.status)
    expect((theirs.body as Json).error?.message).toBe((unknown.body as Json).error?.message)
    expect(JSON.stringify(theirs.body)).not.toMatch(/departments|SEED-SO-0002/)

    const own = await get('alpha', `/portal/production/${A.order}`)
    expect(Array.isArray(own.departments)).toBe(true)
    expect(own.departments.length).toBeGreaterThan(0)
    // the route's order: each department once, by its number's place in the baskets' route
    expect(new Set(own.departments.map((tile: Json) => tile.no)).size).toBe(own.departments.length)
    // the pieces of its live baskets, each in the department it is at (none ready yet): the sum is the baskets' pieces
    const pieces = (await admin<{ quantity: number }>('SELECT quantity FROM "Bundle" WHERE id = ANY($1::uuid[])', [A.bundles.map((bundle) => bundle.id)])).reduce((total, row) => total + row.quantity, 0)
    expect(own.departments.reduce((total: number, tile: Json) => total + tile.pieces, 0)).toBe(pieces)
    // the stage names the first department of the route that holds a basket
    const lead = own.departments.find((tile: Json) => tile.pieces > 0)
    expect(own.stage?.department).toEqual({ no: lead.no, name: lead.name, shortName: lead.shortName, tone: lead.tone, icon: lead.icon })
  })

  it('(2) below + Progress the field is absent: Status reads no department, in the tiles or in the stage', async () => {
    await setLevel(ids.a, 'STATUS')
    try {
      const status = await get('alpha', `/portal/production/${A.order}`)
      expect(status.level).toBe('STATUS')
      expect('departments' in status).toBe(false)
      if (status.stage) expect('department' in status.stage).toBe(false)
      expect(JSON.stringify(status)).not.toMatch(/"departments"|"department"/)
    } finally {
      await setLevel(ids.a, 'PROGRESS')
    }
    // + Progress and above: the field is there again (GATES and QUALITY share it too)
    for (const level of ['GATES', 'QUALITY', 'PROGRESS']) {
      await setLevel(ids.a, level)
      forgetProgress()
      expect(Array.isArray((await get('alpha', `/portal/production/${A.order}`)).departments), level).toBe(true)
    }
  })

  it('(3) the keys are exactly those: a department’s look, its pieces, its pictures — never a worker, team, basket, site, work order or note', async () => {
    const own = await get('alpha', `/portal/production/${A.order}`)
    for (const tile of own.departments as Json[]) {
      expect(Object.keys(tile).sort()).toEqual(TILE_KEYS)
      expect(Object.keys(tile.name).sort()).toEqual(['en', 'it'])
      expect(Object.keys(tile.shortName).sort()).toEqual(['en', 'it'])
      expect(Number.isInteger(tile.no) && Number.isInteger(tile.pieces)).toBe(true)
      expect(tile.pictures.length).toBeLessThanOrEqual(4)
      for (const picture of tile.pictures) {
        expect(Object.keys(picture)).toEqual(['small'])
        expect(Object.keys(picture.small).sort()).toEqual(['expiresAt', 'url'])
      }
    }
    expect(Object.keys(own.stage.department).sort()).toEqual(LOOK_KEYS)
    expect(forbiddenKeysIn(own)).toEqual([])
    const text = JSON.stringify({ departments: own.departments, department: own.stage.department })
    for (const secret of [...A.bundles.flatMap((bundle) => [bundle.id, bundle.code]), A.workOrder.id, A.workOrder.number, A.site]) expect(text, secret).not.toContain(secret)
    expect(text).not.toMatch(/"(worker|team|code|siteId|workOrder\w*|bundle\w*|basket\w*|note|operationId|late|state)"/)
  })

  it('(4) a picture the portal may not see never appears (priced; another customer’s own label); an allowed one shows its small address only', async () => {
    const tileOfLine = (answer: Json): Json[] => (answer.departments as Json[]).filter((tile) => tile.pieces > 0)
    // allowed: the line's own picture, small address only
    const allowed = await plantPicture({ priced: false })
    try {
      const shown = await get('alpha', `/portal/production/${A.order}`)
      const pictures = tileOfLine(shown).flatMap((tile) => tile.pictures as Json[])
      expect(pictures.length).toBeGreaterThan(0)
      for (const picture of pictures) expect(typeof picture.small.url).toBe('string')
      const text = JSON.stringify(shown)
      for (const secret of [allowed.id, allowed.storageKey]) expect(text).not.toContain(secret)
    } finally {
      await dropPicture(allowed)
    }
    // priced: never
    const priced = await plantPicture({ priced: true })
    try {
      const shown = await get('alpha', `/portal/production/${A.order}`)
      expect(tileOfLine(shown).flatMap((tile) => tile.pictures as Json[])).toEqual([])
      expect(JSON.stringify(shown)).not.toContain(priced.thumbnailKey.split('/').at(-1)!)
    } finally {
      await dropPicture(priced)
    }
    // another customer's own label (the style turned B's): the portal's line-picture wall drops it — never shown to A
    const walled = await plantPicture({ priced: false })
    const brand = await one<{ brandPartyId: string | null }>('SELECT "brandPartyId"::text FROM "Style" WHERE id = $1', [A.style])
    await replica([{ sql: 'UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1', values: [A.style, ids.b] }])
    try {
      const shown = await get('alpha', `/portal/production/${A.order}`)
      expect(tileOfLine(shown).flatMap((tile) => tile.pictures as Json[])).toEqual([])
      expect(JSON.stringify(shown)).not.toContain(walled.thumbnailKey.split('/').at(-1)!)
    } finally {
      await replica([{ sql: 'UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1', values: [A.style, brand.brandPartyId] }])
      await dropPicture(walled)
    }
  })
})

/**
 * What the customer sees of its order never walks back: a basket that goes back to be mended stays where it was, on the order's page, the board,
 * the list's bar and in the counts. The office and the floor read where it is.
 */
describe('a piece that goes back to be mended', () => {
  /** A date that the server writes at each answer, and the address of a picture, signed anew each time. */
  const still = (answer: Json): string => JSON.stringify(answer, (key, value) => (['asOf', 'url', 'expiresAt', 'computedAt'].includes(key) ? null : value))
  const pages = async (): Promise<string[]> => {
    forgetProgress()
    return [
      still(await get('alpha', `/portal/production/${A.order}`)),
      still(await get('alpha', '/portal/production/board')),
      still(await get('alpha', '/portal/sales-orders/sheet?chip=ALL')),
      still(await get('alpha', `/portal/sales-orders/${A.order}`)),
      still(await get('alpha', '/portal/pricing/prices')),
    ]
  }
  const steps = () => admin<{ id: string; seq: number }>('SELECT id::text, seq FROM "WorkOrderOperation" WHERE "workOrderId" = $1 AND "scanRequired" ORDER BY seq', [A.workOrder.id])
  const reported: string[] = []
  /** A standing report of a step, as the quality desk leaves it. */
  const report = (bundleId: string, operationId: string): { sql: string; values: unknown[] } => {
    const id = newId()
    reported.push(id)
    return {
      sql: `INSERT INTO "OperationScan" SELECT (jsonb_populate_record(NULL::"OperationScan", to_jsonb(s) || jsonb_build_object('id', $1::text, 'bundleId', $2::text, 'workOrderOperationId', $3::text, 'kind', 'REPORT', 'correctsId', NULL, 'clientScanId', $1::text, 'serverTime', now(), 'goodQuantity', (SELECT quantity FROM "Bundle" WHERE id = $2::uuid), 'scrapQuantity', 0, 'reworkQuantity', 0))).* FROM (SELECT * FROM "OperationScan" WHERE "tenantId" = $4 AND kind = 'REPORT' LIMIT 1) s`,
      values: [id, bundleId, operationId, T],
    }
  }
  let minute = 0
  const move = (bundleId: string, kind: string, from: string | null, to: string | null, undoes: string | null = null): { sql: string; values: unknown[]; id: string } => {
    const id = newId()
    return {
      id,
      sql: `INSERT INTO "BasketMove" (id, "tenantId", "siteId", "workOrderId", "bundleId", "fromOperationId", "toOperationId", kind, reason, "undoesId", "groupId", "serverTime")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8::"BasketMoveKind", $9::"BasketMoveReason", $10, $1, now() + make_interval(mins => $11))`,
      values: [id, T, A.site, A.workOrder.id, bundleId, from, to, kind, kind === 'BACK' ? 'REDO' : null, undoes, ++minute],
    }
  }

  it('gone back after a release its own inspector undid at once: it never was Ready to ship; after one that stands it was, and stays', async () => {
    const basket = A.bundles[0]!.id
    const route = await steps()
    const [first, last] = [route[0]!.id, route.at(-1)!.id]
    const [cell] = await admin<{ id: string }>('SELECT "workOrderSizeId"::text AS id FROM "Bundle" WHERE id = $1', [basket])
    const [inspection, slip, stands] = [newId(), newId(), newId()]
    const signer = newId()
    const release = (id: string) => ({
      sql: `INSERT INTO "QualityRelease" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", "inspectionId", quantity, "releasedById", "releasedAt", "signatureSha256", "createdAt")
            SELECT $1, "tenantId", "companyId", "siteId", id, $2, $3, 1, $4, now(), $5, now() FROM "WorkOrder" WHERE id = $6`,
      values: [id, cell!.id, inspection, signer, 'b'.repeat(64), A.workOrder.id],
    })
    // The checks the order has from the seed stand beside, on no order, while this one is looked at.
    const seeded = (await admin<{ id: string }>('SELECT id::text FROM "Inspection" WHERE "workOrderId" = $1', [A.workOrder.id])).map((row) => row.id)
    const checksOn = (workOrderId: string) => ({ sql: 'UPDATE "Inspection" SET "workOrderId" = $2 WHERE id = ANY($1::uuid[])', values: [seeded, workOrderId] })
    const isReady = async () => (((await get('alpha', '/portal/production/board')).lanes as Json[]).at(-1)!.cards as Json[]).some((card) => card.orderId === A.order)
    try {
      const checks = await admin<{ id: string }>(`SELECT o.id::text FROM "WorkOrderOperation" o JOIN "WorkCentre" c ON c.id = o."workCentreId" WHERE o."workOrderId" = $1 AND c.kind = 'INSPECTION'`, [A.workOrder.id])
      await replica([
        checksOn(newId()),
        ...checks.map((check) => report(basket, check.id)),
        move(basket, 'FORWARD', last, null),
        move(basket, 'BACK', null, first),
        {
          sql: `INSERT INTO "Inspection" (id, "tenantId", "companyId", "siteId", "workOrderId", number, "lotSize", "sampleSize", "inspectionLevel", "aqlMajor", "aqlMinor", "acceptMajor", "acceptMinor", status, "inspectorUserId", "decidedAt", "signatureSha256", "computedResult", version, "createdAt", "updatedAt")
                SELECT $1, "tenantId", "companyId", "siteId", id, 'T-TILES-INS-1', 4, 3, 'II', 2.5, 4.0, 0, 1, 'PASSED', $2, now(), $3, 'PASS', 1, now(), now() FROM "WorkOrder" WHERE id = $4`,
          values: [inspection, signer, 'a'.repeat(64), A.workOrder.id],
        },
        release(slip),
        {
          sql: `INSERT INTO "QualityReleaseReversal" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", "releaseId", quantity, quiet, reason, "reversedById", "reversedAt", "createdAt")
                SELECT $1, "tenantId", "companyId", "siteId", id, $2, $3, 1, true, 'Made-up: a slip of the finger.', $4, now(), now() FROM "WorkOrder" WHERE id = $5`,
          values: [newId(), cell!.id, slip, signer, A.workOrder.id],
        },
      ])
      expect(await isReady(), 'released by mistake and undone at once').toBe(false)
      await replica([release(stands)])
      expect(await isReady(), 'let go').toBe(true)
    } finally {
      await replica([
        checksOn(A.workOrder.id),
        { sql: 'DELETE FROM "QualityReleaseReversal" WHERE "releaseId" = $1', values: [slip] },
        { sql: 'DELETE FROM "QualityRelease" WHERE "inspectionId" = $1', values: [inspection] },
        { sql: 'DELETE FROM "Inspection" WHERE id = $1', values: [inspection] },
        { sql: 'DELETE FROM "BasketMove" WHERE "bundleId" = $1', values: [basket] },
        { sql: 'DELETE FROM "OperationScan" WHERE id = ANY($1::uuid[])', values: [reported] },
      ])
    }
  })

  it('stays letter for letter where it was, at the last step and Ready; when it is good again it walks on; an undone move never was', async () => {
    const route = await steps()
    expect(route.length).toBeGreaterThan(2)
    const [first, last] = [route[0]!.id, route.at(-1)!.id]
    const basket = A.bundles[0]!.id
    const where = async () => (await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => basketFacts(client, { id: basket }, h.clock.now()))).facts[0]!
    try {
      await replica([move(basket, 'FORWARD', null, last)])
      const before = await pages()
      const lineIn = async () => ((await get('alpha', '/portal/pricing/prices')).orders as Json[]).find((order) => order.id === A.order)!.lines.find((line: Json) => line.lineId === A.line).where.department
      expect(await lineIn(), 'its Prices page says where the line is').not.toBeNull()
      // Back to the first step: the floor and the office read it there, the customer reads the same letters.
      await replica([move(basket, 'BACK', last, first)])
      expect((await where()).operationId, 'the floor knows where it is').toBe(first)
      expect(await pages()).toEqual(before)
      // Mended and there again: still the same.
      await replica([move(basket, 'FORWARD', first, last)])
      expect(await pages()).toEqual(before)

      // Past its last step and let go by quality (its route's checks reported): Ready to ship. It goes back once more: Ready stays.
      const ready = move(basket, 'FORWARD', last, null)
      const checks = await admin<{ id: string }>(`SELECT o.id::text FROM "WorkOrderOperation" o JOIN "WorkCentre" c ON c.id = o."workCentreId" WHERE o."workOrderId" = $1 AND c.kind = 'INSPECTION'`, [A.workOrder.id])
      await replica([...checks.map((check) => report(basket, check.id)), ready])
      const board = async () => ((await get('alpha', '/portal/production/board')).lanes as Json[]).at(-1)!.cards as Json[]
      const readyPieces = await board()
      expect(readyPieces.map((card) => card.orderId)).toContain(A.order)
      const atReady = await pages()
      await replica([move(basket, 'BACK', null, first)])
      expect((await where()).operationId).toBe(first)
      expect(await board()).toEqual(readyPieces)
      expect(await pages()).toEqual(atReady)
      // The sum of the lanes stays the pieces of its baskets.
      const lanes = ((await get('alpha', '/portal/production/board')).lanes as Json[]).flatMap((lane) => lane.cards as Json[]).filter((card) => card.orderId === A.order)
      const pieces = (await admin<{ quantity: number }>('SELECT quantity FROM "Bundle" WHERE id = ANY($1::uuid[])', [A.bundles.map((bundle) => bundle.id)])).reduce((total, row) => total + row.quantity, 0)
      expect(lanes.reduce((total, card) => total + card.pieces, 0)).toBe(pieces)
    } finally {
      await replica([{ sql: 'DELETE FROM "BasketMove" WHERE "bundleId" = $1', values: [basket] }, { sql: 'DELETE FROM "OperationScan" WHERE id = ANY($1::uuid[])', values: [reported] }])
    }
    // A wrong move that was undone never was: the customer's page is as if nobody had pressed.
    const calm = await pages()
    const wrong = move(basket, 'FORWARD', null, last)
    try {
      await replica([wrong, move(basket, 'UNDO', last, null, wrong.id)])
      expect(await pages()).toEqual(calm)
    } finally {
      await replica([{ sql: 'DELETE FROM "BasketMove" WHERE "bundleId" = $1', values: [basket] }])
    }
  })

  it('its order stays Ready when quality takes a release back, on every page and in the counts; the office reads the facts', async () => {
    const [order, kept] = [await one<{ status: string }>('SELECT status::text FROM "SalesOrder" WHERE id = $1', [A.order]), await admin('SELECT id FROM "BrandOrderProduction" WHERE "salesOrderId" = $1', [A.order])]
    expect(kept.length).toBe(1)
    const row = await one('SELECT stage::text, "stageAt", "farthestStage"::text, "farthestAt" FROM "BrandOrderProduction" WHERE id = $1', [kept[0]!.id])
    const set = (status: string, stage: string) => replica([
      { sql: 'UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1', values: [A.order, status] },
      { sql: `UPDATE "BrandOrderProduction" SET stage = $2::"BrandStage", "stageAt" = '2026-12-20T09:00:00Z', "farthestStage" = 'READY', "farthestAt" = '2026-12-20T09:00:00Z' WHERE id = $1`, values: [kept[0]!.id, stage] },
    ])
    const seen = async () => {
      const sheet = await get('alpha', '/portal/sales-orders/sheet?chip=ALL')
      const mine = (sheet.items as Json[]).find((item) => item.id === A.order)!
      return { status: mine.status, life: mine.life, chips: sheet.chips, page: (await get('alpha', `/portal/sales-orders/${A.order}`)).order.status, stage: (await get('alpha', `/portal/production/${A.order}`)).stage?.code }
    }
    try {
      await set('READY', 'READY')
      const before = await seen()
      expect([before.status, before.page, before.stage]).toEqual(['READY', 'READY', 'READY'])
      await set('IN_PRODUCTION', 'QUALITY')
      expect(await seen()).toEqual(before)
      expect((await one<{ status: string }>('SELECT status::text FROM "SalesOrder" WHERE id = $1', [A.order])).status).toBe('IN_PRODUCTION')
    } finally {
      await replica([
        { sql: 'UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1', values: [A.order, order.status] },
        { sql: 'UPDATE "BrandOrderProduction" SET stage = $2::"BrandStage", "stageAt" = $3, "farthestStage" = $4::"BrandStage", "farthestAt" = $5 WHERE id = $1', values: [kept[0]!.id, row.stage, row.stageAt, row.farthestStage, row.farthestAt] },
      ])
    }
  })
})

/**
 * N20 (owner round 2026-12-17, session 6) — GET /portal/production/board, on the same world: A's SEED-SO-0002 in work with its baskets at
 * + Progress, B another customer of the same factory at Quality & photos.
 */
describe('N20 — My production as a board', () => {
  const LANE_KEYS = ['cards', 'department', 'key', 'stage']
  const cardsOf = (board: Json): Json[] => (board.lanes as Json[]).flatMap((lane) => lane.cards as Json[])

  it('(1) the list\'s own orders, in lanes by the department their baskets are at; nothing of the other customer', async () => {
    const list = await get('alpha', '/portal/production')
    const board = await get('alpha', '/portal/production/board')
    expect(board.items.map((row: Json) => row.id)).toEqual(list.items.map((row: Json) => row.id))
    expect([board.level, board.chips, board.count]).toEqual([list.level, list.chips, list.count])
    // every order of the answer is in a lane or named as in none, and no card is of another order
    const ids = board.items.map((row: Json) => row.id) as string[]
    expect(ids).toContain(A.order)
    expect([...new Set([...cardsOf(board).map((card) => card.orderId), ...board.unplaced])].sort()).toEqual([...ids].sort())
    // a lane only with a card in it, each card with pieces, never more than the order has
    const pieces = new Map<string, number>(board.items.map((row: Json) => [row.id, row.pieces]))
    // the six fixed departments always have a lane, and Ready to ship; any other lane only with a card
    const fixed = (await admin('SELECT name FROM "Department" WHERE "tenantId" = $1 AND number BETWEEN 1 AND 6 AND status = \'ACTIVE\' ORDER BY number', [T])).map((row) => row.name as string)
    const named = (board.lanes as Json[]).flatMap((lane) => (lane.department ? [lane.department.name.en as string] : []))
    expect(fixed.length).toBeGreaterThan(0)
    expect(named.filter((name) => fixed.includes(name))).toEqual(fixed)
    expect((board.lanes as Json[]).at(-1)!.key).toBe('READY')
    for (const lane of board.lanes as Json[]) if (lane.department && !fixed.includes(lane.department.name.en)) expect(lane.cards.length, lane.key).toBeGreaterThan(0)
    for (const card of cardsOf(board)) expect(card.pieces > 0 && card.pieces <= pieces.get(card.orderId)!, card.orderId).toBe(true)
    // the departments are the order page's own tiles that hold a piece
    const tiles = (await get('alpha', `/portal/production/${A.order}`)).departments as Json[]
    const mine = (board.lanes as Json[]).filter((lane) => lane.department && lane.cards.some((card: Json) => card.orderId === A.order)).map((lane) => lane.department.name.en)
    expect(mine.sort()).toEqual(tiles.filter((tile) => tile.pieces > 0).map((tile) => tile.name.en).sort())

    const theirs = await get('beta', '/portal/production/board')
    const text = JSON.stringify(theirs)
    for (const secret of [...ids, 'SEED-SO-0002', ...A.bundles.flatMap((bundle) => [bundle.id, bundle.code])]) expect(text, secret).not.toContain(secret)
    for (const row of theirs.items as Json[]) expect(JSON.stringify(board)).not.toContain(row.id)
  })

  it('(2) the keys are exactly those: never a basket, work order, worker, team, site, time of waiting or department number', async () => {
    const board = await get('alpha', '/portal/production/board')
    for (const lane of board.lanes as Json[]) {
      expect(Object.keys(lane).sort()).toEqual(LANE_KEYS)
      if (lane.department) expect(Object.keys(lane.department).sort()).toEqual(['icon', 'name', 'shortName', 'tone'])
      for (const card of lane.cards) expect(Object.keys(card).sort()).toEqual(['orderId', 'pieces'])
    }
    expect(forbiddenKeysIn(board)).toEqual([])
    const text = JSON.stringify(board)
    for (const secret of [...A.bundles.flatMap((bundle) => [bundle.id, bundle.code]), A.workOrder.id, A.workOrder.number, A.site]) expect(text, secret).not.toContain(secret)
  })

  it('a garment counted bad on the way is in no count any more: the board and the order\'s tiles say one less, not the number printed on the basket', async () => {
    const sum = (cards: readonly { readonly pieces: number }[]) => cards.reduce((total, card) => total + card.pieces, 0)
    const read = async () => ({
      board: sum(cardsOf(await get('alpha', '/portal/production/board')).filter((card) => card.orderId === A.order) as { pieces: number }[]),
      tiles: sum((await get('alpha', `/portal/production/${A.order}`)).departments),
    })
    const before = await read()
    // The bigger basket, at the step after its last count.
    const bundle = await one<{ id: string; quantity: number }>('SELECT id, quantity FROM "Bundle" WHERE id = ANY($1::uuid[]) ORDER BY quantity DESC, id LIMIT 1', [A.bundles.map((row) => row.id)])
    const { quantity } = bundle
    const step = await one<{ id: string }>(`SELECT o.id FROM "WorkOrderOperation" o WHERE o."workOrderId" = $1 AND o."scanRequired" AND o.seq > coalesce((SELECT max(p.seq) FROM "OperationScan" s JOIN "WorkOrderOperation" p ON p.id = s."workOrderOperationId" WHERE s."bundleId" = $2 AND s.kind = 'REPORT'), 0) ORDER BY o.seq LIMIT 1`, [A.workOrder.id, bundle.id])
    const scan = newId()
    await replica([{ sql: `INSERT INTO "OperationScan" (id, "tenantId", "siteId", "workOrderId", "workOrderOperationId", "bundleId", kind, "goodQuantity", "scrapQuantity", "reworkQuantity", "clientScanId", "serverTime") SELECT $1, b."tenantId", b."siteId", b."workOrderId", $2, b.id, 'REPORT', $3, 1, 0, $4, now() FROM "Bundle" b WHERE b.id = $5`, values: [scan, step.id, quantity - 1, `made-up-${scan}`, bundle.id] }])
    try {
      forgetProgress()
      expect(await read()).toEqual({ board: before.board - 1, tiles: before.tiles - 1 })
    } finally {
      await replica([{ sql: 'DELETE FROM "OperationScan" WHERE id = $1', values: [scan] }])
      forgetProgress()
    }
    expect(await read()).toEqual(before)
  })

  it('(3) at Status: the five plain stages, no department and no count', async () => {
    await setLevel(ids.a, 'STATUS')
    try {
      const board = await get('alpha', '/portal/production/board')
      expect(board.lanes.map((lane: Json) => lane.key)).toEqual(['PREPARING', 'CUTTING', 'SEWING', 'QUALITY', 'READY'])
      expect(board.lanes.every((lane: Json) => lane.department === null)).toBe(true)
      expect(cardsOf(board).every((card) => card.pieces === null)).toBe(true)
      expect(board.more).toBe(false)
    } finally {
      await setLevel(ids.a, 'PROGRESS')
    }
  })

  it('(4) a role that does not read production is refused', async () => {
    await get('finance', '/portal/production/board', 403)
  })
})
