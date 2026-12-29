/**
 * Settings › Mail, the mailbox for the chats, from the press to the chat, and the card "What is left to set up" (Today): real doors on real
 * SQL (PGlite, production schema and policies, TWO businesses). The mail service is a made-up Resend; every name and address is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { FEATURES as F, PAGES as PG } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { MailAccount, mailWorld } from '../../../test-support/mail-account.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../lib/queue.js', async () => (await import('../../../test-support/fake-queue-module.js')).fakeQueueModule())
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const said = vi.hoisted(() => [] as unknown[])
vi.mock('../../../utils/logger.js', () => { const log = (...args: unknown[]) => { said.push(args) }; return { logger: { info: log, warn: log, error: log, debug: log } } })

import { rbacHook } from '../../../lib/auth/rbac-hook.js'
import { signStandardWebhook } from '../../cx/ingress/standard-webhooks.js'
import { mailDomain, readsMails } from '../../messages/sources/mail/own-box.js'
import { setupLater, setupLeft } from '../../setup-left/setup-left.service.js'
import { internet } from './mailbox.service.js'
import { mailSetupTick } from './mail-watch.service.js'

type Json = any
const SECOND = 'test_box_second'
const KEY = 're_Full_0123456789abcdefghij', OTHER_KEY = 're_Second_0123456789abcdefgh'
const context = (workspaceId: string, actorUserId: string | null = null) => ({ workspaceId, actorUserId, membershipId: null, roleKeys: ['OWNER'] })
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace(context(workspaceId), work)
const db = () => database.client
let app: FastifyInstance, first: MailAccount, second: MailAccount, n = 0

async function door(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: object, more: { owner?: boolean; second?: boolean } = {}): Promise<{ status: number; body: Json; raw: string }> {
  const answer = await app.inject({ method, url, ...(body ? { payload: body } : {}), headers: { ...(more.owner === false ? { 'x-not-owner': '1' } : {}), ...(more.second ? { 'x-second': '1' } : {}) } })
  return { status: answer.statusCode, body: answer.json(), raw: answer.payload }
}
const MAIL = '/api/settings/mail'
const view = async (more = {}) => (await door('GET', MAIL, undefined, more)).body.mail
const row = (workspaceId = LEGACY_WORKSPACE_ID) => inside(() => db().businessMail.findFirst(), workspaceId)
async function mailsWork(account = first, key = KEY, domain = 'post.shop.example', more: { second?: boolean } = {}) {
  await door('PUT', `${MAIL}/key`, { key }, more); await door('PUT', `${MAIL}/domain`, { name: domain }, more)
  account.see(domain, { sending: true }); await door('POST', `${MAIL}/look`, {}, more)
  expect((await door('POST', `${MAIL}/test`, {}, more)).body.mail.step).toBe('ON')
}
async function boxWorks(account = first, domain = 'post.shop.example', more: { second?: boolean } = {}) {
  expect((await door('POST', `${MAIL}/box`, {}, more)).status).toBe(200)
  account.see(domain, { sending: true, receiving: true }); await door('POST', `${MAIL}/look`, {}, more)
}
/** The mail service knocks. */
async function knock(business: string | null, secret: string, event: unknown): Promise<{ status: number; body: Json }> {
  const id = `msg-${++n}`, time = Math.floor(Date.now() / 1000), body = JSON.stringify(event)
  const answer = await app.inject({ method: 'POST', url: `/api/webhooks/mail/resend${business === null ? '' : `/${business}`}`, payload: body, headers: { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': String(time), 'svix-signature': signStandardWebhook(id, time, body, secret) } })
  return { status: answer.statusCode, body: answer.json() }
}
function letter(account: MailAccount, to: string, words: string): object {
  const id = `email-${++n}`
  account.received.set(id, { object: 'email', id, from: 'Anna <anna@buyer.example>', to: [to], subject: 'Hello', text: words, html: null, headers: {}, reply_to: [], received_for: [to], message_id: `<${id}@mail.example>`, created_at: new Date().toISOString(), attachments: [] })
  return { type: 'email.received', created_at: new Date().toISOString(), data: { email_id: id, from: 'anna@buyer.example', to: [to], received_for: [to], subject: 'Hello' } }
}
const words = (workspaceId = LEGACY_WORKSPACE_ID) => inside(async () => (await db().buyerMessage.findMany({ where: { direction: 'IN' }, orderBy: { createdAt: 'asc' } })).map((m) => m.body), workspaceId)
const shop = (workspaceId = LEGACY_WORKSPACE_ID, status = 'connected') => inside(() => db().channelConnection.create({ data: { channelType: 'SHOPIFY', isActive: true, authStatus: status, displayName: 'My shop', accountLabel: 'My shop', externalAccountId: `shop-${++n}` } as never }), workspaceId)

beforeAll(async () => {
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-box' } })
  await db().userProfile.create({ data: { id: 'person', email: 'me@shop.example', displayName: 'Me' } as never })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    if (request.url.startsWith('/api/webhooks/')) return done()
    request.__sessionLoaded = true
    request.authUser = { id: 'person', email: 'me@shop.example' } as never
    request.__rbacResolved = { isOwner: !request.headers['x-not-owner'], permissions: new Set([PG.dashboard, F.settingsView, F.settingsWorkspaceEdit, F.messagesView, F.messagesManage]) } as never
    withWorkspace(context(request.headers['x-second'] ? SECOND : LEGACY_WORKSPACE_ID), done)
  })
  app.addHook('preHandler', rbacHook)
  for (const file of ['mail-settings', 'mail-inbound', 'message-sources', 'today']) await app.register((await import(`../../../routes/${file}.routes.ts`)).default, { prefix: '/api' })
  await app.ready()
}, 240_000)
afterAll(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); await app?.close(); await database?.close() }, 30_000)

