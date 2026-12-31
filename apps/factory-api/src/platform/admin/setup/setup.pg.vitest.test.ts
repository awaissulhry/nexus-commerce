import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { ALONE_DOORS, type AloneDoor } from '@nexus/factory-domain/approvals/alone'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { START_KINDS } from '@nexus/factory-domain/numbering/start'
import { USUAL_CALLS } from '@nexus/factory-domain/production/calls/usual'
import { STARTER_CLASSES, STARTER_SYMPTOMS } from '@nexus/factory-domain/plant/starter'
import { usualMeasuresOf } from '@nexus/factory-domain/product/sizes/usual'
import { USUAL_CARTONS } from '@nexus/factory-domain/shipping/usual-cartons'
import { routeProblems } from '@nexus/factory-domain/product/routing/rules'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * "Fill in the usual things" on an EMPTY factory, with the app's real routes on a throwaway PostgreSQL 17 database from the
 * migrations: one press makes the number series, the size lists, the ticked departments with the right kinds and their work centres,
 * "Make the baskets when I print" and the machine types; a second press makes nothing; a person with one right sees and does only that
 * part. Made-up names. Run with `node scripts/factory/run-pg-tests.mjs platform/admin/setup`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const tenant = newId()
const company = newId()
const user = newId()
const NUMBERS: Permission[] = ['numbering.view', 'numbering.manage']
const SIZES: Permission[] = ['product.styles.view', 'product.styles.manage']
const DEPARTMENTS: Permission[] = ['workorders.view', 'production.departments.manage']
const FLOOR: Permission[] = ['production.settings.view', 'production.settings.manage']
const MACHINES: Permission[] = ['plant.view', 'plant.machines.manage']
const PLACES: Permission[] = ['inventory.locations.view', 'inventory.locations.manage']
const MORNING: Permission[] = ['planning.view', 'planning.settings.manage']
const BOXES: Permission[] = ['shipping.settings.view', 'shipping.settings.manage', 'shipping.packaging.manage']
const PRICES: Permission[] = ['pricelists.view', 'pricelists.manage', 'money.price']
const TEAMS: Permission[] = ['people.structure.view', 'people.structure.manage']
const CALLS: Permission[] = ['production.calls.view', 'production.calls.manage']

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (permissions: Permission[], companies: Grant['companies'] = 'all'): SessionContext => ({ audience: 'office', tenantId: tenant, actorId: user, grants: [grant(permissions, companies)] })
const SESSIONS: Record<string, SessionContext> = {
  owner: office([...NUMBERS, ...SIZES, ...DEPARTMENTS, ...FLOOR, ...MACHINES, ...PLACES, ...MORNING, ...CALLS, ...BOXES, ...PRICES, ...TEAMS, 'parties.view', 'parties.manage', 'companies.view', 'companies.manage', 'sites.view', 'sites.manage', 'workers.view']),
  certifier: office([...SIZES, 'compliance.certificates.view', 'compliance.certificates.manage']),
  seller: office(['orders.view', 'orders.manage']),
  // Holds both yeses of a first basket: the release of the leather and the check of what is sewn.
  both: office(['orders.view', 'quality.lots.release', 'quality.inspections.record']),
  half: office(['orders.view', 'quality.lots.release']),
  otherSeller: { audience: 'office', tenantId: tenant, actorId: user, grants: [{ permissions: ['orders.view', 'orders.manage'], companies: 'all', sites: 'all', parties: [newId()] }] },
  finance: office(NUMBERS),
  manager: office([...DEPARTMENTS, ...FLOOR]),
  // Keeps the lists and sees no price: the first price is somebody else's to type.
  listsOnly: office(['pricelists.view', 'pricelists.manage']),
  oneCompany: office([...SIZES, ...DEPARTMENTS, ...MACHINES], [company]),
  reader: office(['workorders.view']),
  storekeeper: office(PLACES),
  devices: office(['devices.view', 'devices.manage', 'sites.view']),
  // Keeps the places, but not over every customer: the warehouse holds everybody's goods.
  oneCustomer: { audience: 'office', tenantId: tenant, actorId: user, grants: [{ permissions: PLACES, companies: 'all', sites: 'all', parties: [newId()] }] },
  stranger: office(['parties.view']),
  privacy: office(['home.view', 'privacy.view', 'privacy.manage']),
  nobody: office(['home.view']),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
/** Past the guards of the database: what no command writes, to look at a later day or another money. */
async function replica(sql: string, values: unknown[]): Promise<void> {
  await admin('BEGIN')
  await admin("SET LOCAL session_replication_role = 'replica'")
  await admin(sql, values)
  await admin('COMMIT')
}
const call = (session: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const setup = (session: string): Promise<Json> => ok(session, 'GET', '/admin/setup')
const fill = (session: string, body: Json): Promise<Json> => ok(session, 'POST', '/admin/setup/fill', body)
const NOTHING = { addresses: 0, numbers: 0, sizes: 0, departments: 0, workCentres: 0, stations: 0, baskets: 0, places: 0, morningRun: 0, shiftEnds: 0, helpCalls: 0, machines: 0, cartons: 0 }
/** The factory's own help-call list, from before most of the calls existed: what it lacks comes with its ready words. */
const CALL_WORDS = ['MATERIAL', 'SAFETY', 'SOMETHING_OF_OURS']
const USUAL = USUAL_CALLS.map((entry) => entry.code as string)

let oldSite = ''

beforeAll(async () => {
  db = await migratedDatabase('admin_setup')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenant, 'setup'])
  await admin(`INSERT INTO "Company" (id, "tenantId", code, "legalName", country) VALUES ($1, $2, 'SETUP', 'Seed Setup Ltd', 'GB')`, [company, tenant])
  // A plant from before the switch existed: no floor rules of its own, so its prints make no baskets.
  oldSite = newId()
  await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind) VALUES ($1, $2, $3, 'OLD', 'Seed old plant', 'PLANT')`, [oldSite, tenant, company])
  for (const code of CALL_WORDS) await admin(`INSERT INTO "ReasonCode" (id, "tenantId", list, code, "labelIt", "labelEn") VALUES ($1, $2, 'HELP_CALL', $3, $3, $3)`, [newId(), tenant, code])
  // The locked basket's ask was given to every site once: it is no help button.
  await admin(`INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind) VALUES ($1, $2, $3, $4, 'ASK_ACCESS', 'OTHER')`, [newId(), tenant, company, oldSite])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('Today of an empty factory', () => {
  it('has nothing red: the papers of the law are asked in "Get the factory ready", and as an alert as soon as somebody\'s data is kept', async () => {
    const duties = async () => ((await ok('privacy', 'GET', '/home/today')).items as Json[]).filter((item) => item.kind === 'PRIVACY_DUTY').map((item) => item.severity)
    expect(await duties()).toEqual([])
    const [party, worker] = [newId(), newId()]
    await admin(`INSERT INTO "Party" (id, "tenantId", code, kind, "legalName", roles) VALUES ($1, $2, 'SEED-FIRST', 'ORGANISATION', 'Seed first customer', '{CUSTOMER}')`, [party, tenant])
    expect(await duties()).toEqual(['MEDIUM'])
    // Somebody works on the floor: without the letter and the signed paper their work cannot be written down.
    await admin(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName", locale) VALUES ($1, $2, $3, $4, 'Seed First', 'it')`, [worker, tenant, company, oldSite])
    expect(await duties()).toEqual(['HIGH'])
    await replica(`DELETE FROM "Worker" WHERE id = $1`, [worker])
    await replica(`DELETE FROM "Party" WHERE id = $1`, [party])
  })
})

