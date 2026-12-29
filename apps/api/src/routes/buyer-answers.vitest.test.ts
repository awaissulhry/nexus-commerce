/**
 * What a buyer answers to our mail "How was it?" (`/r/<token>`), through the real routes behind the real workspace hook, on real
 * SQL (PGlite, production schema and policies, two businesses). Every name, address and number is invented; no mail leaves.
 *
 * 🔴 WHAT THIS GUARDS (both were live on 24 December 2026).
 *   1. A buyer who had opened the "happy" link first (or whose mail program had opened it) wrote what went wrong, read "we will
 *      contact you soon", and the words were saved nowhere.
 *   2. The mail with the buyer's name, address and words went to one fixed inbox, whatever business the order was of.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
const h = vi.hoisted(() => ({ mails: [] as Array<{ to: string; subject: string; html?: string; text?: string }>, files: new Map<string, Buffer>(), store: false }))
vi.mock('../services/email/transport.js', async (original) => ({ ...(await original<object>()), defaultFrom: () => 'x', sendEmail: vi.fn(async (mail: never) => { h.mails.push(mail); return { ok: true, dryRun: true, provider: 'mock' } }) }))
vi.mock('../services/message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
vi.mock('../services/messages/file-store.js', async (original) => ({
  ...(await original<object>()), fileStoreProblem: () => (h.store ? null : 'File storage is not set up on this server.'), putFile: vi.fn(async (key: string, bytes: Buffer) => { h.files.set(key, bytes) }), getFile: vi.fn(async (key: string) => h.files.get(key) ?? null), removeFiles: vi.fn(async (keys: string[]) => { for (const key of keys) h.files.delete(key) }),
}))
vi.mock('../lib/queue.js', () => ({ addJobSafely: vi.fn(), outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null }))

import { createWorkspaceHook } from '../lib/workspace-hook.js'

const SECOND = 'second_business_answers'
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
let app: FastifyInstance
let n = 0

/** An order of an own shop with its question sent. Answers the token of the link. */
async function asked(over: { workspaceId?: string; channel?: string } = {}) {
  const workspaceId = over.workspaceId ?? LEGACY_WORKSPACE_ID
  const id = ++n
  return inside(async () => {
    const order = await db().order.create({ data: { channel: over.channel ?? 'SHOPIFY', channelOrderId: `T-${id}`, status: 'DELIVERED', totalPrice: '10.00', customerName: 'Marta Prova', customerEmail: `marta${id}@buyer.example.test`, shippingAddress: { city: 'Bari', country_code: 'IT' }, deliveredAt: new Date() } as never })
    const request = await db().reviewRequest.create({ data: { orderId: order.id, channel: over.channel ?? 'SHOPIFY', status: 'SCHEDULED', scheduledFor: new Date(Date.now() + 86_400_000) } })
    const token = `${workspaceId === LEGACY_WORKSPACE_ID ? '' : `w.${workspaceId}.`}token${id}`
    await db().reviewSentimentCheck.create({ data: { token, orderId: order.id, reviewRequestId: request.id, sentimentEmailSentAt: new Date() } })
    return { token, orderId: order.id, requestId: request.id, workspaceId }
  }, workspaceId)
}
const chats = (orderId: string, workspaceId?: string) => inside(() => db().buyerThread.findMany({ where: { orderId }, include: { messages: { orderBy: { createdAt: 'asc' }, include: { files: true } } } }), workspaceId)
const check = (token: string, workspaceId?: string) => inside(() => db().reviewSentimentCheck.findFirstOrThrow({ where: { token } }), workspaceId)
const post = (token: string, what: 'positive' | 'negative', payload: object = {}) => app.inject({ method: 'POST', url: `/api/r/${token}/${what}`, payload })