beforeEach(async () => {
  said.length = 0
  vi.unstubAllEnvs()
  for (const [name, value] of Object.entries({
    NEXUS_RBAC_MODE: 'enforce', NEXUS_CREDENTIAL_ENC_KEY: Buffer.alloc(32, 7).toString('base64'), NEXUS_KMS_KEY_ID: '', NEXUS_PUBLIC_API_URL: 'https://api.nexus.example',
    NEXUS_ENABLE_OUTBOUND_EMAILS: 'true', RESEND_API_KEY: 're_x', NEXUS_EMAIL_FROM: '', NEXUS_EMAIL_DOMAINS: '', NEXUS_ENABLE_INBOUND_MAIL: '', NEXUS_MESSAGES_MAIL_DOMAIN: '', RESEND_WEBHOOK_SECRET: '',
  })) vi.stubEnv(name, value)
  first = new MailAccount('first', { [KEY]: 'full' }); second = new MailAccount('second', { [OTHER_KEY]: 'full' })
  vi.stubGlobal('fetch', mailWorld(first, second))
  internet.mailServers = async () => []
  for (const workspaceId of [LEGACY_WORKSPACE_ID, SECOND]) await inside(async () => {
    await db().businessMail.deleteMany(); await db().notification.deleteMany(); await db().buyerThread.deleteMany(); await db().messageSource.deleteMany(); await db().channelConnection.deleteMany(); await db().dashboardLayout.deleteMany(); await db().brandSettings.deleteMany()
    await db().webhookEvent.updateMany({ where: { channel: 'MAIL' }, data: { archivedAt: new Date(), nextAttemptAt: null } })
    await db().brandSettings.create({ data: { companyName: 'A Shop', contactEmail: workspaceId === SECOND ? 'hello@second.example' : 'hello@shop.example', addressLines: ['Street 1', '12345 Town'] } })
  }, workspaceId)
})

