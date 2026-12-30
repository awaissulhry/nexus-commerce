import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { companyOfOne, howItOpens, OPENS_ONLY_ALONE, tried } from '../../../platform/approvals/testing/alone'

/**
 * The made-to-measure office (B-W2b-358; B-W1-17, B-W1-18; SAL-276, SAL-291, SAL-292, SAL-300, SAL-303; MM1:01) on the local
 * stack, through the app's real routes: a throwaway PostgreSQL 17 database with every factory-db seed (the JACKET template —
 * chest, waist, sleeve, its rules CHEST_RANGE and WAIST_TO_CHEST, OFF as built —, SEED-JKT-01 flagged made to measure, SEED-JKT-02
 * not, the private rider SEED-R1 with its contact, company A's mail identity), FAKE files and mail (the harness), and office
 * people holding their role templates (sales, the production manager, the administrator, the owner, read-only). SEED-JKT-01's
 * brand is cleared (test data past its guards) so the private rider may order it. Every name, number and address is made up;
 * every time is taken relative to now (no test depends on today's date). Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/mtm/`.
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'mtm-358'
const sid = (key: string) => seedUuid(NS, key)
const T = sid('tenant')
const companyA = sid('company:A')

const PEOPLE = { sales: newId(), pm: newId(), admin: newId(), owner: newId(), reader: newId() } as const
type Person = keyof typeof PEOPLE
const ROLE_OF: Record<Person, string> = { sales: 'sales', pm: 'production_manager', admin: 'admin', owner: 'owner', reader: 'read_only' }
const SESSIONS: Record<string, SessionContext> = {}
const grantsOf = (role: string): Grant[] => {
  const template = templateOf(role)!
  return [{ permissions: [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)], companies: 'all', sites: 'all', parties: 'all' }]
}

let h: Harness
let app: FastifyInstance
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (person: Person, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': person, ...(method !== 'GET' ? { 'idempotency-key': `w2b358-${run}-${++keys}` } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(person: Person, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(person, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
async function no(person: Person, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(person, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return (response.json() as Json).error
}
const paths = (error: Json): string[] => (error.issues ?? []).map((issue: Json) => String(issue.path))
const outbox = async (type: string) => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id`, [T, type])).map((row) => row.payload)
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

const S = { r1: '', jacket: '', jkt01: '', blk: '', jkt02: '', jkt02blk: '', q2: '', contact: '' }
const RIDER = 'Made-up rider 358'
const OLD_RIDER = 'Made-up old rider 358'
const values = { chest: '100', waist: '84', sleeve: '64', height: '178' }

beforeAll(async () => {
  h = await startHarness('mtm_w2b358')
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: h.database, namespace: NS })
  }
  // The system roles as the templates hold them now (sales.mtm.record for sales, .review for the production manager).
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  for (const [person, role] of Object.entries(ROLE_OF) as Array<[Person, string]>) {
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [PEOPLE[person], T, `w2b358-${person}-${run}@example.com`, `Made-up ${person}`])
    SESSIONS[person] = { audience: 'office', tenantId: T, actorId: PEOPLE[person], grants: grantsOf(role) }
  }
  S.r1 = (await one<{ id: string }>(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND code = 'SEED-R1'`, [T])).id
  S.contact = (await one<{ id: string }>(`SELECT id FROM "PartyContact" WHERE "partyId" = $1 AND email IS NOT NULL ORDER BY "createdAt", id LIMIT 1`, [S.r1])).id
  S.jacket = (await one<{ id: string }>(`SELECT id FROM "MeasurementTemplate" WHERE "tenantId" = $1 AND code = 'JACKET'`, [T])).id
  S.jkt01 = (await one<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-01'`, [T])).id
  S.blk = (await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "styleId" = $1 AND code = 'BLK'`, [S.jkt01])).id
  S.jkt02 = (await one<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [T])).id
  S.jkt02blk = (await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "styleId" = $1 AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [S.jkt02])).id
  S.q2 = (await one<{ id: string }>(`SELECT id FROM "Quote" WHERE "tenantId" = $1 AND number = 'SEED-Q-0002'`, [T])).id
  // Test data past its guards: SEED-JKT-01 has no brand here, so the private rider may order it (B-W2b-294's private label).
  await force(`UPDATE "Style" SET "brandPartyId" = NULL WHERE id = $1`, [S.jkt01])
  // Company A's letterhead complete (c.c. art. 2250): the worksheet prints it.
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

const templateUrl = () => `/product/measurement-templates/${S.jacket}`
const jacket = async () => (await ok('owner', 'GET', templateUrl())).template
const JACKET_POINTS = (extra: Json[] = []) => [
  { code: 'chest', name: 'Chest', minValue: '70', maxValue: '150', howTo: 'Around the fullest part of the chest.' },
  { code: 'waist', name: 'Waist', minValue: '60', maxValue: '140', howTo: 'Around the natural waist.' },
  { code: 'sleeve', name: 'Sleeve', minValue: '50', maxValue: '80', howTo: 'Shoulder point to wrist, arm bent forward.' },
  ...extra,
]

describe('measurement templates (B-W1-17)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('reads the JACKET template page: points, B-W2b-248’s rules in words, what is measured with it; who may change it', async () => {
    const template = await jacket()
    expect(template).toMatchObject({ code: 'JACKET', rulesOn: false, status: 'ACTIVE', editable: true, styles: { madeToMeasure: 1 } })
    expect(template.points.map((point: Json) => [point.code, point.rules])).toEqual([['chest', 2], ['waist', 1], ['sleeve', 0]])
    expect(template.rulesSummary).toContain('Off (nothing is checked)')
    expect((await ok('reader', 'GET', templateUrl())).template).toMatchObject({ editable: false })
    await no('sales', 'PUT', `${templateUrl()}/points`, { version: template.version, points: JACKET_POINTS() }, 403)
  })

  it('saves the points whole (the height added), and REFUSES an archived point an active rule still checks', async () => {
    const before = await jacket()
    const refused = await no('owner', 'PUT', `${templateUrl()}/points`, { version: before.version, points: JACKET_POINTS().filter((point) => point.code !== 'chest') }, 400)
    expect(refused.message).toContain('change the rules first')
    expect(paths(refused)).toContain('template/rules/0/pointCode')
    const saved = (await ok('owner', 'PUT', `${templateUrl()}/points`, { version: before.version, points: JACKET_POINTS([{ code: 'height', name: 'Height', minValue: '140', maxValue: '210', required: false }]) })).template
    expect(saved.version).toBe(before.version + 1)
    expect(saved.points.map((point: Json) => [point.code, point.seq, point.status])).toEqual([['chest', 1, 'ACTIVE'], ['waist', 2, 'ACTIVE'], ['sleeve', 3, 'ACTIVE'], ['height', 4, 'ACTIVE']])
    await no('owner', 'PUT', `${templateUrl()}/points`, { version: before.version, points: JACKET_POINTS() }, 409)
    expect((await outbox('measurement_template.changed')).at(-1)).toEqual({ templateId: S.jacket, code: 'JACKET', change: 'POINTS' })
  })

  it('makes a template, changes its header, archives and restores it; a code twice and a measured template’s archive are refused', async () => {
    const made = (await ok('owner', 'POST', '/product/measurement-templates', { code: 'RACE_SUIT', name: 'Made-up race suit', productType: 'SUIT', points: [{ code: 'chest', name: 'Chest', minValue: '70', maxValue: '150' }, { code: 'inseam', name: 'Inseam' }] }, 201)).template
    expect(made).toMatchObject({ code: 'RACE_SUIT', rulesOn: false, version: 1, profiles: 0 })
    expect((await no('owner', 'POST', '/product/measurement-templates', { code: 'RACE_SUIT', name: 'Again', productType: 'SUIT', points: [{ code: 'chest', name: 'Chest' }] }, 409)).message).toContain('exists already')
    const renamed = (await ok('owner', 'PATCH', `/product/measurement-templates/${made.id}`, { version: made.version, name: 'Made-up race suit, two pieces' })).template
    const archived = (await ok('owner', 'POST', `/product/measurement-templates/${made.id}/archive`, { version: renamed.version })).template
    expect(archived.status).toBe('ARCHIVED')
    expect((await ok('owner', 'POST', `/product/measurement-templates/${made.id}/restore`, { version: archived.version })).template.status).toBe('ACTIVE')
    const measured = await jacket()
    expect((await no('owner', 'POST', `${templateUrl()}/archive`, { version: measured.version }, 409)).message).toContain('style(s) are measured with JACKET')
  })
})

let rev1 = ''
let rev2 = ''

describe('rider profiles: who measured and where (SAL-291)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('records revision 1 measured by an office person of ours in the showroom, WAITING for the review', async () => {
    const recorded = await ok('sales', 'POST', '/sales/mtm/profiles', { partyId: S.r1, contactId: S.contact, riderName: RIDER, garmentType: 'JACKET', measurements: values, takenAt: ago(1), measuredByUserId: PEOPLE.sales, measuredPlace: 'Made-up showroom', privacyNoticeRef: 'Made-up notice v1', privacyNoticeAt: ago(2) }, 201)
    rev1 = recorded.profile.id
    expect(recorded.profile).toMatchObject({ revision: 1, takenBy: 'Made-up sales', measuredBy: { id: PEOPLE.sales, name: 'Made-up sales' }, measuredPlace: 'Made-up showroom', review: { status: 'WAITING', by: null } })
    expect(recorded.profile.measurements).toEqual({ chest: { value: '100', unit: 'cm' }, waist: { value: '84', unit: 'cm' }, sleeve: { value: '64', unit: 'cm' }, height: { value: '178', unit: 'cm' } })
    expect(recorded.checks).toMatchObject({ on: false, warnings: [] })
    expect((await outbox('measurement_profile.recorded')).at(-1)).toEqual({ profileId: rev1, partyId: S.r1, garmentType: 'JACKET', revision: 1, supersedesId: null })
  })

  it('REFUSES a value outside its range until confirmed, the same rider twice, a measure in the future, a partner’s user as the measurer', async () => {
    const body = { partyId: S.r1, riderName: `${RIDER} B`, garmentType: 'JACKET', measurements: { ...values, chest: '160' }, takenAt: ago(1), takenBy: 'Made-up dealer fitter', privacyNoticeRef: 'Made-up notice v1', privacyNoticeAt: ago(2) }
    const outside = await no('sales', 'POST', '/sales/mtm/profiles', body, 400)
    expect(outside.issues).toMatchObject([{ path: 'body/measurements/chest', message: 'Chest 160 cm is outside 70–150 cm: check it, then confirm it (confirmedOutside).' }])
    expect((await no('sales', 'POST', '/sales/mtm/profiles', { ...body, riderName: RIDER, measurements: values }, 409)).message).toContain('record a new version of them')
    expect(paths(await no('sales', 'POST', '/sales/mtm/profiles', { ...body, measurements: values, takenAt: new Date(Date.now() + 3_600_000).toISOString() }, 400))).toEqual(['body/takenAt'])
    expect(paths(await no('sales', 'POST', '/sales/mtm/profiles', { ...body, measurements: values, measuredByUserId: newId() }, 400))).toEqual(['body/measuredByUserId'])
    await no('reader', 'POST', '/sales/mtm/profiles', body, 403)
  })

  it('lists the newest revision per rider with the tiles; the record shows the review the caller may make', async () => {
    const list = await ok('sales', 'GET', `/sales/mtm/profiles?partyId=${S.r1}`)
    expect(list.rows.find((row: Json) => row.riderName === RIDER)).toMatchObject({ id: rev1, revision: 1, review: { status: 'WAITING' }, measuredPlace: 'Made-up showroom', old: false, openUnits: 0 })
    expect(list.tiles).toMatchObject({ waitingReview: 2, needMore: 0, outsideRange: null })
    expect((await ok('sales', 'GET', `/sales/mtm/profiles?partyId=${S.r1}&review=WAITING&q=358`)).rows.map((row: Json) => row.riderName)).toEqual([RIDER])
    await no('reader', 'GET', '/sales/mtm/profiles', undefined, 403)
    const record = (await ok('pm', 'GET', `/sales/mtm/profiles/${rev1}`)).profile
    expect(record).toMatchObject({ latestId: rev1, riderName: RIDER, template: { code: 'JACKET', rulesOn: false }, review: { may: { confirm: true, askMore: true }, why: null, mailTo: true, outside: [] } })
    expect((await ok('sales', 'GET', `/sales/mtm/profiles/${rev1}`)).profile.review).toMatchObject({ may: { confirm: false, askMore: false }, why: expect.stringContaining('Your roles do not review measurements') })
  })
})

describe('the factory review (SAL-292)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('asks the rider for more, in words mailed from the company (FAKE); words are required', async () => {
    expect(paths(await no('pm', 'POST', `/sales/mtm/profiles/${rev1}/review`, { decision: 'NEED_MORE', note: ' ' }, 400))).toEqual(['body/note'])
    await no('sales', 'POST', `/sales/mtm/profiles/${rev1}/review`, { decision: 'CONFIRM' }, 403)
    const asked = await ok('pm', 'POST', `/sales/mtm/profiles/${rev1}/review`, { decision: 'NEED_MORE', note: 'Measure the sleeve again with the arm bent.', companyId: companyA, language: 'en' })
    expect(asked).toMatchObject({ mailed: true, delivery: 'SENT', profile: { review: { status: 'NEED_MORE', by: { id: PEOPLE.pm }, note: 'Measure the sleeve again with the arm bent.' } } })
    const mail = await one(`SELECT "templateKey", status::text, "recordType", "recordId", subject FROM "EmailOutbound" WHERE "tenantId" = $1 AND "recordId" = $2`, [T, rev1])
    expect(mail).toMatchObject({ templateKey: 'mtm.need_more', status: 'SENT', recordType: 'MeasurementProfile', subject: `Please measure again: ${RIDER}` })
    expect((await outbox('measurement_profile.reviewed')).at(-1)).toEqual({ profileId: rev1, partyId: S.r1, revision: 1, status: 'NEED_MORE', mailed: true, ordersGoneOn: 0 })
  })

  it('the answer is a new revision; nobody confirms the measures they took (the administrator measured it), someone else does', async () => {
    const recorded = await ok('admin', 'POST', `/sales/mtm/profiles/${rev1}/revisions`, { measurements: { ...values, sleeve: '65.5' }, takenAt: ago(0.5), measuredByUserId: PEOPLE.admin, measuredPlace: 'Made-up showroom' }, 201)
    rev2 = recorded.profile.id
    expect(recorded.profile).toMatchObject({ revision: 2, supersedesId: rev1, privacyNoticeRef: 'Made-up notice v1', review: { status: 'WAITING' } })
    expect((await no('admin', 'POST', `/sales/mtm/profiles/${rev2}/review`, { decision: 'CONFIRM' }, 409)).message).toBe('You measured this version: someone else confirms it (nobody confirms their own measures).')
    // One person alone (platform/approvals/alone): the page's flag and the database, both ways.
    // A rider of the whole group: the Owner says yes in each company, and is alone in each.
    expect((await ok('admin', 'GET', `/sales/mtm/profiles/${rev2}`)).profile.companyId).toBeNull()
    expect(await howItOpens(await companyOfOne(admin, { tenantId: T, companyId: companyA, personId: PEOPLE.admin }), async () => (await ok('admin', 'GET', `/sales/mtm/profiles/${rev2}`)).profile.review.may.confirm)).toEqual({ ...OPENS_ONLY_ALONE, alone: false })
    const world = () => companyOfOne(admin, { tenantId: T, companyId: companyA, personId: PEOPLE.admin, everywhere: true })
    expect(await howItOpens(await world(), async () => (await ok('admin', 'GET', `/sales/mtm/profiles/${rev2}`)).profile.review.may.confirm)).toEqual(OPENS_ONLY_ALONE)
    expect(await howItOpens(await world(), () => tried(admin, /was measured by the person confirming it/, `UPDATE "MeasurementProfile" SET "reviewStatus" = 'CONFIRMED', "reviewedAt" = now(), "reviewedById" = $2 WHERE id = $1`, [rev2, PEOPLE.admin]))).toEqual(OPENS_ONLY_ALONE)
    expect((await no('pm', 'POST', `/sales/mtm/profiles/${rev1}/review`, { decision: 'CONFIRM' }, 409)).message).toBe('Version 1 is not the newest (version 2 is): review the newest.')
    const record = (await ok('admin', 'GET', `/sales/mtm/profiles/${rev2}`)).profile
    expect(record.review).toMatchObject({ may: { confirm: false, askMore: true } })
    expect(record.revisions.map((revision: Json) => [revision.revision, revision.review.status])).toEqual([[2, 'WAITING'], [1, 'NEED_MORE']])
  })
})

let quoteId = ''
let unitLine = ''

const newQuote = async () => (await ok('sales', 'POST', '/sales/quotes', { companyId: companyA, partyId: S.r1 }, 201)).quote
const quoteVersion = async (id: string) => (await one<{ version: number }>(`SELECT version FROM "Quote" WHERE id = $1`, [id])).version

describe('a quote’s made-to-measure unit (MM1:01, PRD-017; switched off per template)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('W1’s PATCH of SEED-Q-0002 (a seeded unit) no longer answers 500: the unit is one piece', async () => {
    const version = await quoteVersion(S.q2)
    // B-CP-011 (the money wall): the money is the owner's read; the sales role reads the same unit without it.
    const patched = await ok('owner', 'PATCH', `/sales/quotes/${S.q2}`, { version, changeNote: 'Made-up change note: the money is refreshed.' })
    const unit = patched.quote.lines.find((line: Json) => line.kind === 'MADE_TO_MEASURE')
    expect(unit).toMatchObject({ quantity: 1 })
    expect(unit.netAmount).toBeGreaterThan(0)
    const seen = (await ok('sales', 'GET', `/sales/quotes/${S.q2}`)).quote.lines.find((line: Json) => line.kind === 'MADE_TO_MEASURE')
    expect(seen).toMatchObject({ quantity: 1 })
    expect('netAmount' in seen).toBe(false)
  })

  it('REFUSES a unit while made-to-measure has not started for the template, or of a style not flagged', async () => {
    const quote = await newQuote()
    quoteId = quote.id
    const body = { version: quote.version, styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: rev2 }
    const off = await no('sales', 'POST', `/sales/quotes/${quoteId}/lines/made-to-measure`, body, 409)
    expect(off.message).toBe('Made-to-measure has not started for measurement template JACKET: its rules stay off until the Owner starts them (GATE-MTM).')
    // W1's route: a unit is one size with one piece (its base size).
    expect(paths(await no('sales', 'POST', `/sales/quotes/${quoteId}/lines`, { ...body, kind: 'MADE_TO_MEASURE', sizes: [{ size: '52', quantity: 2 }] }, 400))).toEqual(['body/sizes'])
    // The Owner starts made-to-measure for JACKET (B-W2b-248's switch).
    const rules = (await ok('owner', 'GET', `${templateUrl()}/mtm-rules`)).rules
    await ok('owner', 'PUT', `${templateUrl()}/mtm-rules/switch`, { version: rules.template.version, on: true, reason: 'Made-up first made-to-measure order.' })
    expect((await no('sales', 'POST', `/sales/quotes/${quoteId}/lines/made-to-measure`, { ...body, styleId: S.jkt02, colourwayId: S.jkt02blk }, 409)).message).toBe('SEED-JKT-02 is not made to measure: a person flags the style first (PRD-017).')
    expect((await no('sales', 'POST', `/sales/quotes/${quoteId}/lines/made-to-measure`, { ...body, measurementProfileId: rev1 }, 409)).message).toContain('is not the newest (version 2 is)')
  })

  it('owr-s4-ov6a (BLOCKS A32): a style not flagged made to measure is flagged in the same step with a reason, for product.mtm.switch', async () => {
    const quote = await newQuote()
    const url = `/sales/quotes/${quote.id}/lines/made-to-measure`
    const body = { version: quote.version, styleId: S.jkt02, colourwayId: S.jkt02blk, measurementProfileId: rev2 }
    const anyway = { reason: 'A one-off fitted jacket for this rider (made up).', codes: ['MTM_NOT_STARTED'] }
    const [before] = await admin<{ mtm: boolean; template: string | null }>(`SELECT "mtmAllowed" AS mtm, "measurementTemplateId"::text AS template FROM "Style" WHERE id = $1`, [S.jkt02])
    expect(before!.mtm).toBe(false)
    if (before!.template === null) {
      // Flagged, it would have no template to measure against: a stop nobody passes — refused as before (no window), nothing written.
      const hard = await no('owner', 'POST', url, { ...body, override: anyway }, 409)
      expect(hard.message).toBe('SEED-JKT-02 is not made to measure: a person flags the style first (PRD-017).')
      expect(paths(hard)).toEqual(['body/styleId'])
      await admin(`UPDATE "Style" SET "measurementTemplateId" = (SELECT "measurementTemplateId" FROM "Style" WHERE id = $2) WHERE id = $1`, [S.jkt02, S.jkt01])
    }
    const bare = await no('owner', 'POST', url, body, 409)
    expect(bare.message).toBe('SEED-JKT-02 is not made to measure: a person flags the style first (PRD-017).')
    expect(paths(bare)).toEqual(['override/MTM_NOT_STARTED'])
    // The sales role may not switch made-to-measure on: 403 in words, nothing written.
    await no('sales', 'POST', url, { ...body, override: anyway }, 403)
    const added = await ok('owner', 'POST', url, { ...body, override: anyway }, 201)
    expect(added.quote.lines.filter((line: Json) => line.kind === 'MADE_TO_MEASURE')).toHaveLength(1)
    const [after] = await admin<{ mtm: boolean }>(`SELECT "mtmAllowed" AS mtm FROM "Style" WHERE id = $1`, [S.jkt02])
    expect(after!.mtm).toBe(true)
    const [flag] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'Style' AND "recordId" = $1 AND action = 'product.styles.flagMadeToMeasure' ORDER BY at DESC LIMIT 1`, [S.jkt02])
    expect(flag!.after).toMatchObject({ mtmAllowed: true, overridden: anyway })
  })

  it('takes the unit once started: one piece, the base size the measures point to, priced and costed; the profile’s customer only', async () => {
    const version = await quoteVersion(quoteId)
    // B-CP-011: the sales role may not send a typed price (refused, nothing written); the owner types it and reads the money.
    await no('sales', 'POST', `/sales/quotes/${quoteId}/lines/made-to-measure`, { version, styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: rev2, unitPrice: '610' }, 403)
    const added = await ok('owner', 'POST', `/sales/quotes/${quoteId}/lines/made-to-measure`, { version, styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: rev2, unitPrice: '610' }, 201)
    const unit = added.quote.lines.find((line: Json) => line.kind === 'MADE_TO_MEASURE')
    unitLine = unit.id
    // The private rider's quote is VAT included: 610 with 22 % VAT is 500 net.
    expect(unit).toMatchObject({ quantity: 1, unitPrice: '610' })
    expect(unit.netAmount).toBe(50_000)
    const row = await one(`SELECT "measurementProfileId", "baseSize", quantity FROM "QuoteLine" WHERE id = $1`, [unitLine])
    expect(row).toMatchObject({ measurementProfileId: rev2, quantity: 1 })
    expect(['50', '52', '54']).toContain(row.baseSize)
    const changed = await ok('sales', 'PATCH', `/sales/quotes/${quoteId}/lines/${unitLine}/made-to-measure`, { version: await quoteVersion(quoteId), baseSize: '54', note: 'Room for a back protector.' })
    expect(changed.quote.lines.find((line: Json) => line.id === unitLine)).toMatchObject({ note: 'Room for a back protector.' })
    expect((await one(`SELECT "baseSize" FROM "QuoteLine" WHERE id = $1`, [unitLine])).baseSize).toBe('54')
    expect(paths(await no('sales', 'PATCH', `/sales/quotes/${quoteId}/lines/${unitLine}/made-to-measure`, { version: await quoteVersion(quoteId), baseSize: '62' }, 400))).toEqual(['body/baseSize'])
    // Another customer's profile (SEED-C1's team rider).
    const other = sid('measurement:P1:rider:JACKET:1')
    expect(paths(await no('sales', 'POST', `/sales/quotes/${quoteId}/lines/made-to-measure`, { version: await quoteVersion(quoteId), styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: other }, 400))).toEqual(['body/measurementProfileId'])
  })

  it('an out-of-chart size on a size-grid line becomes a unit after it (SAL-276); a size of the chart is refused', async () => {
    // B-CP-011: the unit takes the grid line's price, the owner's read (the sales role reads no price).
    const grid = await ok('owner', 'POST', `/sales/quotes/${quoteId}/lines`, { version: await quoteVersion(quoteId), styleId: S.jkt01, colourwayId: S.blk, sizes: [{ size: '52', quantity: 2 }] }, 201)
    const line = grid.quote.lines.find((entry: Json) => entry.kind === 'SIZE_GRID')
    expect((await no('sales', 'POST', `/sales/quotes/${quoteId}/lines/${line.id}/out-of-chart`, { version: await quoteVersion(quoteId), size: '52', measurementProfileId: rev2 }, 409)).message).toContain('is in SEED-JKT-01')
    const made = await ok('owner', 'POST', `/sales/quotes/${quoteId}/lines/${line.id}/out-of-chart`, { version: await quoteVersion(quoteId), size: '62', measurementProfileId: rev2 }, 201)
    const unit = made.quote.lines.find((entry: Json) => entry.seq === line.seq + 1)
    expect(unit).toMatchObject({ kind: 'MADE_TO_MEASURE', quantity: 1, unitPrice: line.unitPrice })
    expect(unit.description).toContain('size 62 out of the chart, made to measure')
  })

  it('reads the units with their findings; the send checks say the measures wait for the review', async () => {
    const made = (await ok('sales', 'GET', `/sales/quotes/${quoteId}/made-to-measure`)).made
    expect(made.units).toHaveLength(2)
    expect(made.units[0]).toMatchObject({ profile: { id: rev2, revision: 2, latestRevision: 2, review: 'WAITING' }, baseSize: '54' })
    expect(made.units[0].findings.map((finding: Json) => finding.code)).toContain('MTM_NOT_CONFIRMED')
    const checks = await ok('sales', 'GET', `/sales/quotes/${quoteId}/send-check`)
    expect(checks.checks.filter((check: Json) => String(check.code).startsWith('MTM_')).map((check: Json) => [check.code, check.severity])).toContainEqual(['MTM_NOT_CONFIRMED', 'WARNING'])
  })
})

let orderId = ''

describe('the order waits for the factory review (SAL-292)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('an accepted quote with a unit whose measures wait makes a waiting order; the review’s CONFIRM lets it go on', async () => {
    const version = await one<{ id: string }>(`SELECT id FROM "QuoteVersion" WHERE "quoteId" = $1 ORDER BY revision DESC LIMIT 1`, [quoteId])
    const accepted = await one<{ billTo: Json; shipTo: Json }>(`SELECT v."billTo", v."shipTo" FROM "QuoteVersion" v JOIN "Quote" q ON q.id = v."quoteId" WHERE q."tenantId" = $1 AND q.number = 'SEED-Q-0001'`, [T])
    // Test data past its guards: the version accepted (the customer's yes is B-W1-24's link).
    await force(`UPDATE "QuoteVersion" SET status = 'ACCEPTED', "billTo" = $2, "shipTo" = $3 WHERE id = $1`, [version.id, accepted.billTo, accepted.shipTo])
    await force(`UPDATE "Quote" SET status = 'ACCEPTED' WHERE id = $1`, [quoteId])
    const made = await ok('sales', 'POST', '/sales/orders', { quoteVersionId: version.id, customerRef: 'PO-358-1' }, 201)
    orderId = made.order.id
    expect((await one(`SELECT status::text FROM "SalesOrder" WHERE id = $1`, [orderId])).status).toBe('PENDING_APPROVAL')
    expect((await ok('sales', 'GET', `/sales/orders/${orderId}/made-to-measure`)).made).toMatchObject({ kind: 'ORDER', waitsForReview: true })
    // The list of orders: the production manager reviews the measures, so the row is theirs; Sales reads that the factory looks at them.
    const listed = async (who: Person) => ((await ok(who, 'GET', '/sales/orders/sheet?limit=100')).rows as Json[]).find((row) => row.id === orderId)!
    expect(await listed('pm')).toMatchObject({ measuresToReview: true, waitsFor: null })
    expect(await listed('sales')).toMatchObject({ measuresToReview: false, waitsFor: { what: 'MEASUREMENTS', asked: true, changed: null } })
    const confirmed = await ok('pm', 'POST', `/sales/mtm/profiles/${rev2}/review`, { decision: 'CONFIRM', note: 'Pattern from 54, longer sleeves.' })
    expect(confirmed).toMatchObject({ mailed: false, profile: { review: { status: 'CONFIRMED', by: { id: PEOPLE.pm } } }, ordersGoneOn: [{ id: orderId, number: made.order.number }] })
    expect((await one(`SELECT status::text FROM "SalesOrder" WHERE id = $1`, [orderId])).status).toBe('CONFIRMED')
    // B-SA-001: the event names the order's own customer.
    const { partyId } = await one<{ partyId: string }>(`SELECT "partyId" FROM "SalesOrder" WHERE id = $1`, [orderId])
    expect((await outbox('sales_order.status_changed')).filter((row) => row.orderId === orderId)).toEqual([{ orderId, number: made.order.number, from: 'PENDING_APPROVAL', to: 'CONFIRMED', by: 'person', partyId }])
    expect((await ok('sales', 'GET', `/sales/orders/${orderId}/made-to-measure`)).made).toMatchObject({ waitsForReview: false })
    expect(await listed('pm')).toMatchObject({ measuresToReview: false, waitsFor: null })
    expect((await no('pm', 'POST', `/sales/mtm/profiles/${rev2}/review`, { decision: 'NEED_MORE', note: 'Again.' }, 409)).message).toContain('is confirmed: its review does not change')
  })
})

describe('a repeat order from the saved profile (SAL-300) and the worksheet (SAL-303)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('repeats the newest unit on the newest revision; measures older than 12 months are asked again first', async () => {
    const facts = (await ok('sales', 'GET', `/sales/mtm/profiles/${rev1}/repeat`)).repeatFacts
    expect(facts).toMatchObject({ latest: { id: rev2, revision: 2, old: false, review: 'CONFIRMED' }, reMeasure: null })
    expect(facts.earlier.map((unit: Json) => unit.kind)).toEqual(expect.arrayContaining(['QUOTE', 'ORDER']))
    const draft = await newQuote()
    const repeated = await ok('sales', 'POST', `/sales/mtm/profiles/${rev2}/repeat`, { quoteId: draft.id, version: draft.version }, 201)
    expect(repeated.quote.lines.find((line: Json) => line.id === repeated.lineId)).toMatchObject({ kind: 'MADE_TO_MEASURE', quantity: 1 })
    // An old rider: measured 400 days ago, one unit already.
    const old = await ok('sales', 'POST', '/sales/mtm/profiles', { partyId: S.r1, riderName: OLD_RIDER, garmentType: 'JACKET', measurements: values, takenAt: ago(400), takenBy: 'Made-up dealer fitter', privacyNoticeRef: 'Made-up notice v1', privacyNoticeAt: ago(401) }, 201)
    await ok('sales', 'POST', `/sales/quotes/${draft.id}/lines/made-to-measure`, { version: await quoteVersion(draft.id), styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: old.profile.id }, 201)
    expect((await ok('sales', 'GET', `/sales/mtm/profiles/${old.profile.id}/repeat`)).repeatFacts).toMatchObject({ latest: { old: true, months: 13 }, reMeasure: expect.stringContaining('ask for a new measure first') })
    expect(paths(await no('sales', 'POST', `/sales/mtm/profiles/${old.profile.id}/repeat`, { quoteId: draft.id, version: await quoteVersion(draft.id) }, 409))).toEqual(['body/measuredOk'])
    await ok('sales', 'POST', `/sales/mtm/profiles/${old.profile.id}/repeat`, { quoteId: draft.id, version: await quoteVersion(draft.id), measuredOk: true }, 201)
    expect((await ok('sales', 'GET', `/sales/mtm/profiles?partyId=${S.r1}&old=true`)).rows.map((row: Json) => row.riderName)).toEqual([OLD_RIDER])
  })

  it('N33: the filter bar reads each rider’s newest measures (review, day taken, the next fitting), before the page', async () => {
    const riders = async (term: string, more = ''): Promise<string[]> => (await ok('sales', 'GET', `/sales/mtm/profiles?partyId=${S.r1}&limit=200${more}&f=${encodeURIComponent(term)}`)).rows.map((row: Json) => row.riderName).filter((name: string) => [RIDER, OLD_RIDER].includes(name)).sort()
    expect(await riders('review:CONFIRMED')).toEqual([RIDER]) // its first revision waited and asked for more: only the newest counts
    expect(await riders(`taken<=${ago(300).slice(0, 10)}`)).toEqual([OLD_RIDER])
    expect(await riders('garment:JACKET;review:WAITING,CONFIRMED')).toEqual([OLD_RIDER, RIDER].sort())
    expect(await riders('garment:SUIT')).toEqual([])
    // The next fitting is the rider's, whichever revision it was booked for.
    await force(`INSERT INTO "Appointment" (id, "tenantId", "companyId", "partyId", "measurementProfileId", place, kind, status, "startsAt", "endsAt", "updatedAt") SELECT gen_random_uuid(), $1, $2, $3, $4, 'Made-up N33 room', 'FITTING', 'BOOKED', now() + interval '20 days', now() + interval '20 days 1 hour', now()`, [T, companyA, S.r1, rev1])
    expect(await riders('nextFitting:next-30-days')).toEqual([RIDER])
    expect(await riders('nextFitting:none')).toEqual([OLD_RIDER])
    // The tiles count under the bar, its review aside.
    // This customer's riders, as every read above (the seed's other customer has a waiting rider with a fitting booked too).
    const tiles = (await ok('sales', 'GET', `/sales/mtm/profiles?partyId=${S.r1}&f=${encodeURIComponent('nextFitting:next-30-days;review:WAITING')}`)).tiles
    expect(tiles.waitingReview).toBe(0)
    await force(`DELETE FROM "Appointment" WHERE place = 'Made-up N33 room'`)
    const choices = (await ok('sales', 'GET', '/list-filters/sales.made-to-measure/garment')).choices.map((choice: Json) => choice.value)
    expect(choices).toContain('JACKET')
    expect((await ok('sales', 'GET', '/list-filters/sales.made-to-measure/customer')).choices.map((choice: Json) => choice.value)).toContain(S.r1)
    await no('reader', 'GET', '/list-filters/sales.made-to-measure/customer', undefined, 403)
  })

  it('keeps a worksheet version of the revision (an office PDF of the profile); the same contents give it back; opening it is recorded', async () => {
    const made = await ok('sales', 'POST', `/sales/mtm/profiles/${rev2}/worksheets`, { companyId: companyA, language: 'en' })
    expect(made.worksheet).toMatchObject({ version: 1, made: true })
    const document = await one(`SELECT kind::text, "recordType", "recordId", "companyId", "siteId", number, "fileId" FROM "GeneratedDocument" WHERE id = $1`, [made.worksheet.id])
    expect(document).toMatchObject({ kind: 'MTM_WORKSHEET', recordType: 'MeasurementProfile', recordId: rev2, companyId: companyA, siteId: null, number: 'JACKET r2 v1' })
    expect(await one(`SELECT "recordType", "recordId", visibility::text[] AS visibility, "contentType" FROM "StoredFile" WHERE id = $1`, [document.fileId])).toMatchObject({ recordType: 'MeasurementProfile', recordId: rev2, visibility: ['OFFICE'], contentType: 'application/pdf' })
    expect((await ok('sales', 'POST', `/sales/mtm/profiles/${rev2}/worksheets`, { companyId: companyA, language: 'en' })).worksheet).toMatchObject({ id: made.worksheet.id, made: false })
    const opened = await ok('sales', 'POST', `/sales/mtm/profiles/${rev2}/worksheets/${made.worksheet.id}/open`)
    expect(opened.download.url).toBeTruthy()
    expect((await one(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordId" = $1 AND action = 'mtm.worksheetOpened'`, [rev2])).n).toBe(1)
    await no('pm', 'POST', `/sales/mtm/profiles/${rev2}/worksheets`, { companyId: companyA }, 403)
    expect((await outbox('mtm_worksheet.made')).at(-1)).toMatchObject({ profileId: rev2, version: 1 })
  })
})

// ── owr-s4-ov6b (design/finish-audit-2026-12-03 BLOCKS A35; the override kit) ──
describe('owr-s4-ov6b (BLOCKS A35): the office measures for an archived template with a reason', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('409 override/TEMPLATE_ARCHIVED; 403 without product.mtm.switch; measured anyway with the reason — the audit says why', async () => {
    const template = await one<{ id: string }>(`SELECT id FROM "MeasurementTemplate" WHERE "tenantId" = $1 AND code = 'JACKET'`, [T])
    const newest = await one<{ id: string }>(`SELECT id FROM "MeasurementProfile" WHERE "tenantId" = $1 AND "riderName" = $2 AND "garmentType" = 'JACKET' ORDER BY revision DESC LIMIT 1`, [T, RIDER])
    await admin(`UPDATE "MeasurementTemplate" SET status = 'ARCHIVED' WHERE id = $1`, [template.id])
    try {
      const body = { measurements: { ...values, sleeve: '66' }, takenAt: ago(0.1), measuredByUserId: PEOPLE.owner, measuredPlace: 'Made-up showroom' }
      const bare = await no('owner', 'POST', `/sales/mtm/profiles/${newest.id}/revisions`, body, 409)
      expect(paths(bare)).toEqual(['override/TEMPLATE_ARCHIVED'])
      const anyway = { reason: 'The rider is measured on the jacket template we keep for him (made up).', codes: ['TEMPLATE_ARCHIVED'] }
      expect((await no('sales', 'POST', `/sales/mtm/profiles/${newest.id}/revisions`, { ...body, override: anyway }, 403)).message).toBe('Measuring for an archived template needs the right to switch made-to-measure on.')
      const done = await ok('owner', 'POST', `/sales/mtm/profiles/${newest.id}/revisions`, { ...body, override: anyway }, 201)
      const [row] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'MeasurementProfile' AND "recordId" = $2 ORDER BY at DESC LIMIT 1`, [T, done.profile.id])
      expect(row!.after.overridden).toEqual(anyway)
    } finally {
      await admin(`UPDATE "MeasurementTemplate" SET status = 'ACTIVE' WHERE id = $1`, [template.id])
    }
  })
})
// ── end owr-s4-ov6b ──

// ── owr-s4-ov6c (design/finish-audit-2026-12-03 BLOCKS A30; the override kit) ──
describe('owr-s4-ov6c (BLOCKS A30): "Go on, review later…" on an order that waits only for its measures review', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('403 without sales.mtm.review; the order goes on with the reason (the measures stay WAITING); a second press says it no longer waits', async () => {
    // A new revision WAITING for its review, a quote with its unit, accepted, made into an order that waits.
    const recorded = await ok('admin', 'POST', `/sales/mtm/profiles/${rev2}/revisions`, { measurements: { ...values, sleeve: '65' }, takenAt: ago(0.2), measuredByUserId: PEOPLE.admin, measuredPlace: 'Made-up showroom' }, 201)
    const waiting = recorded.profile.id as string
    const quote = await newQuote()
    const added = await ok('owner', 'POST', `/sales/quotes/${quote.id}/lines/made-to-measure`, { version: quote.version, styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: waiting, unitPrice: '610' }, 201)
    const version = await one<{ id: string }>(`SELECT id FROM "QuoteVersion" WHERE "quoteId" = $1 ORDER BY revision DESC LIMIT 1`, [added.quote.id])
    const accepted = await one<{ billTo: Json; shipTo: Json }>(`SELECT v."billTo", v."shipTo" FROM "QuoteVersion" v JOIN "Quote" q ON q.id = v."quoteId" WHERE q."tenantId" = $1 AND q.number = 'SEED-Q-0001'`, [T])
    await force(`UPDATE "QuoteVersion" SET status = 'ACCEPTED', "billTo" = $2, "shipTo" = $3 WHERE id = $1`, [version.id, accepted.billTo, accepted.shipTo])
    await force(`UPDATE "Quote" SET status = 'ACCEPTED' WHERE id = $1`, [added.quote.id])
    // owr-s4-ov6c (A32 at the order gate): the style lost its flag after the quote — the office's make-order asks why (the kit's 409);
    // without product.mtm.switch 403; with it the style is flagged again first, then the order is made (waiting for the review).
    await force(`UPDATE "Style" SET "mtmAllowed" = false WHERE id = $1`, [S.jkt01])
    const body = { quoteVersionId: version.id, customerRef: 'PO-OV6C-1' }
    expect(paths(await no('sales', 'POST', '/sales/orders', body, 409))).toEqual(['override/MTM_NOT_STARTED'])
    const flagAnyway = { reason: 'The jacket is made to measure again for this rider (made up).', codes: ['MTM_NOT_STARTED'] }
    await no('sales', 'POST', '/sales/orders', { ...body, override: flagAnyway }, 403)
    const made = await ok('owner', 'POST', '/sales/orders', { ...body, override: flagAnyway }, 201)
    expect((await one<{ mtm: boolean }>(`SELECT "mtmAllowed" AS mtm FROM "Style" WHERE id = $1`, [S.jkt01])).mtm).toBe(true)
    const order = await one<{ status: string; version: number }>(`SELECT status::text, version FROM "SalesOrder" WHERE id = $1`, [made.order.id])
    expect(order.status).toBe('PENDING_APPROVAL')
    const url = `/sales/mtm/orders/${made.order.id}/measures-later`
    const reason = 'The rider rides next week; the pattern maker checks the measures before cutting (made up).'
    // Without sales.mtm.review: 403 (the route's own rights gate answers first).
    await no('sales', 'POST', url, { version: order.version, reason }, 403)
    const gone = await ok('pm', 'POST', url, { version: order.version, reason })
    expect(gone.order).toMatchObject({ id: made.order.id, status: 'CONFIRMED' })
    expect((await one(`SELECT status::text FROM "SalesOrder" WHERE id = $1`, [made.order.id])).status).toBe('CONFIRMED')
    expect((await one(`SELECT "reviewStatus"::text AS status FROM "MeasurementProfile" WHERE id = $1`, [waiting])).status).toBe('WAITING')
    const audit = await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'mtm.orderGoesOn' ORDER BY at DESC LIMIT 1`, [made.order.id])
    expect(audit.after).toMatchObject({ status: 'CONFIRMED', measuresLater: true, overridden: { codes: ['MEASURES_NOT_REVIEWED'], reason } })
    const again = await one<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [made.order.id])
    expect((await no('pm', 'POST', url, { version: again.version, reason }, 409)).message).toBe('This order does not wait for the review of its measures.')
  })
})
// ── end owr-s4-ov6c ──

describe('a confirm taken back waits for the office’s own yes', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const statusOf = async (id: string) => (await one<{ status: string }>(`SELECT status::text AS status FROM "SalesOrder" WHERE id = $1`, [id])).status
  /** An order of one made-to-measure unit that goes on before its measures are looked at, its confirm then taken back. */
  async function takenBack(sleeve: string, ref: string): Promise<{ id: string; profile: string; version: () => Promise<number> }> {
    const profile = (await ok('admin', 'POST', `/sales/mtm/profiles/${rev2}/revisions`, { measurements: { ...values, sleeve }, takenAt: ago(0.1), measuredByUserId: PEOPLE.admin, measuredPlace: 'Made-up showroom' }, 201)).profile.id as string
    const quote = await newQuote()
    const added = await ok('owner', 'POST', `/sales/quotes/${quote.id}/lines/made-to-measure`, { version: quote.version, styleId: S.jkt01, colourwayId: S.blk, measurementProfileId: profile, unitPrice: '610' }, 201)
    const version = await one<{ id: string }>(`SELECT id FROM "QuoteVersion" WHERE "quoteId" = $1 ORDER BY revision DESC LIMIT 1`, [added.quote.id])
    const accepted = await one<{ billTo: Json; shipTo: Json }>(`SELECT v."billTo", v."shipTo" FROM "QuoteVersion" v JOIN "Quote" q ON q.id = v."quoteId" WHERE q."tenantId" = $1 AND q.number = 'SEED-Q-0001'`, [T])
    await force(`UPDATE "QuoteVersion" SET status = 'ACCEPTED', "billTo" = $2, "shipTo" = $3 WHERE id = $1`, [version.id, accepted.billTo, accepted.shipTo])
    await force(`UPDATE "Quote" SET status = 'ACCEPTED' WHERE id = $1`, [added.quote.id])
    const id = (await ok('owner', 'POST', '/sales/orders', { quoteVersionId: version.id, customerRef: ref }, 201)).order.id as string
    const now = async () => (await one<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [id])).version
    await ok('pm', 'POST', `/sales/mtm/orders/${id}/measures-later`, { version: await now(), reason: 'Made-up: measured before cutting' })
    expect(await statusOf(id)).toBe('CONFIRMED')
    await ok('owner', 'POST', `/sales/orders/${id}/confirm/take-back`, {})
    expect(await statusOf(id)).toBe('PENDING_APPROVAL')
    return { id, profile, version: now }
  }
  it('neither the review of its measures, nor "review later", nor a yes that no rule asks confirms it', async () => {
    const order = await takenBack('66', 'PO-BACK-1')
    expect((await no('pm', 'POST', `/sales/mtm/orders/${order.id}/measures-later`, { version: await order.version(), reason: 'Made-up: go on' }, 409)).message).toContain('taken back')
    expect((await no('owner', 'POST', `/sales/orders/${order.id}/approval`, { note: null }, 409)).message).toContain('taken back')
    expect(await ok('pm', 'POST', `/sales/mtm/profiles/${order.profile}/review`, { decision: 'CONFIRM', note: 'Made-up: fine.' })).toMatchObject({ ordersGoneOn: [] })
    expect(await statusOf(order.id)).toBe('PENDING_APPROVAL')
    expect(await admin(`SELECT 1 FROM "DepositRequest" WHERE "orderId" = $1 AND status = 'OPEN'`, [order.id])).toEqual([])
    // The office's own yes does.
    const look = await ok('owner', 'GET', `/sales/orders/${order.id}/confirm/look`)
    const codes = (look.questions as Json[]).map((question) => question.code)
    expect(await ok('owner', 'POST', `/sales/orders/${order.id}/confirm`, { version: look.version, promiseDate: '2099-04-01', ...(codes.length > 0 ? { override: { reason: 'Made-up: seen', codes } } : {}) })).toMatchObject({ confirmed: true, waitsFor: null })
    expect(await statusOf(order.id)).toBe('CONFIRMED')
  })
  it('the office may say yes while the measures are still open: the order waits for them alone, and the review lets it go', async () => {
    const order = await takenBack('67', 'PO-BACK-2')
    const look = await ok('owner', 'GET', `/sales/orders/${order.id}/confirm/look`)
    expect(look.held).toBeNull()
    expect(look.notes).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'WAITS_MEASURES' })]))
    const codes = (look.questions as Json[]).map((question) => question.code)
    expect(await ok('owner', 'POST', `/sales/orders/${order.id}/confirm`, { version: look.version, promiseDate: '2099-04-01', ...(codes.length > 0 ? { override: { reason: 'Made-up: seen', codes } } : {}) })).toMatchObject({ confirmed: false, waitsFor: 'MEASUREMENTS', told: false })
    expect(await statusOf(order.id)).toBe('PENDING_APPROVAL')
    expect(await ok('pm', 'POST', `/sales/mtm/profiles/${order.profile}/review`, { decision: 'CONFIRM', note: 'Made-up: fine.' })).toMatchObject({ ordersGoneOn: [{ id: order.id }] })
    expect(await statusOf(order.id)).toBe('CONFIRMED')
  })
})
