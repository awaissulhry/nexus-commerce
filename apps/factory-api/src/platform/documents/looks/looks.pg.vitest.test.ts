import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { readyDesign, type PaperDesign, type Row } from '@nexus/factory-domain/documents/look/design'
import { PAPERS } from '@nexus/factory-domain/documents/look/papers'
import { sampleDocument } from '@nexus/factory-domain/documents/sample'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { addTenant, addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant } from '../../auth/sessions/testing/harness'
import { systemContext } from '../../outbox/system'
import { companyLegalOf } from '../documents'

/**
 * How the papers look (./looks.ts) on the local stack: a throwaway PostgreSQL 17 database from the migrations (the runtime login:
 * row-level security and the …_document_looks_guards are real), the real office sign-in and HTTP, and a second app with test
 * sessions for the walls. Every company, customer and word is made up.
 */

type Json = Record<string, any>

let h: Harness
let tenant: TestTenant
let tenantB: TestTenant
let walls: FastifyInstance
let owner: Browser
let companyA: string
let companyA2: string
const brandOne = newId()
const brandTwo = newId()

const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]
const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown) => owner.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
async function ok(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<Json> {
  const answer = await send(method, url, body)
  expect([200, 201], `${method} ${url} ${JSON.stringify(answer.body)}`).toContain(answer.status)
  return answer.body as Json
}
const page = (companyId = companyA): Promise<Json> => ok('GET', `/documents/looks?companyId=${companyId}`)
/** What a paper of this customer prints with now. */
const printed = async (partyId: string | null, type: 'INVOICE_COPY' | 'QUOTE' = 'INVOICE_COPY', companyId = companyA) =>
  composeDocument(sampleDocument(type, 'en', await companyLegalOf(callerFor(h.database, systemContext(tenant.id, newId())), companyId, { partyId }), '2026-11-14')).layout

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all', companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties })
const office = (tenantId: string, grants: Grant[]): SessionContext => ({ audience: 'office', tenantId, actorId: newId(), grants })
const READ: Permission[] = ['documents.view']
const SESSIONS: Record<string, () => SessionContext> = {
  reader: () => office(tenant.id, [grant(READ)]),
  /** Works for brand one alone, and keeps looks. */
  brandOne: () => office(tenant.id, [grant([...READ, 'documents.templates.manage'], [brandOne])]),
  otherCompany: () => office(tenant.id, [grant([...READ, 'documents.templates.manage'], 'all', [companyA2])]),
  otherTenant: () => office(tenantB.id, [grant([...READ, 'documents.templates.manage'])]),
  floor: () => ({ audience: 'floor', tenantId: tenant.id, actorId: newId(), siteId: newId(), deviceId: newId(), grants: [grant(READ)] }),
  partner: () => ({ audience: 'partner', tenantId: tenant.id, actorId: newId(), partyId: brandOne, grants: [grant(READ)] }),
}
async function as(session: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) {
  const response = await walls.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
  return { status: response.statusCode, body: response.json() as Json }
}

const text = (words: string): Row => ({ id: 'hello', cells: [{ at: 0, span: 12, thing: { id: 'hellot', kind: 'text', words: { it: words, en: words }, size: 10, bold: false, italic: false, ink: 'TEXT' } }] })
const withText = (design: PaperDesign, words: string): PaperDesign => ({ ...design, top: [...design.top.filter((row) => row.id !== 'hello'), text(words)] })

beforeAll(async () => {
  h = await startHarness('looks')
  tenant = await addTenant(h, 'looks-a', 2)
  tenantB = await addTenant(h, 'looks-b')
  companyA = tenant.companies[0]!.id
  companyA2 = tenant.companies[1]!.id
  await admin(
    `UPDATE "Company" SET "vatNumber" = 'IT00000000000', "fiscalCode" = '00000000000', "reaOffice" = 'FI', "reaNumber" = '123456', "shareCapital" = 10000, "tradeName" = 'Esempio Moto',
       address = '{"line1":"Via Esempio 1","postalCode":"50100","city":"Firenze","province":"FI","country":"IT"}'::jsonb WHERE id = $1`,
    [companyA],
  )
  for (const [id, code, name] of [[brandOne, 'CLI-1', 'Seed Racing'], [brandTwo, 'CLI-2', 'Seed Riders']] as const) {
    await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles) VALUES ($1, $2, $3, $4, 'ORGANISATION', $5, '{CUSTOMER}')`, [id, tenant.id, companyA, code, name])
  }
  const user = await addUser(h, tenant, { email: 'owner@looks-a.example.com', role: 'owner' })
  owner = new Browser(h.app)
  await owner.signIn(tenant.slug, user.email, user.password)
  await enrolTotp(h, owner)
  walls = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 180_000)

afterAll(async () => {
  await walls?.close()
  await h?.close()
}, 60_000)

describe('a ready look', () => {
  it('nothing is in use at first: every paper prints as before; what a company lacks for a paper is named', async () => {
    const answer = await page()
    expect(answer).toMatchObject({ inUse: [], drafts: [], asBefore: [...PAPERS], issuedInvoices: 0, basics: { missing: [], inItaly: true, logoFileId: null, companyName: 'Esempio Moto' }, may: { manage: true, branding: true, foot: true } })
    expect((await page(companyA2)).basics.missing.length).toBeGreaterThan(0)
    expect(await printed(brandOne)).toBe('INVOICE_COPY/2')
  })

  it('one press puts it into use for everybody on every paper; one press takes it back', async () => {
    const { look } = await ok('POST', '/documents/looks/use-ready', { companyId: companyA, ready: 'CLEAR' })
    expect(look).toMatchObject({ scope: 'EVERYBODY', party: null, revision: 1, ready: 'CLEAR', papers: [...PAPERS], dresses: [...PAPERS], invoices: 0, endedAt: null })
    expect(await printed(brandOne)).toBe('INVOICE_COPY/2+l1')
    expect((await page()).asBefore).toEqual([])
    expect(await ok('POST', `/documents/looks/${look.id}/take-back`, { discard: true })).toEqual({ state: 'DELETED' })
    expect(await printed(brandOne)).toBe('INVOICE_COPY/2')
    expect((await page()).inUse).toEqual([])
    const again = await send('POST', `/documents/looks/${look.id}/take-back`, {})
    expect(again.status).toBe(404)
  })

  it("brings the words of the company's templates along", async () => {
    const id = newId()
    await admin(`INSERT INTO "DocumentTemplate" (id, "tenantId", "companyId", kind, language, revision, key, header, "fieldsShown") VALUES ($1, $2, $3, 'QUOTE', 'en', 1, $4, 'Made-up words for {{party.name}}.', '{}')`, [id, tenant.id, companyA, `doc:QUOTE:${companyA}:en:1`])
    await admin(`UPDATE "DocumentTemplate" SET status = 'ACTIVE', "publishedAt" = now(), "publishedById" = $2 WHERE id = $1`, [id, newId()])
    const { look } = await ok('POST', '/documents/looks/use-ready', { companyId: companyA, ready: 'BAND' })
    expect(look.ready).toBe('BAND')
    const read = await ok('GET', `/documents/looks/${look.id}`)
    expect(JSON.stringify(read.look.design)).toContain('Made-up words for {{party.name}}.')
    expect(await ok('POST', `/documents/looks/${look.id}/take-back`, { discard: true })).toEqual({ state: 'DELETED' })
  })
})

describe('the designer', () => {
  let draft: Json

  it('opens one draft for the same people, saves it at the version read, refuses one the law does not allow', async () => {
    draft = (await ok('POST', '/documents/looks', { companyId: companyA, ready: 'LETTER' })).look
    expect(draft).toMatchObject({ scope: 'EVERYBODY', usedAt: null, papers: [], ready: 'LETTER' })
    expect((await ok('POST', '/documents/looks', { companyId: companyA, ready: 'CLEAR' })).look.id).toBe(draft.id)

    const design = draft.design as PaperDesign
    const lost = await send('PUT', `/documents/looks/${draft.id}`, { version: draft.version, design: { ...design, top: design.top.filter((row) => !row.cells.some((cell) => cell.thing.kind === 'title')) } })
    expect(lost.status).toBe(400)
    expect(lost.body.error.issues.map((issue: Json) => issue.path)).toContain('body/design/papers/INVOICE/required/title')
    const picture = await send('PUT', `/documents/looks/${draft.id}`, { version: draft.version, design: { ...design, top: [...design.top, { id: 'pic', cells: [{ at: 0, span: 4, thing: { id: 'pict', kind: 'picture', fileId: newId(), height: 20 } }] }] } })
    expect(picture.status).toBe(400)
    expect(picture.body.error.issues.map((issue: Json) => issue.path)).toEqual(['body/design/pictures'])

    const saved = (await ok('PUT', `/documents/looks/${draft.id}`, { version: draft.version, design: withText(design, 'Hello from {{company.name}}') })).look
    expect(saved).toMatchObject({ version: draft.version + 1, ready: null })
    expect((await send('PUT', `/documents/looks/${draft.id}`, { version: draft.version, design })).status).toBe(409)
    draft = saved
    // The keys come back in the database's own order; the design is the same.
    expect(saved.design).toEqual(withText(design, 'Hello from {{company.name}}'))
  })

  it('shows its PDF with a made-up paper, marked as a sample, for each of the nine papers', async () => {
    for (const paper of PAPERS) {
      const answer = await owner.get(`/documents/looks/${draft.id}/preview?paper=${paper}&language=it`)
      expect(answer.status, paper).toBe(200)
      expect(answer.response.headers['content-type']).toContain('application/pdf')
      expect(answer.response.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
    }
  })

  it('is used for everybody on some papers; a customer has another; stopping theirs brings back the one for everybody', async () => {
    const everybody = (await ok('POST', `/documents/looks/${draft.id}/use`, { version: draft.version, papers: ['INVOICE', 'CREDIT_NOTE'] })).look
    expect(everybody.dresses).toEqual(['INVOICE', 'CREDIT_NOTE'])
    expect(await printed(brandOne)).toBe(`INVOICE_COPY/2+l${everybody.revision}`)
    expect(await printed(brandOne, 'QUOTE')).toMatch(/^QUOTE\/2(\+t1)?$/)
    // A used version never changes.
    const changed = await send('PUT', `/documents/looks/${draft.id}`, { version: everybody.version, design: draft.design })
    expect(changed.status).toBe(409)
    expect(changed.body.error.issues[0].path).toBe('refusal/NOT_A_DRAFT')
    expect((await send('DELETE', `/documents/looks/${draft.id}?version=${everybody.version}`)).status).toBe(409)

    const own = (await ok('POST', '/documents/looks', { companyId: companyA, partyId: brandOne })).look
    // It starts from everybody's.
    expect(own.design).toEqual(draft.design)
    const used = (await ok('POST', `/documents/looks/${own.id}/use`, { version: own.version, partyId: brandOne, papers: ['INVOICE'] })).look
    expect(used).toMatchObject({ scope: 'CUSTOMER', party: { id: brandOne, name: 'Seed Racing' }, revision: 1, dresses: ['INVOICE'] })
    const both = (await page()).inUse.map((look: Json) => look.party?.name ?? null)
    expect(both).toEqual([null, 'Seed Racing'])

    const { lookIds } = await ok('POST', '/documents/looks/stop', { companyId: companyA, partyId: brandOne })
    expect(lookIds).toEqual([own.id])
    expect((await page()).inUse).toHaveLength(1)
    await ok('POST', '/documents/looks/resume', { companyId: companyA, lookIds })
    expect((await page()).inUse).toHaveLength(2)
  })

  it('an old version is used again in one press; the newer one is history; only the newest is taken back', async () => {
    const [first] = (await ok('GET', `/documents/looks/versions?companyId=${companyA}`)).looks
    const { look: second } = await ok('POST', '/documents/looks/use-ready', { companyId: companyA, ready: 'CLEAR' })
    const refused = await send('POST', `/documents/looks/${first.id}/take-back`, {})
    expect(refused.status).toBe(409)
    expect(refused.body.error.issues[0].path).toBe('refusal/NOT_THE_NEWEST')
    const { look: third } = await ok('POST', `/documents/looks/${first.id}/use-again`)
    expect(third).toMatchObject({ revision: second.revision + 1, papers: ['INVOICE', 'CREDIT_NOTE'] })
    const versions = (await ok('GET', `/documents/looks/versions?companyId=${companyA}`)).looks as Json[]
    expect(versions.map((look) => look.revision)).toEqual([third.revision, second.revision, first.revision])
    expect(versions[0]!.design).toEqual(versions[2]!.design)
    expect(versions[2]!.endedAt).not.toBeNull()
    // The second still dresses what the third does not name.
    expect(versions[1]!.dresses).toEqual(PAPERS.filter((paper) => paper !== 'INVOICE' && paper !== 'CREDIT_NOTE'))
    // Nobody's invoice was made with it: it is a draft again, as it was.
    expect(await ok('POST', `/documents/looks/${third.id}/take-back`, {})).toEqual({ state: 'DRAFT' })
    const open = (await ok('POST', '/documents/looks', { companyId: companyA })).look
    expect(open.id).toBe(third.id)
    expect(await ok('DELETE', `/documents/looks/${open.id}?version=${open.version}`)).toEqual({ deleted: open.id })
  })

  it('every change has its audit row and its event', async () => {
    const actions = (await admin(`SELECT DISTINCT action FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'DocumentLook'`, [tenant.id])).map((row) => row.action)
    expect(actions).toEqual(expect.arrayContaining(['documents.createLook', 'documents.saveLook', 'documents.useLook', 'documents.takeLookBack', 'documents.stopLooks', 'documents.resumeLooks', 'documents.deleteLook']))
    const changes = new Set((await admin(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'document_look.changed'`, [tenant.id])).map((row) => row.payload.change))
    expect([...changes].sort()).toEqual(['CREATED', 'DELETED', 'EDITED', 'RESUMED', 'STOPPED', 'TAKEN_BACK', 'USED'])
  })
})

