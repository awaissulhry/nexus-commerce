import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { manifestText } from '@nexus/factory-domain/compliance/techfiles/rules'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { scanCodes } from '@nexus/factory-domain/numbering/blocks'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAuth } from '../../../../../../packages/factory-db/seed/auth'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedRoles } from '../../../../../../packages/factory-db/seed/roles'
import { seed as seedTechfiles, type TechfilesSeed } from '../../../../../../packages/factory-db/seed/techfiles'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { pdfFlatText, pdfTextRuns } from '../../../platform/documents/testing/pdf-text'
import { systemContext } from '../../../platform/outbox/system'
import { storeGeneratedFile } from '../../../platform/files/files' // PR-1d
import { buildPack } from './build'
// ---- B-W2b-F53: this file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar)
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

// ---- B-W2b-F43: the clock is fixed at Friday 13 Nov 2026 09:00 UTC (10:00 at the plant), in the seeds' week, and runs on from
// there: the expectations read the seeds' fixed days and failed once those days passed (a fake clock on 2026-12-07 or 2027-01-15
// found it). The routes read the same clock (serverClock); the office sign-in keeps its own movable clock.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T09:00:00.000Z'), shouldAdvanceTime: true })
afterAll(() => vi.useRealTimers())
// ---- end B-W2b-F43

/**
 * Technical files (B-W2b-251; PRD-296, PRD-299, PRD-301, PRD-302, QHS-048, QHS-110) through the app's real routes on a
 * throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security and B-W2b-218's techfiles guards
 * are real), the harness's FAKE file store, on the technical files seed (SEED-JKT-01's file ARCHIVED, SEED-JKT-02's OPEN with
 * mixed items and a signed risk assessment plus a draft, SEED-JKT-03's COMPLETE; production-control tests; packs). The quality
 * person who signs and sends uses the harness's real sign-in (two-factor, step-up). Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/compliance/techfiles`.
 */

let h: Harness
let app: FastifyInstance
let seeded: TechfilesSeed

