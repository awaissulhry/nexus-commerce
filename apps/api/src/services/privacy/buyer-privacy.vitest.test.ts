/**
 * Requests of buyers on real SQL (PGlite), two businesses. Invented people only.
 *   · the right person: joined buyers and the same eBay name yes; a near address, another business and a shared placeholder no
 *   · the file holds every place, in the language of the order, and nothing of our team
 *   · what may go, goes once; orders, returns and invoices stay as they are; the history never says for whom
 */
import { createHash } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

type Database = Awaited<ReturnType<typeof import('../../test-support/formula-database.js').formulaDatabase>>
const held = vi.hoisted(() => ({ database: null as unknown }))
vi.mock('../../db.js', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  held.database = await formulaDatabase()
  return { default: (held.database as Database).client }
})
vi.mock('../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const store = vi.hoisted(() => ({ removed: [] as string[], down: false }))
vi.mock('../messages/file-store.js', () => ({ removeFiles: async (keys: string[]) => { if (store.down && keys.length) throw new Error('no answer'); store.removed.push(...keys) }, fileStoreProblem: () => null }))
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { upsertIncoming, type IncomingMessage } from '../messages/thread-store.js'
import settingsPrivacyRoutes from '../../routes/settings-privacy.routes.js'
import { COMMAND_SCOPE_ROUTES } from '../../lib/command-idempotency.js'
import { buyerFile, forgetBuyer, lookAtBuyer, type Look } from './buyer-privacy.service.js'

const SECOND = 'test_privacy_second_business'
const db = () => (held.database as Database).client
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const ADDRESS = { name: 'Lina Prova', addressLine1: 'Via Inventata 7', city: 'Torino', postalCode: '10100', country: 'IT', phone: '+39000111222' }
const order = (data: Record<string, unknown>) => db().order.create({ data: { channel: 'SHOPIFY', marketplace: 'IT', status: 'DELIVERED', totalPrice: '50.00', currencyCode: 'EUR', customerName: 'Lina Prova', customerEmail: 'a_line@example.test', shippingAddress: ADDRESS, purchaseDate: new Date('2026-05-01T10:00:00Z'), ...data } as never })
const incoming = (over: Partial<IncomingMessage>) => upsertIncoming({ channel: 'SHOPIFY', threadKey: 'mail:one', externalMessageId: 'one', from: 'BUYER', route: 'EMAIL', body: 'Sono Lina Prova, dove è il pacco?', at: new Date('2026-05-03T10:00:00Z'), buyerName: 'Lina Prova', replyTo: 'a_line@example.test', ...over })
const look = async (asked: object, workspaceId?: string) => (await inside(() => lookAtBuyer(asked), workspaceId)) as Look
const count = (seen: Look, id: string) => seen.places.find((one) => one.id === id)!.count
let app: FastifyInstance

beforeAll(async () => {
  await db().workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-privacy-second' } })
  await inside(async () => {
    const shop = await db().channelConnection.create({ data: { channelType: 'SHOPIFY', managedBy: 'manual', displayName: 'Test shop' } as never })
    await db().customer.create({ data: { id: 'c-line', email: 'A_Line@example.test', name: 'Lina Prova' } })
    await db().customer.create({ data: { id: 'c-side', email: 'side@example.test', name: 'L. Prova', joinedIntoId: 'c-line', notes: { create: { body: 'Wants the parcel at noon', authorEmail: 'colleague@shop.example' } }, addresses: { create: { type: 'SHIPPING', recipient: 'Lina Prova', line1: 'Via Inventata 7', city: 'Torino', postalCode: '10100', country: 'IT' } } } as never })
    // One sign apart: "_" is a letter of the address, never "any sign".
    await db().customer.create({ data: { id: 'c-near', email: 'axline@example.test', name: 'Nea Altra' } })
    const one = await order({ id: 'o-one', channelOrderId: '#1001', customerId: 'c-line' })
    await order({ id: 'o-side', channelOrderId: '#1002', customerId: 'c-side', customerEmail: 'side@example.test' })
    await order({ id: 'o-near', channelOrderId: '#1003', customerId: 'c-near', customerEmail: 'axline@example.test', customerName: 'Nea Altra' })
    // Two buyers of Amazon without an address, and two orders of one eBay name.
    for (const n of [1, 2]) await order({ id: `o-amz${n}`, channel: 'AMAZON', channelOrderId: `111-000000${n}`, customerEmail: '', customerName: 'Amazon customer' })
    for (const n of [1, 2]) await order({ id: `o-ebay${n}`, channel: 'EBAY', marketplace: 'DE', channelOrderId: `22-0000${n}`, customerEmail: '', customerName: 'Uwe Beispiel', shippingAddress: { ...ADDRESS, name: 'Uwe Beispiel', country: 'DE' }, ebayMetadata: { buyer: { username: 'uwe_b' } } })
    await db().orderNote.create({ data: { orderId: one.id, body: 'Rang the bell twice', authorEmail: 'colleague@shop.example' } })
    await db().shipment.create({ data: { orderId: one.id, carrierCode: 'SENDCLOUD', trackingNumber: 'TRK-1' } as never })
    const back = await db().return.create({ data: { orderId: one.id, channel: 'SHOPIFY', rmaNumber: 'RMA-1', buyerComment: 'Troppo piccolo', status: 'REFUNDED', refundStatus: 'REFUNDED' } as never })
    await db().refund.create({ data: { returnId: back.id, amountCents: 5000, kind: 'CASH', channel: 'SHOPIFY', channelStatus: 'POSTED' } as never })
    await db().fiscalInvoice.create({ data: { orderId: one.id, issuer: 'test', fiscalYear: 2026, sequenceNumber: 1, invoiceNumber: 'T-1', issuedAt: new Date('2026-05-02') } as never })
    await db().emailSuppression.create({ data: { email: 'a_line@example.test', source: 'USER' } as never })
    const hash = createHash('sha256').update('side@example.test').digest('hex')
    await db().shopifyMarketingConsent.create({ data: { connectionId: shop.id, shopifyCustomerId: '77', emailSha256: hash, emailState: 'SUBSCRIBED', source: 'order' } })
    await db().shopifyMarketingConsent.create({ data: { connectionId: shop.id, shopifyCustomerId: '78', emailSha256: createHash('sha256').update('axline@example.test').digest('hex'), emailState: 'SUBSCRIBED', source: 'order' } })
    await db().auditLog.create({ data: { userId: 'colleague-id', entityType: 'Order', entityId: one.id, action: 'order.ship-to', before: { city: 'Milano', margin: 12 }, after: { city: 'Torino', margin: 11 } } })
    await incoming({})
    const chat = await incoming({ threadKey: 'mail:file', externalMessageId: 'two', body: 'Ecco la foto, Lina Prova' })
    const message = await db().buyerMessage.findFirstOrThrow({ where: { threadId: chat.threadId } })
    await db().buyerMessageFile.create({ data: { messageId: message.id, name: 'foto.jpg', origin: 'BUYER', storageKey: 'files/foto' } as never })
    await incoming({ externalMessageId: 'ours', from: 'US', body: 'Arriva domani', at: new Date('2026-05-03T11:00:00Z') })
    await incoming({ threadKey: 'mail:near', externalMessageId: 'near', replyTo: 'axline@example.test', buyerName: 'Nea Altra', body: 'Sono Nea Altra' })
    await incoming({ channel: 'EBAY', route: 'EBAY', threadKey: 'ebay:c:1', externalMessageId: 'e1', replyTo: 'uwe_b', buyerName: 'uwe_b', body: 'Hallo, hier ist Uwe Beispiel' })
  })
  await inside(async () => { await order({ id: 'o-other', channelOrderId: '#1001' }); await incoming({ threadKey: 'mail:other-shop' }) }, SECOND)
  app = Fastify(); app.addHook('preHandler', (_request, _reply, done) => { withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, done) })
  await app.register(settingsPrivacyRoutes, { prefix: '/api' }); await app.ready()
}, 240_000)
afterAll(async () => { await app?.close(); await (held.database as Database | null)?.close() }, 30_000)

