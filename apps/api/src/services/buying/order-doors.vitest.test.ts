/**
 * Buying — what may leave, who may copy it, and what is said when it does not. Each test is a fault that was found by hand
 * on 24 December 2026. Real SQL (PGlite) and the real routes. No mail leaves: the mail service is replaced. All names are invented.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { ALL_PERMISSIONS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { romeDayKey } from '../fulfillment/ship-by-urgency.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
/** Runs once, in the moment between the read of an order and its write: before the settings of the limit are read. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>) }))
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => {
  const model = Reflect.get(database.client, property)
  if (property !== 'brandSettings' || !meanwhile.run) return model
  const run = meanwhile.run; meanwhile.run = null
  return new Proxy(model, { get: (m, name) => { const read = Reflect.get(m, name); return typeof read === 'function' ? async (...args: unknown[]) => { await run(); return read.apply(m, args) } : read } })
} }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null },
  }
})
interface Mail { to: string; subject: string; text: string; tag?: string }
const post = vi.hoisted(() => ({ out: [] as unknown[], answer: (() => ({ ok: true, provider: 'resend', dryRun: false, messageId: 'm-1' })) as () => unknown }))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async (m: Mail) => { post.out.push(m); return post.answer() }), defaultFrom: () => 'Test <test@example.test>' }))
const drawn = vi.hoisted(() => ({ last: null as null | Record<string, unknown> }))
vi.mock('../factory-po-pdf.service.js', () => ({ renderFactoryPoPdf: vi.fn(async (input: Record<string, unknown>) => { drawn.last = input; return Buffer.from('%PDF-test') }) }))

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
type Json = any
let app: FastifyInstance
const db = () => database.client
let permissions = new Set<string>(ALL_PERMISSIONS)
const without = (...prefixes: string[]) => new Set<string>([...ALL_PERMISSIONS].filter((p) => !prefixes.some((x) => p.startsWith(x))))
const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> => {
  const r = await app.inject({ method, url: `/api${url}`, headers, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: r.statusCode, body: r.headers['content-type']?.toString().includes('json') ? r.json() : r.rawPayload }
}
const ORDERS = '/fulfillment/purchase-orders'
const good = async (...args: Parameters<typeof call>): Promise<Json> => { const r = await call(...args); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body }
const toSupplier = () => (post.out as Mail[]).filter((m) => m.tag?.startsWith('po-send'))
const tokenOf = (link: string) => link.split('/').pop()!

let warehouseId = ''
let n = 0
const LINE = { sku: 'TEST-A', quantityOrdered: 22, unitCostCents: 2000 }
const order = (data: Record<string, unknown> = {}, who: Record<string, unknown> = {}) => inside(async () => {
  n++
  const supplier = await db().supplier.create({ data: { name: `Test factory ${n}`, email: `orders${n}@factory.test`, country: 'PT', ...who } as never })
  const items = (data.items as { create: Array<{ quantityOrdered: number; unitCostCents: number }> } | undefined) ?? { create: [LINE] }
  return (await db().purchaseOrder.create({ data: { poNumber: `PO-D-${n}`, supplierId: supplier.id, status: 'DRAFT', totalCents: items.create.reduce((sum, i) => sum + i.quantityOrdered * i.unitCostCents, 0), currencyCode: 'EUR', warehouseId, expectedDeliveryDate: new Date('2099-02-14'), ...data, items } as never })).id
})
const read = (id: string) => inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { lineOrder: 'asc' } }, mails: { orderBy: { createdAt: 'asc' } }, revisions: { orderBy: { version: 'asc' } } } })) as Promise<Json>
const send = async (id: string) => (await good('POST', `${ORDERS}/send`, { ids: [id] })).results[0]
const window = (id: string) => good('GET', `${ORDERS}/${id}/window`)
const change = async (id: string, items: unknown[], more: Record<string, unknown> = {}) => call('POST', `${ORDERS}/${id}/change`, { version: (await read(id)).version, items, ...more })
const line = (quantityOrdered: number, more: Record<string, unknown> = {}) => ({ sku: 'TEST-A', productId: null, quantityOrdered, unitCostCents: 2000, ...more })
/** The Order window saves a draft: the block as the page sends it. */
const place = async (id: string, action: 'send' | 'draft', lines: unknown[], more: Record<string, unknown> = {}) => {
  const po = await read(id)
  return (await good('POST', `${ORDERS}/place`, { action, source: 'HAND', blocks: [{ key: id, orderId: id, version: po.version, supplierId: po.supplierId, warehouseId, date: po.expectedDeliveryDate?.toISOString().slice(0, 10) ?? null, lines, ...more }] })).results[0]
}