describe('one press makes the receiving side', () => {
  it('🔴 not before the own mails work; then domain and webhook at the mail service, one line to copy, and Nexus looks until it is there', async () => {
    expect((await door('POST', `${MAIL}/box`, {})).body.error).toBe('First your own mails must work.')
    await mailsWork()
    expect([(await view()).box.step, await inside(() => readsMails()), await inside(() => mailDomain())]).toEqual(['START', false, null])
    const made = await door('POST', `${MAIL}/box`, {})
    expect([made.status, made.body.mail.box.step, made.body.mail.box.domain, made.body.mail.box.lines.map((l: Json) => [l.type, l.name, l.whole, l.priority])]).toEqual([200, 'LINES', 'post.shop.example', [['MX', 'post', 'post.shop.example', 10]]])
    expect(first.hooks.map((h) => [h.endpoint, h.events])).toEqual([[`https://api.nexus.example/api/webhooks/mail/resend/${LEGACY_WORKSPACE_ID}`, ['email.received', 'email.bounced']]])
    // The line is not there yet: nothing is read, and the mails that leave go on.
    expect([await inside(() => readsMails()), made.body.mail.step]).toEqual([false, 'ON'])
    first.see('post.shop.example', { sending: true, receiving: true })
    expect(await inside(() => mailSetupTick())).toBe('ready')
    expect([(await view()).box.step, await inside(() => readsMails()), await inside(() => mailDomain()), await inside(() => readsMails(), SECOND)]).toEqual(['READY', true, 'post.shop.example', false])
    expect((await inside(() => db().notification.findMany())).map((b) => b.title)).toEqual(['Your mailbox for the chats works'])
  })
  it('🔴 the secret of the webhook is kept closed: in no answer, no log and no history', async () => {
    await mailsWork(); await boxWorks()
    const secret = first.hooks[0].signing_secret, kept = (await row())!.boxHookSecret!
    const audits = await inside(() => db().auditLog.findMany({ where: { entityId: 'mail' } }))
    expect(kept.startsWith('v1:')).toBe(true)
    for (const text of [(await door('GET', MAIL)).raw, JSON.stringify(said), JSON.stringify(audits)]) { expect(text).not.toContain(secret); expect(text).not.toContain(kept) }
  })
  it('🔴 never the main domain, and never a part that has mailboxes: their mails would be lost', async () => {
    await mailsWork(first, KEY, 'shop.example')
    expect((await door('POST', `${MAIL}/box`, {})).body.mail.box.domain).toBe('in.shop.example')
    expect(first.domains.map((d) => [d.name, d.capabilities.receiving])).toEqual([['shop.example', 'disabled'], ['in.shop.example', 'enabled']])
    internet.mailServers = async (domain) => (domain === 'post.second.example' ? ['mx.their-mailbox.example'] : [])
    await mailsWork(second, OTHER_KEY, 'post.second.example', { second: true })
    expect((await door('POST', `${MAIL}/box`, {}, { second: true })).body.mail.box.domain).toBe('in.second.example')
  })
  it('🔴 the internet does not say who gets the mails of that part: then it is not taken either', async () => {
    await mailsWork()
    internet.mailServers = async () => null
    expect((await door('POST', `${MAIL}/box`, {})).body.mail.box.domain).toBe('in.shop.example')
  })
  it('🔴 two presses at once, and a press again: one domain, one webhook', async () => {
    await mailsWork()
    const answers = await Promise.all([door('POST', `${MAIL}/box`, {}), door('POST', `${MAIL}/box`, {})])
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409])
    expect((await door('POST', `${MAIL}/box`, {})).status).toBe(200)
    expect([first.domains.length, first.hooks.length]).toEqual([1, 1])
  })
  it('a no of the mail service leaves nothing half done: the next press works', async () => {
    await mailsWork()
    first.fault = { status: 403, message: 'Your plan includes 1 domain. Upgrade to add more. re_secretlooking' }
    const no = await door('POST', `${MAIL}/box`, {})
    expect([no.status, no.body.error]).toEqual([502, 'Resend said no: “Your plan includes 1 domain. Upgrade to add more. …” Nothing was changed here.'])
    expect((await row())!.boxHookId).toBeNull()
    first.fault = null
    expect((await door('POST', `${MAIL}/box`, {})).status).toBe(200)
  })
  it('a new key of the same account keeps the mailbox; one of another account takes it away', async () => {
    await mailsWork(); await boxWorks()
    first.keys = { re_New_0123456789abcdefghijkl: 'full' }
    expect((await door('PUT', `${MAIL}/key`, { key: 're_New_0123456789abcdefghijkl' })).body.mail.box.step).toBe('READY')
    expect(first.hooks).toHaveLength(1)
    await door('PUT', `${MAIL}/key`, { key: OTHER_KEY })
    expect([(await view()).box.step, await inside(() => readsMails())]).toEqual(['FIRST', false])
  })
})

