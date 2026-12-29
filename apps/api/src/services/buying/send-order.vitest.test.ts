/**
 * Buying — "Approve and send": what goes out, what is said when nothing goes out, and never twice.
 * Real SQL (PGlite) and the real routes. No mail leaves: the mail service is replaced, in every test. All names are invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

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
interface Mail { to: string; from?: string; replyTo?: string; subject: string; html: string; text: string; idempotencyKey?: string; attachments?: Array<{ filename: string }> }
const post = vi.hoisted(() => ({ out: [] as unknown[], answer: (() => ({ ok: true, provider: 'resend', dryRun: false, messageId: 'm-1' })) as () => unknown, pdf: (async () => ({ buffer: Buffer.from('%PDF-test'), filename: 'order.pdf' })) as () => Promise<unknown> }))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async (m: { tag?: string }) => { if (m.tag?.startsWith('po-send')) { post.out.push(m); return post.answer() } return { ok: true, provider: 'mock', dryRun: true } }), defaultFrom: () => 'Test <test@example.test>' }))
vi.mock('../supply/factory-po-document.service.js', () => ({ buildFactoryPoPdf: vi.fn(() => post.pdf()) }))

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
type Json = any
let app: FastifyInstance
let send: typeof import('./send-order.js')
let change: typeof import('./change-order.js')
const db = () => database.client
const mails = () => post.out as Mail[]
const page = async (method: 'GET' | 'POST', url: string, payload?: unknown): Promise<{ status: number; body: Json }> => {
  const r = await app.inject({ method, url: `/api${url}`, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: r.statusCode, body: r.headers['content-type']?.toString().includes('json') ? r.json() : r.body }
}
let warehouseId = ''
let n = 0
const order = async (data: Record<string, unknown> = {}, who: Record<string, unknown> = {}) => {
  n++
  return inside(async () => {
    const supplier = await db().supplier.create({ data: { name: `Test factory ${n}`, contactName: 'Marta', email: `orders${n}@factory.test`, country: 'PT', ...who } as never })
    const po = await db().purchaseOrder.create({ data: { poNumber: `PO-S-${n}`, supplierId: supplier.id, status: 'DRAFT', totalCents: 44_000, currencyCode: 'EUR', warehouseId, expectedDeliveryDate: new Date('2099-02-14'), items: { create: [{ sku: 'TEST-A', quantityOrdered: 22, unitCostCents: 2000 }] }, ...data } as never })
    return po.id
  })
}
const read = (id: string) => inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id }, include: { items: true, mails: { orderBy: { createdAt: 'asc' } }, inboundShipments: { include: { items: true } }, revisions: true } }))
const press = (id: string, mayApprove = false) => inside(() => send.sendOne(id, { actor: 'u-test', mayApprove }))
const tokenOf = (link: string) => link.split('/').pop()!
const switches = (on: boolean) => { vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', on ? '1' : ''); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', on ? 'true' : ''); vi.stubEnv('RESEND_API_KEY', on ? 're_test_key_0000' : ''); vi.stubEnv('NEXUS_PUBLIC_WEB_URL', 'https://shop.test') }

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    warehouseId = (await db().warehouse.create({ data: { code: 'TST', name: 'Main', city: 'Testville', country: 'IT', isDefault: true } as never })).id
    await db().brandSettings.create({ data: { companyName: 'Test Racing', contactEmail: 'office@racing.test', poApprovalThresholdCents: 500_000, poApprovalApproverEmail: 'boss@racing.test' } as never })
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
  send = await import('./send-order.js'); change = await import('./change-order.js')
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close(); vi.unstubAllEnvs() }, 60_000)
beforeEach(() => { switches(true); post.out.length = 0; post.answer = () => ({ ok: true, provider: 'resend', dryRun: false, messageId: 'm-1' }); post.pdf = async () => ({ buffer: Buffer.from('%PDF-test'), filename: 'order.pdf' }) })

describe('one press', () => {
  it('approves, mails with the PDF and the link, and Inbound expects the pieces', async () => {
    const id = await order()
    const done = await press(id)
    expect(done).toMatchObject({ outcome: 'SENT', title: `Sent to orders${n}@factory.test`, pieces: 22, mail: { state: 'SENT', language: 'en', withPdf: true } })
    expect(mails()).toHaveLength(1)
    const [mail] = mails()
    expect(mail.text).toContain(`Hello Marta, here is our order PO-S-${n}: 22 pieces, €440.00, to our warehouse in Testville by 14 February 2099.`)
    expect(mail.text).toContain(done.mail!.link)
    expect(mail).toMatchObject({ replyTo: 'office@racing.test', attachments: [{ filename: 'order.pdf' }] })
    const po = await read(id)
    expect(po).toMatchObject({ status: 'SUBMITTED', submittedByUserId: 'u-test' })
    expect(po.inboundShipments.map((s) => s.items[0].quantityExpected)).toEqual([22])
    // The supplier's time line has the mail, without the link: the link is a key.
    expect(po.mails).toMatchObject([{ kind: 'ORDER', mailState: 'SENT', emailOk: true, messageId: 'm-1', byUserId: 'u-test' }])
    expect(JSON.stringify(po.mails)).not.toContain(tokenOf(done.mail!.link))
  })
  it('a second press right after sends nothing: the first mail is the answer', async () => {
    const id = await order()
    const first = await press(id)
    expect(await press(id)).toMatchObject({ outcome: 'SENT', mail: { already: true, link: first.mail!.link } })
    expect(mails()).toHaveLength(1)
    // An hour later it is a question of "Send again", never of a second order mail by the same button.
    await inside(() => db().supplierComm.updateMany({ where: { purchaseOrderId: id }, data: { createdAt: new Date(Date.now() - 3_600_000) } }))
    expect(await press(id)).toMatchObject({ outcome: 'REFUSED', code: 'ALREADY_SENT' })
    expect(mails()).toHaveLength(1)
  })
  it('Italian and Chinese: their language, with the English under it', async () => {
    await press(await order({}, { country: 'IT' }))
    await press(await order({ language: 'zh' }))
    expect(mails()[0].text).toContain('ecco il nostro ordine')
    expect(mails()[0].text).toContain('entro il 14 febbraio 2099')
    expect(mails()[1].text).toContain('这是我们的订单')
    for (const m of mails()) expect(m.text).toContain('English: Hello Marta, here is our order')
  })
  it('a robot\'s reason in an old note stays with us; a person\'s note goes along', async () => {
    await press(await order({ notes: 'Auto-created by R.6 cron at 2026-12-01 from 3 CRITICAL/HIGH recommendation(s).\nOne size per carton.' }))
    expect(mails()[0].text).toContain('One size per carton.')
    expect(mails()[0].text).not.toContain('CRITICAL')
  })
})

describe('nothing went out, and the page says so', () => {
  it('🔴 the switch is off: approved, "Not mailed: sending is off", the link is there, and the mail service is never asked', async () => {
    switches(false)
    const id = await order()
    const done = await press(id)
    expect(done).toMatchObject({ outcome: 'NOT_SENT', title: 'Not mailed: sending is off', code: 'OFF', mail: { state: 'OFF', to: `orders${n}@factory.test` } })
    expect(done.mail!.link).toMatch(/^https:\/\/shop\.test\/po\/ack\/.{40,}$/)
    expect(mails()).toHaveLength(0)
    expect(await read(id)).toMatchObject({ status: 'APPROVED', inboundShipments: [] })
    // Pressed again: the same link, so a copied one keeps working.
    expect((await press(id)).mail!.link).toBe(done.mail!.link)
    // The general switch of all mail is off: off, whatever the own switch says.
    vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', '1')
    expect((await press(id)).code).toBe('OFF')
    // The own switch at 0 stops these mails alone.
    vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_test_key_0000'); vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', '0')
    expect((await press(id)).code).toBe('OFF')
    expect(mails()).toHaveLength(0)
  })
  it('🔴 the own switch was never set (the server on the day of the release): the supplier gets the mail, as before', async () => {
    switches(true); vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', undefined as never)
    expect(process.env.NEXUS_ENABLE_SUPPLIER_ORDER_MAIL).toBeUndefined()
    expect(await press(await order())).toMatchObject({ outcome: 'SENT' })
    expect(mails()).toHaveLength(1)
  })
  it('no address: a clear reason; the address of the main person counts; an address typed for this order wins', async () => {
    const id = await order({}, { email: null })
    expect(await press(id)).toMatchObject({ outcome: 'NOT_SENT', title: 'Not sent: no e-mail address', code: 'NO_ADDRESS' })
    const { supplierId } = await read(id)
    await inside(() => db().supplierContact.create({ data: { supplierId: supplierId!, name: 'Ines', email: 'ines@factory.test', isPrimary: true } }))
    expect(await inside(() => send.sendAgain(id, { actor: 'u-test' }))).toMatchObject({ state: 'SENT', to: 'ines@factory.test' })
    expect((await read(id)).status).toBe('SUBMITTED')
    const other = await order()
    await inside(() => send.sendAgain(other, { actor: 'u-test', emailTo: 'x@factory.test' })).catch(() => {})
    await press(other)
    expect(mails().at(-1)!.to).toBe('x@factory.test')
  })
  it.each([
    ['refused', { ok: false, dryRun: false, error: 'mailbox full' }, 'REFUSED'],
    ['no answer', { ok: false, dryRun: false, error: 'socket', noAnswer: true }, 'NO_ANSWER'],
  ])('the mail service: %s → not sent, still approved, and Send again works', async (_name, answer, code) => {
    post.answer = () => answer
    const id = await order()
    expect(await press(id)).toMatchObject({ outcome: 'NOT_SENT', title: 'Not sent: the mail failed', code })
    expect((await read(id)).status).toBe('APPROVED')
    post.answer = () => ({ ok: true, dryRun: false, messageId: 'm-2' })
    expect(await inside(() => send.sendAgain(id, { actor: 'u-test' }))).toMatchObject({ state: 'SENT', already: false })
    expect((await read(id)).status).toBe('SUBMITTED')
  })
  it('a mail that stopped half way goes on with the same key, so it never arrives twice', async () => {
    const id = await order({ status: 'APPROVED' })
    const { link } = await inside(() => send.orderLink(id, 'u-test'))
    const { supplierId } = await read(id)
    const old = await inside(() => db().supplierComm.create({ data: { supplierId: supplierId!, purchaseOrderId: id, channel: 'EMAIL', kind: 'ORDER', body: 'x', mailState: 'WAITING', emailTo: `orders${n}@factory.test`, linkHash: send.linkHash(tokenOf(link)), createdAt: new Date(Date.now() - 10 * 60_000) } }))
    expect((await press(id)).outcome).toBe('SENT')
    expect(mails()[0].idempotencyKey).toBe(`po-mail-${old.id}`)
  })
  it('the PDF cannot go along: the mail goes, and does not say "attached"', async () => {
    post.pdf = async () => { throw new Error('bad font') }
    expect(await press(await order())).toMatchObject({ outcome: 'SENT', words: expect.stringContaining('Without the PDF') })
    expect(mails()[0].attachments).toBeUndefined()
    expect(mails()[0].text).not.toMatch(/attach/i)
    expect(mails()[0].text).toContain('All lines stand on the page')
  })
})

describe('over the limit', () => {
  it('waits for a second yes; the yes by mail sends it by itself', async () => {
    const id = await order({ totalCents: 900_000 })
    expect(await press(id, true)).toMatchObject({ outcome: 'WAITS_FOR_YES', code: 'LIMIT', limitCents: 500_000, asked: { to: 'boss@racing.test' } })
    expect(mails()).toHaveLength(0)
    expect(await press(id)).toMatchObject({ outcome: 'WAITS_FOR_YES' }) // a person who may not approve
    const { approverAckToken } = await read(id)
    expect((await page('GET', `/po/approve/${approverAckToken}`)).body).toMatchObject({ state: 'ask', goesOutAfter: true })
    expect((await page('POST', `/po/approve/${approverAckToken}/approve`, {})).body).toMatchObject({ ok: true, sent: { outcome: 'SENT' } })
    expect(mails()).toHaveLength(1)
    expect((await read(id)).status).toBe('SUBMITTED')
  })
  it('or the press of a person who may approve', async () => {
    const id = await order({ totalCents: 900_000 })
    await press(id, true)
    expect(await press(id, true)).toMatchObject({ outcome: 'SENT' })
  })
})

describe('many suppliers', () => {
  it('one that cannot go never stops the others; one line each', async () => {
    const [a, b, c] = [await order(), await order({ supplierId: null }), await order()]
    const lines = await inside(() => send.sendMany([a, b, c, a], { actor: 'u-test', mayApprove: false }))
    expect(lines.map((l) => [l.outcome, l.code])).toEqual([['SENT', null], ['REFUSED', 'NO_SUPPLIER'], ['SENT', null]])
    expect(mails()).toHaveLength(2)
  })
})

describe('what the supplier does', () => {
  it('opens it, says yes for another day; we take the day', async () => {
    const id = await order()
    const token = tokenOf((await press(id)).mail!.link)
    expect((await page('GET', `/po/ack/${token}`)).body).toMatchObject({ state: 'ask', language: 'en', company: { name: 'Test Racing' }, pieces: 22, deliverTo: { city: 'Testville' }, canAnswer: true })
    expect((await read(id)).supplierOpenedAt).toBeNull() // reading is not opening: the page says it
    await page('POST', `/po/ack/${token}/opened`)
    expect((await read(id)).supplierOpenedAt).not.toBeNull()
    expect((await page('POST', `/po/ack/${token}/confirm`, { confirmedDeliveryDate: '2099-02-26', name: 'Marta', reference: 'F-9' })).status).toBe(200)
    const po = await read(id)
    expect(po).toMatchObject({ status: 'ACKNOWLEDGED', supplierAnsweredBy: 'Marta', supplierReference: 'F-9' })
    expect(po.inboundShipments[0].expectedAt?.toISOString().slice(0, 10)).toBe('2099-02-26')
    expect((await page('GET', `/po/ack/${token}`)).body.state).toBe('new_date')
    await inside(() => change.acceptNewDate(id))
    expect((await page('GET', `/po/ack/${token}`)).body.state).toBe('confirmed')
    expect((await read(id)).mails.at(-1)).toMatchObject({ channel: 'PORTAL', direction: 'IN', body: 'Confirmed for 2099-02-26. We asked for 2099-02-14.' })
  })
  it('a link sent by hand: their yes makes the order sent', async () => {
    switches(false)
    const id = await order()
    const token = tokenOf((await press(id)).mail!.link)
    await page('POST', `/po/ack/${token}/confirm`, {})
    const po = await read(id)
    expect(po.status).toBe('ACKNOWLEDGED')
    expect(po.inboundShipments[0].items[0].quantityExpected).toBe(22)
  })
  it('says no: nothing is on the way, the order can be changed and sent again, and a wrong press can be taken back', async () => {
    const id = await order()
    const token = tokenOf((await press(id)).mail!.link)
    await page('POST', `/po/ack/${token}/decline`, { reason: 'Material is sold out' })
    let po = await read(id)
    expect(po).toMatchObject({ status: 'CANCELLED', supplierDeclineReason: 'Material is sold out' })
    expect(po.inboundShipments.map((s) => s.status)).toEqual(['CANCELLED'])
    await page('POST', `/po/ack/${token}/confirm`, {})
    po = await read(id)
    expect(po).toMatchObject({ status: 'ACKNOWLEDGED', supplierDeclinedAt: null })
    expect(po.inboundShipments.filter((s) => s.status !== 'CANCELLED')).toHaveLength(1)
    await page('POST', `/po/ack/${token}/decline`, {})
    await inside(() => change.reopenDeclined(id))
    expect((await read(id)).status).toBe('DRAFT')
    expect((await page('GET', `/po/ack/${token}`)).body).toMatchObject({ state: 'replaced', totalCents: 0, items: [] })
    expect((await press(id)).outcome).toBe('SENT')
  })
  it('an old link is known: it asks for a new one, which goes to the address we have and to no other', async () => {
    const id = await order()
    const token = tokenOf((await press(id)).mail!.link)
    await inside(() => db().purchaseOrder.update({ where: { id }, data: { supplierAckExpiresAt: new Date(Date.now() - 1000) } }))
    await inside(() => db().supplierComm.updateMany({ where: { purchaseOrderId: id }, data: { sentAt: new Date(Date.now() - 2 * 3_600_000), createdAt: new Date(Date.now() - 2 * 3_600_000) } }))
    expect((await page('GET', `/po/ack/${token}`)).body).toMatchObject({ state: 'expired', canAskNewLink: true, canAnswer: false })
    expect((await page('POST', `/po/ack/${token}/confirm`, {})).status).toBe(410)
    expect((await page('POST', `/po/ack/${token}/new-link`, { email: 'thief@else.test' })).body).toEqual({ ok: true, mailed: true })
    expect(mails().at(-1)!.to).toBe(`orders${n}@factory.test`)
    await page('POST', `/po/ack/${token}/new-link`)
    expect(mails()).toHaveLength(2) // one an hour at most
    expect((await page('GET', `/po/ack/${token}`)).body.state).toBe('replaced')
    expect((await page('GET', '/po/ack/not-a-link')).status).toBe(404)
  })
})

describe('a change of a sent order', () => {
  const confirmed = async () => { const id = await order(); const token = tokenOf((await press(id)).mail!.link); await page('POST', `/po/ack/${token}/confirm`, {}); return { id, token } }
  const more = (quantityOrdered: number) => [{ productId: null, supplierSku: null, sku: 'TEST-A', quantityOrdered, unitCostCents: 2000, note: null }]
  it('🔴 the old yes counts no more: a new mail, a new link, and "waits for the supplier" until they press', async () => {
    const { id, token } = await confirmed()
    const { version } = await read(id)
    const done = await inside(() => change.changeSentOrder(id, { version, items: more(30), reason: 'More needed' }, { actor: 'u-test', mayApprove: false }))
    expect(done.mail).toMatchObject({ state: 'SENT' })
    expect(mails().at(-1)!.text).toContain('we changed our order')
    let po = await read(id)
    expect(po).toMatchObject({ status: 'SUBMITTED', supplierConfirmedAt: null, totalCents: 60_000, revisions: [{ status: 'SUPPLIER_NOTIFIED', supplierAckedAt: null }] })
    expect(po.inboundShipments[0].items[0].quantityExpected).toBe(30)
    expect((await page('GET', `/po/ack/${token}`)).body.state).toBe('replaced')
    expect((await page('POST', `/po/ack/${token}/confirm`, {})).status).toBe(410)
    const now = tokenOf(done.mail!.link)
    expect((await page('GET', `/po/ack/${now}`)).body.state).toBe('changed')
    await page('POST', `/po/ack/${now}/confirm`, {})
    po = await read(id)
    expect(po.revisions[0]).toMatchObject({ status: 'SUPPLIER_ACKED' })
    expect(po.revisions[0].supplierAckedAt).not.toBeNull()
  })
  it('with sending off the change stands, and says that they do not know it yet', async () => {
    const { id } = await confirmed()
    switches(false)
    const { version } = await read(id)
    await inside(() => change.changeSentOrder(id, { version, items: more(5) }, { actor: 'u-test', mayApprove: false }))
    expect((await read(id)).revisions[0]).toMatchObject({ status: 'APPLIED', supplierNotifiedAt: null })
  })
  it('not over the limit without a yes, not below what is here, not over another person\'s change', async () => {
    const { id } = await confirmed()
    const { version, items } = await read(id)
    const by = (input: Parameters<typeof change.changeSentOrder>[1], mayApprove = false) => inside(() => change.changeSentOrder(id, input, { actor: 'u-test', mayApprove }))
    await expect(by({ version, items: more(500) })).rejects.toMatchObject({ code: 'NEEDS_YES' })
    await expect(by({ version: version - 1, items: more(23) })).rejects.toMatchObject({ code: 'VERSION' })
    await inside(() => db().purchaseOrderItem.update({ where: { id: items[0].id }, data: { quantityReceived: 10 } }))
    await expect(by({ version, items: more(9) })).rejects.toMatchObject({ code: 'ALREADY_HERE' })
  })
  it('a sent order is cancelled with a mail while nothing is on the way; else not', async () => {
    const { id, token } = await confirmed()
    await inside(() => change.cancelOrder(id, { reason: 'Model ended' }, 'u-test'))
    expect(mails().at(-1)!.text).toContain('we cancel our order')
    expect((await read(id)).inboundShipments.map((s) => s.status)).toEqual(['CANCELLED'])
    expect((await page('GET', `/po/ack/${token}`)).body.state).toBe('cancelled')
    const moving = await confirmed()
    await inside(() => db().inboundShipment.updateMany({ where: { purchaseOrderId: moving.id }, data: { status: 'IN_TRANSIT' } }))
    await expect(inside(() => change.cancelOrder(moving.id, {}, 'u-test'))).rejects.toMatchObject({ code: 'ON_THE_WAY' })
  })
})