beforeAll(async () => {
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.stubEnv('NEXUS_PUBLIC_WEB_URL', 'https://shop.test'); vi.stubEnv('NEXUS_DEFAULT_IVA_RATE_BP', '2200')
  database = await formulaDatabase()
  await inside(async () => {
    warehouseId = (await db().warehouse.create({ data: { code: 'TST', name: 'Main', city: 'Testville', country: 'IT', isDefault: true } as never })).id
    await db().brandSettings.create({ data: { companyName: 'Test Racing', contactEmail: 'office@racing.test', piva: '00000000000', poApprovalThresholdCents: 500_000, poApprovalApproverEmail: 'boss@racing.test' } as never })
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => {
    (request as Json).authUser = { id: 'u-test' }; (request as Json).__rbacResolved = { isOwner: false, permissions }
    withWorkspace(BUSINESS, done)
  })
  // The one filter of all answers, as index.ts adds it.
  app.addHook('preSerialization', (await import('../../lib/auth/field-filter.js')).financialFilterHook)
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/buying.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close(); vi.unstubAllEnvs() }, 60_000)
beforeEach(() => { vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', '1'); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_test_key_0000'); post.out.length = 0; post.answer = () => ({ ok: true, provider: 'resend', dryRun: false, messageId: 'm-1' }) })
afterEach(() => { permissions = new Set(ALL_PERMISSIONS) })

describe('🔴 the supplier\'s link', () => {
  it('is for people who may make orders and see the money; the server refuses the others', async () => {
    const id = await order()
    const link = (await send(id)).mail.link
    expect(await window(id)).toMatchObject({ link: { href: link } })
    // Who may only look (no po.create), and who may make orders without the money.
    for (const some of [without('po.create'), without('financials.')]) {
      permissions = some
      const seen = await window(id)
      expect(seen.link ?? null).toBeNull()
      expect(seen.linkUntil).toBeTruthy()
      const refused = await call('POST', `${ORDERS}/${id}/link`)
      expect(refused).toMatchObject({ status: 403, body: { code: 'NO_RIGHT' } })
      // "Send again" is a right of its own (po.create, at the gate): its answer has no link for who may not see the money.
      const again = some.has('po.create') ? (await call('POST', `${ORDERS}/${id}/send-again`, {})).body : null
      expect(JSON.stringify([seen, refused.body, again])).not.toContain(tokenOf(link))
    }
    permissions = new Set(ALL_PERMISSIONS)
    expect((await call('POST', `${ORDERS}/${id}/link`)).body.link).toBe(link)
  })
  it('ends when the order is changed, cancelled or closed: nothing of the order stands behind it', async () => {
    const ended = async (token: string, state: string) => {
      const seen = (await call('GET', `/po/ack/${token}`)).body
      expect(seen).toMatchObject({ state, items: [], totalCents: 0, canAnswer: false })
      expect(seen).not.toHaveProperty('groups')
      expect((await call('GET', `/po/ack/${token}/order.pdf`)).status).toBe(410)
    }
    const changed = await order()
    const first = tokenOf((await send(changed)).mail.link)
    post.answer = () => ({ ok: false, dryRun: false, error: 'mailbox full' })
    await change(changed, [line(30)])
    await ended(first, 'replaced')
    post.answer = () => ({ ok: true, provider: 'resend', dryRun: false, messageId: 'm-2' })

    const cancelled = await order()
    const second = tokenOf((await send(cancelled)).mail.link)
    await good('POST', `${ORDERS}/${cancelled}/cancel`, { reason: 'Model ended' })
    await ended(second, 'cancelled')

    const closed = await order()
    const third = tokenOf((await send(closed)).mail.link)
    await inside(() => db().purchaseOrder.update({ where: { id: closed }, data: { status: 'RECEIVED' } }))
    await ended(third, 'received')
    expect(await window(closed)).toMatchObject({ link: null, linkUntil: null })
  })
  it('the older steps give no link away: who may only make orders cannot open the approver\'s mail and say yes', async () => {
    const id = await order({ items: { create: [{ ...LINE, quantityOrdered: 300 }] } })
    const moved = await good('POST', `${ORDERS}/${id}/transition`, { transition: 'submit-for-review' })
    expect(moved).toMatchObject({ toStatus: 'REVIEW', approverEmail: { ok: true } })
    const token = (await read(id)).approverAckToken
    expect(token).toBeTruthy()
    expect(JSON.stringify(moved)).not.toContain(token)
    const other = await order()
    await good('POST', `${ORDERS}/${other}/transition`, { transition: 'submit-for-review' })
    const many = await good('POST', `${ORDERS}/bulk-transition`, { ids: [other], transition: 'send' })
    expect(many.succeeded).toHaveLength(1)
    expect(JSON.stringify(many)).not.toContain((await read(other)).supplierAckToken)
  })
  it('the PDF and the older answers have no money for who may not see it', async () => {
    const id = await order({ paymentTerms: '30 % now' })
    await call('GET', `${ORDERS}/${id}/factory.pdf`)
    expect(drawn.last).toMatchObject({ totalNetCents: 44_000, paymentTerms: '30 % now' })
    permissions = without('financials.')
    await call('GET', `${ORDERS}/${id}/factory.pdf`)
    expect(drawn.last).toMatchObject({ poNumber: `PO-D-${n}`, paymentTerms: null })
    expect(drawn.last!.totalNetCents).toBeUndefined()
    const old = JSON.stringify([(await call('GET', `${ORDERS}/${id}`)).body, (await call('GET', ORDERS)).body, (await call('GET', `${ORDERS}/${id}/match`)).body])
    // As a whole number: a random id can hold these digits by chance (it did, on 27 December 2026).
    expect(old).not.toMatch(/\b44000\b|"2000"|:2000\b/)
  })
})