describe('the walls', () => {
  it('who only reads changes nothing', async () => {
    const answer = await as('reader', 'GET', `/documents/looks?companyId=${companyA}`)
    expect(answer.status).toBe(200)
    expect(answer.body.may).toEqual({ manage: false, branding: false, foot: false })
    expect((await as('reader', 'POST', '/documents/looks', { companyId: companyA })).status).toBe(403)
    expect((await as('reader', 'POST', '/documents/looks/use-ready', { companyId: companyA, ready: 'CLEAR' })).status).toBe(403)
  })

  it("a person of one brand never sees another brand's look, nor gives it one", async () => {
    const own = (await ok('POST', '/documents/looks', { companyId: companyA, partyId: brandTwo })).look
    const mine = (await as('brandOne', 'GET', `/documents/looks?companyId=${companyA}`)).body
    expect(JSON.stringify(mine)).not.toContain('Seed Riders')
    expect(mine.inUse.map((look: Json) => look.party?.name ?? null)).toEqual([null, 'Seed Racing'])
    expect((await as('brandOne', 'GET', `/documents/looks/${own.id}`)).status).toBe(404)
    expect((await as('brandOne', 'GET', `/documents/looks/versions?companyId=${companyA}&partyId=${brandTwo}`)).status).toBe(404)
    expect((await as('brandOne', 'POST', '/documents/looks', { companyId: companyA, partyId: brandTwo })).status).toBe(404)
    // A look for everybody dresses the other brands too: it is not theirs to change.
    expect((await as('brandOne', 'POST', '/documents/looks/stop', { companyId: companyA })).status).toBe(403)
    expect((await as('brandOne', 'POST', '/documents/looks/stop', { companyId: companyA, partyId: brandOne })).status).toBe(200)
  })

  it('another company, another tenant, the floor and a customer get nothing', async () => {
    const [look] = (await page()).inUse
    for (const session of ['otherCompany', 'otherTenant']) {
      expect((await as(session, 'GET', `/documents/looks?companyId=${companyA}`)).status, session).toBe(404)
      expect((await as(session, 'GET', `/documents/looks/${look.id}`)).status, session).toBe(404)
      expect((await as(session, 'POST', '/documents/looks/use-ready', { companyId: companyA, ready: 'CLEAR' })).status, session).toBe(404)
    }
    for (const session of ['floor', 'partner']) expect((await as(session, 'GET', `/documents/looks?companyId=${companyA}`)).status, session).toBe(403)
  })
})

describe('a design that is new', () => {
  it('starts, with nothing in use, from the paper as it is, the words of its templates as words that can be changed', async () => {
    await admin(`UPDATE "Company" SET address = '{"line1":"Via Esempio 2","postalCode":"50100","city":"Firenze","province":"FI","country":"IT"}'::jsonb, "vatNumber" = 'IT00000000001', "fiscalCode" = '00000000001', "reaOffice" = 'FI', "reaNumber" = '123457' WHERE id = $1`, [companyA2])
    const { look } = await ok('POST', '/documents/looks', { companyId: companyA2 })
    expect(look.design.style).toBe('BEFORE')
    expect(look.ready).toBeNull()
    expect(readyDesign('CLEAR').style).toBe('CLEAR')
  })
})