describe('who it is', () => {
  it('🔴 an e-mail finds the person with everybody joined to them, and never an address one sign apart or another business', async () => {
    const seen = await look({ q: ' A_LINE@example.test ' })
    expect(seen.emails).toEqual(['a_line@example.test', 'side@example.test'])
    expect([...seen.names].sort()).toEqual(['L. Prova', 'Lina Prova'])
    expect(seen.buyerId).toBe('c-line')
    expect(Object.fromEntries(seen.places.filter((p) => p.count).map((p) => [p.id, p.count]))).toEqual({ card: 2, addresses: 1, notes: 1, orders: 2, orderNotes: 1, parcels: 1, returns: 1, refunds: 1, papers: 1, chats: 2, mailStops: 1, consent: 1, history: 1 })
    expect(seen.goes).toMatchObject({ chats: 2, messages: 3, files: 1, consents: 1 })
    // An invoice holds the order eleven years; the other one seven.
    expect(seen.keepUntil).toEqual({ day: '2037-05-02T00:00:00.000Z', paper: true })
    expect(count(await look({ q: 'a_line@example.test' }, SECOND), 'orders')).toBe(1)
  })
  it('🔴 an order number finds the same person; a buyer without an address stays one order', async () => {
    expect((await look({ q: '1002' })).emails).toEqual(['a_line@example.test', 'side@example.test'])
    const amazon = await look({ q: '111-0000001' })
    expect([count(amazon, 'orders'), amazon.emails, amazon.names]).toEqual([1, [], []])
    expect(count(await look({ q: '22-00002' }), 'orders')).toBe(2)
  })
  it('nobody, and two orders with one number', async () => {
    for (const q of ['nobody@example.test', '#9999', '', '%', 7]) expect(await look({ q })).toEqual({ state: 'none' })
    await inside(() => order({ id: 'o-twin', channel: 'ETSY', channelOrderId: '1003', customerEmail: 'twin@example.test', customerName: 'Tilda Prova' }))
    const twins = await inside(() => lookAtBuyer({ q: '#1003' }))
    expect(twins).toMatchObject({ state: 'choose' })
    expect((twins as { orders: Array<{ id: string }> }).orders.map((o) => o.id).sort()).toEqual(['o-near', 'o-twin'])
    expect((await look({ orderId: 'o-twin' })).names).toEqual(['Tilda Prova'])
    // The order of another business cannot be named.
    expect(await look({ orderId: 'o-other' })).toEqual({ state: 'none' })
  })
})