describe('🔴 a line nobody knows the price of', () => {
  const NO_PRICE = { items: { create: [LINE, { sku: 'TEST-Z', quantityOrdered: 900, unitCostCents: 0 }] } }
  it('holds the order back at every door', async () => {
    const id = await order(NO_PRICE)
    expect(await send(id)).toMatchObject({ outcome: 'REFUSED', code: 'NO_PRICE', totalCents: null, words: expect.stringContaining('TEST-Z') })
    const old = await call('POST', `${ORDERS}/${id}/transition`, { transition: 'submit-for-review' })
    expect(old).toMatchObject({ status: 409, body: { code: 'NO_PRICE' } })
    expect((await good('POST', `${ORDERS}/bulk-transition`, { ids: [id], transition: 'submit-for-review' })).skipped).toMatchObject([{ poId: id, reason: expect.stringContaining('TEST-Z') }])
    // One from before the rule, approved already: not by mail, not by link, not "sent by hand".
    const older = await order({ ...NO_PRICE, status: 'APPROVED' })
    for (const [door, body] of [['send-again', {}], ['link', undefined], ['sent-by-hand', undefined]] as const) expect(await call('POST', `${ORDERS}/${older}/${door}`, body), door).toMatchObject({ status: 409, body: { code: 'NO_PRICE' } })
    expect((await call('POST', `${ORDERS}/${older}/transition`, { transition: 'send' })).body.code).toBe('NO_PRICE')
    expect([(await read(id)).status, (await read(older)).status]).toEqual(['DRAFT', 'APPROVED'])
    expect(post.out).toHaveLength(0)
  })
  it('is no 0.00 anywhere: the total is not known, and the next step is the price', async () => {
    const id = await order(NO_PRICE)
    const w = await window(id)
    expect(w).toMatchObject({ totalCents: null, next: 'add_price' })
    expect(w.rows.flatMap((r: Json) => r.cells).map((c: Json) => [c.sku, c.unitCostCents, c.noPrice])).toEqual([['TEST-A', 2000, false], ['TEST-Z', null, true]])
    // The reason stands there for people who may not see a price.
    permissions = without('financials.')
    expect((await window(id)).rows.flatMap((r: Json) => r.cells).map((c: Json) => c.noPrice)).toEqual([false, true])
  })
  it('never slips under the limit: 900 pieces without a price are not 0 euro', async () => {
    const { yesCheck } = await import('./approval-limit.js')
    expect(yesCheck({ always: false, limitCents: 500_000 }, null, 1)).toMatchObject({ needsYes: true, reason: 'NO_PRICE' })
    // A yes by mail to an order that got such a line meanwhile does not send it either.
    const id = await order({ items: { create: [{ ...LINE, quantityOrdered: 300 }] } })
    expect(await send(id)).toMatchObject({ outcome: 'WAITS_FOR_YES' })
    const { approverAckToken } = await read(id)
    await inside(() => db().purchaseOrderItem.updateMany({ where: { purchaseOrderId: id }, data: { unitCostCents: 0 } }))
    expect(await call('POST', `/po/approve/${approverAckToken}/approve`, {})).toMatchObject({ status: 409, body: { code: 'NO_PRICE' } })
    expect(toSupplier()).toHaveLength(0)
  })
  it('"Free of charge" is a price a person chose: it goes out, and the paper says so', async () => {
    const id = await order(NO_PRICE)
    const [a, z] = (await read(id)).items
    await good('PATCH', `${ORDERS}/${id}/lines`, { version: (await read(id)).version, items: [{ sku: a.sku, quantityOrdered: 22, unitCostCents: 2000 }, { sku: z.sku, quantityOrdered: 900, freeOfCharge: true }] })
    expect((await read(id)).items.map((i: Json) => [i.sku, i.unitCostCents, i.freeOfCharge])).toEqual([['TEST-A', 2000, false], ['TEST-Z', 0, true]])
    const done = await send(id)
    expect(done).toMatchObject({ outcome: 'SENT', totalCents: 44_000 })
    expect((drawn.last!.groups as Json[]).flatMap((g) => g.lines).map((l: Json) => [l.sku, l.freeOfCharge])).toEqual([['TEST-A', false], ['TEST-Z', true]])
    expect((await call('GET', `/po/ack/${tokenOf(done.mail.link)}`)).body.groups).toMatchObject([{ free: false }, { free: true }])
    // Saved again without a word about the price, the mark stays; a typed price takes it away.
    const edit = await order({ items: { create: [{ sku: 'TEST-Z', quantityOrdered: 5, unitCostCents: 0, freeOfCharge: true }] } })
    await place(edit, 'draft', [{ sku: 'TEST-Z', quantity: 6 }], { allLines: true })
    expect((await read(edit)).items[0]).toMatchObject({ quantityOrdered: 6, freeOfCharge: true })
    await place(edit, 'draft', [{ sku: 'TEST-Z', quantity: 6, unitCostCents: 150 }], { allLines: true })
    expect((await read(edit)).items[0]).toMatchObject({ unitCostCents: 150, freeOfCharge: false })
    // An emptied price is "not known" on the server too, not the one from before; a price that is not named stays.
    await place(edit, 'draft', [{ sku: 'TEST-Z', quantity: 7 }], { allLines: true })
    expect((await read(edit)).items[0]).toMatchObject({ quantityOrdered: 7, unitCostCents: 150 })
    await place(edit, 'draft', [{ sku: 'TEST-Z', quantity: 7, unitCostCents: 0 }], { allLines: true })
    expect((await window(edit)).totalCents).toBeNull()
  })
  it('a change of a sent order cannot bring one in; merging keeps "not known" and "free" apart', async () => {
    const id = await order()
    await send(id)
    expect((await change(id, [line(22), { sku: 'NEW-1', productId: null, quantityOrdered: 4 }])).body.code).toBe('NO_PRICE')
    const one = await order({ items: { create: [{ sku: 'M-1', quantityOrdered: 5, unitCostCents: 0 }, { sku: 'M-2', quantityOrdered: 1, unitCostCents: 0, freeOfCharge: true }] } })
    const { supplierId } = await read(one)
    const two = await inside(() => db().purchaseOrder.create({ data: { poNumber: `PO-D-${n}-b`, supplierId, status: 'DRAFT', totalCents: 0, currencyCode: 'EUR', warehouseId, expectedDeliveryDate: new Date('2099-02-14'), items: { create: [{ sku: 'M-1', quantityOrdered: 5, unitCostCents: 0 }] } } as never }))
    const merged = await good('POST', `${ORDERS}/bulk-merge`, { ids: [one, two.id] })
    expect((await read(merged.newPoId)).items.map((i: Json) => [i.sku, i.quantityOrdered, i.freeOfCharge])).toEqual([['M-1', 10, false], ['M-2', 1, true]])
    expect(await send(merged.newPoId)).toMatchObject({ outcome: 'REFUSED', code: 'NO_PRICE' })
  })
})

