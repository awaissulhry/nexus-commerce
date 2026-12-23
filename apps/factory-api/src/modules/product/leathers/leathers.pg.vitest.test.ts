import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission, ScopeSet } from '@nexus/factory-domain/core/permissions'
import { LEATHER_HELD_WORDS, LEATHER_REFUSAL_WORDS } from '@nexus/factory-domain/product/leathers/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../../../../../../packages/factory-db/seed/two-brands'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owr-s4-5a step 1 (C9) on the local stack, with the app's real routes and the runtime login (row-level security, the
 * …_bom_options_w2b_guards triggers and BomLine_one_main are real): the product seed's jacket SEED-JKT-01 (revision 1 DRAFT, its
 * cowhide SEED-LEA-100 on the outer shell, the lining SEED-LIN-200) and the two-brands seed's SEED-JKT-B2 (Seed Brand Two's,
 * revision 1 RELEASED). A made-up kangaroo leather is added through the materials route. The product's leathers: ONE option group
 * of its own (LEATHER-SEED-JKT-01, takes MATERIAL), one value per leather, the main leather the offer's default and without an
 * effect, every other leather a BOM_REPLACE of the main material; a leather taken out ARCHIVED (never deleted) and put back as
 * the SAME value; every refusal in words; the designer's right on a draft only; brand B's product not found; office only.
 * Every name and figure is made up. Run with `node scripts/factory/run-pg-tests.mjs product/leathers`. Written, not run (Owner
 * rule: checks at the end).
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let brands: TwoBrandsSeed

const NS = 'owr-s4-5a-leathers'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const siteA = seedId('site:A1')
const partyP1 = seedId('party:P1')
const jacket = seedId('product:style:JKT-01')
const revision1 = seedId('product:revision:JKT-01:1')
const cowhide = seedId('product:item:leather')
const lining = seedId('product:item:lining')
const run = randomBytes(4).toString('hex')
let keys = 0
const key = () => `leathers-${run}-${++keys}`

const grant = (permissions: readonly Permission[], parties: ScopeSet = 'all'): Grant => ({ permissions: [...permissions], companies: 'all', sites: 'all', parties })
const SESSIONS: Record<string, () => SessionContext> = {
  maker: () => ({
    audience: 'office',
    tenantId: tenant,
    actorId: newId(),
    companyId: companyA,
    grants: [grant(['product.styles.view', 'product.styles.manage', 'product.bom.view', 'product.bom.manage', 'product.materials.view', 'product.materials.manage', 'product.materials.cost', 'money.cost', 'audit.read'])],
  }),
  // The designer template's three product rights (owb-pd1 1.4).
  designer: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['product.styles.view', 'product.bom.view', 'product.drafts.edit'])] }),
  viewer: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['product.styles.view'])] }),
  // An office person limited to brand P1 (RoleAssignment.partyIds): Seed Brand Two's product is not found.
  brandOne: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['product.styles.view', 'product.styles.manage'], [partyP1])] }),
  floor: () => ({ audience: 'floor', tenantId: tenant, actorId: newId(), siteId: siteA, deviceId: newId(), grants: [{ permissions: ['floor.work', 'home.view', 'product.styles.view'] as Permission[], companies: [companyA], sites: [siteA], parties: 'all' }] }),
  partner: () => ({ audience: 'partner', tenantId: tenant, actorId: newId(), partyId: partyP1, grants: [grant(['portal.catalogue.view', 'product.styles.view'] as Permission[])] }),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refusal(session: string, url: string, payload: unknown, code: string): Promise<Json> {
  const response = await call(session, 'PUT', url, payload)
  expect(response.statusCode, response.body).toBe(409)
  const error = response.json().error
  expect(error.issues?.[0]?.path).toBe(`refusal/${code}`)
  return error
}
const leathersUrl = (styleId: string) => `/product/styles/${styleId}/leathers`
const events = async (subject: string, type: string) => admin<{ payload: Json }>('SELECT payload FROM "OutboxEvent" WHERE subject = $1 AND type = $2 ORDER BY "occurredAt", id', [subject, type])