const NS = 'w2b251-techfiles'
const idOf = (key: string): string => seedUuid(NS, key)
const T = { tenant: idOf('tenant'), companyA: idOf('company:A'), companyB: idOf('company:B'), jkt01: idOf('product:style:JKT-01') }
const TENANT: TestTenant = { id: T.tenant, slug: NS, companies: [{ id: T.companyA, code: 'A' }, { id: T.companyB, code: 'B' }] }
const KEEPER: Permission[] = ['compliance.certificates.view', 'compliance.techfiles.manage', 'files.read', 'files.upload']
const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const SESSIONS: Record<string, SessionContext> = {
  keeper: { audience: 'office', tenantId: T.tenant, actorId: idOf('actor'), grants: [grant(KEEPER)] },
  viewer: { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [grant(['compliance.certificates.view'])] },
  companyB: { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [grant(KEEPER, [T.companyB])] },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
let keys = 0
const key = () => `tf-${++keys}-${newId()}`
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const today = businessDate(new Date())
const eventsOf = async (type: string) => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id`, [T.tenant, type])).map((row) => row.payload)
const pointOf = (record: Json, point: string) => record.points.find((entry: Json) => entry.point === point)

interface Person {
  readonly id: string
  readonly browser: Browser
  readonly secret: string
}
let quality: Person
async function asPerson(method: 'GET' | 'POST', url: string, body: unknown, status: number): Promise<Json> {
  const answer = await quality.browser.send(method, url, body, { headers: { 'idempotency-key': key() } })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}

beforeAll(async () => {
  h = await startHarness('w2b251_techfiles')
  await seedCore({ db: h.database, namespace: NS })
  await seedAuth({ db: h.database, namespace: NS })
  await seedRoles({ db: h.database, namespace: NS })
  seeded = await seedTechfiles({ db: h.database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T.tenant])
  // The system roles as the templates hold them now (compliance.techfiles.* for the quality inspector).
  await h.database.withScope({ audience: 'office', tenantId: T.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
  const user = await addUser(h, TENANT, { email: 'quality.techfiles@example.com', role: 'quality_inspector' })
  const browser = new Browser(h.app)
  const answer = await browser.signIn(TENANT.slug, user.email, user.password)
  if ((answer.body as Json)?.status !== 'signed_in') throw new Error(`sign-in: ${answer.status} ${JSON.stringify(answer.body)}`)
  quality = { id: user.id, browser, secret: await enrolTotp(h, browser) }
}, 1_500_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

let jkt01File: Json

describe('technical files and the Annex III checklist (PRD-296)', () => {
  it('lists the files with their checklist, risk, tests and conformity per batch, and the tiles', async () => {
    const list = await ok('viewer', 'GET', '/compliance/techfiles')
    const byNumber = Object.fromEntries(list.files.map((row: Json) => [row.number, row]))
    expect(byNumber['SEED-TF-0001']).toMatchObject({ status: 'ARCHIVED', retainUntil: '2036-10-20', retention: 'KEPT' })
    expect(byNumber['SEED-TF-0002']).toMatchObject({ status: 'OPEN', style: { code: 'SEED-JKT-02' }, certificate: { status: expect.any(String) }, risk: { revision: 2, status: 'DRAFT' }, may: { manage: false } })
    expect(byNumber['SEED-TF-0002'].annex).toMatchObject({ outOf: 13, done: 4 })
    expect(byNumber['SEED-TF-0003']).toMatchObject({ status: 'COMPLETE', annex: { done: 13, missingItems: 0 } })
    expect(list.tiles).toMatchObject({ complete: 1 })
    expect(list.tiles.withItemsMissing).toBeGreaterThanOrEqual(1)
    expect(list.mayCreate).toBe(false)
    expect((await ok('viewer', 'GET', '/compliance/techfiles?tile=COMPLETE')).files.map((row: Json) => row.number)).toEqual(['SEED-TF-0003'])
    // Another company's person sees none of company A's files, and finds none by id.
    expect((await ok('companyB', 'GET', '/compliance/techfiles')).files).toEqual([])
    await no('companyB', 'GET', `/compliance/techfiles/${seeded.technicalFileIds.open}`, undefined, 404)
  })

  it('shows a file point by point with its evidence resolved, and says why it cannot be completed', async () => {
    const record = await ok('viewer', 'GET', `/compliance/techfiles/${seeded.technicalFileIds.open}`)
    expect(record.points.map((entry: Json) => entry.letter)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm'])
    expect(pointOf(record, 'A_DESCRIPTION')).toMatchObject({ law: 'Reg. (EU) 2016/425 Annex III (a)', state: 'REVIEWED' })
    expect(pointOf(record, 'J_PRODUCTION_CONTROL').state).toBe('MISSING')
    expect(pointOf(record, 'L_SINGLE_UNIT').state).toBe('NOT_APPLICABLE')
    const evidence = record.points.flatMap((entry: Json) => entry.items).find((item: Json) => item.evidence)?.evidence
    expect(evidence).toMatchObject({ label: expect.any(String), state: expect.any(String) })
    expect(record.completeProblems.map((issue: Json) => issue.path)).toContain('points/J_PRODUCTION_CONTROL')
  })

  // ---- TH-6 part B (B-TH-267; B-TH-075: the file's thread party is its style's brand) ----
  it('names the brand its style is made for (the thread’s party), or none for our own collection', async () => {
    const styleId = (await admin<{ styleId: string }>('SELECT "styleId" FROM "TechnicalFile" WHERE id = $1', [seeded.technicalFileIds.open]))[0]!.styleId
    const before = (await admin<{ brandPartyId: string | null }>('SELECT "brandPartyId" FROM "Style" WHERE id = $1', [styleId]))[0]!.brandPartyId
    const brand = (await admin<{ id: string; legalName: string }>(`SELECT id, "legalName" FROM "Party" WHERE "tenantId" = $1 AND 'CUSTOMER' = ANY(roles) ORDER BY "legalName" LIMIT 1`, [T.tenant]))[0]!
    // Test data written past the style's own guards (the admin's session only), then back.
    const setBrand = async (partyId: string | null) => {
      await admin('SET session_replication_role = replica')
      try {
        await admin('UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1', [styleId, partyId])
      } finally {
        await admin('SET session_replication_role = DEFAULT')
      }
    }
    try {
      await setBrand(null)
      expect((await ok('viewer', 'GET', `/compliance/techfiles/${seeded.technicalFileIds.open}`)).file.brand).toBeNull()
      await setBrand(brand.id)
      expect((await ok('viewer', 'GET', `/compliance/techfiles/${seeded.technicalFileIds.open}`)).file.brand).toEqual({ id: brand.id, name: brand.legalName })
    } finally {
      await setBrand(before)
    }
  })
  // ---- end TH-6 part B

  it('opens one live file per style, numbered, with the obvious evidence linked (never reviewed by the system)', async () => {
    const jkt02 = (await admin<{ styleId: string }>('SELECT "styleId" FROM "TechnicalFile" WHERE id = $1', [seeded.technicalFileIds.open]))[0]!.styleId
    const refused = await no('keeper', 'POST', '/compliance/techfiles', { styleId: jkt02 }, 409)
    expect(refused.message).toMatch(/has technical file SEED-TF-0002 \(OPEN\)/)
    // SEED-JKT-01 is every company's: its company is said; its old file is archived, so a new one opens.
    expect((await no('keeper', 'POST', '/compliance/techfiles', { styleId: T.jkt01 }, 400)).issues[0].path).toBe('body/companyId')
    await no('viewer', 'POST', '/compliance/techfiles', { styleId: T.jkt01, companyId: T.companyA }, 403)
    jkt01File = await ok('keeper', 'POST', '/compliance/techfiles', { styleId: T.jkt01, companyId: T.companyA, keeperId: idOf('actor') })
    expect(jkt01File.file).toMatchObject({ number: expect.stringMatching(/^TF-\d{4}$/), status: 'OPEN', style: { code: 'SEED-JKT-01', ppeCategory: 'CATEGORY_II' }, keeper: { id: idOf('actor') } })
    expect(pointOf(jkt01File, 'A_DESCRIPTION').items[0]).toMatchObject({ state: 'LINKED', evidence: { kind: 'RECORD', recordType: 'Style', state: 'CURRENT' } })
    expect(pointOf(jkt01File, 'D_DRAWINGS').items[0].evidence.recordType).toBe('StyleRevision')
    expect(pointOf(jkt01File, 'F_STANDARDS').items.map((item: Json) => item.evidence.recordType)).toContain('Certificate')
    expect(pointOf(jkt01File, 'B_RISK_ASSESSMENT').items).toMatchObject([{ state: 'MISSING', evidence: null }])
    expect(jkt01File.points.every((entry: Json) => entry.items.length >= 1)).toBe(true)
    expect(jkt01File.points.flatMap((entry: Json) => entry.items).some((item: Json) => item.state === 'REVIEWED')).toBe(false)
    expect((await eventsOf('technical_file.changed')).at(-1)).toMatchObject({ number: jkt01File.file.number, change: 'CREATED', status: 'OPEN' })
  })

  it('links, reviews and marks points not applicable; refuses evidence of another style and a review without evidence', async () => {
    const id = jkt01File.file.id
    const a = pointOf(jkt01File, 'A_DESCRIPTION').items[0]
    const j = pointOf(jkt01File, 'J_PRODUCTION_CONTROL').items[0]
    // Another style's record is not this file's evidence.
    const otherRevision = (await admin<{ id: string }>(`SELECT r.id FROM "StyleRevision" r JOIN "Style" s ON s.id = r."styleId" WHERE s."tenantId" = $1 AND s.code = 'SEED-JKT-02' LIMIT 1`, [T.tenant]))[0]!.id
    expect((await no('keeper', 'PATCH', `/compliance/techfiles/${id}/items/${j.id}`, { version: j.version, recordType: 'StyleRevision', recordId: otherRevision }, 400)).message).toMatch(/another style/)
    expect((await no('keeper', 'PATCH', `/compliance/techfiles/${id}/items/${j.id}`, { version: j.version, recordType: 'Invoice', recordId: newId() }, 400)).message).toMatch(/is not evidence/)
    expect((await no('keeper', 'PATCH', `/compliance/techfiles/${id}/items/${j.id}`, { version: j.version, state: 'REVIEWED' }, 400)).issues[0].path).toBe('body/state')
    expect((await no('keeper', 'PATCH', `/compliance/techfiles/${id}/items/${j.id}`, { version: j.version, state: 'NOT_APPLICABLE' }, 400)).issues[0].path).toBe('body/note')
    let record = await ok('keeper', 'PATCH', `/compliance/techfiles/${id}/items/${a.id}`, { version: a.version, state: 'REVIEWED' })
    expect(pointOf(record, 'A_DESCRIPTION')).toMatchObject({ state: 'REVIEWED', items: [{ reviewedBy: { id: idOf('actor') } }] })
    // A second piece of evidence of point (j): an empty row, then the file's own risk assessment would go to (b).
    const added = await ok('keeper', 'POST', `/compliance/techfiles/${id}/items`, { point: 'J_PRODUCTION_CONTROL' })
    expect(pointOf(added.record, 'J_PRODUCTION_CONTROL').items.map((item: Json) => item.seq)).toEqual([1, 2])
    record = await ok('keeper', 'DELETE', `/compliance/techfiles/${id}/items/${added.itemId}?version=1`)
    expect(pointOf(record, 'J_PRODUCTION_CONTROL').items).toHaveLength(1)
    expect((await eventsOf('technical_file.item_changed')).map((event) => event.change)).toEqual(expect.arrayContaining(['REVIEWED', 'ADDED', 'REMOVED']))
  })

  it('completes only when every point is reviewed or not applicable, then refuses changes until reopened (409 in words, never 500)', async () => {
    const id = jkt01File.file.id
    let record = await ok('viewer', 'GET', `/compliance/techfiles/${id}`)
    const refused = await no('keeper', 'POST', `/compliance/techfiles/${id}/complete`, { version: record.file.version }, 409)
    expect(refused.issues.length).toBeGreaterThan(1)
    // Review what is linked; the rest (no evidence on the seed) is marked not applicable with why.
    for (const entry of record.points) {
      for (const item of entry.items) {
        const body = item.evidence ? { version: item.version, state: 'REVIEWED' } : { version: item.version, state: 'NOT_APPLICABLE', note: 'Made-up: not part of this check.' }
        if (item.state === 'REVIEWED') continue
        record = await ok('keeper', 'PATCH', `/compliance/techfiles/${id}/items/${item.id}`, body)
      }
    }
    // A category II style is complete only with its certificate: one that covers the style.
    expect(record.completeProblems.map((issue: Json) => issue.path)).toEqual(['certificateId'])
    expect((await no('keeper', 'PATCH', `/compliance/techfiles/${id}`, { version: record.file.version, certificateId: idOf('compliance:certificate:PRO-300') }, 400)).issues[0].path).toBe('body/certificateId')
    record = await ok('keeper', 'PATCH', `/compliance/techfiles/${id}`, { version: record.file.version, certificateId: idOf('compliance:certificate:JKT-01') })
    expect(record.completeProblems).toEqual([])
    // Nobody said yet if its product protects its rider: the file waits for that answer, also while the product is kept as not protective.
    const [product] = await admin<{ id: string; category: string; standard: string | null; class: string | null }>(`SELECT s.id, s."ppeCategory"::text AS category, s."ppeStandard" AS standard, s."ppeClass" AS class FROM "Style" s JOIN "TechnicalFile" f ON f."styleId" = s.id WHERE f.id = $1`, [id])
    const kept = async (category: string, said: boolean, standard: string | null, level: string | null) => {
      await admin('SET session_replication_role = replica')
      try {
        await admin(`UPDATE "Style" SET "ppeCategory" = $2::text::"PpeCategory", "protectionSaid" = $3, "ppeStandard" = $4, "ppeClass" = $5 WHERE id = $1`, [product!.id, category, said, standard, level])
      } finally {
        await admin('SET session_replication_role = DEFAULT')
      }
    }
    for (const category of ['CATEGORY_II', 'NOT_PPE']) {
      await kept(category, false, null, null)
      const open = await ok('viewer', 'GET', `/compliance/techfiles/${id}`)
      expect(open.file.style.ppeCategory).toBe('NOT_SAID')
      expect(open.completeProblems.map((issue: Json) => issue.path)).toEqual(['protectionSaid'])
      expect((await no('keeper', 'POST', `/compliance/techfiles/${id}/complete`, { version: record.file.version }, 409)).message).toContain('Nobody said yet')
    }
    await kept(product!.category, true, product!.standard, product!.class)
    record = await ok('keeper', 'POST', `/compliance/techfiles/${id}/complete`, { version: record.file.version })
    expect(record.file).toMatchObject({ status: 'COMPLETE', annex: { done: 13 }, completedBy: { id: idOf('actor') } })
    // The database refuses an item change on a COMPLETE file: a 409 in its words.
    const item = pointOf(record, 'G_OTHER_SPECIFICATIONS').items[0]
    const db = await no('keeper', 'PATCH', `/compliance/techfiles/${id}/items/${item.id}`, { version: item.version, note: 'Made-up change.' }, 409)
    expect(db.message).toMatch(/only while it is OPEN/)
    await no('keeper', 'POST', `/compliance/techfiles/${id}/reopen`, { version: record.file.version, reason: 'no' }, 400)
    record = await ok('keeper', 'POST', `/compliance/techfiles/${id}/reopen`, { version: record.file.version, reason: 'Made-up: the label changed.' })
    expect(record.file.status).toBe('OPEN')
    record = await ok('keeper', 'POST', `/compliance/techfiles/${id}/complete`, { version: record.file.version })
    jkt01File = record
  })

  it('offers the style\'s records and files as evidence, the point\'s first', async () => {
    const { options } = await ok('viewer', 'GET', `/compliance/techfiles/${jkt01File.file.id}/evidence-options?point=F_STANDARDS`)
    expect(options[0].points).toContain('F_STANDARDS')
    expect(options.some((option: Json) => option.recordType === 'Style' && option.linked)).toBe(true)
  })
})

describe('the product risk assessment (PRD-301)', () => {
  let assessment: Json
  it('drafts a revision, writes its hazards per row, refuses a wrong zone', async () => {
    const id = jkt01File.file.id
    let risk = await ok('keeper', 'POST', `/compliance/techfiles/${id}/risk`, { classReasoning: 'Made-up: AA, abrasion and impact zones tested.' })
    assessment = risk.assessments[0]
    expect(assessment).toMatchObject({ revision: 1, status: 'DRAFT', rows: [] })
    await no('keeper', 'POST', `/compliance/techfiles/${id}/risk`, {}, 409)
    expect((await no('keeper', 'POST', `/compliance/techfiles/${id}/risk/${assessment.id}/rows`, { hazard: 'ABRASION', garmentZone: 'Left Shoulder', intendedUse: 'Road riding', control: 'Leather 1.2 mm', residualRisk: 'LOW' }, 400)).issues[0].path).toBe('body/garmentZone')
    risk = await ok('keeper', 'POST', `/compliance/techfiles/${id}/risk/${assessment.id}/rows`, { hazard: 'ABRASION', garmentZone: 'shoulder', intendedUse: 'Road riding', foreseeableMisuse: 'Worn open', control: 'Leather 1.2 mm, double seams', standardClause: 'EN 17092-3:2020 6.3', residualRisk: 'LOW' })
    const row = risk.assessments[0].rows[0]
    risk = await ok('keeper', 'PATCH', `/compliance/techfiles/${id}/risk/${assessment.id}/rows/${row.id}`, { version: row.version, residualRisk: 'NEGLIGIBLE' })
    expect(risk.assessments[0].rows[0]).toMatchObject({ seq: 1, residualRisk: 'NEGLIGIBLE', garmentZone: 'shoulder' })
    assessment = risk.assessments[0]
  })

  it('is signed by the signer with a fresh code; the complete file goes back to OPEN and its point (b) follows', async () => {
    const id = jkt01File.file.id
    const url = `/compliance/techfiles/${id}/risk/${assessment.id}/sign`
    // The keeper (manage only) may not sign; the quality person needs a fresh code first.
    await no('keeper', 'POST', url, { version: assessment.version, name: 'Made-up Quality', function: 'Quality manager' }, 403)
    expect((await asPerson('POST', url, { version: assessment.version, name: 'Made-up Quality', function: 'Quality manager' }, 403)).error.issues).toMatchObject([{ path: 'stepUp', message: 'Required.' }])
    await stepUp(h, quality.browser, quality.secret)
    const signed = await asPerson('POST', url, { version: assessment.version, name: 'Made-up Quality', function: 'Quality manager' }, 200)
    expect(signed.reopened).toBe(true)
    expect(signed.assessments[0]).toMatchObject({ status: 'SIGNED', signedByName: 'Made-up Quality', signedByFunction: 'Quality manager', signedBy: { id: quality.id } })
    const record = await ok('viewer', 'GET', `/compliance/techfiles/${id}`)
    expect(record.file.status).toBe('OPEN')
    expect(pointOf(record, 'B_RISK_ASSESSMENT').items.find((item: Json) => item.evidence?.recordType === 'ProductRiskAssessment')).toMatchObject({ state: 'LINKED', evidence: { recordId: assessment.id, state: 'CURRENT' } })
    // A signed revision changes no more (the database's words, 409).
    const row = signed.assessments[0].rows[0]
    expect((await no('keeper', 'PATCH', `/compliance/techfiles/${id}/risk/${assessment.id}/rows/${row.id}`, { version: row.version, residualRisk: 'LOW' }, 409)).message).toMatch(/changes? no more/)
    expect((await eventsOf('technical_file.risk_changed')).map((event) => event.change)).toEqual(expect.arrayContaining(['CREATED', 'ROWS', 'SIGNED']))
    jkt01File = record
  })
})

describe('production-control tests, conformity to type, kept ten years (QHS-048, PRD-302, QHS-110)', () => {
  let jkt02 = ''
  let workOrder = ''
  it('plans a test every batch, records it once, keeps it ten years', async () => {
    jkt02 = (await admin<{ styleId: string }>('SELECT "styleId" FROM "TechnicalFile" WHERE id = $1', [seeded.technicalFileIds.open]))[0]!.styleId
    workOrder = (await admin<{ id: string }>(`SELECT id FROM "WorkOrder" WHERE "styleId" = $1 AND "companyId" = $2 AND kind IN ('SIZE_GRID', 'MADE_TO_MEASURE') AND status NOT IN ('DRAFT', 'CANCELLED') ORDER BY "createdAt" LIMIT 1`, [jkt02, T.companyA]))[0]!.id
    const planned = await ok('keeper', 'POST', '/compliance/production-tests', { styleId: jkt02, companyId: T.companyA, workOrderId: workOrder, test: 'SEAM_STRENGTH', frequency: 'EVERY_BATCH', dueOn: today, sample: 'Made-up: size 52, three pieces' })
    expect(planned.test).toMatchObject({ result: null, frequency: 'EVERY_BATCH', workOrder: { id: workOrder }, retention: 'NOT_SET' })
    const url = `/compliance/production-tests/${planned.test.id}/record`
    expect((await no('keeper', 'POST', url, { version: planned.test.version, result: 'FAIL', testedOn: '2099-01-01', testedBy: 'Made-up Lab' }, 400)).issues.map((issue: Json) => issue.path)).toEqual(['body/testedOn', 'body/resultNote'])
    const recorded = await ok('keeper', 'POST', url, { version: planned.test.version, result: 'PASS', testedOn: today, testedBy: 'Made-up Lab', reportNumber: 'MU-001' })
    const kept = `${Number(today.slice(0, 4)) + 10}${today.slice(4)}`
    expect(recorded.test).toMatchObject({ result: 'PASS', testedOn: today, retainUntil: today.endsWith('02-29') ? recorded.test.retainUntil : kept, retention: 'KEPT' })
    await no('keeper', 'POST', url, { version: recorded.test.version, result: 'PASS', testedOn: today, testedBy: 'Made-up Lab' }, 409)
    // Not removed before its keep-until day (the API says it; the database would too).
    expect((await no('keeper', 'DELETE', `/compliance/production-tests/${planned.test.id}?version=${recorded.test.version}`, undefined, 409)).message).toMatch(/kept until/)
    expect((await eventsOf('technical_file.test_changed')).map((event) => event.change)).toEqual(expect.arrayContaining(['PLANNED', 'RECORDED']))
  })

  it("takes a lab report only through the test's own routes, then names it with the result, kept as long (B-W2b-278)", async () => {
    const planned = (await ok('keeper', 'POST', '/compliance/production-tests', { styleId: jkt02, companyId: T.companyA, workOrderId: workOrder, test: 'TEAR_STRENGTH', frequency: 'EVERY_BATCH', dueOn: today })).test
    const url = `/compliance/production-tests/${planned.id}/report`
    const report = Buffer.from('%PDF-1.4\n% made-up lab report\n%%EOF\n')
    const announce = { originalName: 'made-up-lab-report.pdf', contentType: 'application/pdf', sizeBytes: report.length, sha256: createHash('sha256').update(report).digest('hex') }
    // The generic files routes reach neither a test's files nor an evidence pack's (platform/files/owned.ts): a 409 naming the route.
    const generic = await call('keeper', 'POST', '/files', { companyId: T.companyA, recordType: 'ProductionControlTest', recordId: planned.id, kind: 'CERTIFICATE', ...announce })
    expect(generic.statusCode, generic.body).toBe(409)
    expect(generic.json().error.message).toContain('POST /compliance/production-tests/:testId/report')
    const packFile = await call('keeper', 'POST', '/files', { companyId: T.companyA, recordType: 'EvidencePack', recordId: seeded.packIds.built, kind: 'DOCUMENT', ...announce })
    expect(packFile.statusCode, packFile.body).toBe(409)
    expect(packFile.json().error.message).toContain('made by the API, never uploaded')
    // Refused: a report that is no PDF or picture (400), a person who does not keep the tests (403).
    expect((await no('keeper', 'POST', url, { ...announce, originalName: 'report.csv', contentType: 'text/csv' }, 400)).issues.map((issue: Json) => issue.path)).toEqual(['body/contentType'])
    await no('viewer', 'POST', url, announce, 403)
    const announced = await call('keeper', 'POST', url, announce)
    expect(announced.statusCode, announced.body).toBe(201)
    const { file, upload } = announced.json() as { file: Json; upload: { url: string; headers: Record<string, string> } }
    expect(file).toMatchObject({ recordType: 'ProductionControlTest', recordId: planned.id, kind: 'CERTIFICATE', status: 'PENDING_UPLOAD', companyId: T.companyA })
    const sent = await app.inject({ method: 'PUT', url: upload.url, headers: upload.headers, payload: report })
    expect(sent.statusCode, sent.body).toBe(200)
    // Confirmed only by the test's route too; another test's id finds no such file.
    expect((await call('keeper', 'POST', `/files/${file.id}/complete`)).statusCode).toBe(409)
    await no('keeper', 'POST', `/compliance/production-tests/${seeded.testIds.due}/report/${file.id}/complete`, undefined, 404)
    expect((await ok('keeper', 'POST', `${url}/${file.id}/complete`)).file).toMatchObject({ id: file.id, status: 'AVAILABLE' })
    const recorded = (await ok('keeper', 'POST', `/compliance/production-tests/${planned.id}/record`, { version: planned.version, result: 'PASS', testedOn: today, testedBy: 'Made-up Lab', reportNumber: 'MU-002', labReportFileId: file.id })).test
    expect(recorded.labReportFile).toMatchObject({ id: file.id, name: 'made-up-lab-report.pdf', sha256: announce.sha256 })
    const [kept] = await admin<{ retainUntil: Date }>('SELECT "retainUntil" FROM "StoredFile" WHERE id = $1', [file.id])
    expect(kept!.retainUntil.toISOString().slice(0, 10)).toBe(recorded.retainUntil)
    // A recorded test takes no other report: its report was named with the result.
    expect((await no('keeper', 'POST', url, announce, 409)).message).toMatch(/recorded already/)
  })

  it('shows conformity to type per batch and the plan of periodic tests', async () => {
    const production = await ok('viewer', 'GET', `/compliance/techfiles/${seeded.technicalFileIds.open}/production`)
    const batch = production.batches.find((row: Json) => row.workOrder.id === workOrder)
    expect(batch).toBeDefined()
    expect(batch.tests.map((test: Json) => test.test)).toContain('SEAM_STRENGTH')
    expect(['COMPLETE', 'MISSING', 'FAILED', 'IN_PROGRESS']).toContain(batch.evidence.state)
    expect(production.plan.some((entry: Json) => entry.test === 'SEAM_STRENGTH' && entry.frequency === 'EVERY_BATCH')).toBe(true)
    expect(production.tests.length).toBeGreaterThan(0)
    const reports = await ok('viewer', 'GET', `/compliance/techfiles/${seeded.technicalFileIds.open}/test-reports`)
    expect(reports.reports.some((row: Json) => row.source === 'CONTROL_TEST' && row.reportNumber === 'MU-001')).toBe(true)
  })
})

describe('evidence packs (PRD-299)', () => {
  let packId = ''
  it('builds a pack for an authority: every document with its SHA-256, the fingerprint, the PDF and the ZIP', async () => {
    const id = jkt01File.file.id
    await no('viewer', 'POST', `/compliance/techfiles/${id}/packs`, { purpose: 'AUTHORITY', language: 'de', recipient: 'Made-up authority', scope: { kind: 'STYLE' } }, 403)
    expect((await no('keeper', 'POST', `/compliance/techfiles/${id}/packs`, { purpose: 'AUTHORITY', language: 'de', recipient: 'Made-up authority', scope: { kind: 'BATCHES', batchNumbers: ['NO-SUCH-BATCH'] } }, 400)).issues[0].path).toMatch(/scope/)
    const asked = await ok('keeper', 'POST', `/compliance/techfiles/${id}/packs`, { purpose: 'AUTHORITY', language: 'de', recipient: 'Made-up market surveillance authority', scope: { kind: 'STYLE' }, include: ['TECHFILE_INDEX', 'RISK_ASSESSMENT', 'PRODUCTION_CONTROL', 'INSPECTIONS', 'LABELS'] })
    packId = asked.pack.id
    expect(asked.pack).toMatchObject({ status: 'BUILDING', number: expect.stringMatching(/^EP-\d{4}-\d{4}$/), contents: null })
    expect((await eventsOf('technical_file.pack_requested')).at(-1)).toMatchObject({ packId, purpose: 'AUTHORITY' })
    expect(await buildPack(callerFor(h.database, systemContext(T.tenant, newId())), packId, { files: h.files })).toBe('built')
    const { pack } = await ok('viewer', 'GET', `/compliance/evidence-packs/${packId}`)
    expect(pack).toMatchObject({ status: 'BUILT', retention: 'KEPT', pdf: { name: `${pack.number}.pdf` }, zip: { name: `${pack.number}.zip` } })
    expect(pack.contents.map((entry: Json) => entry.title)).toEqual(['Technical file index (Annex III)', 'Product risk assessment revision 1', 'Production-control tests', 'Final inspections and releases', 'Labels and print records'])
    const manifest = manifestText(pack.number, pack.contents)
    expect(pack.fingerprint).toBe(createHash('sha256').update(manifest).digest('hex'))
    // The ZIP holds the manifest and the PDF; the PDF says what a pack never holds.
    const zipRow = (await admin<{ storeAccountId: string; storageKey: string; sizeBytes: number }>('SELECT "storeAccountId", "storageKey", "sizeBytes" FROM "StoredFile" WHERE id = $1', [pack.zip.id]))[0]!
    const system = callerFor(h.database, systemContext(T.tenant, newId()))
    const zip = (await h.files.storage.read(system, zipRow.storeAccountId, zipRow.storageKey, zipRow.sizeBytes))!
    expect(zip.subarray(0, 4).toString('hex')).toBe('504b0304')
    expect(zip.includes(Buffer.from('SHA256SUMS.txt'))).toBe(true)
    // B-W2b-278 (FU4:01): the ZIP is a DOCUMENT file made through putGeneratedFile, like the PDF.
    expect((await admin('SELECT kind::text AS kind, "contentType", status::text AS status FROM "StoredFile" WHERE id = $1', [pack.zip.id]))[0]).toEqual({ kind: 'DOCUMENT', contentType: 'application/zip', status: 'AVAILABLE' })
    const pdfRow = (await admin<{ storeAccountId: string; storageKey: string; sizeBytes: number }>('SELECT "storeAccountId", "storageKey", "sizeBytes" FROM "StoredFile" WHERE id = $1', [pack.pdf.id]))[0]!
    const pdf = (await h.files.storage.read(system, pdfRow.storeAccountId, pdfRow.storageKey, pdfRow.sizeBytes))!
    const text = pdfFlatText(pdf)
    expect(text).toContain('Costs, prices and wages are never included.')
    expect(text).toContain(pack.number)
    expect((await admin('SELECT kind, language FROM "GeneratedDocument" WHERE "recordId" = $1', [packId]))[0]).toMatchObject({ kind: 'EVIDENCE_PACK', language: 'en' })
    // A built pack is kept ten years: not removed.
    expect((await no('keeper', 'DELETE', `/compliance/evidence-packs/${packId}?version=${pack.version}`, undefined, 409)).message).toMatch(/kept until/)
  })

  it('covers a range of serials of one print, and refuses one over two prints: each print starts at a random place', async () => {
    const [cell] = await admin<{ siteId: string; workOrderId: string; workOrderSizeId: string }>(`SELECT "siteId"::text AS "siteId", "workOrderId"::text AS "workOrderId", "workOrderSizeId"::text AS "workOrderSizeId" FROM "GarmentSerial" WHERE "tenantId" = $1 AND serial = 'SEED-SN-0001'`, [T.tenant])
    // Two prints of two labels, each its own block; spoiled at once, for the seeded cell has room for one garment.
    const print = async (fromRef: number): Promise<string[]> => {
      await admin(`INSERT INTO "NumberBlock" (id, "tenantId", kind, purpose, "fromRef", "toRef", "requestId") VALUES ($1, $2, 'GARMENT_SERIAL', 'ONLINE', $3, $4, 'test')`, [newId(), T.tenant, fromRef, fromRef + 1])
      const codes = scanCodes(T.tenant, 'GARMENT_SERIAL', { fromRef, toRef: fromRef + 1 })
      for (const code of codes) {
        const id = newId()
        await admin('INSERT INTO "GarmentSerial" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", serial) VALUES ($1, $2, $3, $4, $5, $6)', [id, T.tenant, cell!.siteId, cell!.workOrderId, cell!.workOrderSizeId, code])
        await admin(`UPDATE "GarmentSerial" SET status = 'VOID', "voidedAt" = now(), "voidReason" = 'Test' WHERE id = $1`, [id])
      }
      return codes
    }
    const first = await print(40_000_000)
    const second = await print(900_000_000)
    const ask = (serialFrom: string, serialTo: string) => ({ purpose: 'CUSTOMER', language: 'en', recipient: 'Made-up customer', scope: { kind: 'SERIALS', serialFrom, serialTo }, include: ['LABELS'] })
    const url = `/compliance/techfiles/${seeded.technicalFileIds.complete}/packs`
    const asked = await ok('keeper', 'POST', url, ask(first[0]!, first[1]!.toLowerCase()))
    expect(asked.pack).toMatchObject({ status: 'BUILDING', scope: { kind: 'SERIALS', serialFrom: first[0], serialTo: first[1] } })
    const refused = await no('keeper', 'POST', url, ask(first[0]!, second[1]!), 400)
    expect(refused.message).toBe('The serials come from more than one print of labels.')
    expect(refused.issues.map((issue: Json) => issue.path)).toEqual(['body/scope/serialTo'])
  })

  it('fails in words when a document is not in the file store as kept, and a failed pack may be removed', async () => {
    const asked = await ok('keeper', 'POST', `/compliance/techfiles/${seeded.technicalFileIds.complete}/packs`, { purpose: 'CUSTOMER', language: 'it', recipient: 'Made-up customer', scope: { kind: 'STYLE' }, include: ['DOC'] })
    expect(await buildPack(callerFor(h.database, systemContext(T.tenant, newId())), asked.pack.id, { files: h.files })).toBe('failed')
    const { pack } = await ok('viewer', 'GET', `/compliance/evidence-packs/${asked.pack.id}`)
    expect(pack).toMatchObject({ status: 'FAILED', may: { share: false } })
    expect(pack.failureReason).toMatch(/file store did not give/)
    await ok('keeper', 'DELETE', `/compliance/evidence-packs/${asked.pack.id}?version=${pack.version}`)
  })

  it('goes to the recipient by a DOCUMENT_VIEW link with a password and an end date (a fresh code), which can be withdrawn', async () => {
    const party = (await admin<{ id: string }>(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND status = 'ACTIVE' AND ("companyId" IS NULL OR "companyId" = $2) ORDER BY code LIMIT 1`, [T.tenant, T.companyA]))[0]!.id
    const expiresOn = businessDate(new Date(h.clock.now().getTime() + 30 * 24 * 60 * 60 * 1000))
    const body = { partyId: party, email: 'made-up.authority@example.com', password: 'made-up-pass-2026', expiresOn }
    await no('keeper', 'POST', `/compliance/evidence-packs/${packId}/link`, body, 403)
    await stepUp(h, quality.browser, quality.secret)
    expect((await asPerson('POST', `/compliance/evidence-packs/${packId}/link`, { ...body, password: 'short' }, 400)).error.issues[0].path).toBe('body/password')
    const shared = await asPerson('POST', `/compliance/evidence-packs/${packId}/link`, body, 200)
    expect(shared.url).toMatch(/\/l/)
    expect(shared.pack.links).toMatchObject([{ id: shared.linkId, email: 'made-up.authority@example.com', password: true, state: 'LIVE', opens: 0 }])
    const link = (await admin<{ purpose: string; passwordHash: string | null; recordType: string }>('SELECT purpose, "passwordHash", "recordType" FROM "OneOffLink" WHERE id = $1', [shared.linkId]))[0]!
    expect(link).toMatchObject({ purpose: 'DOCUMENT_VIEW', recordType: 'StoredFile' })
    expect(link.passwordHash).not.toBeNull()
    expect((await admin('SELECT "fileId" FROM "LinkFile" WHERE "linkId" = $1 ORDER BY position', [shared.linkId])).map((row: Json) => row.fileId)).toEqual([shared.pack.pdf.id, shared.pack.zip.id])
    const withdrawn = await asPerson('POST', `/compliance/evidence-packs/${packId}/links/${shared.linkId}/withdraw`, { reason: 'Made-up: sent to the wrong office.' }, 200)
    expect(withdrawn.pack.links[0].state).toBe('REVOKED')
    expect((await eventsOf('technical_file.pack_changed')).map((event) => event.change)).toEqual(expect.arrayContaining(['BUILT', 'FAILED', 'SHARED', 'LINK_WITHDRAWN', 'REMOVED']))
    // The tile counts the authority pack sent this year.
    expect((await ok('viewer', 'GET', '/compliance/techfiles')).tiles.authorityPacksSentThisYear).toBe(1)
  })

  it('archives a file with its reason, kept ten years and frozen', async () => {
    const record = await ok('viewer', 'GET', `/compliance/techfiles/${jkt01File.file.id}`)
    await no('keeper', 'POST', `/compliance/techfiles/${jkt01File.file.id}/archive`, { version: record.file.version, reason: 'Made-up: left the market.', retainUntil: '2030-01-01' }, 400)
    const archived = await ok('keeper', 'POST', `/compliance/techfiles/${jkt01File.file.id}/archive`, { version: record.file.version, reason: 'Made-up: left the market.' })
    expect(archived.file).toMatchObject({ status: 'ARCHIVED', archiveReason: 'Made-up: left the market.', retention: 'KEPT' })
    await no('keeper', 'PATCH', `/compliance/techfiles/${jkt01File.file.id}`, { version: archived.file.version, keeperId: null }, 409)
  })
})