describe('🔴 the second yes', () => {
  const big = () => order({ items: { create: [{ ...LINE, quantityOrdered: 300 }] } })
  it('counts for the numbers it was asked for: a change takes the question back and asks anew', async () => {
    const id = await big()
    expect(await send(id)).toMatchObject({ outcome: 'WAITS_FOR_YES' })
    const { approverAckToken } = await read(id)
    expect(await place(id, 'draft', [{ sku: 'TEST-A', quantity: 30_000, unitCostCents: 2000 }], { allLines: true })).toMatchObject({ outcome: 'DRAFT' })
    expect(await read(id)).toMatchObject({ status: 'DRAFT', approverAckToken: null, sendWhenApproved: null })
    const old = await call('POST', `/po/approve/${approverAckToken}/approve`, {})
    expect(old).toMatchObject({ status: 404 }); expect(old.body.error).toContain('newest mail')
    expect(toSupplier()).toHaveLength(0)
    expect(await send(id)).toMatchObject({ outcome: 'WAITS_FOR_YES' })
    expect((await read(id)).approverAckToken).not.toBe(approverAckToken)
  })
  it('who gives it sees the total of that order, and no other money', async () => {
    const id = await big()
    await send(id)
    permissions = without('financials.')
    const seen = await window(id)
    expect(seen.yes).toMatchObject({ approveCents: 600_000 })
    expect(seen).not.toHaveProperty('totalCents')
    permissions = without('financials.', 'po.approve')
    expect((await window(id)).yes).not.toHaveProperty('approveCents')
  })
  it('lines saved at the same moment are not approved unseen', async () => {
    const id = await order()
    const { transitionPo } = await import('../po-workflow.service.js')
    // Somebody saves 90,000 euro while the 440 euro are looked at.
    meanwhile.run = () => db().purchaseOrder.update({ where: { id }, data: { totalCents: 9_000_000, version: { increment: 1 } } })
    await expect(inside(() => transitionPo({ poId: id, transition: 'submit-for-review', userId: 'u-test' }))).rejects.toMatchObject({ code: 'CHANGED' })
    expect(await read(id)).toMatchObject({ status: 'DRAFT', totalCents: 9_000_000 })
  })
})