describe('GET /admin/setup', () => {
  it('says what an empty factory lacks, and only the parts a person may read', async () => {
    const all = await setup('owner')
    expect(all.numbers.companies).toEqual([expect.objectContaining({ companyId: company, code: 'SETUP', may: true, needed: START_KINDS.length })])
    expect(all.numbers.companies[0].missing.map((row: Json) => row.kind)).toEqual(START_KINDS)
    expect(all.numbers.companies[0].missing.filter((row: Json) => row.fiscal).map((row: Json) => row.kind)).toEqual(['DDT', 'INVOICE'])
    expect(all.sizes).toMatchObject({ may: true, lists: 0, missing: [{ code: 'EU-44-60' }, { code: 'S-XXL' }] })
    expect(all.departments).toEqual({ may: true, departments: [], missingCentres: [], missingStations: [] })
    expect(all.baskets.sites).toEqual([{ siteId: oldSite, companyId: company, name: 'Seed old plant', on: false, may: true }])
    expect(all.places.sites).toEqual([{ siteId: oldSite, companyId: company, name: 'Seed old plant', places: 0, missing: [expect.objectContaining({ kind: 'RECEIVING' }), expect.objectContaining({ kind: 'QUARANTINE' }), expect.objectContaining({ kind: 'WAREHOUSE' }), expect.objectContaining({ kind: 'FINISHED_GOODS' })], may: true }])
    expect(all.morningRun).toEqual({ usual: '05:00', sites: [{ siteId: oldSite, companyId: company, name: 'Seed old plant', at: null, may: true }] })
    expect(all.shiftEnds).toBeNull()
    // The company says no address itself: there is nothing to propose for its plant.
    expect(all.addresses).toEqual({ sites: [{ siteId: oldSite, companyId: company, name: 'Seed old plant', written: false, usual: null, may: true }] })
    // The plant names no end of its shifts, and has no calendar: the planning default, one shift until 17:00.
    expect((await setup('devices')).shiftEnds).toEqual({ sites: [{ siteId: oldSite, companyId: company, name: 'Seed old plant', ends: [], usual: ['17:00'], may: true }] })
    expect(all.helpCalls.sites).toEqual([{ siteId: oldSite, companyId: company, name: 'Seed old plant', calls: 0, safety: 'NONE', missing: expect.any(Array), may: true }])
    expect(all.helpCalls.sites[0].missing.map((row: Json) => row.code)).toEqual(USUAL.filter((code) => code !== 'ASK_ACCESS'))
    // The factory's own words where it has them, else the ready ones.
    expect(all.helpCalls.sites[0].missing.slice(0, 2)).toEqual([{ code: 'SAFETY', labelIt: 'SAFETY', labelEn: 'SAFETY' }, { code: 'TEAM_LEADER', labelIt: 'Capo squadra', labelEn: 'Team leader' }])
    expect(all.machines).toEqual({ may: true, types: 0, missing: STARTER_CLASSES.length + STARTER_SYMPTOMS.length })

    // What nobody can fill in: a first product, its price, a team, the ground for names on the floor, the languages of its people.
    const plant = { siteId: oldSite, companyId: company, name: 'Seed old plant' }
    expect(all.products).toEqual({ may: true, count: 0, ready: false, stopped: null })
    expect(all.cartons.companies).toEqual([{ companyId: company, name: 'Seed Setup Ltd', boxes: 0, missing: [expect.objectContaining({ lengthCm: 45, widthCm: 35, heightCm: 12, maxWeightKg: 5 }), expect.any(Object), expect.any(Object)], may: true }])
    // Packages are off in a new company: a choice, switched with one press of its own (the route of Carriers & shipping), never by "Fill in".
    const packages = { companyId: company, name: 'Seed Setup Ltd', may: true }
    expect(all.packages).toEqual({ companies: [{ ...packages, on: false }] })
    for (const on of [true, false]) {
      expect((await call('owner', 'PUT', '/shipping/package-rules', { companyId: company, portalOn: on })).statusCode).toBe(200)
      expect((await setup('owner')).packages).toEqual({ companies: [{ ...packages, on }] })
    }
    expect(all.prices).toEqual({ may: true, ready: false, draft: false, lone: null })
    expect((await setup('listsOnly')).prices).toEqual({ may: false, ready: false, draft: false, lone: null })
    expect(all.customers).toEqual({ may: true, count: 0 })
    expect(all.teams).toEqual({ sites: [{ ...plant, teams: 0, people: 0, may: true }] })
    // The company stands in Great Britain: the Italian article does not ask its three papers there.
    expect(all.floorNames).toEqual({ sites: [{ ...plant, state: 'NO_BASIS', inItaly: false, may: true }] })
    expect(all.languages).toEqual({ sites: [{ ...plant, locales: ['it', 'en'], waiting: [], may: true }] })

    expect(await setup('finance')).toMatchObject({ numbers: { companies: [{ may: true }] }, sizes: null, departments: null, baskets: null, machines: null })
    expect(await setup('reader')).toMatchObject({ numbers: null, departments: { may: false }, baskets: null })
    expect(await setup('nobody')).toEqual({ addresses: null, numbers: null, sizes: null, departments: null, baskets: null, places: null, morningRun: null, helpCalls: null, emergency: null, shiftEnds: null, machines: null, cartons: null, packages: null, products: null, firstBasket: null, prices: null, customers: null, teams: null, floorNames: null, languages: null })
    expect(await setup('stranger')).toMatchObject({ customers: { may: false, count: 0 }, products: null, teams: null, firstBasket: null })
    expect((await setup('oneCustomer')).places).toEqual({ sites: [] })
    // The number to call when someone is badly hurt: the one of the country, and nobody said yet that it is right.
    expect(all.emergency).toBeNull()
    expect(await setup('devices')).toMatchObject({ numbers: null, emergency: { sites: [{ siteId: oldSite, name: 'Seed old plant', number: '112', start: '112', confirmed: false, may: true }] } })
    // The lists of the whole factory are filled by a role over every company.
    expect(await setup('oneCompany')).toMatchObject({ sizes: { may: false, missing: [] }, departments: { may: false }, machines: { may: false } })
  })
})

