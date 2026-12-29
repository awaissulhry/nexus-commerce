import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedTechfiles } from '../../../../../../packages/factory-db/seed/techfiles'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type OfficeContext, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { useDeclarationsClock } from '../declarations/common'
import { papersOfOrder } from './of-order'

/**
 * The papers missing for what people ordered, through the app's real routes on a throwaway PostgreSQL 17 database from the migrations
 * (row-level security and the guards are real), on the seeds of the declarations and technical files. Every code, name and address is made
 * up. Run with `node scripts/factory/run-pg-tests.mjs modules/compliance/missing`.
 */

let h: Harness
let app: FastifyInstance

const NS = 'papers-missing'
const idOf = (key: string): string => seedUuid(NS, key)
const T = idOf('tenant')
const companyA = idOf('company:A')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'A' }] }

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [grant(permissions)] })
/** The rights the app's own role gives (never a made-up set: the buttons follow the real roles). */
const roleOf = (key: string): Permission[] => [...ROLE_TEMPLATES.find((role) => role.key === key)!.permissions]
const SESSIONS: Record<string, SessionContext> = {
  planner: office(roleOf('planner')),
  viewer: office(['compliance.certificates.view'] as Permission[]),
  sales: office(['orders.view'] as Permission[]),
  stranger: office(['tasks.manage', 'threads.post'] as Permission[]),
  // A person limited to another customer.
  walled: { audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: ['compliance.certificates.view', 'orders.view'] as Permission[], companies: 'all', sites: 'all', parties: [newId()] }] } as SessionContext,
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT'
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
const one = async <Row = Json>(sql: string, values: unknown[]): Promise<Row> => (await admin<Row>(sql, values))[0]!
const run = randomBytes(4).toString('hex')
let serial = 0
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `dc-${run}-${++serial}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const pdfBytes = (text: string) => Buffer.from(`%PDF-1.4\n% made-up signed document: ${text}\n%%EOF\n`)
const sha = (body: Buffer) => createHash('sha256').update(body).digest('hex')

/** W1's three steps for a signed PDF: announce, put it in the store, confirm. */
async function uploadSigned(styleId: string, revisionId: string, kind: string, language: string, text: string): Promise<Json> {
  const body = pdfBytes(text)
  const announced = await ok('quality', 'POST', `/product/styles/${styleId}/compliance/documents`, { revisionId, kind, language, originalName: `${kind.toLowerCase()}-${language}.pdf`, contentType: 'application/pdf', sizeBytes: body.length, sha256: sha(body) }, 201)
  const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })
  expect(sent.statusCode, sent.body).toBe(200)
  return ok('quality', 'POST', `/product/styles/${styleId}/compliance/documents/${announced.document.id}/files/${announced.file.id}/complete`)
}


let quinn: { id: string }
let jacket: { style: string; revision: string }
let beforeAny: Json
/** The day the seed's order waits for its goods (the seed counts from this week), and one a month and a half later. */
let day: string
let later: string

beforeAll(async () => {
  h = await startHarness('papers_missing')
  useDeclarationsClock(h.clock)
  await seedCore({ db: h.database, namespace: NS })
  await seedTechfiles({ db: h.database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  quinn = await addUser(h, TENANT, { email: `quinn-${run}@example.test`, role: 'quality_inspector' })
  await admin(`UPDATE "User" SET "displayName" = 'Quinn Quality', locale = 'it' WHERE id = $1`, [quinn.id])
  const walter = await addUser(h, TENANT, { email: `walter-${run}@example.test`, role: 'warehouse' })
  SESSIONS.warehouse = { ...office(roleOf('warehouse')), actorId: walter.id } as SessionContext
  const asker = await addUser(h, TENANT, { email: `paul-${run}@example.test`, role: 'planner' })
  SESSIONS.planner = { ...SESSIONS.planner!, actorId: asker.id } as SessionContext
  SESSIONS.quality = { audience: 'office', tenantId: T, actorId: quinn.id, grants: [grant(roleOf('quality_inspector'))] } as SessionContext
  day = (await one(
    `SELECT min(coalesce(l."promiseDate", o."promiseDate", l."requestedDate", o."requestedDate"))::date::text AS day FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" JOIN "Style" s ON s.id = l."styleId" WHERE o."tenantId" = $1 AND o.number = 'SEED-SO-0002' AND s.code = 'SEED-JKT-02'`,
    [T],
  )).day
  later = new Date(Date.parse(`${day}T12:00:00Z`) + 45 * 86_400_000).toISOString().slice(0, 10)
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 400_000)