describe('🔴 one press, its own mail', () => {
  it('two changes in one minute: the supplier hears of both', async () => {
    const id = await order()
    await send(id)
    expect((await change(id, [line(50)])).body.mail).toMatchObject({ state: 'SENT', already: false })
    expect((await change(id, [line(5)])).body.mail).toMatchObject({ state: 'SENT', already: false })
    expect(toSupplier().map((m) => /: (\d+) pieces/.exec(m.text)?.[1])).toEqual(['22', '50', '5'])
    expect((await read(id)).revisions.map((r: Json) => r.status)).toEqual(['SUPERSEDED', 'SUPPLIER_NOTIFIED'])
  })
  it('"Send again" to another address within the minute goes there; to the same one it is one mail', async () => {
    const id = await order()
    await send(id)
    expect(await good('POST', `${ORDERS}/${id}/send-again`, {})).toMatchObject({ already: true })
    expect(await good('POST', `${ORDERS}/${id}/send-again`, { emailTo: 'right@factory.test' })).toMatchObject({ already: false, to: 'right@factory.test' })
    expect(toSupplier().map((m) => m.to)).toEqual([`orders${n}@factory.test`, 'right@factory.test'])
  })
  it('the same press with other numbers does not get the first order as its answer', async () => {
    const { supplierId } = await read(await order())
    const press = (quantity: number, unitCostCents?: number) => call('POST', `${ORDERS}/place`, { action: 'draft', source: 'HAND', blocks: [{ key: 'a', supplierId, warehouseId, lines: [{ sku: 'TEST-P', quantity, ...(unitCostCents ? { unitCostCents } : {}) }] }] }, { 'idempotency-key': 'one-press' })
    const [first] = (await press(10, 500)).body.results
    expect(first.outcome).toBe('DRAFT')
    expect((await press(10, 500)).body.results[0]).toMatchObject({ orderId: first.orderId })
    expect((await press(12, 500)).body.results[0]).toMatchObject({ outcome: 'REFUSED', code: 'OTHER_NUMBERS', words: expect.stringContaining(first.number) })
    expect(await inside(() => db().purchaseOrder.count({ where: { supplierId } }))).toBe(2)
  })
})