// ── PR-1d (next round 2026-12-18, the brand wall; the covering certificate's PDF): written for the end check, not run in the PR ──
describe('PR-1d: an evidence pack is read as the certificates whose papers it bundles', () => {
  const limitedTo = (partyId: string): SessionContext => ({ audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [{ permissions: KEEPER, companies: 'all', sites: 'all', parties: [partyId] }] })
  let packId = ''

  it("a pack of P1's jacket bundling the PDF of P1's own certificate: P1's person and the keeper read it, another customer's person does not", async () => {
    SESSIONS.onlyP1 = limitedTo(idOf('party:P1'))
    SESSIONS.onlyP3 = limitedTo(idOf('party:P3'))
    const certificateId = idOf('compliance:certificate:JKT-01')
    const [certificate] = await admin<{ companyId: string | null; holder: string }>('SELECT "companyId"::text AS "companyId", "holderPartyId"::text AS holder FROM "Certificate" WHERE id = $1', [certificateId])
    expect(certificate!.holder, 'the brand P1 holds the jacket certificate').toBe(idOf('party:P1'))
    await storeGeneratedFile(h.files, callerFor(h.database, systemContext(T.tenant, newId())), { companyId: certificate!.companyId, recordType: 'Certificate', recordId: certificateId, kind: 'CERTIFICATE', originalName: 'made-up-pr1d-certificate.pdf', contentType: 'application/pdf', body: Buffer.from('%PDF-1.4\n% made-up PR-1d certificate\n%%EOF\n') })
    const asked = await ok('keeper', 'POST', `/compliance/techfiles/${jkt01File.file.id}/packs`, { purpose: 'CUSTOMER', language: 'en', recipient: 'Made-up customer PR-1d', scope: { kind: 'STYLE' }, include: ['CERTIFICATES'] })
    packId = asked.pack.id
    expect(await buildPack(callerFor(h.database, systemContext(T.tenant, newId())), packId, { files: h.files })).toBe('built')
    const [stored] = await admin<{ contents: Json[] }>('SELECT contents FROM "EvidencePack" WHERE id = $1', [packId])
    expect(stored!.contents.some((entry) => entry.recordType === 'Certificate' && entry.recordId === certificateId && entry.fileId)).toBe(true)
    expect((await call('onlyP1', 'GET', `/compliance/evidence-packs/${packId}`)).statusCode).toBe(200)
    expect((await call('onlyP3', 'GET', `/compliance/evidence-packs/${packId}`)).statusCode).toBe(404)
  })

  it("bundling the PDF of a certificate no brand holds (the protector supplier's prints its model): every customer's — P1's person neither opens, lists, downloads nor sends it; the keeper keeps the whole file", async () => {
    // As a build that also covered the protector writes it (build.ts: each covering certificate's newest PDF); a built pack is frozen.
    const [stored] = await admin<{ contents: Json[] }>('SELECT contents FROM "EvidencePack" WHERE id = $1', [packId])
    const contents = [...stored!.contents, { title: 'Certificate: made-up-protector.pdf', sha256: 'f'.repeat(64), recordType: 'Certificate', recordId: idOf('compliance:certificate:PRO-300'), fileId: newId() }]
    await admin('SET session_replication_role = replica')
    try {
      await admin('UPDATE "EvidencePack" SET contents = $2::jsonb WHERE id = $1', [packId, JSON.stringify(contents)])
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    for (const session of ['onlyP1', 'onlyP3']) {
      expect((await call(session, 'GET', `/compliance/evidence-packs/${packId}`)).statusCode, session).toBe(404)
      expect((await call(session, 'GET', `/compliance/evidence-packs/${packId}/download?file=ZIP`)).statusCode, session).toBe(404)
      // Sending asks techfiles.share and a step-up first (403); a sender limited to some customers meets the pack as unknown (404).
      expect([403, 404], session).toContain((await call(session, 'POST', `/compliance/evidence-packs/${packId}/link`, { partyId: idOf('party:P1'), expiresOn: businessDate(new Date()), password: 'made-up-pr1d-password-58' })).statusCode)
    }
    expect(((await ok('onlyP1', 'GET', `/compliance/techfiles/${jkt01File.file.id}/packs`)).packs as Json[]).map((row) => row.id)).not.toContain(packId)
    const { pack } = await ok('keeper', 'GET', `/compliance/evidence-packs/${packId}`)
    for (const fileId of [pack.pdf.id, pack.zip.id]) expect((await call('onlyP1', 'GET', `/files/${fileId}`)).statusCode, fileId).toBe(404)
    expect((await call('keeper', 'GET', `/compliance/evidence-packs/${packId}/download?file=ZIP`)).statusCode).toBe(200)
    expect((await call('viewer', 'GET', `/compliance/evidence-packs/${packId}`)).statusCode).toBe(200)
  })
})
// ── end PR-1d ──

// ── FR-1o (fix round 2026-12-21; review of #3382, N-N1): written for the end check, not run in the PR ─────────────────────────
describe('FR-1o: a pack for an authority is refused up front to who could not open it', () => {
  it("P1's keeper (limited to P1) is refused in words that fit a write and nothing is written; the keeper of every customer makes it", async () => {
    SESSIONS.fr1oP1 = { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [{ permissions: KEEPER, companies: 'all', sites: 'all', parties: [idOf('party:P1')] }] }
    const fileId = jkt01File.file.id
    const url = `/compliance/techfiles/${fileId}/packs`
    const body = { purpose: 'AUTHORITY', language: 'en', recipient: 'Made-up market authority FR-1o', scope: { kind: 'STYLE' } }
    const packs = async () => (await admin<{ id: string }>('SELECT id FROM "EvidencePack" WHERE "technicalFileId" = $1', [fileId])).map((row) => row.id).sort()
    const before = await packs()
    const numbered = await eventsOf('technical_file.pack_requested')
    // The file tells the page who may make one (the pop-up then starts on a customer's pack and says why).
    expect((await ok('fr1oP1', 'GET', `/compliance/techfiles/${fileId}`)).file.may).toMatchObject({ manage: true, authorityPack: false })
    expect((await ok('keeper', 'GET', `/compliance/techfiles/${fileId}`)).file.may).toMatchObject({ manage: true, authorityPack: true })
    // Refused before the command: no pack, no number, no event — not a 404 for a pack just made.
    expect((await no('fr1oP1', 'POST', url, body, 403)).message).toBe('Making a pack for an authority needs access to every customer of this company.')
    expect(await packs()).toEqual(before)
    expect(await eventsOf('technical_file.pack_requested')).toEqual(numbered)
    // Who reaches every customer at the file's company makes it, and reads it back.
    const made = await ok('keeper', 'POST', url, body)
    expect(made.pack).toMatchObject({ purpose: 'AUTHORITY', status: 'BUILDING' })
    expect(await packs()).toEqual([...before, made.pack.id].sort())
    // The list decides an authority pack from its own row: the keeper lists it, P1's keeper does not.
    expect(((await ok('keeper', 'GET', url)).packs as Json[]).map((row) => row.id)).toContain(made.pack.id)
    expect(((await ok('fr1oP1', 'GET', url)).packs as Json[]).map((row) => row.id)).not.toContain(made.pack.id)
  })
})
// ── end FR-1o ──

describe('the day of an instant is its Rome day, not its UTC day (B-W2b-F35)', () => {
  // 23:30 UTC on 12 November is 00:30 on 13 November in Rome. The instants are written as a command at that clock writes
  // them, past their guards on the admin's session (this file's last tests: nothing after them reads these rows).
  const AFTER_MIDNIGHT_IN_ROME = '2026-11-12T23:30:00.000Z'
  async function force(sql: string, values: unknown[] = []): Promise<number> {
    await admin('SET session_replication_role = replica')
    try {
      return (await h.db.admin.query(sql, values)).rowCount ?? 0
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }
  /** The pack's PDF built now: its text runs (one per table cell or line). */
  async function packText(fileId: string, include: string[]): Promise<string[]> {
    const asked = await ok('keeper', 'POST', `/compliance/techfiles/${fileId}/packs`, { purpose: 'CUSTOMER', language: 'en', recipient: 'Made-up customer F35', scope: { kind: 'STYLE' }, include })
    expect(await buildPack(callerFor(h.database, systemContext(T.tenant, newId())), asked.pack.id, { files: h.files })).toBe('built')
    const { pack } = await ok('viewer', 'GET', `/compliance/evidence-packs/${asked.pack.id}`)
    const row = (await admin<{ storeAccountId: string; storageKey: string; sizeBytes: number }>('SELECT "storeAccountId", "storageKey", "sizeBytes" FROM "StoredFile" WHERE id = $1', [pack.pdf.id]))[0]!
    return pdfTextRuns((await h.files.storage.read(callerFor(h.database, systemContext(T.tenant, newId())), row.storeAccountId, row.storageKey, row.sizeBytes))!)
  }
  const days = (runs: string[]) => new Set(runs.filter((run) => /^\d{1,2} [A-Z][a-z]{2} \d{4}$/.test(run.trim())).map((run) => run.trim()))

  it('a report file made available at 00:30 in Rome is listed on that Rome day', async () => {
    const url = `/compliance/techfiles/${seeded.technicalFileIds.open}/test-reports`
    const item = ((await ok('viewer', 'GET', url)).reports as Json[]).find((row) => row.source === 'TECHFILE_ITEM')!
    expect(item).toBeDefined()
    expect(await force('UPDATE "StoredFile" SET "availableAt" = $2 WHERE id = $1', [item.file.id, AFTER_MIDNIGHT_IN_ROME])).toBe(1)
    expect(((await ok('viewer', 'GET', url)).reports as Json[]).find((row) => row.id === item.id)).toMatchObject({ source: 'TECHFILE_ITEM', date: '2026-11-13' })
  })

  it('a pack prints the Rome day a point was reviewed, the risk assessment signed and an inspection decided', async () => {
    const file = jkt01File.file.id
    expect(await force('UPDATE "TechnicalFileItem" SET "reviewedAt" = $2 WHERE "technicalFileId" = $1 AND "reviewedAt" IS NOT NULL', [file, AFTER_MIDNIGHT_IN_ROME])).toBeGreaterThan(0)
    expect(await force(`UPDATE "ProductRiskAssessment" SET "signedAt" = $2 WHERE "technicalFileId" = $1 AND status = 'SIGNED'`, [file, AFTER_MIDNIGHT_IN_ROME])).toBeGreaterThan(0)
    const index = await packText(file, ['TECHFILE_INDEX', 'RISK_ASSESSMENT'])
    expect(index.join(' ').replace(/\s+/g, ' ')).toContain('Signed on 13 Nov 2026')
    expect(days(index)).toContain('13 Nov 2026')
    expect(days(index)).not.toContain('12 Nov 2026')
    // SEED-JKT-02's batches: their decided inspections.
    const open = seeded.technicalFileIds.open
    expect(await force(`UPDATE "Inspection" SET "decidedAt" = $2 WHERE "decidedAt" IS NOT NULL AND "workOrderId" IN (SELECT w.id FROM "WorkOrder" w JOIN "TechnicalFile" f ON f."styleId" = w."styleId" WHERE f.id = $1)`, [open, AFTER_MIDNIGHT_IN_ROME])).toBeGreaterThan(0)
    const inspections = await packText(open, ['INSPECTIONS'])
    expect(days(inspections)).toContain('13 Nov 2026')
    expect(days(inspections)).not.toContain('12 Nov 2026')
  })
})