afterAll(async () => {
  useDeclarationsClock(undefined)
  await app?.close()
  await h?.close()
}, 60_000)

const productOf = (answer: Json, id: string) => (answer.products as Json[]).find((product) => product.style.id === id)
const paperOf = (answer: Json, id: string, paper: string) => (productOf(answer, id)?.papers as Json[] | undefined)?.find((one) => one.paper === paper)

describe('the papers that are missing', () => {
  it('says for each ordered product which paper it lacks, for which orders, by when and who adds it', async () => {
    beforeAny = await ok('planner', 'GET', '/compliance/missing')
    await no('sales', 'GET', '/compliance/missing', undefined, 403)
    // Who adds no paper gets no button to add one, only the question to who does.
    for (const product of beforeAny.products as Json[]) for (const paper of product.papers as Json[]) expect(paper, product.style.code).toMatchObject({ acts: ['ASK'], who: [{ id: quinn.id, name: 'Quinn Quality' }], asked: null })
    // The product whose goods are needed first stands first, with the order that waits.
    expect(beforeAny.products[0]).toMatchObject({ style: { code: 'SEED-JKT-02' }, day, orders: [{ number: 'SEED-SO-0002' }], ordersCount: 1 })
    jacket = { style: beforeAny.products[0].style.id, revision: beforeAny.products[0].revision.id }
    expect(paperOf(beforeAny, jacket.style, 'DECLARATION_OF_CONFORMITY')).toMatchObject({ stops: ['SHIPPING'], endsBefore: false, made: null })
    // Exactly the languages the shipment waits for: a paper made in one more would be one more it waits for.
    const tab = (await ok('quality', 'GET', `/product/styles/${jacket.style}/compliance`)).compliance
    const waits = (tab.blockers as Json[]).find((blocker) => blocker.code === 'DECLARATION_OF_CONFORMITY')!.problems.map((problem: Json) => problem.path.split('/')[2])
    expect(paperOf(beforeAny, jacket.style, 'DECLARATION_OF_CONFORMITY')!.languages).toEqual(waits)
  })

  it('answers for one order, and for goods that nobody ordered yet, in the same shape', async () => {
    const orderId = beforeAny.products[0].orders[0].id
    const one = await ok('planner', 'GET', `/compliance/missing?salesOrderId=${orderId}`)
    expect(productOf(one, jacket.style)).toMatchObject({ day, orders: [{ id: orderId }], ordersCount: 1, workOrdersCount: 0 })
    expect(paperOf(one, jacket.style, 'DECLARATION_OF_CONFORMITY')).toMatchObject({ who: [{ name: 'Quinn Quality' }], acts: ['ASK'] })
    // Every product of the answer is of this order.
    for (const product of one.products as Json[]) expect(product.orders).toHaveLength(1)
    await no('planner', 'GET', `/compliance/missing?salesOrderId=${newId()}`, undefined, 404)
    // Who does not reach the customer learns nothing of the order, also not that it is there.
    await no('walled', 'GET', `/compliance/missing?salesOrderId=${orderId}`, undefined, 404)

    const early = await ok('planner', 'GET', `/compliance/missing?styleIds=${jacket.style}&neededBy=${later}`)
    expect(early.products).toHaveLength(1)
    expect(early.products[0]).toMatchObject({ style: { code: 'SEED-JKT-02' }, day: later, orders: [], ordersCount: 0, workOrdersCount: 0 })
    expect(paperOf(early, jacket.style, 'DECLARATION_OF_CONFORMITY')).toMatchObject({ stops: ['SHIPPING'], who: [{ name: 'Quinn Quality' }] })
    await no('planner', 'GET', '/compliance/missing?styleIds=not-an-id', undefined, 400)
    await no('sales', 'GET', `/compliance/missing?salesOrderId=${orderId}`, undefined, 403)
  })

  it('gives the order’s own page the fact, and nothing of the paper, to a reader without the right to the papers', async () => {
    const sales = callerFor(h.database, { ...SESSIONS.sales!, requestId: newId() } as OfficeContext)
    const orderId = beforeAny.products[0].orders[0].id
    const facts = await papersOfOrder(sales, { salesOrderId: orderId })
    const declaration = facts.find((fact) => fact.styleId === jacket.style && fact.paper === 'DECLARATION_OF_CONFORMITY')
    expect(declaration).toEqual({ styleId: jacket.style, paper: 'DECLARATION_OF_CONFORMITY', urgency: expect.stringMatching(/^(NOW|SOON|LATER)$/), stops: ['SHIPPING'], day, who: ['Quinn Quality'] })
    // The same papers the route names for this order, no more and no less.
    const route = (await ok('planner', 'GET', `/compliance/missing?salesOrderId=${orderId}`)).products as Json[]
    expect(facts.map((fact) => `${fact.styleId}|${fact.paper}`).sort()).toEqual(route.flatMap((product) => product.papers.map((paper: Json) => `${product.style.id}|${paper.paper}`)).sort())
    // An order still being written: its products and its day.
    expect(await papersOfOrder(sales, { styleIds: [jacket.style], neededBy: later })).toContainEqual({ ...declaration, day: later, urgency: 'LATER' })
    expect(await papersOfOrder(sales, { styleIds: [] })).toEqual([])
    // The person's own rights did not change with the question.
    await no('sales', 'GET', '/compliance/missing', undefined, 403)
  })

  it('shows an order only to who sees orders, and only the customers a person reaches', async () => {
    const reader = await ok('viewer', 'GET', '/compliance/missing')
    expect(productOf(reader, jacket.style)).toMatchObject({ orders: [], ordersCount: 1 })
    expect(paperOf(reader, jacket.style, 'DECLARATION_OF_CONFORMITY')!.acts).toEqual([])
    expect((await ok('walled', 'GET', '/compliance/missing')).products).toEqual([])
  })
})