describe('a mail of a buyer', () => {
  async function addressOf(more: { second?: boolean } = {}): Promise<string> {
    await shop(more.second ? SECOND : LEGACY_WORKSPACE_ID)
    const { sources } = (await door('GET', '/api/messages/sources', undefined, more)).body
    const mine = sources.find((s: Json) => s.kind === 'SHOP_MAIL')
    const set = await door('POST', '/api/messages/sources', { kind: 'SHOP_MAIL', connectionId: mine.connectionId }, more)
    expect(set.status).toBe(200)
    return set.body.source.address
  }
  it('🔴 comes in by the door of its business, is read with the key of its business, and stands in the chat', async () => {
    await mailsWork(); await boxWorks()
    const address = await addressOf()
    expect(address).toMatch(/^shop-[0-9a-f]{10}@post\.shop\.example$/)
    const answer = await knock(LEGACY_WORKSPACE_ID, first.hooks[0].signing_secret, letter(first, address, 'Where is my parcel?'))
    expect([answer, await words()]).toEqual([{ status: 200, body: { received: true, used: true } }, ['Where is my parcel?']])
    vi.stubEnv('NEXUS_ENABLE_INBOUND_MAIL', '0')
    await knock(LEGACY_WORKSPACE_ID, first.hooks[0].signing_secret, letter(first, address, 'It waits'))
    expect([await words(), (await view()).box.held]).toEqual([['Where is my parcel?'], 'The server does not allow it.'])
  })
  it('🔴 another business cannot write into this one, not with its own secret and not through our door', async () => {
    await mailsWork(); await boxWorks()
    const address = await addressOf()
    await mailsWork(second, OTHER_KEY, 'post.second.example', { second: true }); await boxWorks(second, 'post.second.example', { second: true })
    const theirs = second.hooks[0].signing_secret
    expect((await knock(LEGACY_WORKSPACE_ID, theirs, letter(second, address, 'forged'))).status).toBe(401)
    expect(await knock(SECOND, theirs, letter(second, address, 'forged'))).toEqual({ status: 200, body: { received: true, used: false } })
    expect([await words(), await words(SECOND)]).toEqual([[], []])
    expect(JSON.stringify(said)).not.toContain('anna@buyer.example')
  })
  it('🔴 a mail that only the account of the server knows cannot be called in by the door of a business', async () => {
    await mailsWork(); await boxWorks()
    const address = await addressOf()
    // The server has an account of its own, and a mail of somebody else lies in it.
    vi.stubEnv('RESEND_API_KEY', OTHER_KEY)
    await knock(LEGACY_WORKSPACE_ID, first.hooks[0].signing_secret, letter(second, address, 'Not for you'))
    expect(await words()).toEqual([])
  })
  it('a business without a mailbox, or one that does not exist: closed', async () => {
    expect((await knock(SECOND, `whsec_${Buffer.from('x').toString('base64')}`, { type: 'email.received' })).status).toBe(503)
    expect((await knock('nobody', `whsec_${Buffer.from('x').toString('base64')}`, { type: 'email.received' })).status).toBe(503)
    expect((await knock('..%2f..', `whsec_${Buffer.from('x').toString('base64')}`, { type: 'email.received' })).status).toBe(404)
  })
  it('the way of the server goes on beside it, for a business that made none', async () => {
    const secret = `whsec_${Buffer.from('the secret of the server').toString('base64')}`
    for (const [name, value] of Object.entries({ RESEND_WEBHOOK_SECRET: secret, NEXUS_ENABLE_INBOUND_MAIL: '1', NEXUS_MESSAGES_MAIL_DOMAIN: 'in.house.example', RESEND_API_KEY: KEY })) vi.stubEnv(name, value)
    const address = await addressOf({ second: true })
    expect(address.endsWith('@in.house.example')).toBe(true)
    await knock(null, secret, letter(first, address, 'By the server'))
    expect(await words(SECOND)).toEqual(['By the server'])
  })
})