describe('🔴 no mail because a person emptied the address', () => {
  it('goes to nobody, says so, and the next step is the link', async () => {
    const id = await order()
    const done = await place(id, 'send', [{ sku: 'TEST-A', quantity: 22, unitCostCents: 2000 }], { allLines: true, emailTo: '' })
    expect(done).toMatchObject({ outcome: 'NOT_SENT', code: 'NO_ADDRESS' })
    expect(toSupplier()).toHaveLength(0)
    expect(await window(id)).toMatchObject({ details: { emailTo: '' }, mail: { word: 'no_mail' }, next: 'by_hand' })
    // Opened again the field is still empty: it is not filled with the supplier's address.
    expect((await good('POST', `${ORDERS}/plan`, { orderIds: [id] })).blocks[0].emailTo).toBe('')
    // null says nothing: the supplier's address counts, as ever.
    const other = await order()
    expect(await place(other, 'send', [{ sku: 'TEST-A', quantity: 22, unitCostCents: 2000 }], { allLines: true, emailTo: null })).toMatchObject({ outcome: 'SENT' })
  })
})

describe('🔴 a change the supplier does not know', () => {
  it('sending is off: the list and the window say it, and "I sent it myself" ends it', async () => {
    const id = await order()
    await send(id)
    vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', '')
    await change(id, [line(30)])
    expect(await window(id)).toMatchObject({ group: 'with-supplier', mail: { word: 'change_not_told' }, next: 'by_hand' })
    await good('POST', `${ORDERS}/${id}/sent-by-hand`)
    expect((await read(id)).revisions[0]).toMatchObject({ status: 'SUPPLIER_NOTIFIED' })
    expect((await window(id)).mail.word).not.toBe('change_not_told')
    expect((await call('POST', `${ORDERS}/${id}/sent-by-hand`)).status).toBe(409)
  })
  it('the mail failed: "Send again" sends the change, not a first order, and the state follows', async () => {
    const id = await order()
    await send(id)
    post.answer = () => ({ ok: false, dryRun: false, error: 'mailbox full' })
    await change(id, [line(30)])
    expect(await window(id)).toMatchObject({ group: 'with-supplier', state: 'sent', mail: { word: 'change_failed' }, next: 'send_again' })
    post.answer = () => ({ ok: true, provider: 'resend', dryRun: false, messageId: 'm-3' })
    await good('POST', `${ORDERS}/${id}/send-again`, {})
    expect(toSupplier().at(-1)!.subject).toContain('Changed')
    expect((await read(id)).revisions[0]).toMatchObject({ status: 'SUPPLIER_NOTIFIED' })
  })
})