describe('"Ask Quality…"', () => {
  let taskId: string

  it('the page of declarations names the same missing papers as the final check, also for a company that sells in no country yet', async () => {
    const agree = async () => {
      const { rows } = await ok('quality', 'GET', '/compliance/declarations/coverage')
      expect(rows.length).toBeGreaterThan(0)
      for (const styleId of new Set((rows as Json[]).map((row) => row.style.id as string))) {
        const { blockers } = (await ok('quality', 'GET', `/product/styles/${styleId}/compliance`)).compliance
        for (const row of (rows as Json[]).filter((one) => one.style.id === styleId)) {
          const stopped = (blockers as Json[]).find((one) => one.code === row.kind)
          expect(row.open.none || row.open.languages.length > 0, `${row.style.code} ${row.kind}`).toBe(stopped !== undefined)
          if (stopped && row.open.languages.length > 0) expect(row.open.languages).toEqual(stopped.problems.map((problem: Json) => problem.path.split('/')[2]))
        }
      }
      return rows as Json[]
    }
    await agree()
    const live = await admin<{ id: string }>(`SELECT id FROM "MarketProfile" WHERE "tenantId" = $1 AND "switchedOn"`, [T])
    expect(live.length).toBeGreaterThan(0)
    await admin(`UPDATE "MarketProfile" SET "switchedOn" = false, "switchedAt" = clock_timestamp(), "offReason" = 'Nothing is sold there yet.' WHERE id = ANY($1::uuid[])`, [live.map((one) => one.id)])
    try {
      // No country asks a language, so none is "missing" there; the papers themselves still are.
      const own = (await agree()).filter((row) => row.style.id === jacket.style)
      expect(own).toHaveLength(2)
      for (const row of own) {
        expect(row.cells.filter((cell: Json) => cell.state === 'MISSING')).toEqual([])
        expect(row.open.none).toBe(true)
      }
    } finally {
      await admin(`UPDATE "MarketProfile" SET "switchedOn" = true, "switchedAt" = clock_timestamp(), "offReason" = NULL WHERE id = ANY($1::uuid[])`, [live.map((one) => one.id)])
    }
  })

  it('makes one task for the person who adds the paper, in their language, with the day; a second press answers the first', async () => {
    const asked = await ok('planner', 'POST', '/compliance/missing/ask', { styleId: jacket.style, paper: 'DECLARATION_OF_CONFORMITY', day })
    expect(asked).toMatchObject({ who: 'Quinn Quality', already: false })
    taskId = asked.taskId
    const task = await one('SELECT title, description, "assigneeId", "recordType", "recordId", "dueDate"::text AS due, status::text AS status FROM "Task" WHERE id = $1', [taskId])
    expect(task).toMatchObject({ title: 'Manca la dichiarazione UE firmata: SEED-JKT-02', assigneeId: quinn.id, recordType: 'Style', recordId: jacket.style, due: day, status: 'OPEN' })
    expect(await ok('planner', 'POST', '/compliance/missing/ask', { styleId: jacket.style, paper: 'DECLARATION_OF_CONFORMITY' })).toEqual({ taskId, who: 'Quinn Quality', already: true })
    const list = await ok('planner', 'GET', `/compliance/missing?styleId=${jacket.style}`)
    expect(list.products).toHaveLength(1)
    expect(paperOf(list, jacket.style, 'DECLARATION_OF_CONFORMITY')!.asked).toMatchObject({ taskId, who: 'Quinn Quality' })
    expect(paperOf(list, jacket.style, 'USER_INFORMATION')!.asked).toBeNull()
  })

  it('taken back, nothing is asked any more', async () => {
    const { task } = await ok('planner', 'GET', `/tasks/${taskId}`)
    await ok('planner', 'POST', `/tasks/${taskId}/status`, { version: task.version, status: 'CANCELLED' })
    expect(paperOf(await ok('planner', 'GET', '/compliance/missing'), jacket.style, 'DECLARATION_OF_CONFORMITY')!.asked).toBeNull()
  })

  it('the warehouse, who reads no certificates, asks too: they meet the missing paper when they ship', async () => {
    await no('warehouse', 'GET', '/compliance/missing', undefined, 403)
    const asked = await ok('warehouse', 'POST', '/compliance/missing/ask', { styleId: jacket.style, paper: 'USER_INFORMATION' })
    expect(asked).toMatchObject({ who: 'Quinn Quality', already: false })
  })

  it('needs the right to make tasks, and a product the person meets in their work', async () => {
    await no('viewer', 'POST', '/compliance/missing/ask', { styleId: jacket.style, paper: 'CERTIFICATE' }, 403)
    await no('stranger', 'POST', '/compliance/missing/ask', { styleId: jacket.style, paper: 'CERTIFICATE' }, 404)
    await no('planner', 'POST', '/compliance/missing/ask', { styleId: newId(), paper: 'CERTIFICATE' }, 404)
  })
})

