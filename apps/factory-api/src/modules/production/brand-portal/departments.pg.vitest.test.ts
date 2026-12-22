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