describe('the card "What is left to set up"', () => {
  const card = async (more = {}) => (await door('GET', '/api/today/setup', undefined, more)).body
  it('🔴 one next step at a time, in this order: what is broken, the company, the mails, the mailbox; and gone when all is done', async () => {
    const ebay = await inside(() => db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, authStatus: 'needs_reauth', displayName: 'My eBay', externalAccountId: 'e' } as never }))
    await shop(); await inside(() => db().brandSettings.updateMany({ data: { companyName: null, addressLines: [] } }))
    const seen: string[] = []
    const next = async () => { const { next: now, left } = await card(); seen.push(now ? `${left} ${now.title} [${now.button.label} ${now.button.href}]` : `${left} -`) }
    await next(); await inside(() => db().channelConnection.update({ where: { id: ebay.id }, data: { authStatus: 'connected' } }))
    await next(); await inside(() => db().brandSettings.updateMany({ data: { companyName: 'A Shop', addressLines: ['Street 1', '12345 Town'] } }))
    await next(); await door('PUT', `${MAIL}/key`, { key: KEY })
    await next(); await door('PUT', `${MAIL}/domain`, { name: 'post.shop.example' })
    await next(); first.see('post.shop.example', { sending: true }); await door('POST', `${MAIL}/look`, {})
    await next(); await door('POST', `${MAIL}/test`, {})
    await next(); await door('POST', `${MAIL}/box`, {})
    await next(); first.see('post.shop.example', { sending: true, receiving: true }); await door('POST', `${MAIL}/look`, {})
    await next()
    const { sources } = (await door('GET', '/api/messages/sources')).body, mine = sources.find((s: Json) => s.kind === 'SHOP_MAIL')
    const { source } = (await door('POST', '/api/messages/sources', { kind: 'SHOP_MAIL', connectionId: mine.connectionId })).body
    await knock(LEGACY_WORKSPACE_ID, first.hooks[0].signing_secret, letter(first, source.address, 'Hello'))
    await next()
    expect(seen).toEqual([
      '4 Sign in at eBay again [Sign in /channels]', '3 Say who your company is [Fill it in /settings/company]', '2 Let Nexus send your mails [Set it up /settings/mail]', '2 Say where your mails come from [Go on /settings/mail]',
      '2 Put the mail lines in [Show the lines /settings/mail]', '2 Try your mails [Send a test /settings/mail]', '1 Let the words of your buyers in [Set it up /settings/mail#mailbox]', '1 Put the line of the mailbox in [Show the line /settings/mail#mailbox]',
      '1 Let the words of your buyers in [Go on /settings/mail#mailbox]', '0 -',
    ])
  }, 60_000)
  it('🔴 only an owner sees it; "Later" hides it for a week, only for the one who pressed', async () => {
    expect([(await card({ owner: false })).next, (await door('POST', '/api/today/setup/later', {}, { owner: false })).status]).toEqual([null, 403])
    expect((await card()).next.id).toBe('mail')
    const now = new Date()
    expect((await door('POST', '/api/today/setup/later', {})).status).toBe(200)
    expect([(await card()).next, (await inside(() => setupLeft('somebody else'))).next?.id, (await card({ second: true })).next?.id]).toEqual([null, 'mail', 'mail'])
    expect([(await inside(() => setupLeft('person', new Date(now.getTime() + 6 * 86_400_000)))).next, (await inside(() => setupLeft('person', new Date(now.getTime() + 8 * 86_400_000)))).next?.id]).toEqual([null, 'mail'])
    // The order of the parts of Today stays as this person left it.
    await inside(() => db().dashboardLayout.updateMany({ data: { widgetOrder: ['week'] } })); await inside(() => setupLater('person'))
    expect((await inside(() => db().dashboardLayout.findFirst()))!.widgetOrder).toEqual(['week'])
  })
  it('a server that sends by its own lines needs no key here; a server that stops all mails does not ask for one', async () => {
    first.add('house.example'); first.see('house.example', { sending: true })
    vi.stubEnv('RESEND_API_KEY', KEY); vi.stubEnv('NEXUS_EMAIL_FROM', 'mail@house.example')
    expect(await card()).toEqual({ next: null, left: 0 })
    vi.stubEnv('RESEND_API_KEY', 're_x'); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', '0')
    expect(await card()).toEqual({ next: null, left: 0 })
  })
})