describe('the declaration in one press', () => {
  it('is filled in, still stops the goods, and only the signed paper on file lets them go', async () => {
    const before = paperOf(await ok('quality', 'GET', '/compliance/missing'), jacket.style, 'DECLARATION_OF_CONFORMITY')!
    expect(before.acts).toEqual(['MAKE', 'ADD_SIGNED'])
    // Who may not make it is refused by the server too.
    await no('planner', 'POST', '/compliance/declarations', { styleId: jacket.style, languages: ['it'], companyId: companyA }, 403)
    const made = await ok('quality', 'POST', '/compliance/declarations', { styleId: jacket.style, languages: before.languages, companyId: companyA }, 201)
    const waiting = paperOf(await ok('quality', 'GET', '/compliance/missing'), jacket.style, 'DECLARATION_OF_CONFORMITY')!
    expect(waiting).toMatchObject({ made: { documentId: made.declaration.id, language: before.languages[0] }, acts: ['ADD_SIGNED'], stops: ['SHIPPING'] })
    for (const language of before.languages as string[]) await uploadSigned(jacket.style, jacket.revision, 'DECLARATION_OF_CONFORMITY', language, `made-up declaration ${language}`)
    const after = await ok('quality', 'GET', '/compliance/missing')
    expect(paperOf(after, jacket.style, 'DECLARATION_OF_CONFORMITY')).toBeUndefined()
    expect(paperOf(after, jacket.style, 'USER_INFORMATION')).toBeDefined()
  })
})