describe('POST /admin/setup/fill', () => {
  const everything = () => ({
    numbers: [{ companyId: company, starts: [{ kind: 'INVOICE', startValue: 41 }, { kind: 'DDT', startValue: 1 }] }],
    sizes: true,
    departments: [1, 2, 3, 4, 5, 6],
    baskets: [oldSite],
    places: [oldSite],
    morningRun: [oldSite],
    helpCalls: [oldSite],
    machines: true,
    cartons: [company],
  })

  it('does only the part a person may do, says which were left out, and refuses who may do none', async () => {
    const finance = await fill('finance', everything())
    expect(finance.made).toEqual({ ...NOTHING, numbers: START_KINDS.length })
    expect([...finance.left].sort()).toEqual(['baskets', 'cartons', 'departments', 'helpCalls', 'machines', 'morningRun', 'places', 'sizes'])
    expect(await admin(`SELECT count(*)::int AS n FROM "Department"`)).toEqual([{ n: 0 }])
    expect(await admin(`SELECT count(*)::int AS n FROM "SizeScale"`)).toEqual([{ n: 0 }])
    expect(await admin(`SELECT "startValue" FROM "NumberSeries" WHERE kind = 'INVOICE'`)).toEqual([{ startValue: 41 }])
    expect((await call('stranger', 'POST', '/admin/setup/fill', everything())).statusCode).toBe(403)
    expect((await call('owner', 'POST', '/admin/setup/fill', { baskets: [newId()] })).statusCode).toBe(404)
    expect((await call('owner', 'POST', '/admin/setup/fill', { cartons: [newId()] })).statusCode).toBe(404)
  })

  it('makes six departments with the right kinds, one work centre each kind, and the switch with its history', async () => {
    const manager = await fill('manager', { departments: [1, 2, 3, 4, 5, 6], baskets: [oldSite] })
    // Pattern and Cutting share the cutting work centre.
    expect(manager).toEqual({ made: { ...NOTHING, departments: 6, workCentres: 5, stations: 5, baskets: 1 }, helpCalls: [], left: [] })
    expect(await admin(`SELECT number, "shortName", "workCentreKind"::text AS kind, "floorReady", seq FROM "Department" ORDER BY seq`)).toEqual([
      { number: 1, shortName: 'Pattern', kind: 'CUTTING', floorReady: true, seq: 20 },
      { number: 2, shortName: 'Cutting', kind: 'CUTTING', floorReady: true, seq: 30 },
      { number: 3, shortName: 'Patch & print', kind: 'FINISHING', floorReady: true, seq: 50 },
      { number: 4, shortName: 'Stitching', kind: 'SEWING', floorReady: true, seq: 60 },
      { number: 5, shortName: 'Quality', kind: 'INSPECTION', floorReady: true, seq: 80 },
      { number: 6, shortName: 'Packing', kind: 'PACKING', floorReady: true, seq: 90 },
    ])
    expect((await admin(`SELECT code FROM "WorkCentre" WHERE "siteId" = $1 ORDER BY code`, [oldSite])).map((row) => row.code)).toEqual(['CUT', 'FIN', 'PACK', 'QC', 'SEW'])
    // One place to stand for each kind of work, on its work centre and on no line; the two departments that cut share theirs.
    expect((await admin(`SELECT s.code, c.kind::text AS kind, s."lineId" FROM "Station" s JOIN "WorkCentre" c ON c.id = s."workCentreId" WHERE s."siteId" = $1 AND s.status = 'ACTIVE' ORDER BY s.code`, [oldSite])).map((row) => [row.code, row.kind, row.lineId])).toEqual([
      ['CUT-01', 'CUTTING', null],
      ['FIN-01', 'FINISHING', null],
      ['PACK-01', 'PACKING', null],
      ['QC-01', 'INSPECTION', null],
      ['SEW-01', 'SEWING', null],
    ])
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordType" = 'Station' AND action = 'org.createStation' AND "siteId" = $1`, [oldSite])).toEqual([{ n: 5 }])
    expect((await admin(`SELECT code, "workCentreKind"::text AS kind FROM "Operation" WHERE "departmentDefault" ORDER BY code`)).map((row) => [row.code, row.kind])).toEqual([
      ['DEPT-1', 'CUTTING'],
      ['DEPT-2', 'CUTTING'],
      ['DEPT-3', 'FINISHING'],
      ['DEPT-4', 'SEWING'],
      ['DEPT-5', 'INSPECTION'],
      ['DEPT-6', 'PACKING'],
    ])
    expect(await admin(`SELECT before->>'basketsAtPrint' AS before, after->>'basketsAtPrint' AS after FROM "AuditLog" WHERE action = 'production.changeFloorRules' AND "recordId" = $1`, [oldSite])).toEqual([{ before: 'false', after: 'true' }])
  })

  it('gives a route that ends in Packing and has its check (the route builder’s own rules)', async () => {
    const { departments } = (await ok('owner', 'GET', '/production/departments')) as { departments: { id: string; number: number; workCentreKind: 'CUTTING'; status: 'ACTIVE' }[] }
    const at = (number: number) => departments.find((row) => row.number === number)!.id
    expect(routeProblems([2, 4, 5, 6].map((number) => ({ departmentId: at(number), isNew: true })), departments)).toEqual({ errors: [], warnings: [] })
    expect(routeProblems([2, 4, 5].map((number) => ({ departmentId: at(number), isNew: true })), departments).errors).toEqual(['LAST_NOT_PACKING'])
  })

  it('makes the usual places for who keeps them, only where the site has none that does the work, and each is found by itself', async () => {
    expect((await call('oneCustomer', 'POST', '/admin/setup/fill', { places: [oldSite] })).statusCode).toBe(403)
    // A plant with a dock and a bin of its own lacks two; the dock's code stays given.
    const own = newId()
    await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind) VALUES ($1, $2, $3, 'OWN', 'Seed own plant', 'PLANT')`, [own, tenant, company])
    for (const [code, kind] of [['DOCK', 'RECEIVING'], ['A-01', 'BIN'], ['HOLD', 'SHIPPING']]) await ok('storekeeper', 'POST', '/inventory/locations', { siteId: own, code, name: `Seed ${code}`, kind }, 201)
    expect((await fill('storekeeper', { places: [own] })).made).toEqual({ ...NOTHING, places: 2 })
    expect((await admin(`SELECT code, kind::text AS kind FROM "Location" WHERE "siteId" = $1 ORDER BY code`, [own])).map((row) => [row.code, row.kind])).toEqual([['A-01', 'BIN'], ['DOCK', 'RECEIVING'], ['FINISHED', 'FINISHED_GOODS'], ['HOLD', 'SHIPPING'], ['HOLD-2', 'QUARANTINE']])
    // Goods that wait for quality find their shelf with nobody naming it.
    const found = await ok('storekeeper', 'GET', `/inventory/locations/defaults/resolve?siteId=${own}&purpose=QUALITY`)
    expect(found.location).toMatchObject({ code: 'HOLD-2' })
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordType" = 'Location' AND "siteId" = $1 AND action = 'setup.fill'`, [own])).toEqual([{ n: 2 }])
    // The other tests count one plant.
    await admin(`UPDATE "Site" SET status = 'ARCHIVED' WHERE id = $1`, [own])
  })

  it('the ends of the shifts: the ones the person saw, once, with their history; a site that names its own keeps them', async () => {
    const ends = async () => (await admin<{ shiftEnds: string[] }>(`SELECT "shiftEnds" FROM "FloorSettings" WHERE id = $1`, [oldSite]))[0]?.shiftEnds ?? null
    // The shifts of the company's calendar are what is proposed.
    const pattern = newId()
    await admin(`INSERT INTO "ShiftPattern" (id, "tenantId", code, name) VALUES ($1, $2, 'SEED-2T', 'Seed two shifts')`, [pattern, tenant])
    for (const [start, end] of [[360, 840], [840, 1320]] as const) await admin(`INSERT INTO "ShiftSegment" (id, "tenantId", "patternId", weekday, kind, "startMinute", "endMinute") VALUES ($1, $2, $3, 1, 'SHIFT', $4, $5)`, [newId(), tenant, pattern, start, end])
    await admin(`INSERT INTO "WorkCalendar" (id, "tenantId", scope, "companyId", name, "shiftPatternId") VALUES ($1, $2, 'COMPANY', $3, 'Seed calendar', $4)`, [newId(), tenant, company, pattern])
    // A short Friday is not proposed: the list is one for every day, and after it a phone rings no more.
    await admin(`INSERT INTO "ShiftSegment" (id, "tenantId", "patternId", weekday, kind, "startMinute", "endMinute") VALUES ($1, $2, $3, 5, 'SHIFT', 360, 780)`, [newId(), tenant, pattern])
    expect((await setup('devices')).shiftEnds.sites[0]).toMatchObject({ ends: [], usual: ['14:00', '22:00'] })

    // Who does not keep the devices: left out, nothing set. No time: refused in words.
    expect(await fill('manager', { workCentres: true, shiftEnds: [{ siteId: oldSite, ends: ['17:00'] }] })).toMatchObject({ made: { shiftEnds: 0 }, left: ['shiftEnds'] })
    const refused = await call('devices', 'POST', '/admin/setup/fill', { shiftEnds: [{ siteId: oldSite, ends: ['25:00'] }] })
    expect([refused.statusCode, refused.body.includes('HH:MM')]).toEqual([400, true])
    expect(await ends()).toBeNull()
    // The site has a row already (its emergency number), and its page stands open somewhere.
    await admin(`INSERT INTO "FloorSettings" (id, "tenantId", "companyId", "siteId", "emergencyNumber") VALUES ($1, $2, $3, $1, '112')`, [oldSite, tenant, company])
    const version = async () => (await admin<{ version: number }>(`SELECT version FROM "FloorSettings" WHERE id = $1`, [oldSite]))[0]!.version
    const open = await version()

    expect(await fill('devices', { shiftEnds: [{ siteId: oldSite, ends: ['22:00', '14:00'] }] })).toEqual({ made: { ...NOTHING, shiftEnds: 1 }, helpCalls: [], left: [] })
    expect(await ends()).toEqual(['14:00', '22:00'])
    expect(await admin(`SELECT "before", "after" FROM "AuditLog" WHERE "recordType" = 'FloorSettings' AND "recordId" = $1 AND action = 'setup.fill'`, [oldSite])).toEqual([{ before: { shiftEnds: [] }, after: { shiftEnds: ['14:00', '22:00'] } }])
    // Another version now: what a page that was open before saves (its empty list with it) is refused, and the ends stay.
    expect(await version()).toBe(open + 1)
    expect((await setup('devices')).shiftEnds.sites[0]).toMatchObject({ ends: ['14:00', '22:00'] })
    expect((await fill('devices', { shiftEnds: [{ siteId: oldSite, ends: ['17:00'] }] })).made).toEqual(NOTHING)
    expect(await ends()).toEqual(['14:00', '22:00'])
  })

  it('the only place of a company gets the company’s address, once and with its history; a second place is somewhere else', async () => {
    const office = { line1: '7 Seed Lane', line2: 'Unit 2', postalCode: 'SE1 1AA', city: 'Seedpur', province: null, country: 'GB' }
    const of = async (session: string) => (await setup(session)).addresses.sites as Json[]
    const kept = async (id: string) => (await admin<{ address: Json | null; version: number }>(`SELECT address, version FROM "Site" WHERE id = $1`, [id]))[0]!
    // Half an address is none for a paper.
    await admin(`UPDATE "Company" SET address = $2 WHERE id = $1`, [company, { ...office, city: '' }])
    expect(await of('owner')).toMatchObject([{ siteId: oldSite, written: false, usual: null }])
    expect((await fill('owner', { addresses: [oldSite] })).made).toEqual(NOTHING)
    await admin(`UPDATE "Company" SET address = $2 WHERE id = $1`, [company, office])
    expect(await of('owner')).toEqual([{ siteId: oldSite, companyId: company, name: 'Seed old plant', written: false, usual: office, may: true }])
    // Who reads the sites and not the companies is not told the company's; and who does not keep the sites writes nothing.
    expect(await of('devices')).toMatchObject([{ usual: null, may: false }])
    expect(await fill('devices', { addresses: [oldSite], shiftEnds: [{ siteId: oldSite, ends: ['17:00'] }] })).toMatchObject({ made: { addresses: 0 }, left: ['addresses'] })

    // A second place: nobody guesses which one is there.
    const second = newId()
    await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind) VALUES ($1, $2, $3, 'SEC', 'Seed second plant', 'PLANT')`, [second, tenant, company])
    expect((await of('owner')).map((site) => site.usual)).toEqual([null, null])
    expect((await fill('owner', { addresses: [oldSite, second] })).made).toEqual(NOTHING)
    await admin(`UPDATE "Site" SET status = 'ARCHIVED' WHERE id = $1`, [second])

    const before = await kept(oldSite)
    expect((await fill('owner', { addresses: [oldSite] })).made).toEqual({ ...NOTHING, addresses: 1 })
    expect(await kept(oldSite)).toEqual({ address: office, version: before.version + 1 })
    expect(await admin(`SELECT "before"->'address' AS before, "after"->'address'->>'line1' AS after FROM "AuditLog" WHERE "recordType" = 'Site' AND "recordId" = $1 AND action = 'org.editSite'`, [oldSite])).toEqual([{ before: null, after: '7 Seed Lane' }])
    // It stands: another address of the company later changes nothing here, and the second press neither.
    expect((await fill('owner', { addresses: [oldSite] })).made).toEqual(NOTHING)
    expect(await of('owner')).toMatchObject([{ written: true, usual: null }])
  })

  it('makes the rest for the Owner, and nothing at all the second time', async () => {
    const first = await fill('owner', everything())
    expect(first).toEqual({ made: { ...NOTHING, sizes: 2, places: 4, morningRun: 1, helpCalls: USUAL.length - 1, machines: STARTER_CLASSES.length + STARTER_SYMPTOMS.length, cartons: 3 }, helpCalls: [{ siteId: oldSite, name: 'Seed old plant', added: expect.any(Array), safetyOn: false }], left: [] })
    expect(first.helpCalls[0].added[0].code).toBe('SAFETY')
    // The words the list lacked came with them; its own are as they were.
    expect(await admin(`SELECT code, "labelEn" FROM "ReasonCode" WHERE list = 'HELP_CALL' AND code IN ('MACHINE', 'SAFETY', 'SOMETHING_OF_OURS') ORDER BY code`)).toEqual([{ code: 'MACHINE', labelEn: 'Machine problem' }, { code: 'SAFETY', labelEn: 'SAFETY' }, { code: 'SOMETHING_OF_OURS', labelEn: 'SOMETHING_OF_OURS' }])
    expect((await admin(`SELECT c.code, count(*)::int AS n FROM "SizeScale" c JOIN "Size" s ON s."scaleId" = c.id GROUP BY c.code ORDER BY c.code`))).toEqual([
      { code: 'EU-44-60', n: 9 },
      { code: 'S-XXL', n: 5 },
    ])
    const tables = ['NumberSeries', 'SizeScale', 'Size', 'Department', 'Operation', 'WorkCentre', 'Station', 'ProductionSettings', 'Location', 'DefaultLocation', 'PlanningSettings', 'HelpCallType', 'MachineClass', 'MachineSymptom', 'PackagingType']
    const counts = async () => Object.fromEntries(await Promise.all(tables.map(async (table) => [table, (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}"`))[0]!.n] as const)))
    // Three boxes a packer can close, in the company's language, without a cost, and each in the history.
    expect(await admin(`SELECT name, kind::text, "innerLengthCm"::float AS l, "innerWidthCm"::float AS w, "innerHeightCm"::float AS h, "tareKg"::float AS own, "maxWeightKg"::float AS most, "costPerUnit" AS cost, active FROM "PackagingType" ORDER BY "maxWeightKg"`)).toEqual(
      USUAL_CARTONS.map((carton) => ({ name: carton.name.it, kind: 'CARTON', l: Number(carton.innerLengthCm), w: Number(carton.innerWidthCm), h: Number(carton.innerHeightCm), own: Number(carton.tareKg), most: Number(carton.maxWeightKg), cost: null, active: true })),
    )
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordType" = 'PackagingType' AND action = 'setup.fill'`)).toEqual([{ n: 3 }])
    const before = await counts()
    expect((await fill('owner', { ...everything(), workCentres: true, stations: true })).made).toEqual(NOTHING)
    expect(await counts()).toEqual(before)
    // The page sees the same: nothing is missing.
    const after = await setup('owner')
    expect(after.numbers.companies[0].missing).toEqual([])
    // Each size says which body it is usually for, so that a label can print; the list says that somebody still has to look at it.
    const sizes = await admin<{ code: string; m: unknown; usual: boolean }>('SELECT s.code, s."bodyMeasures" AS m, l."usualMeasures" AS usual FROM "Size" s JOIN "SizeScale" l ON l.id = s."scaleId" ORDER BY l.code, s.seq')
    expect(sizes).toHaveLength(14)
    for (const size of sizes) expect(size).toEqual({ code: size.code, m: usualMeasuresOf(size.code), usual: true })
    // So the lists are there, and the point is not done: each waits for a look, until somebody says that its measures are right.
    const lists = await admin<{ id: string; name: string }>('SELECT id, name FROM "SizeScale" ORDER BY code')
    expect(after.sizes.look).toEqual(lists)
    const { scale } = await ok('owner', 'GET', `/product/size-scales/${lists[0]!.id}`)
    await ok('owner', 'PATCH', `/product/size-scales/${lists[0]!.id}`, { version: scale.version, usualMeasures: 'ARE_RIGHT' })
    expect((await setup('owner')).sizes.look).toEqual(lists.slice(1))
    expect(after).toMatchObject({ sizes: { lists: 2, missing: [] }, departments: { missingCentres: [], missingStations: [] }, baskets: { sites: [{ on: true }] }, places: { sites: [{ places: 4, missing: [] }] }, morningRun: { sites: [{ at: '05:00' }] }, helpCalls: { sites: [{ calls: USUAL.length, safety: 'READY', missing: [] }] }, machines: { missing: 0 }, cartons: { companies: [{ boxes: 3, missing: [] }] } })
  })

  it('gives a new site its work centres and its stations, and only those: its switch is on from the start', async () => {
    const site = (await ok('owner', 'POST', '/org/sites', { companyId: company, code: 'NEW', name: 'Seed new plant', kind: 'PLANT', timezone: 'Europe/Rome' }, 201)) as Json
    const siteId = (await admin<{ id: string }>(`SELECT id FROM "Site" WHERE code = 'NEW'`))[0]!.id
    expect(site).toBeTruthy()
    const seen = await setup('owner')
    expect(seen.baskets.sites.find((row: Json) => row.siteId === siteId).on).toBe(true)
    // It works out what to buy every morning and its floor can call for help, from the first day.
    expect(seen.morningRun.sites.find((row: Json) => row.siteId === siteId).at).toBe('05:00')
    expect(seen.helpCalls.sites.find((row: Json) => row.siteId === siteId)).toMatchObject({ calls: USUAL.length, safety: 'READY', missing: [] })
    expect((await admin(`SELECT code FROM "HelpCallType" WHERE "siteId" = $1 ORDER BY "sortOrder"`, [siteId])).map((row) => row.code)).toEqual(USUAL)
    expect(seen.places.sites.find((row: Json) => row.siteId === siteId).missing).toHaveLength(4)
    expect(seen.departments.missingCentres.map((row: Json) => [row.siteCode, row.kind]).sort()).toEqual([
      ['NEW', 'CUTTING'],
      ['NEW', 'FINISHING'],
      ['NEW', 'INSPECTION'],
      ['NEW', 'PACKING'],
      ['NEW', 'SEWING'],
    ])
    // And a place to stand for each: named as the department is, in the company's language; the page says it, one press makes them.
    expect(seen.departments.missingStations.map((row: Json) => [row.siteCode, row.kind]).sort()).toEqual(seen.departments.missingCentres.map((row: Json) => [row.siteCode, row.kind]).sort())
    expect((await fill('owner', { workCentres: true })).made).toEqual({ ...NOTHING, workCentres: 5 })
    expect((await fill('owner', { stations: true })).made).toEqual({ ...NOTHING, stations: 5 })
    const names = (await admin(`SELECT name FROM "Station" WHERE "siteId" = $1`, [siteId])).map((row) => row.name).sort()
    expect(names).toEqual(seen.departments.missingStations.filter((row: Json) => row.siteCode === 'NEW').map((row: Json) => row.name).sort())
    // One language, the company's own (here Italian), for both, before the press and after it. Pattern and Cutting share the work and its table: the
    // station carries both names, so who stands at Pattern finds their own.
    const italian = ['Controllo qualità', 'Cucitura', 'Imballaggio', 'Patchwork e stampa', 'Taglio']
    expect(names).toEqual(['Cartamodello, Taglio', 'Controllo qualità', 'Cucitura', 'Imballaggio', 'Patchwork e stampa'])
    expect(seen.departments.missingCentres.map((row: Json) => row.name).sort()).toEqual(italian)
    expect((await admin(`SELECT name FROM "WorkCentre" WHERE "siteId" = $1`, [siteId])).map((row) => row.name).sort()).toEqual(italian)
    expect((await setup('owner')).departments.missingStations).toEqual([])
  })

  it('gives an old site with some help calls every other usual one, SAFETY first, and leaves alone what it has and what is switched off', async () => {
    // A plant with four calls: one with its own team and minutes, one switched off on purpose, two of the team leader's.
    const four = newId()
    await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind) VALUES ($1, $2, $3, 'FOUR', 'Seed plant with four', 'PLANT')`, [four, tenant, company])
    const own: [string, string, number | null, number, boolean][] = [['PAPER', 'OTHER', 3, 70, true], ['MACHINE', 'MACHINE', 10, 80, false], ['TEAM_PEOPLE', 'OTHER', null, 90, true], ['TEAM_LESS_WORK', 'OTHER', null, 100, true]]
    for (const [code, kind, minutes, order, active] of own) await admin(`INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind, "escalateAfterMinutes", "sortOrder", active) VALUES ($1, $2, $3, $4, $5, $6::"HelpCallKind", $7, $8, $9)`, [newId(), tenant, company, four, code, kind, minutes, order, active])
    // The factory's list switched one off for every site.
    await admin(`UPDATE "ReasonCode" SET active = false WHERE list = 'HELP_CALL' AND code = 'ASK_PATCH'`)
    const theirs = () => admin(`SELECT code, "escalateAfterMinutes" AS minutes, "sortOrder" AS place, active, version FROM "HelpCallType" WHERE "siteId" = $1 AND code = ANY($2) ORDER BY "sortOrder"`, [four, own.map(([code]) => code)])
    const before = await theirs()
    const seen = async () => (await setup('owner')).helpCalls.sites.find((row: Json) => row.siteId === four)
    const lacks = USUAL.filter((code) => code !== 'ASK_PATCH' && !own.some(([mine]) => mine === code))
    const short = await seen()
    expect(short).toMatchObject({ calls: 3, safety: 'NONE' })
    expect(short.missing.map((row: Json) => row.code)).toEqual(lacks)

    const pressed = await fill('owner', { helpCalls: [four] })
    expect(pressed.made).toEqual({ ...NOTHING, helpCalls: lacks.length })
    expect(pressed.helpCalls).toEqual([{ siteId: four, name: 'Seed plant with four', added: expect.any(Array), safetyOn: false }])
    expect(pressed.helpCalls[0].added.map((row: Json) => row.code)).toEqual(lacks)
    expect(await theirs()).toEqual(before)
    const floor = (await admin(`SELECT code FROM "HelpCallType" WHERE "siteId" = $1 AND active ORDER BY "sortOrder"`, [four])).map((row) => row.code)
    expect(floor[0]).toBe('SAFETY')
    expect(floor).toHaveLength(3 + lacks.length)
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordType" = 'HelpCallType' AND "siteId" = $1 AND action = 'setup.fill'`, [four])).toEqual([{ n: lacks.length }])
    expect(await seen()).toMatchObject({ safety: 'READY', missing: [] })
    expect(await fill('owner', { helpCalls: [four] })).toEqual({ made: NOTHING, helpCalls: [], left: [] })

    // SAFETY switched off: the site is not ready any more, and a press switches that one on again, nothing else.
    await admin(`UPDATE "HelpCallType" SET active = false WHERE "siteId" = $1 AND code IN ('SAFETY', 'QUALITY')`, [four])
    expect(await seen()).toMatchObject({ safety: 'OFF', missing: [] })
    expect(await fill('owner', { helpCalls: [four] })).toEqual({ made: { ...NOTHING, helpCalls: 1 }, helpCalls: [{ siteId: four, name: 'Seed plant with four', added: [], safetyOn: true }], left: [] })
    expect(await admin(`SELECT code FROM "HelpCallType" WHERE "siteId" = $1 AND NOT active ORDER BY code`, [four])).toEqual([{ code: 'MACHINE' }, { code: 'QUALITY' }])
    expect(await admin(`SELECT before->>'active' AS before, after->>'active' AS after FROM "AuditLog" WHERE "recordType" = 'HelpCallType' AND "siteId" = $1 AND before IS NOT NULL`, [four])).toEqual([{ before: 'false', after: 'true' }])
    expect((await call('finance', 'POST', '/admin/setup/fill', { helpCalls: [four] })).statusCode).toBe(403)
  })

  it('leaves the lists a factory has of its own alone', async () => {
    await admin(`UPDATE "SizeScale" SET status = 'ARCHIVED' WHERE code = 'S-XXL'`)
    expect((await fill('owner', { sizes: true, machines: true })).made).toEqual(NOTHING)
  })
})