describe('the file', () => {
  it('🔴 holds every place, in Italian for an Italian order, and nothing of our team or of somebody else', async () => {
    const page = await inside(() => buyerFile({ q: 'a_line@example.test' }, 'print'))
    for (const part of ['<html lang="it"', 'Via Inventata 7', '#1001', '#1002', 'TRK-1', 'Troppo piccolo', '50.00 EUR', 'T-1', 'dove è il pacco?', 'foto.jpg', 'Wants the parcel at noon', 'Rang the bell twice', 'Milano']) expect(page.body, part).toContain(part)
    // Who wrote what: the buyer reads "Lei" beside their own words and "Noi" beside ours.
    expect(page.body).toMatch(/<b>Lei<\/b>[^<]*<br>Sono Lina Prova, dove è il pacco\?/)
    expect(page.body).toMatch(/<b>Noi<\/b>[^<]*<br>Arriva domani/)
    expect(page.body).not.toMatch(/colleague|Nea|axline|undefined|\[object/)
    const json = await inside(() => buyerFile({ q: '1001' }, 'json')), data = JSON.parse(json.body)
    expect(Object.keys(data.data)).toEqual(['card', 'addresses', 'notes', 'orders', 'orderNotes', 'parcels', 'returns', 'refunds', 'papers', 'chats', 'mailStops', 'consent', 'history'])
    expect(json.body).not.toMatch(/colleague|Nea|axline|margin/)
    expect(data.notInThisFile).toHaveLength(5)
    expect((await inside(() => buyerFile({ q: '22-00001' }, 'print'))).body).toContain('<html lang="de"')
    await expect(inside(() => buyerFile({ q: 'nobody@example.test' }, 'print'))).rejects.toMatchObject({ statusCode: 404 })
  })
  it('🔴 what a buyer wrote is text, never code', async () => {
    await inside(async () => { await order({ id: 'o-code', channelOrderId: '#1666', customerEmail: 'code@example.test', customerName: '<img src=x onerror=alert(1)>' }) })
    const { body } = await inside(() => buyerFile({ q: 'code@example.test' }, 'print'))
    expect(body).toContain('&lt;img src=x'); expect(body).not.toContain('<img')
  })
})

describe('what may go, goes', () => {
  it('🔴 only with the word and with the rows that were seen; once; orders stay whole; the history names nobody', async () => {
    const q = 'a_line@example.test', seen = await look({ q }), proof = seen.goes.proof
    const post = (body: object) => app.inject({ method: 'POST', url: '/api/settings/privacy/buyer/forget', payload: { q, ...body } })
    expect((await post({ proof })).statusCode).toBe(400)
    expect((await post({ proof, word: 'delete' })).statusCode).toBe(400)
    expect((await post({ proof: 'old', word: 'DELETE' })).statusCode).toBe(409)
    // Somebody writes between the look and the press: look again.
    await inside(() => incoming({ externalMessageId: 'late', at: new Date('2026-05-04T10:00:00Z'), body: 'Ancora Lina Prova' }))
    expect((await post({ proof, word: 'DELETE' })).statusCode).toBe(409)
    expect(await inside(() => db().buyerThread.count({ where: { purgedAt: { not: null } } }))).toBe(0)

    const again = await look({ q }), before = await inside(() => db().order.findUniqueOrThrow({ where: { id: 'o-one' } }))
    const done = await post({ proof: again.goes.proof, word: 'DELETE' })
    expect(done.json()).toMatchObject({ done: { chats: 2, messages: 4, files: 1, consents: 1 }, failed: 0, left: { chats: 0, messages: 0, files: 0, consents: 0 } })
    expect(store.removed).toEqual(['files/foto'])
    const chats = await inside(() => db().buyerThread.findMany({ where: { channel: 'SHOPIFY' }, include: { messages: true }, orderBy: { threadKey: 'asc' } }))
    expect(JSON.stringify(chats.filter((c) => c.threadKey !== 'mail:near'))).not.toMatch(/Lina|Prova|a_line/)
    // Nobody else lost anything.
    expect(chats.find((c) => c.threadKey === 'mail:near')).toMatchObject({ buyerName: 'Nea Altra', purgedAt: null })
    expect(await inside(() => db().shopifyMarketingConsent.count())).toBe(1)
    expect(await inside(() => db().buyerThread.findFirstOrThrow({ select: { buyerName: true } }), SECOND)).toEqual({ buyerName: 'Lina Prova' })
    // The law keeps the orders and the papers, and the page says so.
    expect(await inside(() => db().order.findUniqueOrThrow({ where: { id: 'o-one' } }))).toEqual(before)
    expect(await inside(() => db().fiscalInvoice.count())).toBe(1)
    // A second press.
    const second = await post({ proof: again.goes.proof, word: 'DELETE' })
    expect([second.statusCode, second.json().error]).toEqual([409, 'Nothing is left that may go. It was deleted before.'])
    expect((await look({ q })).goes).toMatchObject({ chats: 0, consents: 0 })
    const lines = await inside(() => db().auditLog.findMany({ where: { entityId: 'buyer-privacy', action: 'delete' } }))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ before: { chats: 2, messages: 4, files: 1, consents: 1 }, after: { chats: 0, messages: 0, files: 0, consents: 0 } })
    expect(JSON.stringify(await inside(() => db().auditLog.findMany({ where: { entityId: 'buyer-privacy' } })))).not.toMatch(/line|Lina|1001|side@/)
    expect(COMMAND_SCOPE_ROUTES).toContain('/api/settings/privacy/buyer/forget')
  })
  it('🔴 the file store does not answer: the chat keeps its files, the page is told, and a later press ends it', async () => {
    await inside(async () => {
      const chat = await incoming({ threadKey: 'mail:store', externalMessageId: 'store', replyTo: 'store@example.test', buyerName: 'Sara Prova', body: 'Sara Prova' })
      const message = await db().buyerMessage.findFirstOrThrow({ where: { threadId: chat.threadId } })
      await db().buyerMessageFile.create({ data: { messageId: message.id, name: 'x.jpg', origin: 'BUYER', storageKey: 'files/x' } as never })
    })
    const asked = { q: 'store@example.test', word: 'DELETE' }
    store.down = true
    const first = await inside(async () => forgetBuyer({ ...asked, proof: (await look(asked)).goes.proof }))
    expect(first).toMatchObject({ done: { chats: 0 }, failed: 1, left: { chats: 1, files: 1 } })
    store.down = false
    expect(await inside(async () => forgetBuyer({ ...asked, proof: (await look(asked)).goes.proof }))).toMatchObject({ done: { chats: 1, files: 1 }, failed: 0, left: { chats: 0 } })
  })
})