describe('drafts of before the rebuild', () => {
  it('an order with only a line without a product of ours can be sent from the Order window', async () => {
    const id = await order({ items: { create: [{ sku: 'SAMPLE-1', quantityOrdered: 1, unitCostCents: 2000 }] } })
    expect(await place(id, 'send', [])).toMatchObject({ outcome: 'SENT', pieces: 1 })
    expect((await read(id)).items).toMatchObject([{ sku: 'SAMPLE-1', quantityOrdered: 1 }])
  })
  it('merging: two that go to other places, or by other words, stay apart; the same ones keep them', async () => {
    const first = await order({ shipToAddress: { company: 'Other place', city: 'Elsewhere', addressLines: ['Street 1'] } })
    const { supplierId } = await read(first)
    const second = (more: Record<string, unknown>) => inside(async () => (await db().purchaseOrder.create({ data: { poNumber: `PO-D-${n}-${Math.random()}`, supplierId, status: 'DRAFT', totalCents: 2000, currencyCode: 'EUR', warehouseId, expectedDeliveryDate: new Date('2099-02-14'), items: { create: [{ sku: 'TEST-B', quantityOrdered: 1, unitCostCents: 2000 }] }, ...more } as never })).id)
    expect(await call('POST', `${ORDERS}/bulk-merge`, { ids: [first, await second({})] })).toMatchObject({ status: 409, body: { code: 'MERGE_HEAD' } })
    const merged = await good('POST', `${ORDERS}/bulk-merge`, { ids: [first, await second({ shipToAddress: { company: 'Other place', city: 'Elsewhere', addressLines: ['Street 1'] } })] })
    expect((await read(merged.newPoId)).shipToAddress).toMatchObject({ company: 'Other place' })
  })
  it('an order whose goods came in does not go to the trash: its record stays; the others go', async () => {
    const here = await order(); const draft = await order()
    await send(here)
    await inside(() => db().purchaseOrderItem.updateMany({ where: { purchaseOrderId: here }, data: { quantityReceived: 3 } }))
    expect(await good('POST', `${ORDERS}/bulk-soft-delete`, { ids: [here, draft] })).toMatchObject({ changed: 1, skipped: 1, refused: [{ id: here }] })
    expect([(await read(here)).deletedAt, (await read(draft)).deletedAt !== null]).toEqual([null, true])
  })
  it('a list that names nothing is never "everything that waits"', async () => {
    for (const ask of [{ productIds: [] }, { supplierIds: [], quantities: {} }, { productIds: [''], orderIds: [] }]) expect(await call('POST', `${ORDERS}/plan`, ask), JSON.stringify(ask)).toMatchObject({ status: 400, body: { code: 'BAD_INPUT' } })
    // No list at all still is, and one list beside an empty one is that list.
    expect(await call('POST', `${ORDERS}/plan`, {})).toMatchObject({ status: 200 })
    expect((await good('POST', `${ORDERS}/plan`, { productIds: [], orderIds: [await order()] })).blocks).toHaveLength(1)
  })
  it('half a piece is no piece', async () => {
    const id = await order()
    expect(await place(id, 'draft', [{ sku: 'TEST-A', quantity: 12.5, unitCostCents: 2000 }], { allLines: true })).toMatchObject({ outcome: 'REFUSED', code: 'LINE_QUANTITY' })
    expect((await read(id)).items[0].quantityOrdered).toBe(22)
  })
})