describe('the first basket', () => {
  it('a product is ready when the law lets it be printed: it protects nobody, or a certificate of today covers it; the newest one that waits is named', async () => {
    const at = async (session = 'owner') => (await setup(session)).products
    const style = async (code: string, category: string, said: boolean) => {
      const id = newId()
      await admin(`INSERT INTO "Style" (id, "tenantId", code, name, "productType", "sizeScaleId", "ppeCategory", "protectionSaid") VALUES ($1, $2, $3, $4, 'JACKET', (SELECT id FROM "SizeScale" WHERE status = 'ACTIVE' LIMIT 1), $5, $6)`, [id, tenant, code, `Seed ${code}`, category, said])
      return id
    }
    const jacket = await style('SEED-J', 'CATEGORY_II', true)
    expect(await at()).toEqual({ may: true, count: 1, ready: false, stopped: { id: jacket, name: 'Seed SEED-J', waits: 'CERTIFICATE', may: false } })
    expect((await at('certifier')).stopped).toMatchObject({ waits: 'CERTIFICATE', may: true })
    // Category I needs no certificate.
    const visor = await style('SEED-V', 'CATEGORY_I', true)
    expect(await at()).toEqual({ may: true, count: 2, ready: true, stopped: null })
    await replica(`UPDATE "Style" SET status = 'ARCHIVED' WHERE id = $1`, [visor])
    const unsaid = await style('SEED-K', 'CATEGORY_II', false)
    expect((await at()).stopped).toEqual({ id: unsaid, name: 'Seed SEED-K', waits: 'PROTECTION', may: true })

    const certificate = newId()
    await replica(
      `INSERT INTO "Certificate" (id, "tenantId", number, standard, "notifiedBodyName", "notifiedBodyNumber", "validFrom", "validTo", status) VALUES ($1, $2, 'SEED-CERT', 'EN 17092-3:2020', 'Seed body', '0000', CURRENT_DATE - 400, CURRENT_DATE - 1, 'VALID')`,
      [certificate, tenant],
    )
    await replica(`INSERT INTO "CertificateCoverage" (id, "tenantId", "certificateId", "styleId", sizes) VALUES ($1, $2, $3, $4, '{}')`, [newId(), tenant, certificate, jacket])
    // Yesterday was its last day.
    expect((await at()).ready).toBe(false)
    await replica(`UPDATE "Certificate" SET "validTo" = CURRENT_DATE + 300 WHERE id = $1`, [certificate])
    expect(await at()).toEqual({ may: true, count: 2, ready: true, stopped: null })
    for (const id of [jacket, unsaid]) await replica(`UPDATE "Style" SET status = 'ARCHIVED' WHERE id = $1`, [id])
  })

  it('says that a person is alone only to that person, and only while nobody else could say either yes in any company', async () => {
    const alone = async (session = 'both') => (await setup(session)).firstBasket.alone
    const turn = (on: boolean, list = 2) =>
      replica(`UPDATE "Company" SET "aloneYesAt" = CASE WHEN $2 THEN now() END, "aloneYesById" = CASE WHEN $2 THEN $3::uuid END, "aloneYesList" = CASE WHEN $2 THEN $4::int END WHERE id = $1`, [company, on, user, list])
    const opens = async (door: AloneDoor, right: string) => (await admin<{ may: boolean }>(`SELECT "factory_alone_door"($1, $2, $3::int, $4, $5) AS may`, [tenant, company, ALONE_DOORS[door], right, user]))[0]!.may
    expect(await alone()).toBe(false)
    // The first list has the last check, and not yet the release of a lot one took in: two people are needed for the first basket.
    await turn(true, 1)
    expect({ release: await opens('LOTS', 'quality.lots.release'), check: await opens('LAST_CHECK', 'quality.inspections.record') }).toEqual({ release: false, check: true })
    expect(await alone()).toBe(false)
    await turn(true)
    expect(await alone()).toBe(true)
    // It is on, and says nothing about a person who holds none of the two rights, or one of them.
    expect([await alone('seller'), await alone('half')]).toEqual([false, false])

    // A second person who may check what is sewn: nobody is alone, whatever the switch says.
    const [second, role, given] = [newId(), newId(), newId()]
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, 'Seed Second', 'ACTIVE')`, [second, tenant, `second-${second}@example.com`])
    await replica(`INSERT INTO "Role" (id, "tenantId", key, name, audience, permissions) VALUES ($1, $2, 'seed_checks', 'Seed checks', 'OFFICE', '{quality.inspections.record}')`, [role, tenant])
    await replica(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}', now() - interval '1 day')`, [given, tenant, second, role])
    expect(await alone()).toBe(false)
    await replica(`UPDATE "RoleAssignment" SET "endedAt" = now() WHERE id = $1`, [given])
    expect(await alone()).toBe(true)

    // Two companies, one of them without the switch: two people are needed there.
    const other = newId()
    await admin(`INSERT INTO "Company" (id, "tenantId", code, "legalName", country) VALUES ($1, $2, 'OTHER', 'Seed Other Ltd', 'GB')`, [other, tenant])
    expect(await alone()).toBe(false)
    await replica(`DELETE FROM "Company" WHERE id = $1`, [other])
    expect(await alone()).toBe(true)
    await turn(false)
    for (const [table, id] of [['RoleAssignment', given], ['Role', role], ['User', second]]) await replica(`DELETE FROM "${table}" WHERE id = $1`, [id])
  })

  it('names the order that is nearest to its print, and is over once a basket was printed; only for who sees the orders', async () => {
    expect((await setup('manager')).firstBasket).toBeNull()
    const at = async () => (await setup('seller')).firstBasket
    expect(await at()).toEqual({ printed: false, alone: false, may: true, order: null })
    const party = newId()
    await admin(`INSERT INTO "Party" (id, "tenantId", code, kind, "legalName", roles) VALUES ($1, $2, 'SEEDC', 'ORGANISATION', 'Seed Customer', '{CUSTOMER}')`, [party, tenant])
    const [draft, sent, order] = [newId(), newId(), newId()]
    const request = (id: string, status: string) => replica(`INSERT INTO "PortalOrderRequest" (id, "tenantId", "companyId", "partyId", status) VALUES ($1, $2, $3, $4, $5::"PortalOrderRequestStatus")`, [id, tenant, company, party, status])
    await request(draft, 'DRAFT')
    expect((await at()).order).toEqual({ kind: 'REQUEST', id: draft, state: 'DRAFT' })
    await request(sent, 'SENT')
    expect((await at()).order).toEqual({ kind: 'REQUEST', id: sent, state: 'SENT' })
    await replica(`INSERT INTO "SalesOrder" (id, "tenantId", "companyId", "partyId", number, "orderDate", "billTo", "shipTo", status) VALUES ($1, $2, $3, $4, 'SEED-SO-1', CURRENT_DATE, '{}', '{}', 'PENDING_APPROVAL')`, [order, tenant, company, party])
    expect((await at()).order).toEqual({ kind: 'ORDER', id: order, state: 'WAITS' })
    await replica(`UPDATE "SalesOrder" SET status = 'CONFIRMED' WHERE id = $1`, [order])
    expect((await at()).order).toEqual({ kind: 'ORDER', id: order, state: 'CONFIRMED' })
    // Another customer's person sees nothing of it.
    expect((await setup('otherSeller')).firstBasket).toEqual({ printed: false, alone: false, may: true, order: null })
    const print = newId()
    await replica(`INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards) VALUES ($1, $2, $3, $4, $5, 'FIRST', '[]', '[]')`, [print, tenant, company, party, order])
    expect(await at()).toEqual({ printed: true, alone: false, may: true, order: null })
    // Taken back: it was no print.
    await replica(`INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards, "takesBackId") VALUES ($1, $2, $3, $4, $5, 'TAKEN_BACK', '[]', '[]', $6)`, [newId(), tenant, company, party, order, print])
    expect((await at()).printed).toBe(false)
    await replica(`UPDATE "SalesOrder" SET status = 'SHIPPED' WHERE id = $1`, [order])
    expect((await at()).printed).toBe(true)
    // An order that was brought in and is long gone: a new confirmed one opens no road.
    await replica(`INSERT INTO "SalesOrder" (id, "tenantId", "companyId", "partyId", number, "orderDate", "billTo", "shipTo", status) VALUES ($1, $2, $3, $4, 'SEED-SO-2', CURRENT_DATE, '{}', '{}', 'CONFIRMED')`, [newId(), tenant, company, party])
    expect(await at()).toEqual({ printed: true, alone: false, may: true, order: null })
  })
})