beforeAll(async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); vi.stubEnv('NEXUS_WEB_URL', 'https://web.example')
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: SECOND, name: 'Second business', createdByUserId: 'test', creationKey: 'second-answers' } })
  app = Fastify()
  await app.register(multipart)
  app.addHook('preHandler', createWorkspaceHook({} as never))
  await app.register((await import('./reviews.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 240_000)
afterAll(async () => { await app?.close(); await database?.close(); vi.unstubAllEnvs() }, 30_000)
beforeEach(() => { h.mails = []; h.files.clear(); h.store = false; vi.stubEnv('NEXUS_SUPPORT_INBOX', '') })

describe('🔴 the words of a buyer are never thrown away', () => {
  it('a buyer who pressed "happy" first and then says what went wrong: the words are in the chat', async () => {
    const { token, orderId } = await asked()
    expect((await post(token, 'positive')).statusCode).toBe(200)
    const answer = await post(token, 'negative', { feedback: 'La cerniera si è rotta il primo giorno', pressId: 'p1' })
    expect(answer.statusCode, answer.body).toBe(200)
    const [chat, ...others] = await chats(orderId)
    expect(others).toEqual([])
    expect(chat?.messages.map((m) => m.body).join('\n')).toContain('La cerniera si è rotta il primo giorno')
    expect(await check(token)).toMatchObject({ response: 'NEGATIVE', feedback: expect.stringContaining('La cerniera si è rotta il primo giorno') })
  })
  it('a second answer is kept beside the first one, in the same chat', async () => {
    const { token, orderId } = await asked()
    await post(token, 'negative', { feedback: 'Prima cosa', pressId: 'a' })
    await post(token, 'negative', { feedback: 'Seconda cosa', pressId: 'b' })
    const all = await chats(orderId)
    expect(all).toHaveLength(1)
    expect(all[0].messages.map((m) => m.body)).toEqual([expect.stringContaining('Prima cosa'), expect.stringContaining('Seconda cosa')])
    const { feedback } = await check(token)
    expect(feedback).toContain('Prima cosa'); expect(feedback).toContain('Seconda cosa')
  })
  it('one press that arrives twice, also at the same time, is one message in one chat', async () => {
    const { token, orderId } = await asked()
    const body = { feedback: 'Una volta sola', pressId: 'same' }
    const answers = await Promise.all([post(token, 'negative', body), post(token, 'negative', body)])
    expect(answers.map((a) => a.statusCode)).toEqual([200, 200])
    await post(token, 'negative', body)
    const all = await chats(orderId)
    expect(all).toHaveLength(1)
    expect(all[0].messages).toHaveLength(1)
    expect((await check(token)).feedback?.match(/Una volta sola/g)).toHaveLength(1)
    expect(h.mails.length).toBeLessThanOrEqual(1)
  })
  it('a complaint stays a complaint when the buyer opens the happy link later', async () => {
    const { token } = await asked()
    await post(token, 'negative', { feedback: 'Rotto', pressId: 'x' })
    await post(token, 'positive')
    expect((await check(token)).response).toBe('NEGATIVE')
  })
})

describe('🔴 the answer goes to the business of the order, and to nobody else', () => {
  it('chat in its own business; the mail goes to its own address', async () => {
    await inside(() => db().brandSettings.create({ data: { companyName: 'Second Shop', contactEmail: 'help@second.example.test', addressLines: ['Street 1', '10115 Berlin'] } }), SECOND)
    vi.stubEnv('NEXUS_SUPPORT_INBOX', 'inbox@first.example.test')
    const { token, orderId } = await asked({ workspaceId: SECOND })
    expect((await post(token, 'negative', { feedback: 'Zu klein', pressId: '1' })).statusCode).toBe(200)
    expect(await chats(orderId, SECOND)).toHaveLength(1)
    expect(await chats(orderId)).toEqual([])
    expect(h.mails.map((mail) => mail.to)).toEqual(['help@second.example.test'])
    await inside(() => db().brandSettings.deleteMany({}), SECOND)
  })
  it('a business without an address: no mail to anybody, the words stand in its chat', async () => {
    vi.stubEnv('NEXUS_SUPPORT_INBOX', 'inbox@first.example.test')
    const { token, orderId } = await asked({ workspaceId: SECOND })
    expect((await post(token, 'negative', { feedback: 'Kaputt', pressId: '1' })).statusCode).toBe(200)
    expect(h.mails).toEqual([])
    expect((await chats(orderId, SECOND))[0].messages[0].body).toContain('Kaputt')
  })
})

describe('🔴 the same for a happy and an unhappy buyer; reading records nothing', () => {
  it('one read for both pages: the same link to the public review, and nothing is written', async () => {
    await inside(() => db().brandSettings.create({ data: { companyName: 'First Shop', contactEmail: 'help@first.example.test', addressLines: ['Via 1', '36100 Vicenza'], websiteUrl: 'https://first.example.test' } }))
    const { token, orderId, requestId } = await asked()
    const page = await app.inject({ method: 'GET', url: `/api/r/${token}` })
    expect(page.json()).toMatchObject({ language: 'it', reviewUrl: 'https://first.example.test/pages/reviews', channelAsks: null, test: false })
    // Never the name, the address or the number of the order.
    expect(page.body).not.toMatch(/Marta|buyer\.example|T-\d/)
    expect(await check(token)).toMatchObject({ response: 'NONE', respondedAt: null })
    expect(await chats(orderId)).toEqual([])
    expect(await inside(() => db().reviewRequest.findUniqueOrThrow({ where: { id: requestId } }))).toMatchObject({ status: 'SCHEDULED' })
  })
  it('after either answer our own review mail ends the same way', async () => {
    const [happy, unhappy] = [await asked(), await asked()]
    await post(happy.token, 'positive')
    await post(unhappy.token, 'negative', { reason: 'SIZE', wish: 'SIZE', pressId: '1' })
    const read = (id: string) => inside(() => db().reviewRequest.findUniqueOrThrow({ where: { id }, select: { status: true, providerResponseCode: true, suppressedReason: true } }))
    expect(await read(unhappy.requestId)).toEqual(await read(happy.requestId))
    expect((await read(happy.requestId)).status).toBe('SKIPPED')
  })
  it('an order of Amazon keeps its own request, whatever the answer was', async () => {
    const { token, requestId } = await asked({ channel: 'AMAZON' })
    expect((await app.inject({ method: 'GET', url: `/api/r/${token}` })).json()).toMatchObject({ reviewUrl: null, channelAsks: 'AMAZON' })
    await post(token, 'negative', { reason: 'LATE', pressId: '1' })
    expect(await inside(() => db().reviewRequest.findUniqueOrThrow({ where: { id: requestId } }))).toMatchObject({ status: 'SCHEDULED' })
  })
  it('the link of a test mail shows the page of its business and writes nothing', async () => {
    expect((await app.inject({ method: 'GET', url: `/api/r/w.${SECOND}.__test__` })).json()).toMatchObject({ test: true, seller: null })
    expect((await post(`w.${SECOND}.__test__`, 'negative', { feedback: 'x' })).json()).toMatchObject({ testMode: true })
    expect((await app.inject({ method: 'GET', url: '/api/r/nobody' })).statusCode).toBe(404)
  })
})

describe('what stands in the chat', () => {
  it('the button that was pressed, the wish and the words, with an English line and the right topic', async () => {
    const { token, orderId } = await asked()
    await post(token, 'negative', { reason: 'SIZE', wish: 'SIZE', language: 'de', pressId: '1' })
    const [chat] = await chats(orderId)
    expect(chat).toMatchObject({ state: 'TO_ANSWER', unread: 1, topic: 'SIZE', channel: 'SHOPIFY', buyerName: 'Marta Prova' })
    expect(chat.messages[0]).toMatchObject({ direction: 'IN', route: 'EMAIL', body: 'Falsche Größe. Wunsch: Andere Größe.', bodyEn: 'Wrong size. What would help: Another size.' })
  })
  it('photos: cleaned, in the private store, opened by the team; without a store the page offers none', async () => {
    const sharp = (await import('sharp')).default
    const picture = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#336699' } }).jpeg().withExif({ IFD0: { Make: 'Phone' } }).toBuffer()
    const form = (parts: Array<{ name: string; value?: string; file?: Buffer; filename?: string }>) => {
      const edge = 'edge-of-test'
      const body = Buffer.concat([...parts.flatMap((part) => [Buffer.from(`--${edge}\r\nContent-Disposition: form-data; name="${part.name}"${part.filename ? `; filename="${part.filename}"\r\nContent-Type: image/jpeg` : ''}\r\n\r\n`), part.file ?? Buffer.from(part.value ?? ''), Buffer.from('\r\n')]), Buffer.from(`--${edge}--\r\n`)])
      return { headers: { 'content-type': `multipart/form-data; boundary=${edge}` }, payload: body }
    }
    h.store = true
    const { token, orderId } = await asked()
    expect((await app.inject({ method: 'GET', url: `/api/r/${token}` })).json().photos).toBe(3)
    const parts = [{ name: 'reason', value: 'BROKEN' }, { name: 'pressId', value: 'p' }, { name: 'photos', file: picture, filename: 'IMG 1.jpg' }, { name: 'photos', file: Buffer.from('not a picture'), filename: 'x.jpg' }]
    const answer = await app.inject({ method: 'POST', url: `/api/r/${token}/negative`, ...form(parts) })
    expect(answer.statusCode, answer.body).toBe(200)
    await app.inject({ method: 'POST', url: `/api/r/${token}/negative`, ...form(parts) }) // the same press again
    const [chat] = await chats(orderId)
    expect(chat.messages).toHaveLength(1)
    expect(chat.messages[0].files).toEqual([expect.objectContaining({ origin: 'BUYER', mime: 'image/jpeg', name: 'IMG 1.jpg', sourceRef: null, storageKey: expect.stringMatching(/^messages\//) })])
    expect([...h.files.keys()]).toEqual([chat.messages[0].files[0].storageKey])
    expect((await sharp([...h.files.values()][0]).metadata()).exif).toBeUndefined()
    const { openFile } = await import('../services/messages/message-files.js')
    expect((await inside(() => openFile(chat.messages[0].files[0].id))).headers['Content-Type']).toBe('image/jpeg')
    h.store = false
    expect((await app.inject({ method: 'GET', url: `/api/r/${token}` })).json().photos).toBe(0)
  })
})

describe('no more review mails', () => {
  const stop = (token: string, channel: string) => app.inject({ method: 'GET', url: `/api/email/unsubscribe?token=${encodeURIComponent(token)}&channel=${channel}&lang=de` })
  it('🔴 stopping one of our two review mails stops both; the page can take it back; a bounce stays', async () => {
    vi.stubEnv('NEXUS_UNSUBSCRIBE_SECRET', 'test-only'); vi.stubEnv('NEXUS_PUBLIC_LINK_SECRET', 'another-key')
    const { isEmailSuppressed, unsubscribeTokenFor, addSuppression } = await import('../services/reviews/email-suppression.service.js')
    const { orderId } = await asked()
    const { customerEmail: email } = await inside(() => db().order.findUniqueOrThrow({ where: { id: orderId } }))
    const answer = await stop(await inside(async () => unsubscribeTokenFor(email!)), 'review-sentiment-check')
    const page = new URL(answer.headers.location as string)
    expect(page.pathname).toBe('/unsubscribed')
    expect(page.searchParams.get('lang')).toBe('de')
    expect(page.href).not.toContain(encodeURIComponent(email!))
    for (const channel of ['review-sentiment-check', 'review-request']) expect((await inside(() => isEmailSuppressed(email!, channel))).suppressed).toBe(true)
    expect((await inside(() => isEmailSuppressed(email!, 'shipping'))).suppressed).toBe(false)

    const ticket = page.searchParams.get('t')!
    const read = await app.inject({ method: 'GET', url: `/api/r/mails/${ticket}` })
    expect(read.json()).toMatchObject({ off: true, address: expect.stringMatching(/^m•••\d@buyer\.example\.test$/) })
    expect((await app.inject({ method: 'POST', url: `/api/r/mails/${ticket.slice(0, -2)}xx` })).statusCode).toBe(404)
    expect((await inside(() => isEmailSuppressed(email!, 'review-request'))).suppressed).toBe(true)
    expect((await app.inject({ method: 'POST', url: `/api/r/mails/${ticket}` })).statusCode).toBe(200)
    expect((await inside(() => isEmailSuppressed(email!, 'review-request'))).suppressed).toBe(false)
    expect((await app.inject({ method: 'POST', url: `/api/r/mails/${ticket}` })).statusCode).toBe(200) // twice is once

    const { ticketOf } = await import('../services/outside/review-mails.service.js')
    const bounced = await inside(() => addSuppression({ email: email!, channel: 'review-request', source: 'BOUNCE_HARD' }))
    const other = await inside(async () => ticketOf(bounced.id!))
    expect((await app.inject({ method: 'POST', url: `/api/r/mails/${other}` })).statusCode).toBe(404)
    expect((await inside(() => isEmailSuppressed(email!, 'review-request'))).suppressed).toBe(true)
  })
  it('🔴 one stop holds for the mails that are queued already, whichever of the two the link came from; another business\'s mails go on', async () => {
    vi.stubEnv('NEXUS_UNSUBSCRIBE_SECRET', 'test-only'); vi.stubEnv('NEXUS_PUBLIC_LINK_SECRET', 'another-key')
    const { unsubscribeTokenFor } = await import('../services/reviews/email-suppression.service.js')
    const { sendReviewRequestEmail } = await import('../services/reviews/review-request-email.service.js')
    const { sendSentimentCheckEmail } = await import('../services/reviews/sentiment-check-email.service.js')
    await inside(() => db().brandSettings.create({ data: { companyName: 'Second Shop', contactEmail: 'help@second.example.test', addressLines: ['Street 1'] } }), SECOND)
    const both = (to: string) => [
      () => sendReviewRequestEmail({ to, customerName: null, channelOrderId: 'x', channel: 'SHOPIFY', marketplace: null, productName: null, productType: null, reviewUrl: null }),
      () => sendSentimentCheckEmail({ to, customerName: null, productName: null, baseUrl: 'https://web.example/r/x', channelOrderId: 'x' }),
    ]
    for (const channel of ['review-sentiment-check', 'review-request']) {
      const { orderId } = await asked()
      const { customerEmail: email } = await inside(() => db().order.findUniqueOrThrow({ where: { id: orderId } }))
      await stop(await inside(async () => unsubscribeTokenFor(email!)), channel)
      h.mails = []
      for (const send of both(email!)) expect(await inside(send)).toMatchObject({ ok: false, suppressed: true })
      expect(h.mails).toEqual([])
      for (const send of both(email!)) expect(await inside(send, SECOND)).toMatchObject({ ok: true })
      expect(h.mails).toHaveLength(2)
    }
    await inside(() => db().brandSettings.deleteMany({}), SECOND)
  })
  it('🔴 a link of the old kind still stops the mails, but offers no way back: for a long address it holds no secret, so anybody can write one', async () => {
    vi.stubEnv('NEXUS_UNSUBSCRIBE_SECRET', 'test-only'); vi.stubEnv('NEXUS_PUBLIC_LINK_SECRET', 'another-key')
    const { isEmailSuppressed } = await import('../services/reviews/email-suppression.service.js')
    const { orderId } = await asked()
    const email = 'somebody.with.a.long.address@buyer.example.test'
    await inside(() => db().order.update({ where: { id: orderId }, data: { customerEmail: email } }))
    const old = Buffer.from(email).toString('base64url').slice(0, 32)
    const page = new URL((await stop(old, 'review-request')).headers.location as string)
    expect(page.searchParams.get('failed')).toBeNull()
    expect((await inside(() => isEmailSuppressed(email, 'review-request'))).suppressed).toBe(true)
    expect(page.searchParams.get('t')).toBeNull()
  })
  it('a buyer of long ago is found too: everybody who ever got one of these mails', async () => {
    vi.stubEnv('NEXUS_UNSUBSCRIBE_SECRET', 'test-only'); vi.stubEnv('NEXUS_PUBLIC_LINK_SECRET', 'another-key')
    const { unsubscribeTokenFor } = await import('../services/reviews/email-suppression.service.js')
    const { orderId } = await asked()
    await inside(() => db().order.update({ where: { id: orderId }, data: { createdAt: new Date('2020-01-01') } }))
    await inside(() => db().order.createMany({ data: Array.from({ length: 1005 }, (_, i) => ({ channel: 'SHOPIFY', channelOrderId: `N-${i}`, status: 'DELIVERED', totalPrice: '1.00', customerName: 'x', customerEmail: `new${i}@buyer.example.test`, shippingAddress: {} })) as never }))
    const { customerEmail: email } = await inside(() => db().order.findUniqueOrThrow({ where: { id: orderId } }))
    expect(new URL((await stop(await inside(async () => unsubscribeTokenFor(email!)), 'review-request')).headers.location as string).searchParams.get('failed')).toBeNull()
  })
  it('a link we do not know leads to a page that says so, never to a line of code', async () => {
    const page = new URL((await stop('nobody', 'review-request')).headers.location as string)
    expect(Object.fromEntries(page.searchParams)).toEqual({ failed: '1', from: 'seller', lang: 'de' })
  })
})
