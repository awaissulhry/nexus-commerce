/** Buying — new products and the small presses of the pages, on the real routes (PGlite). No mail leaves. All names are invented. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { ALL_PERMISSIONS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { stepOf, type StepInput } from './new-products.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null },
  }
})
const post = vi.hoisted(() => ({ out: [] as Array<{ to: string; tag?: string }>, dryRun: false }))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async (m: { to: string }) => { if (!post.dryRun) post.out.push(m); return { ok: true, provider: 'resend', dryRun: post.dryRun } }), defaultFrom: () => 'Test <test@example.test>' }))

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
type Json = any
let app: FastifyInstance
let withoutRight: string[] = []
const db = () => database.client
const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown): Promise<{ status: number; body: Json }> => {
  const r = await app.inject({ method, url: `/api/fulfillment${url}`, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: r.statusCode, body: r.headers['content-type']?.toString().includes('json') ? r.json() : r.rawPayload }
}
let a = ''; let b = ''
beforeAll(async () => {
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
  database = await formulaDatabase()
  await inside(async () => {
    a = (await db().supplier.create({ data: { name: 'Test factory A', email: 'a@factory.test', country: 'PT' } as never })).id
    b = (await db().supplier.create({ data: { name: 'Test factory B', country: 'PT' } as never })).id
    await db().warehouse.create({ data: { code: 'TST', name: 'Main', isDefault: true } as never })
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as Json).authUser = { id: 'u-test' }; (request as Json).__rbacResolved = { isOwner: false, permissions: new Set(ALL_PERMISSIONS.filter((p) => !withoutRight.includes(p))) }; withWorkspace(BUSINESS, done) })
  // The one filter of all answers, as index.ts adds it.
  app.addHook('preSerialization', (await import('../../lib/auth/field-filter.js')).financialFilterHook)
  await app.register((await import('../../routes/buying.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

describe('the one next step', () => {
  const candidate = (over: Partial<StepInput['candidates'][number]> = {}) => ({ isSelected: true, quotedCostCents: 1000, sampleStatus: 'APPROVED', ...over })
  const p = (over: Partial<StepInput>): StepInput => ({ status: 'CONCEPT', linkedProductId: null, candidates: [], certifications: [], samples: 0, ...over })
  it.each<[string, StepInput, string, number]>([
    ['an idea', p({}), 'add_factory', 1], ['no price yet', p({ candidates: [candidate({ isSelected: false, quotedCostCents: null })] }), 'type_quote', 2],
    ['prices, nobody chosen', p({ candidates: [candidate({ isSelected: false })] }), 'choose_factory', 2], ['chosen, no sample', p({ candidates: [candidate({ sampleStatus: null })] }), 'order_sample', 3],
    ['a sample was ordered', p({ candidates: [candidate({ sampleStatus: null })], samples: 1 }), 'check_sample', 3], ['the sample is good, a paper is missing', p({ candidates: [candidate()], certifications: [{ required: true, status: 'PENDING' }] }), 'papers', 4],
    ['a paper that is not needed stops nothing', p({ candidates: [candidate()], certifications: [{ required: false, status: 'PENDING' }] }), 'launch', 5], ['launched', p({ linkedProductId: 'x' }), 'open_product', 5],
  ])('%s', (_name, input, next, stage) => { expect(stepOf(input)).toMatchObject({ next, stage }) })
})

describe('new products', () => {
  it('one chosen factory, a sample at its price, and "launched" only with a product', async () => {
    const { body: project } = await call('POST', '/development/projects', { name: 'Test helmet' })
    const url = `/development/projects/${project.id}`
    const [one, two] = [(await call('POST', `${url}/candidates`, { supplierId: a })).body, (await call('POST', `${url}/candidates`, { supplierId: b })).body]
    await call('PATCH', `${url}/candidates/${one.id}`, { isSelected: true, quotedCostEur: 42.5 })
    await call('PATCH', `${url}/candidates/${two.id}`, { isSelected: true })
    const chosen = async () => (await call('GET', url)).body.candidates.filter((c: Json) => c.isSelected).map((c: Json) => c.supplierId)
    expect(await chosen()).toEqual([b])
    await call('PATCH', `${url}/candidates/${one.id}`, { isSelected: true })
    expect(await chosen()).toEqual([a])

    const sample = (await call('POST', `${url}/sample-po`, { quantity: 2 })).body
    expect(sample).toMatchObject({ totalCents: 8500, needsPrice: false })
    expect((await call('GET', '/development/projects')).body.items[0]).toMatchObject({ name: 'Test helmet', supplier: { name: 'Test factory A' }, step: { stage: 3, now: 'Sample on the way', next: 'check_sample' } })

    expect(await call('PATCH', url, { status: 'LAUNCHED' })).toMatchObject({ status: 409, body: { code: 'NO_PRODUCT' } })
    const launched = (await call('POST', `${url}/launch`, { sku: 'TEST-HELMET', basePrice: 199 })).body
    expect(Number(launched.product.basePrice)).toBe(199)
    expect((await call('GET', url)).body).toMatchObject({ status: 'LAUNCHED', linkedProductId: launched.linkedProductId })
  })
  it('🔴 a quote in euro becomes dollars on the sample of a supplier we pay in dollars; without a rate it is not known', async () => {
    const usd = await inside(() => db().supplier.create({ data: { name: 'Test factory USD', country: 'PK', defaultCurrency: 'USD' } as never }))
    const { body: project } = await call('POST', '/development/projects', { name: 'Test glove' })
    const url = `/development/projects/${project.id}`
    const c = (await call('POST', `${url}/candidates`, { supplierId: usd.id })).body
    await call('PATCH', `${url}/candidates/${c.id}`, { isSelected: true, quotedCostEur: 10 })
    expect((await call('POST', `${url}/sample-po`, {})).body).toMatchObject({ currencyCode: 'USD', totalCents: 0, needsPrice: true })
    await inside(() => db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'USD', rate: 1.2, asOf: new Date(), source: 'test' } as never }))
    expect((await call('POST', `${url}/sample-po`, { quantity: 3 })).body).toMatchObject({ currencyCode: 'USD', totalCents: 3600, needsPrice: false })
  })
  it('🔴 the pack for the factory never goes out in the name of another business', async () => {
    const { body: project } = await call('POST', '/development/projects', { name: 'Test boot' })
    expect(await call('GET', `/development/projects/${project.id}/factory-pack.pdf`)).toMatchObject({ status: 409, body: { code: 'NO_COMPANY' } })
    expect(await call('POST', `/development/projects/${project.id}/send-pack`, { to: 'a@factory.test' })).toMatchObject({ status: 409, body: { code: 'NO_COMPANY' } })
    expect(post.out).toHaveLength(0)
  })
})

describe('small presses', () => {
  const order = (data: Record<string, unknown>) => inside(() => db().purchaseOrder.create({ data: { supplierId: a, currencyCode: 'EUR', totalCents: 1000, ...data } as never }))
  it('"Remind": the approver is asked again, only while the order waits', async () => {
    const po = await order({ poNumber: 'PO-R-1', status: 'REVIEW' })
    expect(await call('POST', `/purchase-orders/${po.id}/remind`)).toMatchObject({ status: 409, body: { code: 'NO_APPROVER' } })
    await inside(() => db().brandSettings.create({ data: { companyName: 'Test Racing', contactEmail: 'office@racing.test', poApprovalApproverEmail: 'boss@racing.test' } as never }))
    expect((await call('POST', `/purchase-orders/${po.id}/remind`)).body).toEqual({ to: 'boss@racing.test', sent: true, words: 'boss@racing.test was asked again.' })
    expect(post.out.at(-1)).toMatchObject({ to: 'boss@racing.test' })
    const draft = await order({ poNumber: 'PO-R-2', status: 'DRAFT' })
    expect((await call('POST', `/purchase-orders/${draft.id}/remind`)).body.code).toBe('NOT_WAITING')
  })
  it('🔴 "Remind" pressed twice sends one mail; the second press says when it went; after ten minutes it goes again', async () => {
    const po = await order({ poNumber: 'PO-R-3', status: 'REVIEW' }), other = await order({ poNumber: 'PO-R-4', status: 'REVIEW' })
    const remind = async (id = po.id) => (await call('POST', `/purchase-orders/${id}/remind`)).body
    const link = () => inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id: po.id }, select: { approverAckToken: true } }))
    const mails = () => post.out.filter((m) => m.tag === 'po-approve:PO-R-3').length
    const again = { to: 'boss@racing.test', sent: true, words: 'boss@racing.test was asked again.' }, words = /^boss@racing\.test was asked again at \d\d:\d\d\. One reminder in ten minutes is enough\.$/
    // Two presses at the same moment, and one after them.
    const both = await Promise.all([remind(), remind()])
    expect(both).toContainEqual(again)
    expect(both).toContainEqual({ ...again, words: expect.stringMatching(words) })
    const sent = await link()
    expect((await remind()).words).toMatch(words)
    expect(mails()).toBe(1)
    // The link in the first mail still works: a press that mails nothing makes no new one.
    expect(await link()).toEqual(sent)
    // Another order is another question.
    expect(await remind(other.id)).toEqual(again)
    const back = (minutes: number) => inside(() => db().poEventLog.updateMany({ where: { poId: po.id, type: 'po.reminded' }, data: { createdAt: new Date(Date.now() - minutes * 60_000) } }))
    await back(9); expect((await remind()).words).toMatch(words)
    await back(11); expect(await remind()).toEqual(again)
    expect(mails()).toBe(2)
  })
  it('🔴 a reminder that did not go out does not count: the next press tries again', async () => {
    const po = await order({ poNumber: 'PO-R-5', status: 'REVIEW' })
    const remind = async () => (await call('POST', `/purchase-orders/${po.id}/remind`)).body
    post.dryRun = true
    try { expect(await remind()).toEqual({ to: 'boss@racing.test', sent: false, words: 'Not mailed: sending is off on this server.' }) } finally { post.dryRun = false }
    expect(await remind()).toEqual({ to: 'boss@racing.test', sent: true, words: 'boss@racing.test was asked again.' })
  })
  it('prices of robots are shown until a person has looked', async () => {
    const product = await inside(() => db().product.create({ data: { sku: 'T-LOOK', name: 'Test look', basePrice: 10 } as never }))
    await inside(() => db().supplierProduct.create({ data: { supplierId: a, productId: product.id, costCents: 500, currencyCode: 'EUR' } as never }))
    const po = await order({ poNumber: 'PO-L-1', status: 'DRAFT', createdBy: 'auto-replenishment', items: { create: [{ sku: 'T-LOOK', productId: product.id, quantityOrdered: 10, unitCostCents: 620 }] } })
    expect((await call('GET', '/purchase-orders/price-check')).body.rows).toMatchObject([{ number: 'PO-L-1', lines: [{ orderedAtCents: 620, supplierPriceCents: 500, differenceCents: 1200 }] }])
    await call('POST', '/purchase-orders/price-check/looked', { orderIds: [po.id] })
    expect((await call('GET', '/purchase-orders/price-check')).body.count).toBe(0)
  })
  it('lines from a file: our SKU or their number; what is not found is named', async () => {
    const product = await inside(() => db().product.create({ data: { sku: 'T-FILE', name: 'Test file', basePrice: 10 } as never }))
    await inside(() => db().supplierProduct.create({ data: { supplierId: a, productId: product.id, supplierSku: 'THEIR-9', costCents: 700, isPrimary: true } as never }))
    const plan = (await call('POST', '/purchase-orders/plan', { forSupplier: { supplierId: a, lines: [{ sku: 't-file', quantity: 5 }, { sku: 'THEIR-9', quantity: 3 }, { sku: 'NOPE', quantity: 1 }] } })).body
    expect(plan.notFound).toEqual(['NOPE'])
    expect(plan.blocks[0].rows[0].cells[0]).toMatchObject({ sku: 'T-FILE', quantity: 8, unitCostCents: 700 })
    const typed = (await call('POST', '/purchase-orders/plan', { productIds: [product.id], quantities: { [product.id]: 22 } })).body
    expect(typed.blocks[0].rows[0].cells[0].quantity).toBe(22)
  })
  it('"Repeat this order": a list with one clock; deleted and back', async () => {
    const product = await inside(() => db().product.create({ data: { sku: 'T-REP', name: 'Test repeat', basePrice: 10 } as never }))
    const po = await order({ poNumber: 'PO-REP-1', status: 'SUBMITTED', items: { create: [{ sku: 'T-REP', productId: product.id, quantityOrdered: 12, unitCostCents: 300 }] } })
    const list = (await call('POST', `/purchase-orders/${po.id}/repeat`, { every: { cadence: 'WEEKLY', interval: 6 } })).body
    expect(list).toMatchObject({ clock: false })
    await call('PUT', `/purchase-orders/repeat/${list.id}/every`, { every: { cadence: 'MONTHLY', interval: 1, nextRunAt: '2027-02-01T08:00:00.000Z' } })
    const row = async () => (await call('GET', '/purchase-orders/repeat')).body.rows.find((r: Json) => r.id === list.id)
    expect(await row()).toMatchObject({ pieces: 12, totalCents: 3600, products: [{ name: 'Test repeat' }], schedule: { cadence: 'MONTHLY', interval: 1, isActive: true, nextRunAt: '2027-02-01T08:00:00.000Z' } })
    expect(await inside(() => db().poSchedule.count({ where: { templateId: list.id } }))).toBe(1)
    await call('PUT', `/purchase-orders/repeat/${list.id}/every`, { every: null })
    expect((await row()).schedule.isActive).toBe(false)
    expect((await app.inject({ method: 'DELETE', url: `/api/fulfillment/po-templates/${list.id}` })).statusCode).toBe(200)
    expect(await row()).toBeUndefined()
    await call('POST', `/purchase-orders/repeat/${list.id}/restore`)
    expect(await row()).toMatchObject({ pieces: 12 })
  })
  it('🔴 the export is what the page shows, and tells no cost to a person who may not see it', async () => {
    await order({ poNumber: 'PO-X-1', status: 'DRAFT', items: { create: [{ sku: 'T-X', quantityOrdered: 3, unitCostCents: 77_77 }] } })
    const file = async (query: string) => String((await call('GET', `/purchase-orders/export.csv?${query}`)).body)
    expect(await file('view=to-send&q=PO-X-1')).toMatch(/PO-X-1,.*,7777,/)
    expect(await file('view=received&q=PO-X-1')).not.toContain('PO-X-1')
    withoutRight = ['financials.view', 'financials.suppliers.view']
    const poor = await file('view=to-send&q=PO-X-1')
    withoutRight = []
    expect(poor).toContain('PO-X-1'); expect(poor).not.toContain('7777'); expect(poor).toContain('Hidden')
  })
  it('the supplier says yes on the phone, for another day: the same as their own press, and nobody "opened" the page', async () => {
    const po = await order({ poNumber: 'PO-H-1', status: 'SUBMITTED', submittedAt: new Date(), expectedDeliveryDate: new Date('2027-01-15'), items: { create: [{ sku: 'T-H', quantityOrdered: 3, unitCostCents: 100 }] } })
    expect((await call('POST', `/purchase-orders/${po.id}/heard`, { yes: true, date: '2027-01-26' })).status).toBe(200)
    const w = (await call('GET', `/purchase-orders/${po.id}/window`)).body
    expect(w).toMatchObject({ state: 'new_date', next: 'accept_date', answer: { word: 'other_date' }, mail: { word: 'by_hand' } })
    expect(w.messages.at(-1)).toMatchObject({ from: 'supplier', channel: 'NOTE', kind: 'ANSWER' })
    await call('PUT', `/purchase-orders/${po.id}/their-number`, { number: ' SO-77 ' })
    expect((await call('GET', `/purchase-orders/${po.id}/window`)).body.details.theirNumber).toBe('SO-77')
    await call('POST', `/purchase-orders/${po.id}/heard`, { yes: false, reason: 'Sold out' })
    expect((await call('GET', `/purchase-orders/${po.id}/window`)).body).toMatchObject({ state: 'declined', answer: { word: 'no', reason: 'Sold out' } })
  })
  it('one supplier: people, messages, follow-ups; the orders go to the person we pick, and the old address stays', async () => {
    const s = await inside(() => db().supplier.create({ data: { name: 'Test factory C', contactName: 'Old person', email: 'old@factory.test', country: 'PT', minOrderCents: 90_000 } as never }))
    const lea = (await call('POST', `/suppliers/${s.id}/contacts`, { name: 'Lea', role: 'Orders', email: 'lea@factory.test' })).body
    const noMail = (await call('POST', `/suppliers/${s.id}/contacts`, { name: 'Tom' })).body
    await call('POST', `/suppliers/${s.id}/followups`, { title: 'Ask for photos', dueDate: '2027-01-05' })
    await call('POST', `/suppliers/${s.id}/comms`, { channel: 'CALL', direction: 'IN', body: 'The cartons are closed.' })
    expect((await call('POST', `/suppliers/${s.id}/contacts/${noMail.id}/main`)).body.code).toBe('NO_ADDRESS')
    await call('POST', `/suppliers/${s.id}/contacts/${lea.id}/main`)
    const w = (await call('GET', `/suppliers/${s.id}/window`)).body
    expect(w).toMatchObject({ supplier: { name: 'Test factory C', email: 'lea@factory.test', contactName: 'Lea' }, followUps: [{ words: 'Ask for photos', status: 'OPEN' }], messages: [{ from: 'supplier', channel: 'CALL' }], orderCount: 0, answerDays: null })
    expect(w.contacts.map((c: Json) => [c.name, c.isPrimary])).toEqual([['Lea', true], ['Tom', false], ['Old person', false]])
    withoutRight = ['financials.view', 'financials.suppliers.view']
    const poor = (await call('GET', `/suppliers/${s.id}/window`)).body.supplier
    withoutRight = []
    expect(poor).not.toHaveProperty('minOrderCents')
  })
  it('the price list of a supplier: what was read, and the wish to be asked first', async () => {
    await call('PUT', `/suppliers/${a}/price-list`, { file: { name: 'prices.xlsx', bytes: 2048, found: 4, lines: 4, different: 1 } })
    await call('PUT', `/suppliers/${a}/price-list`, { askFirst: false })
    expect((await call('GET', `/suppliers/${a}/products-and-costs`)).body.supplier.priceList).toMatchObject({ askFirst: false, file: { name: 'prices.xlsx', bytes: 2048, found: 4, different: 1, at: expect.any(String) } })
  })
  it('a message about an order stands with its true state, and with the person who wrote it', async () => {
    const po = await order({ poNumber: 'PO-M-1', status: 'SUBMITTED' })
    post.dryRun = true
    const answer = await call('POST', `/suppliers/${a}/comms/email`, { to: 'a@factory.test', body: 'Where are the photos?', purchaseOrderId: po.id })
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    const w = (await call('GET', `/purchase-orders/${po.id}/window`)).body
    expect(w.messages).toMatchObject([{ from: 'us', state: 'OFF', body: 'Where are the photos?' }])
    post.dryRun = false
  })
})