describe('what only a person can make', () => {
  it('sees the team, the ground for names, the product and its price once they are there, never an amount', async () => {
    const at = async (part: string) => (await setup('owner'))[part].sites.find((row: Json) => row.siteId === oldSite)
    await admin(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name, "takesOrders") VALUES ($1, $2, $3, $4, 'OFF', 'Seed office', false)`, [newId(), tenant, company, oldSite])
    expect((await at('teams')).teams).toBe(0)
    await admin(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'L1', 'Seed line')`, [newId(), tenant, company, oldSite])
    expect(await at('teams')).toMatchObject({ teams: 1, people: 0 })
    const [team] = await admin<{ id: string }>(`SELECT id FROM "Team" WHERE code = 'L1'`)
    const member = (until: string | null) => replica(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", since, until) VALUES ($1, $2, $3, $4, $5, '2026-01-01', $6)`, [newId(), tenant, oldSite, team!.id, newId(), until])
    await member('2026-02-01')
    expect((await at('teams')).people).toBe(0)
    await member(null)
    expect((await at('teams')).people).toBe(1)

    // A site that names its stations only needs no ground for names.
    await admin(`UPDATE "ProductionSettings" SET "scanSubject" = 'STATION' WHERE id = $1`, [oldSite])
    expect((await at('floorNames')).state).toBe('STATION')

    const [style, list, version] = [newId(), newId(), newId()]
    await admin(`INSERT INTO "Style" (id, "tenantId", code, name, "productType", "sizeScaleId", "ppeCategory", "protectionSaid") VALUES ($1, $2, 'SEED-1', 'Seed jacket', 'JACKET', (SELECT id FROM "SizeScale" WHERE status = 'ACTIVE' LIMIT 1), 'NOT_PPE', true)`, [style, tenant])
    expect((await setup('owner')).products).toEqual({ may: true, count: 1, ready: true, stopped: null })
    await admin(`INSERT INTO "PriceList" (id, "tenantId", code, name, kind, currency) VALUES ($1, $2, 'SEED', 'Seed list', 'BASE', 'EUR')`, [list, tenant])
    await admin(`INSERT INTO "PriceListVersion" (id, "tenantId", "listId", revision) VALUES ($1, $2, $3, 1)`, [version, tenant, list])
    // A list without a price in it is no price.
    expect((await setup('owner')).prices).toEqual({ may: true, ready: false, draft: false, lone: null })
    await admin(`INSERT INTO "PriceListEntry" (id, "tenantId", "versionId", "styleId", "unitPrice") VALUES ($1, $2, $3, $4, 100)`, [newId(), tenant, version, style])
    expect((await setup('owner')).prices).toEqual({ may: true, ready: false, draft: true, lone: null })
    await admin(`UPDATE "PriceListVersion" SET status = 'ACTIVE', "validFrom" = current_date, "activatedAt" = now(), "activatedById" = $2 WHERE id = $1`, [version, user])
    // Written for one customer, and nobody has it: no order gets this price. Given to a customer, or for everybody: ready.
    const kindOf = (kind: string) => admin(`UPDATE "PriceList" SET kind = $2::"PriceListKind" WHERE id = $1`, [list, kind])
    await kindOf('CUSTOMER')
    expect((await setup('owner')).prices).toEqual({ may: true, ready: false, draft: false, lone: { id: list, name: 'Seed list' } })
    const customer = newId()
    await admin(`INSERT INTO "Party" (id, "tenantId", code, kind, "legalName", roles, "priceListId") VALUES ($1, $2, 'SEED-CUST', 'ORGANISATION', 'Seed customer', '{CUSTOMER}', $3)`, [customer, tenant, list])
    expect((await setup('owner')).prices).toEqual({ may: true, ready: true, draft: false, lone: null })
    // Taken away again: that they had it once, by its Customers tab or by the terms of a company, prices nothing.
    await admin(`UPDATE "Party" SET "priceListId" = NULL WHERE id = $1`, [customer])
    await admin(`INSERT INTO "PartyPriceListAssignment" (id, "tenantId", "partyId", "priceListId", "validFrom", "validTo") VALUES ($1, $2, $3, $4, current_date - 9, current_date)`, [newId(), tenant, customer, list])
    const terms = newId()
    await admin(`INSERT INTO "PartyCompanyTerms" (id, "tenantId", "partyId", "companyId", "priceListId") VALUES ($1, $2, $3, $4, $5)`, [terms, tenant, customer, company, list])
    expect((await setup('owner')).prices.ready).toBe(true)
    await admin(`UPDATE "PartyCompanyTerms" SET "endedAt" = now(), "endedById" = $2 WHERE id = $1`, [terms, user])
    expect((await setup('owner')).prices).toMatchObject({ ready: false, lone: { id: list } })
    // A list for everybody that falls back to it reads its prices too.
    const over = newId()
    await admin(`INSERT INTO "PriceList" (id, "tenantId", code, name, kind, currency, "baseListId") VALUES ($1, $2, 'OVER', 'Seed over', 'GROUP', 'EUR', $3)`, [over, tenant, list])
    expect((await setup('owner')).prices.ready).toBe(false)
    await admin(`UPDATE "Party" SET "priceListId" = $2 WHERE id = $1`, [customer, over])
    expect((await setup('owner')).prices.ready).toBe(true)
    await admin(`UPDATE "Party" SET "priceListId" = NULL WHERE id = $1`, [customer])
    await kindOf('BASE')
    // In money that no company of the factory counts in, or from a later day: no order of today reads it.
    await replica(`UPDATE "PriceList" SET currency = 'GBP' WHERE id = $1`, [list])
    expect((await setup('owner')).prices).toEqual({ may: true, ready: false, draft: false, lone: null })
    await replica(`UPDATE "PriceList" SET currency = 'EUR' WHERE id = $1`, [list])
    await replica(`UPDATE "PriceListVersion" SET "validFrom" = current_date + 20 WHERE id = $1`, [version])
    expect((await setup('owner')).prices).toEqual({ may: true, ready: false, draft: true, lone: null })
    await replica(`UPDATE "PriceListVersion" SET "validFrom" = current_date WHERE id = $1`, [version])
    expect((await setup('owner')).prices).toEqual({ may: true, ready: true, draft: false, lone: null })
  })

  it('says which language of the people waits, and whether the letter has it', async () => {
    const waiting = async () => (await setup('owner')).languages.sites.find((row: Json) => row.siteId === oldSite).waiting
    await admin(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName", locale) VALUES ($1, $2, $3, $4, 'Seed Worker', 'ur')`, [newId(), tenant, company, oldSite])
    expect(await waiting()).toEqual([{ locale: 'ur', workers: 1, letter: false }])
    await admin(`UPDATE "Site" SET "floorLocales" = '{it,en,ur}' WHERE id = $1`, [oldSite])
    expect(await waiting()).toEqual([])
  })
})