describe('🔴 "We want it by" is a day that is over', () => {
  const day = (days: number) => romeDayKey(new Date(Date.now() + days * 86_400_000))
  const old = { expectedDeliveryDate: new Date(day(-10)) }
  it('no order leaves for the first time with it, by no door; the words name the day', async () => {
    const id = await order(old)
    expect(await send(id)).toMatchObject({ outcome: 'REFUSED', code: 'DAY_OVER', words: expect.stringMatching(/^PO-D-\d+ stays here: "We want it by" says \d+ \w+ \d{4}, and that day is over\. Set a new day first\.$/) })
    expect(await call('POST', `${ORDERS}/${id}/transition`, { transition: 'submit-for-review' })).toMatchObject({ status: 409, body: { code: 'DAY_OVER' } })
    expect((await good('POST', `${ORDERS}/bulk-transition`, { ids: [id], transition: 'submit-for-review' })).skipped).toMatchObject([{ poId: id, reason: expect.stringContaining('that day is over') }])
    // Approved while the day was still ahead.
    const waited = await order({ ...old, status: 'APPROVED' })
    for (const [door, body] of [['send-again', {}], ['link', undefined]] as const) expect(await call('POST', `${ORDERS}/${waited}/${door}`, body), door).toMatchObject({ status: 409, body: { code: 'DAY_OVER' } })
    // The approver's own link.
    const asked = await order({ ...old, status: 'REVIEW', approverAckToken: 't-day-over', approverAckExpiresAt: new Date(Date.now() + 86_400_000), sendWhenApproved: true })
    expect(await call('POST', '/po/approve/t-day-over/approve', {})).toMatchObject({ status: 409, body: { code: 'DAY_OVER' } })
    expect([(await read(id)).status, (await read(waited)).status, (await read(asked)).status]).toEqual(['DRAFT', 'APPROVED', 'REVIEW'])
    expect(post.out).toHaveLength(0)
    // A new day, and it goes.
    expect(await place(id, 'send', [{ sku: 'TEST-A', quantity: 22, unitCostCents: 2000 }], { allLines: true, date: day(20) })).toMatchObject({ outcome: 'SENT' })
  })
  it('nobody saves it as a wish: a draft, a new order, a file, Claude. The one that stands there already may stay', async () => {
    const id = await order()
    const lines = [{ sku: 'TEST-A', quantity: 22, unitCostCents: 2000 }]
    expect(await place(id, 'draft', lines, { allLines: true, date: day(-1) })).toMatchObject({ outcome: 'REFUSED', code: 'DAY_OVER' })
    expect((await read(id)).expectedDeliveryDate.toISOString().slice(0, 10)).toBe('2099-02-14')
    expect(await place(id, 'draft', lines, { allLines: true, date: day(0) })).toMatchObject({ outcome: 'DRAFT' })
    const po = await read(id)
    const waited = await order(old)
    expect(await place(waited, 'draft', [{ ...lines[0], quantity: 5 }], { allLines: true })).toMatchObject({ outcome: 'DRAFT' })
    expect((await read(waited)).items[0].quantityOrdered).toBe(5)

    const supplier = await inside(() => db().supplier.findUniqueOrThrow({ where: { id: po.supplierId } }))
    const csv = ['groupKey,supplierName,sku,quantityOrdered,unitCostCents,expectedDeliveryDate', `1,${supplier.name},F-1,5,100,${day(-3)}`].join('\n')
    expect((await good('POST', `${ORDERS}/import-preview`, { csv })).groups[0]).toMatchObject({ expectedDeliveryDate: null, groupErrors: [expect.stringContaining('is over; ignored')] })

    const { SUPPLY_CHANGE_TOOLS } = await import('../agents/tools/supply.tools.js')
    const claude = (name: string, args: Record<string, unknown>) => inside(() => SUPPLY_CHANGE_TOOLS.find((t) => t.name === name)!.handler(args as never, { userId: 'u-ask', can: () => true, via: 'claude' } as never)) as Promise<Json>
    expect(await claude('draft-purchase-order', { purchaseOrderId: id, expectedDeliveryDate: day(-1) })).toMatchObject({ ok: false, error: expect.stringContaining('is over. Set a day from today on.') })
    expect(await claude('advance-purchase-order', { purchaseOrderId: waited, transition: 'submit-for-review' })).toMatchObject({ ok: false, error: expect.stringContaining('is over. Set a new day first') })
  })
  it('an order the supplier has: a new day must lie ahead, the old one does not stop a change; goods on their way are written down as they are', async () => {
    const id = await order()
    await send(id)
    await inside(() => db().purchaseOrder.update({ where: { id }, data: { expectedDeliveryDate: new Date(day(-2)) } }))
    expect(await change(id, [line(20)], { head: { expectedDeliveryDate: day(-1) } })).toMatchObject({ status: 400, body: { code: 'DAY_OVER' } })
    expect((await read(id)).items[0].quantityOrdered).toBe(22)
    expect((await change(id, [line(21)])).status).toBe(200)
    expect((await call('POST', `${ORDERS}/${id}/link`)).status).toBe(200)
    await inside(() => db().inboundShipment.updateMany({ where: { purchaseOrderId: id }, data: { status: 'IN_TRANSIT' } }))
    expect((await change(id, [line(21)], { head: { expectedDeliveryDate: day(-1) } })).status).toBe(200)
  })
  it('merging drafts takes the first day that is still ahead; days are those of Rome', async () => {
    const first = await order(old)
    const { supplierId } = await read(first)
    const second = await inside(async () => (await db().purchaseOrder.create({ data: { poNumber: `PO-D-${n}-m`, supplierId, status: 'DRAFT', totalCents: 2000, currencyCode: 'EUR', warehouseId, expectedDeliveryDate: new Date(day(40)), items: { create: [{ sku: 'TEST-B', quantityOrdered: 1, unitCostCents: 2000 }] } } as never })).id)
    const merged = await good('POST', `${ORDERS}/bulk-merge`, { ids: [first, second] })
    expect((await read(merged.newPoId)).expectedDeliveryDate.toISOString().slice(0, 10)).toBe(day(40))
    const { isOver } = await import('./wish-day.js')
    const at = new Date('2027-01-05')
    // 23:30 in London is 00:30 of the next day in Rome.
    expect([isOver(at, new Date('2027-01-05T22:30:00Z')), isOver(at, new Date('2027-01-05T23:30:00Z')), isOver(null)]).toEqual([false, true, false])
  })
})