let kangaroo: string
let goat: string

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_5a_leathers')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  brands = await seedTwoBrands({ db: database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null),
    },
  )
  // Two made-up leathers of every company, as the office adds them (the materials route checks what a leather needs).
  const leather = (code: string, name: string, species: string, cost: string) => ({
    code,
    name,
    nameI18n: { it: name, en: name },
    kind: 'LEATHER',
    baseUom: 'FT2',
    purchaseUom: 'HIDE',
    purchaseFactor: '30',
    consumptionUom: 'FT2',
    animalSpecies: species,
    tannage: 'CHROME',
    grade: 'A',
    finish: 'full grain',
    thicknessMinMm: '0.9',
    thicknessMaxMm: '1.1',
    requiresCrViTest: true,
    crViLimitMgKg: '3',
    standardCost: cost,
  })
  kangaroo = (await ok('maker', 'POST', '/product/materials', leather('T-KAN-10', 'Made-up kangaroo 1.0 mm', 'kangaroo', '12.00'), 201)).material.id
  goat = (await ok('maker', 'POST', '/product/materials', leather('T-GOAT-09', 'Made-up goat 0.9 mm', 'goat', '6.00'), 201)).material.id
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe("a product's leathers (owr-s4-5a step 1, C9)", () => {
  let version: number

  it('before a main line: no group, no leather, the chips list the leathers, NO_MAIN_LINE said in words', async () => {
    const view = await ok('maker', 'GET', leathersUrl(jacket))
    expect(view).toMatchObject({ styleId: jacket, groupId: null, groupCode: null, own: false, mainItemId: null, leathers: [], mayChange: false })
    expect(view.held).toEqual(LEATHER_REFUSAL_WORDS.NO_MAIN_LINE)
    expect(view.choices.map((choice: Json) => choice.code)).toEqual(expect.arrayContaining(['SEED-LEA-100', 'T-GOAT-09', 'T-KAN-10']))
    expect(view.choices.map((choice: Json) => choice.code)).not.toContain('SEED-LIN-200')
    // owr-s4-15b (look SP-7 / C4, ONE rule): no leathers, no main line — the leather line of the material list is the main material.
    const cowName = (await admin<{ name: string }>('SELECT name FROM "Item" WHERE id = $1', [cowhide]))[0]!.name
    expect(view.mainMaterial).toEqual([cowName])
    // Names only: the read carries no cost.
    expect(JSON.stringify(view)).not.toMatch(/standardCost|materialDelta|"cost"/)
    await refusal('maker', leathersUrl(jacket), { version: view.version, itemIds: [cowhide] }, 'NO_MAIN_LINE')
  })

  it('the cowhide line marked as the main material: the person may change the leathers', async () => {
    const { bom } = await ok('maker', 'GET', `/product/styles/${jacket}/revisions/${revision1}/bom`)
    const line = bom.lines.find((entry: Json) => entry.item.id === cowhide)
    await ok('maker', 'PATCH', `/product/styles/${jacket}/revisions/${revision1}/bom/lines/${line.id}`, { version: bom.revision.version, isMain: true })
    const view = await ok('maker', 'GET', leathersUrl(jacket))
    expect(view).toMatchObject({ mainItemId: cowhide, mayChange: true, held: null })
    version = view.version
  })

  it('refuses in words: TWICE, NOT_LEATHER, MAIN_TAKEN_OUT; a stale version is a 409', async () => {
    const twice = await refusal('maker', leathersUrl(jacket), { version, itemIds: [cowhide, kangaroo, cowhide] }, 'TWICE')
    expect(twice.message).toBe(LEATHER_REFUSAL_WORDS.TWICE.en)
    expect(twice.issues[1]).toMatchObject({ path: 'body/itemIds/2' })
    const notLeather = await refusal('maker', leathersUrl(jacket), { version, itemIds: [cowhide, lining] }, 'NOT_LEATHER')
    expect(notLeather.message).toBe('SEED-LIN-200 is not a leather: pick a material of kind leather.')
    await refusal('maker', leathersUrl(jacket), { version, itemIds: [kangaroo] }, 'MAIN_TAKEN_OUT')
    const stale = await call('maker', 'PUT', leathersUrl(jacket), { version: version + 7, itemIds: [cowhide, kangaroo] })
    expect(stale.statusCode, stale.body).toBe(409)
    // Nothing was written by a refusal.
    expect(await admin(`SELECT count(*)::int AS n FROM "OptionGroup" WHERE code LIKE 'LEATHER-%'`)).toEqual([{ n: 0 }])
    expect((await ok('maker', 'GET', leathersUrl(jacket))).version).toBe(version)
  })

  let groupId: string
  let cowValue: string
  let kangarooValue: string

  it('two leathers: ONE group of its own, two values, the offer 1 to 1 with the main leather as default, one BOM_REPLACE', async () => {
    const view = await ok('maker', 'PUT', leathersUrl(jacket), { version, itemIds: [cowhide, kangaroo] })
    expect(view).toMatchObject({ groupCode: 'LEATHER-SEED-JKT-01', own: true, mainItemId: cowhide, mayChange: true, version: version + 1 })
    expect(view.leathers.map((row: Json) => [row.itemId, row.code, row.main])).toEqual([
      [cowhide, 'SEED-LEA-100', true],
      [kangaroo, 'T-KAN-10', false],
    ])
    // owr-s4-15b: the product's leathers ARE its main material (the ONE rule's first step), the main one first.
    expect(view.mainMaterial).toEqual(view.leathers.map((row: Json) => row.name))
    // Kangaroo takes the cowhide's place in the list: both picks change what is made. Without its effect the cowhide is cut, and it is said.
    expect(view.notInList).toEqual([])
    const target = (itemId: string) => admin(`UPDATE "OptionEffect" SET "targetItemId" = $2 WHERE "itemId" = $1`, [kangaroo, itemId])
    const [effect] = await admin<{ targetItemId: string }>(`SELECT "targetItemId"::text AS "targetItemId" FROM "OptionEffect" WHERE "itemId" = $1`, [kangaroo])
    await target(goat)
    try {
      const alone = (await ok('maker', 'GET', leathersUrl(jacket))).notInList as Json[]
      expect(alone).toEqual([expect.objectContaining({ valueId: view.leathers[1].valueId, name: view.leathers[1].name })])
      expect(alone[0]!.cut).toContain(view.leathers[0].name)
    } finally {
      await target(effect!.targetItemId)
    }
    // The standard leather with an effect of its own on another thing (its lining): it is still what is cut, so nothing is said.
    const own = newId()
    await admin(`INSERT INTO "OptionEffect" SELECT (jsonb_populate_record(e, jsonb_build_object('id', $1::text, 'valueId', $2::text, 'itemId', $3::text, 'targetItemId', (SELECT i.id::text FROM "Item" i WHERE i."tenantId" = e."tenantId" AND i.kind <> 'LEATHER' AND i.id <> $3::uuid ORDER BY i.code LIMIT 1)))).* FROM "OptionEffect" e WHERE e."itemId" = $4`, [own, view.leathers[0].valueId, lining, kangaroo])
    try {
      expect((await ok('maker', 'GET', leathersUrl(jacket))).notInList).toEqual([])
    } finally {
      await admin(`DELETE FROM "OptionEffect" WHERE id = $1`, [own])
    }
    version = view.version
    groupId = view.groupId
    cowValue = view.leathers[0].valueId
    kangarooValue = view.leathers[1].valueId

    expect(await admin(`SELECT kind::text AS kind, takes::text AS takes, "minPicks", "maxPicks", "companyId", name FROM "OptionGroup" WHERE id = $1`, [groupId])).toEqual([
      { kind: 'SINGLE', takes: 'MATERIAL', minPicks: 1, maxPicks: 1, companyId: null, name: 'SEED-JKT-01 leathers' },
    ])
    expect(await admin(`SELECT id, code, status::text AS status FROM "OptionValue" WHERE "groupId" = $1 ORDER BY seq`, [groupId])).toEqual([
      { id: cowValue, code: 'SEED-LEA-100', status: 'ACTIVE' },
      { id: kangarooValue, code: 'T-KAN-10', status: 'ACTIVE' },
    ])
    expect(await admin(`SELECT status::text AS status, "minPicks", "maxPicks", "defaultValueId" FROM "StyleOptionGroup" WHERE "styleId" = $1 AND "groupId" = $2`, [jacket, groupId])).toEqual([
      { status: 'ACTIVE', minPicks: 1, maxPicks: 1, defaultValueId: cowValue },
    ])
    expect(await admin(`SELECT "valueId", kind::text AS kind, "itemId", "targetItemId", qty FROM "OptionEffect" WHERE "valueId" = ANY($1::uuid[])`, [[cowValue, kangarooValue]])).toEqual([
      { valueId: kangarooValue, kind: 'BOM_REPLACE', itemId: kangaroo, targetItemId: cowhide, qty: null },
    ])
    expect((await events(groupId, 'option_group.changed')).map((event) => event.payload.change).sort()).toEqual(['CREATED', 'EFFECTS', 'VALUES'])
    expect((await events(jacket, 'style.updated')).map((event) => event.payload.fields)).toContainEqual(['optionGroups'])
    // Audited: the group, both values, the effect and the offer.
    const audited = await admin<{ recordType: string }>(`SELECT DISTINCT "recordType" FROM "AuditLog" WHERE action = 'product.leathers.set'`)
    expect(audited.map((row) => row.recordType).sort()).toEqual(['OptionEffect', 'OptionGroup', 'OptionValue', 'StyleOptionGroup'])
  })

  it('a leather taken out is ARCHIVED, never deleted; put back, the SAME value is restored (orders and agreed prices keep naming it)', async () => {
    const out = await ok('maker', 'PUT', leathersUrl(jacket), { version, itemIds: [cowhide] })
    expect(out.leathers.map((row: Json) => row.valueId)).toEqual([cowValue])
    expect(await admin(`SELECT status::text AS status FROM "OptionValue" WHERE id = $1`, [kangarooValue])).toEqual([{ status: 'ARCHIVED' }])
    version = out.version
    const back = await ok('maker', 'PUT', leathersUrl(jacket), { version, itemIds: [cowhide, kangaroo] })
    expect(back.leathers.map((row: Json) => [row.valueId, row.main])).toEqual([
      [cowValue, true],
      [kangarooValue, false],
    ])
    expect(await admin(`SELECT count(*)::int AS n FROM "OptionValue" WHERE "groupId" = $1`, [groupId])).toEqual([{ n: 2 }])
    expect(await admin(`SELECT count(*)::int AS n FROM "OptionEffect" WHERE "valueId" = $1 AND kind = 'BOM_REPLACE'`, [kangarooValue])).toEqual([{ n: 1 }])
    version = back.version
  })

  it('the designer with product.drafts.edit changes the leathers of a DRAFT', async () => {
    const view = await ok('designer', 'PUT', leathersUrl(jacket), { version, itemIds: [cowhide, kangaroo, goat] })
    expect(view.leathers.map((row: Json) => row.itemId)).toEqual([cowhide, kangaroo, goat])
    expect(view.mayChange).toBe(true)
    version = view.version
  })

  it('owr-s4-5 the main-line hook: the BOM main material moved → the leathers follow (main leather, default, effects)', async () => {
    const goatValue = (await ok('maker', 'GET', leathersUrl(jacket))).leathers.find((row: Json) => row.itemId === goat).valueId
    const bomUrl = `/product/styles/${jacket}/revisions/${revision1}/bom`
    const effects = () => admin<Json>(`SELECT "valueId", "itemId", "targetItemId" FROM "OptionEffect" WHERE "valueId" = ANY($1::uuid[]) AND kind = 'BOM_REPLACE' ORDER BY "itemId"`, [[cowValue, kangarooValue, goatValue]])
    // A kangaroo panel added as the main material (the mark moves to it).
    const before = (await ok('maker', 'GET', bomUrl)).bom
    const added = (await ok('maker', 'POST', `${bomUrl}/lines`, { version: before.revision.version, itemId: kangaroo, placement: 'Hook test panel (made up)', uom: 'FT2', qty: '40', isMain: true }, 201)).bom
    const panel = added.lines.find((entry: Json) => entry.item.id === kangaroo)
    const moved = await ok('maker', 'GET', leathersUrl(jacket))
    expect(moved.mainItemId).toBe(kangaroo)
    expect(moved.leathers.map((row: Json) => [row.itemId, row.main])).toEqual([
      [kangaroo, true],
      [cowhide, false],
      [goat, false],
    ])
    expect(await admin(`SELECT "defaultValueId" FROM "StyleOptionGroup" WHERE "styleId" = $1 AND "groupId" = $2`, [jacket, groupId])).toEqual([{ defaultValueId: kangarooValue }])
    // Every other leather replaces the NEW main material; the new main leather has none.
    expect(await effects()).toEqual(
      expect.arrayContaining([
        { valueId: cowValue, itemId: cowhide, targetItemId: kangaroo },
        { valueId: goatValue, itemId: goat, targetItemId: kangaroo },
      ]),
    )
    expect((await effects()).some((row) => row.valueId === kangarooValue)).toBe(false)
    // The cowhide line marked main again: the leathers follow back; the panel then leaves the BOM.
    const cowLine = added.lines.find((entry: Json) => entry.item.id === cowhide)
    const back = (await ok('maker', 'PATCH', `${bomUrl}/lines/${cowLine.id}`, { version: added.revision.version, isMain: true })).bom
    const again = await ok('maker', 'GET', leathersUrl(jacket))
    expect(again.mainItemId).toBe(cowhide)
    expect((await effects()).every((row) => row.targetItemId === cowhide && row.valueId !== cowValue)).toBe(true)
    await ok('maker', 'DELETE', `${bomUrl}/lines/${panel.id}?version=${back.revision.version}`)
    version = (await ok('maker', 'GET', leathersUrl(jacket))).version
  })

  it('a product of brand B (RELEASED): the designer is refused (DRAFT_ONLY), the manager too (NOT_DRAFT), in words', async () => {
    const view = await ok('maker', 'GET', leathersUrl(brands.styleId))
    expect(view).toMatchObject({ mayChange: false, held: LEATHER_REFUSAL_WORDS.NOT_DRAFT })
    const designer = await call('designer', 'PUT', leathersUrl(brands.styleId), { version: view.version, itemIds: [cowhide] })
    expect(designer.statusCode, designer.body).toBe(409)
    expect(designer.json().error.issues?.[0]?.path).toBe('refusal/DRAFT_ONLY')
    await refusal('maker', leathersUrl(brands.styleId), { version: view.version, itemIds: [cowhide] }, 'NOT_DRAFT')
  })

  it('reads without the right to change (held in words); writes refused (403)', async () => {
    const view = await ok('viewer', 'GET', leathersUrl(jacket))
    expect(view).toMatchObject({ mayChange: false, held: LEATHER_HELD_WORDS.NO_RIGHT })
    expect(view.leathers).toHaveLength(3)
    expect((await call('viewer', 'PUT', leathersUrl(jacket), { version, itemIds: [cowhide] })).statusCode).toBe(403)
  })

  it('the brand wall: a person of brand P1 reads its product, never brand B\'s (404, read and write)', async () => {
    await ok('brandOne', 'GET', leathersUrl(jacket))
    expect((await call('brandOne', 'GET', leathersUrl(brands.styleId))).statusCode).toBe(404)
    expect((await call('brandOne', 'PUT', leathersUrl(brands.styleId), { version: 1, itemIds: [cowhide] })).statusCode).toBe(404)
  })

  it('office only: the floor and the portal get no route (403)', async () => {
    for (const session of ['floor', 'partner']) {
      expect((await call(session, 'GET', leathersUrl(jacket))).statusCode).toBe(403)
      expect((await call(session, 'PUT', leathersUrl(jacket), { version, itemIds: [cowhide] })).statusCode).toBe(403)
    }
  })

  it('a library group other products offer too: read (own false), changed only in the library (SHARED_GROUP)', async () => {
    const shared = newId()
    const cow = newId()
    // The product seed's knee slider SEED-KS-01 (revision 1 DRAFT, no main line).
    const [slider] = await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-KS-01'`, [tenant])
    expect(slider, 'the product seed makes SEED-KS-01').toBeDefined()
    const sliderId = slider!.id
    await admin(`INSERT INTO "OptionGroup" (id, "tenantId", code, name, kind, "minPicks", "maxPicks", takes) VALUES ($1, $2, 'T-SHARED-LEATHER', 'Shared leather (made up)', 'SINGLE', 0, 1, 'MATERIAL')`, [shared, tenant])
    await admin(`INSERT INTO "OptionValue" (id, "tenantId", "groupId", code, name, seq) VALUES ($1, $2, $3, 'COW', 'Cowhide (made up)', 10)`, [cow, tenant, shared])
    for (const styleId of [sliderId, jacket]) await admin(`INSERT INTO "StyleOptionGroup" (id, "tenantId", "styleId", "groupId", seq) VALUES ($1, $2, $3, $4, 200)`, [newId(), tenant, styleId, shared])
    const sliderView = await ok('maker', 'GET', leathersUrl(sliderId))
    expect(sliderView).toMatchObject({ groupId: shared, groupCode: 'T-SHARED-LEATHER', own: false, mayChange: false, held: LEATHER_REFUSAL_WORDS.SHARED_GROUP })
    expect(sliderView.leathers).toEqual([expect.objectContaining({ valueId: cow, itemId: null, code: 'COW' })])
    await refusal('maker', leathersUrl(sliderId), { version: sliderView.version, itemIds: [cowhide] }, 'SHARED_GROUP')
    // The jacket keeps its own group (offered now) in front of the library one.
    expect(await ok('maker', 'GET', leathersUrl(jacket))).toMatchObject({ groupId, own: true })
  })
})
