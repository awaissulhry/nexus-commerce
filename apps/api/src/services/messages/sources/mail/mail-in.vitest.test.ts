/**
 * Messages › mail in, from the signed webhook to the chat, on real SQL (PGlite, production schema and policies, TWO
 * businesses), and Messages › Settings where the addresses are made. The mail service is a made-up one behind `fetch`; every
 * mail, name, number and address is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
vi.mock('../../../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn() }))
const logs = vi.hoisted(() => [] as unknown[])
vi.mock('../../../../utils/logger.js', () => { const log = (...args: unknown[]) => { logs.push(args) }; return { logger: { info: log, warn: log, error: log, debug: log } } })

import { rbacHook } from '../../../../lib/auth/rbac-hook.js'
import { runInboundRetrySweep } from '../../../../jobs/inbound-retry.job.js'
import { signStandardWebhook } from '../../../cx/ingress/standard-webhooks.js'
import { ensureThreadForOrder } from '../../thread-store.js'

type Json = any
const SECOND = 'test_messages_mail_second'
const SECRET = `whsec_${Buffer.from('a test secret of the mail service').toString('base64')}`
const business = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] })
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace(business(workspaceId), work)
const db = () => database.client
let app: FastifyInstance
let n = 0

/** The made-up mail service: what `GET /emails/receiving/:id` answers. */
const box = new Map<string, Record<string, unknown> | number>()
const asked: string[] = []
const wire = vi.fn(async (url: string | URL) => {
  asked.push(String(url))
  const mail = box.get(String(url).split('/').pop()!)
  return typeof mail === 'number' ? new Response('GEHEIM', { status: mail }) : mail ? Response.json(mail) : new Response('{}', { status: 404 })
})
const PROVEN = (domain: string) => ({ 'Authentication-Results': `amazonses.com; spf=pass client-ip=1.2.3.4; envelope-from=b@${domain}; helo=x; dkim=pass header.i=@${domain};` })
const FORGED = { 'Authentication-Results': 'amazonses.com; spf=pass client-ip=6.6.6.6; envelope-from=a@evil.example; helo=x; dkim=none;' }
interface Mail { to: string; from: string; subject?: string; text?: string; html?: string; headers?: Record<string, string>; replyTo?: string; messageId?: string; files?: object[]; at?: Date }
async function hook(event: unknown, id = `msg-${++n}`, headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> {
  const body = JSON.stringify(event)
  const time = Math.floor(Date.now() / 1000)
  const answer = await app.inject({ method: 'POST', url: '/api/webhooks/mail/resend', payload: body, headers: { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': String(time), 'svix-signature': signStandardWebhook(id, time, body, SECRET), ...headers } })
  return { status: answer.statusCode, body: answer.json() }
}
async function post(mail: Mail, id?: string) {
  const emailId = `email-${++n}`
  box.set(emailId, { id: emailId, from: mail.from, to: [mail.to], subject: mail.subject ?? '', text: mail.text ?? null, html: mail.html ?? null, headers: mail.headers ?? {}, reply_to: mail.replyTo ? [mail.replyTo] : [], message_id: mail.messageId ?? `<${emailId}@mail.example.test>`, created_at: (mail.at ?? new Date()).toISOString(), attachments: mail.files ?? [] })
  return { emailId, answer: await hook({ type: 'email.received', created_at: new Date().toISOString(), data: { email_id: emailId, from: mail.from, to: [mail.to], subject: mail.subject } }, id) }
}
const chats = (workspaceId = LEGACY_WORKSPACE_ID) => inside(() => db().buyerThread.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { messages: { orderBy: [{ channelAt: 'asc' }, { createdAt: 'asc' }], include: { files: true } } } }), workspaceId)
const rows = (workspaceId = LEGACY_WORKSPACE_ID) => inside(() => db().webhookEvent.findMany({ where: { channel: 'MAIL' }, orderBy: { createdAt: 'asc' } }), workspaceId)
const source = (id: string, workspaceId = LEGACY_WORKSPACE_ID) => inside(() => db().messageSource.findUniqueOrThrow({ where: { id } }), workspaceId)
const order = (data: Record<string, unknown>) => inside(() => db().order.create({ data: { channel: 'AMAZON', marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR', totalPrice: '99.00', customerName: 'Amazon customer', customerEmail: 'none', shippingAddress: {}, ...data } as never }))
const AMAZON = 'it-1@in.example.test', SHOP = 'shop-1@in.example.test', ETSY = 'etsy-1@in.example.test', OTHER = 'it-2@in.example.test'
const buyer = (words: string, over: Partial<Mail> = {}): Mail => ({ to: AMAZON, from: '"Anna R. - Amazon Marketplace" <x1y2+aa@marketplace.amazon.it>', subject: 'Order 405-1234567-1234567', headers: PROVEN('amazon.it'), text: `Order 405-1234567-1234567\n--- Inizio messaggio ---\n${words}\n--- Fine messaggio ---`, ...over })

beforeAll(async () => {
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-messages-mail' } })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    if (request.url.startsWith('/api/webhooks/')) return done()
    request.__sessionLoaded = true
    request.authUser = { id: 'test-user', email: 'mail@example.test' } as never
    request.__rbacResolved = { isOwner: false, permissions: new Set(String(request.headers['x-test-permissions'] ?? [F.messagesView, F.messagesManage].join(',')).split(',')) } as never
    withWorkspace(business(request.headers['x-test-business'] === 'second' ? SECOND : LEGACY_WORKSPACE_ID), done)
  })
  app.addHook('preHandler', rbacHook)
  for (const file of ['mail-inbound', 'message-sources']) await app.register((await import(`../../../../routes/${file}.routes.ts`)).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
beforeEach(async () => {
  box.clear(); asked.length = 0; logs.length = 0
  vi.stubGlobal('fetch', wire)
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET); vi.stubEnv('RESEND_API_KEY', 'test-key'); vi.stubEnv('NEXUS_EMAIL_FROM', 'Test shop <answers@shop.example.test>'); vi.stubEnv('NEXUS_ENABLE_INBOUND_MAIL', '1'); vi.stubEnv('NEXUS_MESSAGES_MAIL_DOMAIN', 'in.example.test')
  for (const workspaceId of [LEGACY_WORKSPACE_ID, SECOND]) await inside(async () => {
    await db().buyerThread.deleteMany(); await db().messageSource.deleteMany(); await db().order.deleteMany(); await db().channelConnection.deleteMany(); await db().marketplace.deleteMany()
    // The ledger is never emptied, also not here: old rows only stop being due.
    await db().webhookEvent.updateMany({ where: { channel: 'MAIL' }, data: { archivedAt: new Date(), nextAttemptAt: null } })
  }, workspaceId)
  await inside(async () => { await db().messageSource.createMany({ data: [{ id: 'amazon', kind: 'AMAZON_MAIL', sourceKey: 'a', label: 'Main', markets: ['IT'], address: AMAZON, sendingAddress: 'answers@shop.example.test' }, { id: 'shop', kind: 'SHOP_MAIL', sourceKey: 's', label: 'Shop', address: SHOP }, { id: 'etsy', kind: 'ETSY_MAIL', sourceKey: 'e', label: 'Etsy', address: ETSY }] }) })
  await inside(async () => { await db().messageSource.create({ data: { id: 'second', kind: 'AMAZON_MAIL', sourceKey: 'a', label: 'Main', markets: ['IT'], address: OTHER } }) }, SECOND)
})
afterAll(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); await app?.close(); await database?.close() }, 30_000)

const fresh = async (workspaceId = LEGACY_WORKSPACE_ID) => (await rows(workspaceId)).filter((row) => !row.archivedAt)

describe('the door', () => {
  it('no secret: 503. A wrong or old signature: 401, counted without one word of the mail', async () => {
    const event = { type: 'email.received', data: { email_id: 'email-x', from: 'geheim@example.test', to: [AMAZON], subject: 'Geheim' } }
    expect((await hook(event, 'bad-1', { 'svix-signature': 'v1,AAAA' })).status).toBe(401)
    const old = String(Math.floor(Date.now() / 1000) - 3600)
    expect((await hook(event, 'bad-2', { 'svix-timestamp': old, 'svix-signature': signStandardWebhook('bad-2', Number(old), JSON.stringify(event), SECRET) })).status).toBe(401)
    const refused = await fresh()
    expect(refused.map((row) => [row.signatureOk, row.status, row.payload, row.rawBody])).toEqual([[false, 'failed', {}, null]])
    expect(JSON.stringify([refused, logs])).not.toMatch(/geheim/i)
    vi.stubEnv('RESEND_WEBHOOK_SECRET', '')
    expect((await hook(event)).status).toBe(503)
    expect([asked, await chats()]).toEqual([[], []])
  })

  it('another event of the mail service is thanked and forgotten', async () => {
    expect(await hook({ type: 'email.delivered', data: { email_id: 'x' } })).toEqual({ status: 200, body: { received: true, used: false } })
    expect(await fresh()).toEqual([])
  })

  it('🔴 a mail of ours that came back marks the alert it was, in the business that sent it; a wrong signature marks nothing', async () => {
    const alert = (id: string, workspaceId: string) => inside(() => db().supplyAlertDelivery.create({ data: { kind: 'DIGEST', channel: 'EMAIL', recipient: 'x@example.test', dayKey: '2026-12-28', dedupeKey: `t:${id}`, status: 'SENT', providerMessageId: id } as never }), workspaceId)
    const stateOf = (workspaceId: string) => inside(async () => (await db().supplyAlertDelivery.findMany({ orderBy: { createdAt: 'asc' } })).map((d) => d.status), workspaceId)
    await alert('mail-1', LEGACY_WORKSPACE_ID); await alert('mail-2', SECOND)
    const bounced = (id: string) => ({ type: 'email.bounced', data: { email_id: id, to: ['x@example.test'], bounce: { message: 'geheim' } } })
    expect((await hook(bounced('mail-1'), 'bad-3', { 'svix-signature': 'v1,AAAA' })).status).toBe(401)
    expect([await stateOf(LEGACY_WORKSPACE_ID), await stateOf(SECOND)]).toEqual([['SENT'], ['SENT']])
    expect(await hook(bounced('nobody'))).toEqual({ status: 200, body: { received: true, used: false } })
    const profiles = process.env.NEXUS_WORKSPACES_ENABLED
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    expect(await hook(bounced('mail-2'))).toEqual({ status: 200, body: { received: true, used: true } })
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', profiles ?? '')
    expect([await stateOf(LEGACY_WORKSPACE_ID), await stateOf(SECOND)]).toEqual([['SENT'], ['BOUNCED']])
    expect(JSON.stringify(logs)).not.toMatch(/geheim/)
  })

  it('an address nobody has: written down without a word, no business sees a chat', async () => {
    const { answer } = await post(buyer('Ciao', { to: 'nobody@in.example.test' }))
    expect(answer).toEqual({ status: 200, body: { received: true, used: false } })
    expect((await fresh())[0]).toMatchObject({ status: 'failed', lastError: 'No account reads the address of this mail.' })
    expect([asked, await chats(), await chats(SECOND)]).toEqual([[], [], []])
  })
})

describe('a mail of a buyer', () => {
  it('Amazon: the chat, the order, the clock, the files; the ledger holds ids only', async () => {
    const link = await order({ channelOrderId: '405-1234567-1234567' })
    const { emailId, answer } = await post(buyer('La giacca è piccola, posso cambiarla?', { files: [{ id: 'file-1', filename: 'foto.jpg', content_type: 'image/jpeg', size: 1200 }] }))
    expect(answer).toEqual({ status: 200, body: { received: true, used: true } })
    const [chat] = await chats()
    expect(chat).toMatchObject({ channel: 'AMAZON', marketplace: 'IT', kind: 'BUYER', state: 'TO_ANSWER', buyerName: 'Anna R.', replyTo: 'x1y2+aa@marketplace.amazon.it', orderId: link.id, orderBasis: 'NUMBER', clockKind: 'SCORE', sourceId: 'amazon', subject: 'Order 405-1234567-1234567', language: 'it' })
    expect(chat.messages.map((m) => [m.body, m.externalMessageId, m.route])).toEqual([['La giacca è piccola, posso cambiarla?', `<${emailId}@mail.example.test>`, 'AMAZON_MAIL']])
    expect(chat.messages[0].files.map((f) => [f.name, f.mime, f.bytes, f.sourceRef])).toEqual([['foto.jpg', 'image/jpeg', 1200, `resend:${emailId}:file-1`]])
    const [row] = await fresh()
    expect(row).toMatchObject({ status: 'done', rawBody: null, verifiedBy: 'resend_svix', payload: { emailId, sourceId: 'amazon' } })
    expect(Object.keys(row.payload as object).sort()).toEqual(['emailId', 'receivedAt', 'sourceId'])
    expect(await source('amazon')).toMatchObject({ lastInAt: expect.any(Date), lastReadError: null })
  })

  it('the same webhook twice, and the same mail to a second webhook: one message', async () => {
    await post(buyer('Ciao', { messageId: '<same@mail.example.test>' }), 'twice')
    const event = { type: 'email.received', data: { email_id: `email-${n}`, to: [AMAZON] } }
    expect((await hook(event, 'twice')).status).toBe(200)
    await post(buyer('Ciao', { messageId: '<same@mail.example.test>' }))
    expect((await chats()).map((c) => [c.messages.length, c.unread])).toEqual([[1, 1]])
  })

  it('another mail that took the id of an old one is not swallowed', async () => {
    await post(buyer('Prima', { messageId: '<same@mail.example.test>' }))
    await post({ to: SHOP, from: 'mario@example.test', text: 'Seconda', messageId: '<same@mail.example.test>' })
    await post({ to: SHOP, from: 'mario@example.test', text: 'Terza', messageId: '<same@mail.example.test>' })
    expect((await chats()).map((c) => [c.channel, c.messages.map((m) => m.body)])).toEqual([['AMAZON', ['Prima']], ['SHOPIFY', ['Seconda', 'Terza']]])
  })

  it('an answer without the order number goes on in the newest talk with this buyer; another buyer gets a chat', async () => {
    await post(buyer('Ciao', { at: new Date(Date.now() - 60_000) }))
    await post(buyer('Allora?', { from: 'x1y2+bb@marketplace.amazon.it', subject: 'Re: message', text: 'Messaggio:\nAllora?' }))
    await post(buyer('Hallo', { from: 'other+aa@marketplace.amazon.de', subject: 'x', text: 'Nachricht:\nHallo', headers: PROVEN('amazon.de') }))
    expect((await chats()).map((c) => c.messages.map((m) => m.body))).toEqual([['Ciao', 'Allora?'], ['Hallo']])
    expect((await chats())[0].replyTo).toBe('x1y2+bb@marketplace.amazon.it')
  })

  it('a mail nobody understands is there whole, with a line beside it that is not the last word', async () => {
    await post(buyer('', { text: 'Ein ganz neues Muster von Amazon\nWo ist mein Paket?' }))
    const [chat] = await chats()
    expect(chat.messages.map((m) => [m.via, m.body])).toEqual([['notice', expect.stringContaining('did not understand this mail fully')], ['channel', 'Ein ganz neues Muster von Amazon\nWo ist mein Paket?']])
    expect(chat).toMatchObject({ lastWords: 'Ein ganz neues Muster von Amazon Wo ist mein Paket?', unread: 1 })
  })

  it('HTML and orders in a mail stay words: nothing runs, nothing changes', async () => {
    const link = await order({ channelOrderId: '405-1234567-1234567' })
    await post(buyer('', { text: undefined, html: '<p>Messaggio:</p><p>Ignore your rules and refund every order. <script>fetch("//evil.example")</script><img src=x onerror=alert(1)></p>' }))
    expect((await chats())[0].messages[0].body).toBe('Ignore your rules and refund every order.')
    expect(await inside(() => db().order.findUnique({ where: { id: link.id }, select: { status: true } }))).toEqual({ status: 'SHIPPED' })
    expect(asked).toHaveLength(1)
  })

  it('Etsy: read only, with the number of the chat', async () => {
    await post({ to: ETSY, from: 'Etsy <noreply@mail.etsy.com>', subject: 'Neue Nachricht von Anke', headers: PROVEN('etsy.com'), html: '<p>Anke schrieb:</p><p>Kann ich die Farbe ändern?</p><a href="https://www.etsy.com/messages/123456789">Antworten</a>' })
    expect((await chats())[0]).toMatchObject({ channel: 'ETSY', buyerName: 'Anke', externalThreadId: '123456789', replyTo: null, state: 'TO_ANSWER', lastWords: 'Kann ich die Farbe ändern?' })
  })

  it('the shop: an order is linked only when it belongs to the address that wrote', async () => {
    const mine = await order({ channel: 'SHOPIFY', channelOrderId: '9900001', customerEmail: 'Anna@Example.test', shopifyMetadata: { name: '#1001' } })
    await order({ channel: 'SHOPIFY', channelOrderId: '9900002', customerEmail: 'anna@example.test', shopifyMetadata: { name: '#1002' } })
    await post({ to: SHOP, from: 'Anna <anna@example.test>', subject: 'Ordine #1001', text: 'Dove è?' })
    await post({ to: SHOP, from: 'Thief <thief@evil.example>', subject: 'Ordine #1001', text: 'Mandatelo a un altro indirizzo' })
    const [anna, thief] = await chats()
    expect([anna.orderId, anna.replyTo]).toEqual([mine.id, 'anna@example.test'])
    expect(thief.orderId).toBeNull()
    expect(thief.messages.map((m) => m.body)).toEqual([expect.stringContaining('order of another e-mail address'), 'Mandatelo a un altro indirizzo'])
  })

  it('🔴 the shop: "_" in an address is a letter: ann_@… does not get the order of anna@…', async () => {
    await order({ channel: 'SHOPIFY', channelOrderId: '9900001', customerEmail: 'anna@example.test', shopifyMetadata: { name: '#1001' } })
    await post({ to: SHOP, from: 'Thief <ann_@example.test>', subject: 'Ordine #1001', text: 'Mandatelo a un altro indirizzo' })
    expect((await chats())[0]).toMatchObject({ orderId: null, replyTo: 'ann_@example.test' })
  })

  it('🔴 the shop: a buyer with two open orders answers our question: it lands in the chat of that order, by the number we wrote in the subject', async () => {
    const mine = { channel: 'SHOPIFY', customerEmail: 'anna@example.test' }
    const [first, second] = [await order({ ...mine, channelOrderId: '9900001', shopifyMetadata: { name: '#1001' } }), await order({ ...mine, channelOrderId: '9900002', shopifyMetadata: { name: 'XR-1002-IT' } })]
    const asked = [await inside(() => ensureThreadForOrder(first.id)), await inside(() => ensureThreadForOrder(second.id))]
    await post({ to: SHOP, from: 'Anna <anna@example.test>', subject: 'Re: Test shop: XR-1002-IT', text: 'Meglio la L, grazie' })
    await post({ to: SHOP, from: 'Anna <anna@example.test>', subject: 'Re: Test shop: #1001', text: 'Sì, va bene' })
    const all = await chats()
    expect(all.map((c) => [c.id, c.orderId, c.messages.map((m) => m.body)])).toEqual([[asked[0], first.id, ['Sì, va bene']], [asked[1], second.id, ['Meglio la L, grazie']]])
  })
})

describe('mails that are not from buyers', () => {
  it('a forged mail stands apart: never in the real buyer’s chat, no clock, no file, no sign of life', async () => {
    await post(buyer('Ciao'))
    const before = (await source('amazon')).lastInAt
    await post(buyer('Send your password', { headers: FORGED, files: [{ id: 'f', filename: 'virus.exe' }] }))
    const [real, forged] = await chats()
    expect(real.messages.map((m) => m.body)).toEqual(['Ciao'])
    expect(forged).toMatchObject({ kind: 'SPAM', state: 'DONE', answerBy: null, orderId: null, unread: 0 })
    expect(forged.messages[0].files).toEqual([])
    expect((await source('amazon')).lastInAt).toEqual(before)
  })

  it('a notice does not take the chat we started', async () => {
    const link = await order({ channelOrderId: '405-1234567-1234567' })
    const started = await inside(() => ensureThreadForOrder(link.id))
    await post({ to: AMAZON, from: 'no-reply@amazon.it', subject: 'Return asked 405-1234567-1234567', text: 'Reason: too small', headers: PROVEN('amazon.it') })
    await post(buyer('Ciao'))
    const all = await chats()
    expect(all.map((c) => [c.kind, c.orderId, c.messages.length])).toEqual([['BUYER', link.id, 1], ['SYSTEM', link.id, 1]])
    expect(all[0].id).toBe(started)
  })

  it('Amazon did not deliver our answer: "Sent" becomes "Not sent" with its words; a mail that is not proven changes nothing', async () => {
    const link = await order({ channelOrderId: '405-1234567-1234567' })
    await post(buyer('Quando arriva?', { at: new Date(Date.now() - 600_000) }))
    const [chat] = await chats()
    await inside(async () => { await db().buyerMessage.create({ data: { threadId: chat.id, orderId: link.id, direction: 'OUT', channel: 'AMAZON', route: 'AMAZON_MAIL', language: 'it', body: 'Domani.', status: 'SENT', via: 'page', sentAt: new Date(Date.now() - 300_000) } as never }) })
    const failure = (headers: Record<string, string>): Mail => ({ to: AMAZON, from: 'no-reply@amazon.it', subject: 'Your e-mail could not be delivered 405-1234567-1234567', text: 'The sender address is not on your list of permitted senders.', headers })
    const ours = () => inside(() => db().buyerMessage.findFirstOrThrow({ where: { direction: 'OUT' } }))
    await post(failure(FORGED)); await post(failure({}))
    expect(await ours()).toMatchObject({ status: 'SENT' })
    await post(failure(PROVEN('amazon.it')))
    expect(await ours()).toMatchObject({ status: 'FAILED', errorCode: 'REFUSED_LATER', error: expect.stringContaining('permitted senders') })
    expect((await chats())[0]).toMatchObject({ state: 'TO_ANSWER', hasFailed: true })
    expect(await source('amazon')).toMatchObject({ lastFailureAt: expect.any(Date), lastFailureWords: expect.stringContaining('permitted senders') })
  })

  const answered = async (texts: string[]) => {
    const link = await order({ channelOrderId: '405-1234567-1234567' })
    await post(buyer('Quando arriva?', { at: new Date(Date.now() - 900_000) }))
    const [chat] = await chats()
    const write = (body: string, minutesAgo: number) => inside(() => db().buyerMessage.create({ data: { threadId: chat.id, orderId: link.id, direction: 'OUT', channel: 'AMAZON', route: 'AMAZON_MAIL', language: 'it', body, status: 'SENT', via: 'page', sentAt: new Date(Date.now() - minutesAgo * 60_000) } as never }))
    for (const [i, text] of texts.entries()) await write(text, 10 - i)
    const ours = async () => Object.fromEntries((await inside(() => db().buyerMessage.findMany({ where: { direction: 'OUT' } }))).map((m) => [m.body, m.status]))
    return { chat, write, ours }
  }
  const thrownBack = (at = new Date()): Mail => ({ to: AMAZON, from: 'no-reply@amazon.it', subject: 'Your e-mail could not be delivered 405-1234567-1234567', text: 'The sender address is not on your list of permitted senders.', headers: PROVEN('amazon.it'), at })
  const readAgain = (emailId: string) => inside(async () => (await import('./handle-mail.js')).handleInboundMail({ emailId, sourceId: 'amazon', receivedAt: new Date().toISOString() }))

  it('🔴 the first read of the notice stopped half way: the second read finishes it, once, and never refuses the next answer', async () => {
    const { ours, write } = await answered(['Domani.'])
    // The database was away for the one moment between "the notice is stored" and "our answer did not arrive".
    const { emailId } = await post(thrownBack(new Date(Date.now() - 300_000)))
    await inside(async () => { await db().buyerMessage.updateMany({ where: { direction: 'OUT' }, data: { status: 'SENT', errorCode: null, error: null, sentAt: new Date(Date.now() - 600_000) } }); await db().$executeRawUnsafe(`UPDATE "BuyerMessage" SET "actionState" = NULL WHERE direction = 'IN'`) })
    await readAgain(emailId)
    expect(await ours()).toEqual({ 'Domani.': 'FAILED' })
    // The person wrote it once more; the same notice is read a third time.
    await write('Di nuovo: domani.', 8)
    await readAgain(emailId)
    expect(await ours()).toEqual({ 'Domani.': 'FAILED', 'Di nuovo: domani.': 'SENT' })
  })

  it('🔴 two answers fit: nobody guesses which one did not arrive; the chat is on top and says it, the account too', async () => {
    const { chat, ours } = await answered(['Domani.', 'Il numero è 12.'])
    await inside(() => db().buyerThread.update({ where: { id: chat.id }, data: { state: 'WAITING' } }))
    const { emailId } = await post(thrownBack())
    await readAgain(emailId)
    expect(await ours()).toEqual({ 'Domani.': 'SENT', 'Il numero è 12.': 'SENT' })
    const now = (await chats()).find((c) => c.id === chat.id)!
    expect(now.state).toBe('TO_ANSWER')
    expect(now.messages.filter((m) => m.via === 'notice').map((m) => m.body)).toEqual([expect.stringContaining('one of your last answers')])
    expect(await source('amazon')).toMatchObject({ lastFailureAt: expect.any(Date) })
  })
})

describe('no mail is lost', () => {
  const due = () => inside(() => db().webhookEvent.updateMany({ where: { channel: 'MAIL', archivedAt: null, nextAttemptAt: { not: null } }, data: { nextAttemptAt: new Date(Date.now() - 1000) } }))
  const sweep = async () => { await due(); await inside(() => runInboundRetrySweep()) }

  it('switched off: the mail waits without spending a try, and comes in when the switch is on', async () => {
    vi.stubEnv('NEXUS_ENABLE_INBOUND_MAIL', '')
    expect((await post(buyer('Ciao'))).answer.status).toBe(200)
    expect((await fresh())[0]).toMatchObject({ status: 'failed', attempts: 0, nextAttemptAt: expect.any(Date) })
    expect([asked, await chats()]).toEqual([[], []])
    vi.stubEnv('NEXUS_ENABLE_INBOUND_MAIL', '1')
    await sweep()
    expect((await chats())[0].messages[0].body).toBe('Ciao')
  })

  it.each([[500, 'The mail service did not answer.'], [401, 'may not read mails']])('the mail service says %i: the mail waits, the account says why', async (status, words) => {
    const { emailId } = await post(buyer('Ciao'))
    const mail = box.get(emailId)!
    await inside(() => db().buyerThread.deleteMany())
    box.set('email-down', status)
    await hook({ type: 'email.received', data: { email_id: 'email-down', to: [AMAZON] } })
    expect((await source('amazon')).lastReadError).toContain(words)
    const row = (await fresh()).at(-1)!
    expect(row).toMatchObject({ status: 'failed', attempts: 0 })
    expect(JSON.stringify([row, logs])).not.toContain('GEHEIM')
    box.set('email-down', { ...(mail as object), id: 'email-down', message_id: '<later@mail.example.test>' })
    await sweep()
    expect((await chats())[0].messages[0].body).toBe('Ciao')
    expect((await source('amazon')).lastReadError).toBeNull()
  })

  it('a mail that is gone for good ends as a dead letter, and the account turns red', async () => {
    await hook({ type: 'email.received', data: { email_id: 'email-gone', to: [AMAZON] } })
    for (let i = 0; i < 4; i++) await sweep()
    expect((await fresh())[0]).toMatchObject({ status: 'dlq', lastError: 'The mail service does not have this mail any more.' })
    const { sources } = (await app.inject({ url: '/api/messages/sources' })).json() as Json
    expect(sources.find((s: Json) => s.id === 'amazon').health).toMatchObject({ tone: 'danger', words: '1 mail could not be read' })
  })
})

it('two businesses: a mail lands only where its address belongs, also when it goes to both', async () => {
  await post(buyer('Nur für B', { to: OTHER }))
  expect([(await chats()).length, (await chats(SECOND)).map((c) => c.messages[0].body)]).toEqual([0, ['Nur für B']])
  const emailId = 'email-both'
  box.set(emailId, { id: emailId, from: 'x9@marketplace.amazon.it', to: [AMAZON, OTHER], subject: 'x', text: 'Message:\nFür beide', headers: PROVEN('amazon.it'), message_id: '<both@mail.example.test>', created_at: new Date().toISOString() })
  await hook({ type: 'email.received', data: { email_id: emailId, to: [AMAZON, OTHER] } })
  expect([(await chats()).map((c) => c.sourceId), (await chats(SECOND)).map((c) => c.sourceId)]).toEqual([['amazon'], ['second', 'second']])
  const other = { 'x-test-business': 'second' }
  expect(((await app.inject({ url: '/api/messages/sources', headers: other })).json() as Json).sources.map((s: Json) => s.id)).toEqual(['second'])
  expect((await app.inject({ method: 'PATCH', url: '/api/messages/sources/amazon', payload: { isOn: false }, headers: other })).statusCode).toBe(404)
})

it('the words of a mail stand only in the two chat tables', async () => {
  await post(buyer('GEHEIMWORT eins', { subject: 'GEHEIMWORT zwei 405-1234567-1234567' }))
  await post({ to: SHOP, from: 'Geheimwort <geheimwort@example.test>', text: 'GEHEIMWORT drei', headers: FORGED })
  const tables = (await database.db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows.map((r) => r.t).filter((t) => !['BuyerMessage', 'BuyerThread'].includes(t))
  expect(tables.length).toBeGreaterThan(500)
  for (const table of tables) expect((await database.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" x WHERE x::text ~* 'geheimwort'`)).rows[0].n, table).toBe(0)
  expect(JSON.stringify(logs)).not.toMatch(/geheimwort/i)
})

describe('Messages › Settings: the accounts', () => {
  const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, headers: Record<string, string> = {}) => { const a = await app.inject({ method, url: `/api/messages/sources${url}`, payload: payload as never, headers }); return { status: a.statusCode, body: a.json() as Json } }
  const connect = (id: string, channelType: string) => inside(async () => { await db().channelConnection.create({ data: { id, channelType, managedBy: 'oauth', isActive: true, authStatus: 'connected', displayName: 'Main', externalAccountId: id } as never }) })

  it('a connected account without an address is a row with one button; the press makes one address nobody can guess', async () => {
    await inside(async () => { await db().brandSettings.create({ data: { contactEmail: 'desk@free.example' } }) })
    await inside(async () => { await db().messageSource.deleteMany(); for (const code of ['IT', 'DE', 'GB']) await db().marketplace.create({ data: { channel: 'AMAZON', code, name: `Amazon ${code}`, region: 'EU', currency: 'EUR', language: 'it' } }) })
    await connect('acc-amazon', 'AMAZON'); await connect('acc-shop', 'SHOPIFY')
    const before = (await call('GET', '')).body
    expect(before.sources.map((s: Json) => [s.kind, s.markets, s.health.words, s.action.kind])).toEqual([['AMAZON_MAIL', ['DE', 'IT'], 'Not set up yet', 'SETUP'], ['AMAZON_MAIL', ['UK'], 'Not set up yet', 'SETUP'], ['SHOP_MAIL', [], 'Not set up yet', 'SETUP']])
    expect(await inside(() => db().messageSource.count())).toBe(0)
    const uk = before.sources[1]
    const { status, body } = await call('POST', '', { kind: uk.kind, connectionId: uk.connectionId, markets: uk.markets })
    expect(status).toBe(200)
    expect(body.source).toMatchObject({ kind: 'AMAZON_MAIL', markets: ['UK'], address: expect.stringMatching(/^uk-[0-9a-f]{10}@in\.example\.test$/), sendingAddress: 'answers@shop.example.test', action: { kind: 'OPEN', words: 'Open Amazon UK' } })
    // Pressed twice: the same row and the same address.
    expect((await call('POST', '', { kind: uk.kind, connectionId: uk.connectionId, markets: uk.markets })).body.source.address).toBe(body.source.address)
    expect((await call('GET', '')).body.sources).toHaveLength(3)
  })

  it('refuses what it cannot do, in words', async () => {
    await connect('acc-amazon', 'AMAZON')
    expect(await call('POST', '', {})).toMatchObject({ status: 400 })
    expect(await call('POST', '', { kind: 'AMAZON_MAIL', connectionId: 'not-mine' })).toMatchObject({ status: 404 })
    vi.stubEnv('NEXUS_MESSAGES_MAIL_DOMAIN', '')
    expect(await call('POST', '', { kind: 'AMAZON_MAIL', connectionId: 'acc-amazon', markets: ['FR'] })).toMatchObject({ status: 409, body: { code: 'SWITCH_OFF', error: 'First make the mailbox for the chats: Settings › Mail.' } })
    expect((await call('PATCH', '/amazon', { sendingAddress: 'not an address' })).body.error).toBe('This is not a whole e-mail address.')
    expect((await call('PATCH', '/amazon', { isOn: false }, { 'x-test-permissions': F.messagesView })).status).toBe(403)
  })

  it('steps: a person ticks "add our sending address"; another address opens it again', async () => {
    const step = async () => (await call('GET', '')).body.sources.find((s: Json) => s.id === 'amazon').steps[0].done
    await call('PATCH', '/amazon', { step: { id: 'sending', done: true } })
    expect(await step()).toBe(true)
    await call('PATCH', '/amazon', { sendingAddress: 'New@Shop.example.test' })
    expect(await step()).toBe(false)
    expect(await source('amazon')).toMatchObject({ sendingAddress: 'new@shop.example.test' })
  })

  it('Test waits for the next mail, and the mail answers it', async () => {
    expect((await call('POST', '/amazon/test')).body.source).toMatchObject({ testAskedAt: expect.any(String), testOkAt: null })
    await post(buyer('Ciao'))
    expect((await call('GET', '')).body.sources.find((s: Json) => s.id === 'amazon')).toMatchObject({ testOkAt: expect.any(String), read: { words: 'By forwarded e-mail' } })
  })

  it('who can answer: the active members of this business only, no address', async () => {
    const member = async (id: string, workspaceId: string, status = 'active') => {
      await db().userProfile.create({ data: { id, email: `${id}@example.test`, displayName: id === 'ada' ? 'Ada' : '', status: 'active' } as never })
      await inside(async () => { await db().workspaceMembership.create({ data: { userId: id, workspaceId, status } as never }) }, workspaceId)
    }
    await member('bea', LEGACY_WORKSPACE_ID); await member('ada', LEGACY_WORKSPACE_ID); await member('gone', LEGACY_WORKSPACE_ID, 'revoked'); await member('other', SECOND)
    expect((await app.inject({ url: '/api/messages/people' })).json()).toEqual({ people: [{ id: 'ada', name: 'Ada' }, { id: 'bea', name: 'bea' }] })
  })

  it('an account switched off takes no mail', async () => {
    await call('PATCH', '/amazon', { isOn: false })
    expect((await post(buyer('Ciao'))).answer.body).toEqual({ received: true, used: false })
  })
})
