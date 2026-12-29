/**
 * Settings › Mail, through its real doors on real SQL (PGlite, production schema and policies, TWO businesses). The mail service is a
 * made-up Resend behind `fetch` (test-support/mail-account.ts). Every key, name and address is invented; no mail leaves.
 *
 * The first part is the promise of the release: before anybody presses, everything is as it was with the lines of the server, a real key of
 * a server included, and a business without a press never uses the service of another one.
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
const said = vi.hoisted(() => [] as unknown[])
vi.mock('../../../utils/logger.js', () => { const log = (...args: unknown[]) => { said.push(args) }; return { logger: { info: log, warn: log, error: log, debug: log } } })

import { rbacHook } from '../../../lib/auth/rbac-hook.js'
import { autoBuyerMailsOn, buyerMailsByThemselves, mailsHeldWords, mailsLeave, pressedMailsLeave, sendEmail, sendsAs } from '../../email/transport.js'
import { businessThatMailsFor, loginMailsLeave, mailsLeaveFor } from '../../email/mail-service.js'
import { runReviewMailerOnce } from '../../../jobs/review-request-mailer.job.js'
import { listHistory } from '../../change-history/history.service.js'
import { internet } from './mailbox.service.js'
import { mailSetupTick } from './mail-watch.service.js'
import { wholeName } from './mail-row.js'
import { suggestedDomain } from './mail-setup.service.js'

type Json = any
const SECOND = 'test_mail_second'
const KEY = 're_Full_0123456789abcdefghij', OTHER_KEY = 're_Second_0123456789abcdefgh', SENDS_ONLY = 're_Sends_0123456789abcdefgh'
const STAND_IN = 're_x'
const context = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] })
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace(context(workspaceId), work)
const db = () => database.client
let app: FastifyInstance, first: MailAccount, second: MailAccount

type Who = 'owner' | 'manager' | 'reader'
const RIGHTS: Record<Who, string[]> = { owner: [], manager: [F.settingsView, F.settingsWorkspaceEdit], reader: [F.settingsView] }
async function door(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: object, more: { who?: Who; second?: boolean } = {}): Promise<{ status: number; body: Json; raw: string }> {
  const answer = await app.inject({ method, url: `/api/settings/mail${path}`, ...(body ? { payload: body } : {}), headers: { 'x-who': more.who ?? 'owner', ...(more.second ? { 'x-second': '1' } : {}) } })
  return { status: answer.statusCode, body: answer.json(), raw: answer.payload }
}
const view = async (more = {}) => (await door('GET', '', undefined, more)).body.mail
const row = (workspaceId = LEGACY_WORKSPACE_ID) => inside(() => db().businessMail.findFirst(), workspaceId)

/** From nothing to "it sends", as a person does it. */
async function setUp(account = first, key = KEY, more: { second?: boolean } = {}, domain = more.second ? 'post.second.example' : 'post.shop.example') {
  expect((await door('PUT', '/key', { key }, more)).status).toBe(200)
  expect((await door('PUT', '/domain', { name: domain }, more)).status).toBe(200)
  account.see(domain, { sending: true })
  await door('POST', '/look', {}, more)
  const test = await door('POST', '/test', {}, more)
  expect([test.status, test.body.mail.step]).toEqual([200, 'ON'])
}

beforeAll(async () => {
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-mail' } })
  await db().userProfile.create({ data: { id: 'person', email: 'me@shop.example', displayName: 'Me' } as never })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    request.__sessionLoaded = true
    const who = String(request.headers['x-who']) as Who
    request.authUser = { id: 'person', email: 'me@shop.example' } as never
    request.__rbacResolved = { isOwner: who === 'owner', permissions: new Set([PG.settings, ...RIGHTS[who]]) } as never
    withWorkspace(context(request.headers['x-second'] ? SECOND : LEGACY_WORKSPACE_ID), done)
  })
  app.addHook('preHandler', rbacHook)
  await app.register((await import('../../../routes/mail-settings.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 240_000)
afterAll(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); await app?.close(); await database?.close() }, 30_000)

beforeEach(async () => {
  said.length = 0
  vi.unstubAllEnvs()
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.stubEnv('NEXUS_CREDENTIAL_ENC_KEY', Buffer.alloc(32, 7).toString('base64')); vi.stubEnv('NEXUS_KMS_KEY_ID', ''); vi.stubEnv('NEXUS_PUBLIC_API_URL', 'https://api.nexus.example')
  // What live has today: the switch is on, the key is a stand-in of four letters, and there is no sender address.
  vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', STAND_IN); vi.stubEnv('NEXUS_EMAIL_FROM', ''); vi.stubEnv('NEXUS_EMAIL_DOMAINS', ''); vi.stubEnv('NEXUS_ENABLE_AUTO_BUYER_MAILS', '')
  vi.stubEnv('NEXUS_ENABLE_SHEET_MAIL', ''); vi.stubEnv('NEXUS_ENABLE_INBOUND_MAIL', ''); vi.stubEnv('NEXUS_MESSAGES_MAIL_DOMAIN', ''); vi.stubEnv('NEXUS_WEB_URL', 'https://nexus.example')
  first = new MailAccount('first', { [KEY]: 'full', [SENDS_ONLY]: 'sending' }); second = new MailAccount('second', { [OTHER_KEY]: 'full' })
  vi.stubGlobal('fetch', mailWorld(first, second))
  internet.mailServers = async () => []
  for (const workspaceId of [LEGACY_WORKSPACE_ID, SECOND]) await inside(async () => {
    await db().businessMail.deleteMany(); await db().notification.deleteMany(); await db().messageSource.deleteMany()
    await db().reviewRequest.deleteMany(); await db().order.deleteMany(); await db().brandSettings.deleteMany()
    await db().brandSettings.create({ data: { companyName: workspaceId === SECOND ? 'Second Shop' : 'First Shop', contactEmail: workspaceId === SECOND ? 'hello@second.example' : 'hello@shop.example', addressLines: ['Street 1', '12345 Town'] } })
  }, workspaceId)
})
const mail = { to: 'someone@else.example', subject: 's', text: 't' }

describe('before anybody presses: everything is as it was', () => {
  it('🔴 live as it is today (a stand-in for a key, no sender): no mail can leave, nothing is asked at the mail service, no row is made', async () => {
    expect(await inside(async () => [await mailsLeave(), await mailsHeldWords(), await autoBuyerMailsOn(), await pressedMailsLeave('NEXUS_ENABLE_SHEET_MAIL')])).toEqual([false, 'No mail can leave yet. An owner sets it up in Settings › Mail.', false, false])
    expect((await inside(() => sendEmail(mail))).ok).toBe(false)
    const page = await view()
    expect([page.step, page.server, page.key, page.startedAt, page.buyers.on, page.box.step]).toEqual(['KEY', { sends: false, from: null }, { set: false, refused: false }, null, false, 'FIRST'])
    expect(await inside(() => mailSetupTick())).toBe('nothing to look at')
    expect([first.calls.filter((c) => c !== 'POST /emails'), first.mails, await row()]).toEqual([[], [], null])
  })
  it('🔴 a server with a real key goes on word for word: its address, its lines, also for a business that never pressed', async () => {
    first.add('house.example'); first.see('house.example', { sending: true })
    vi.stubEnv('RESEND_API_KEY', KEY); vi.stubEnv('NEXUS_EMAIL_FROM', 'mail@house.example')
    for (const workspaceId of [LEGACY_WORKSPACE_ID, SECOND]) await inside(async () => {
      expect([await mailsLeave(), await mailsHeldWords(), await autoBuyerMailsOn(), await pressedMailsLeave('NEXUS_ENABLE_SHEET_MAIL')]).toEqual([true, null, false, false])
      expect(await sendsAs('"Shop" <hello@shop.example>')).toEqual({ from: '"Shop" <mail@house.example>', replyTo: 'hello@shop.example' })
      expect((await sendEmail(mail)).ok).toBe(true)
    }, workspaceId)
    expect(first.mails.map((m) => m.from)).toEqual(['Nexus <mail@house.example>', 'Nexus <mail@house.example>'])
  })
  it('🔴 half way (the key and the domain are in, nobody pressed the test) the lines of the server still count', async () => {
    first.add('house.example'); first.see('house.example', { sending: true })
    vi.stubEnv('RESEND_API_KEY', KEY); vi.stubEnv('NEXUS_EMAIL_FROM', 'mail@house.example')
    await door('PUT', '/key', { key: KEY }); await door('PUT', '/domain', { name: 'post.shop.example' }); first.see('post.shop.example', { sending: true }); await door('POST', '/look', {})
    expect((await view()).step).toBe('TEST')
    await inside(() => sendEmail(mail))
    expect(first.mails.map((m) => m.from)).toEqual(['Nexus <mail@house.example>'])
  })
})

describe('the key', () => {
  it('🔴 it is asked at the mail service first, kept closed, and stands in no answer, no log and no history', async () => {
    const from = new Date(), saved = await door('PUT', '/key', { key: `  ${KEY}\n` })
    expect([saved.status, saved.body.mail.step, saved.body.mail.key, first.calls]).toEqual([200, 'DOMAIN', { set: true, refused: false }, ['GET /domains']])
    const kept = await row()
    expect([kept!.credentials!.startsWith('v1:'), kept!.credentials!.includes(KEY), kept!.credentialsKeyId]).toEqual([true, false, 'env'])
    const history = await inside(() => listHistory({} as never, { can: () => true, seesMoney: true, userId: 'person' } as never))
    const audits = await inside(() => db().auditLog.findMany({ where: { entityId: 'mail', createdAt: { gte: from } } }))
    expect(audits).toHaveLength(1)
    for (const text of [saved.raw, (await door('GET', '')).raw, JSON.stringify(said), JSON.stringify(audits), JSON.stringify(history)]) { expect(text).not.toContain(KEY); expect(text).not.toContain(kept!.credentials!) }
    expect(JSON.stringify(history)).toContain('Mail')
  })
  it.each([
    ['nothing', '', 400, /Paste the key first/], ['another kind of key', 'sk_live_0123456789abcdefghij', 400, /start with re_/], ['cut short in the middle', 're_abc…0123456789abcdefg', 400, /cut short/], ['a stand-in', 're_1234', 400, /too short/],
    ['one the service does not know', 're_Unknown_0123456789abcdefg', 409, /does not take this key/], ['one that may only send', SENDS_ONLY, 409, /can only send/],
  ])('🔴 %s: a plain sentence, and nothing is saved', async (_name, key, status, words) => {
    const answer = await door('PUT', '/key', { key })
    expect([answer.status, await row()]).toEqual([status, null])
    expect(answer.body.error).toMatch(words)
    if (key.length > 10) { expect(answer.raw).not.toContain(key); expect(JSON.stringify(said)).not.toContain(key) }
  })
  it('no answer of the service: nothing is saved, and its raw words are not shown', async () => {
    first.fault = 'silent'
    expect(await door('PUT', '/key', { key: KEY })).toMatchObject({ status: 502, body: { error: 'Resend gave no answer. Try again in some minutes.' } })
    first.fault = { status: 429, name: 'rate_limit_exceeded' }
    expect((await door('PUT', '/key', { key: KEY })).body.error).toContain('wait a moment')
    expect(await row()).toBeNull()
  })
  it('🔴 who may look may not save: the right of Settings › Company is needed', async () => {
    expect((await door('GET', '', undefined, { who: 'reader' })).status).toBe(200)
    for (const [method, path] of [['PUT', '/key'], ['DELETE', '/key'], ['PUT', '/domain'], ['POST', '/look'], ['POST', '/test'], ['POST', '/stop'], ['PUT', '/buyers'], ['POST', '/box'], ['PUT', '/sender']] as const) expect([path, (await door(method, path, { key: KEY, on: true }, { who: 'reader' })).status]).toEqual([path, 403])
    expect([await row(), first.calls]).toEqual([null, []])
    expect((await door('PUT', '/key', { key: KEY }, { who: 'manager' })).status).toBe(200)
  })
})

describe('the domain and its lines', () => {
  beforeEach(async () => { await door('PUT', '/key', { key: KEY }) })
  it('🔴 Nexus names one made of the address of the company, finds the one that is there, and makes it only once', async () => {
    expect((await view()).suggestion).toBe('post.shop.example')
    first.add('old.shop.example')
    const listed = await door('GET', '/domains')
    expect(listed.body.domains).toEqual([{ name: 'old.shop.example', ready: false }])
    await door('PUT', '/domain', { name: 'old.shop.example' }); await door('PUT', '/domain', { name: 'https://Post.Shop.example/' }); await door('PUT', '/domain', { name: 'post.shop.example' })
    expect(first.domains.map((d) => d.name)).toEqual(['old.shop.example', 'post.shop.example'])
  })
  it('🔴 the lines to copy are those for sending, each with its whole name; the rest of the service (counting clicks) is left out', async () => {
    first.connect = { name: 'Cloudflare', url: 'https://dash.example/connect' }
    const page = (await door('PUT', '/domain', { name: 'post.shop.example' })).body.mail
    expect([page.step, page.connect, page.lines.map((l: Json) => [l.type, l.name, l.whole, l.priority, l.state])]).toEqual(['LINES', { name: 'Cloudflare', url: 'https://dash.example/connect' }, [
      ['MX', 'send.post', 'send.post.shop.example', 10, 'OPEN'], ['TXT', 'send.post', 'send.post.shop.example', null, 'OPEN'], ['TXT', 'resend._domainkey.post', 'resend._domainkey.post.shop.example', null, 'OPEN'],
    ]])
  })
  it('🔴 it looks by itself until they are there, rings once for the person, and starts nothing', async () => {
    await door('PUT', '/domain', { name: 'post.shop.example' })
    expect(await inside(() => mailSetupTick())).toBe('looked')
    expect((await view()).step).toBe('LINES')
    first.see('post.shop.example', { sending: true })
    expect([await inside(() => mailSetupTick()), await inside(() => mailSetupTick())]).toEqual(['ready', 'looked today'])
    const bells = await inside(() => db().notification.findMany())
    expect(bells.map((b) => [b.userId, b.title, b.href])).toEqual([['person', 'Your mail lines are right', '/settings/mail']])
    const page = await view()
    expect([page.step, page.startedAt, first.mails, await inside(() => mailsLeave())]).toEqual(['TEST', null, [], false])
  })
  it('what the service gave up on after three days is started again; after two weeks without a press Nexus stops', async () => {
    await door('PUT', '/domain', { name: 'post.shop.example' })
    first.domains[0].status = 'failed'; first.calls.length = 0
    await inside(() => mailSetupTick())
    expect(first.calls.filter((c) => c.endsWith('/verify'))).toHaveLength(1)
    first.domains[0].status = 'pending'; first.calls.length = 0
    await inside(() => mailSetupTick())
    expect(first.calls.filter((c) => c.endsWith('/verify'))).toHaveLength(0)
    await inside(() => db().businessMail.updateMany({ data: { lookUntil: new Date(Date.now() - 1000) } })); first.calls.length = 0
    expect([await inside(() => mailSetupTick()), first.calls, (await view()).looksUntil]).toEqual(['two weeks are over', [], null])
    expect((await door('POST', '/look', {})).body.mail.looksUntil).not.toBeNull()
  })
  it('a domain of a free provider, or none at all, is refused in words', async () => {
    for (const [name, words] of [['gmail.com', /not yours/], ['resend.dev', /not yours/], ['shop', /not a domain/], ['', /not a domain/]] as const) expect((await door('PUT', '/domain', { name })).body.error).toMatch(words)
    expect(first.domains).toEqual([])
    await inside(() => db().brandSettings.updateMany({ data: { contactEmail: 'shop@gmail.test', websiteUrl: 'https://www.Shop-Site.example/it' } }))
    expect(await inside(() => suggestedDomain())).toBe('post.shop-site.example')
    await inside(() => db().brandSettings.updateMany({ data: { contactEmail: 'shop@gmail.test', websiteUrl: 'https://my.myshopify.com' } }))
    expect(await inside(() => suggestedDomain())).toBeNull()
  })
  it('the whole name, whatever the service leaves out', () => {
    expect([wholeName('send', 'shop.example'), wholeName('send.post', 'post.shop.example'), wholeName('send', 'post.shop.example'), wholeName('post', 'post.shop.example'), wholeName('@', 'shop.example'), wholeName('send.shop.example.', 'shop.example'), wholeName('send', 'shop.co.uk')])
      .toEqual(['send.shop.example', 'send.post.shop.example', 'send.post.shop.example', 'post.shop.example', 'shop.example', 'send.shop.example', 'send.shop.co.uk'])
  })
})

describe('the test, and from then on', () => {
  it('🔴 one mail to the person who presses; only then the business sends, from its own address, with its own key', async () => {
    await door('PUT', '/key', { key: KEY }); await door('PUT', '/domain', { name: 'post.shop.example' })
    expect((await door('POST', '/test', {})).body.error).toMatch(/not seen the lines yet/)
    first.see('post.shop.example', { sending: true }); await door('POST', '/look', {})
    const test = await door('POST', '/test', {})
    expect([test.status, test.body.test, test.body.mail.step]).toEqual([200, { to: 'me@shop.example', started: true }, 'ON'])
    expect(first.mails.map((m) => [m.from, m.to, m.key])).toEqual([['Nexus <mail@post.shop.example>', ['me@shop.example'], KEY]])
    await inside(async () => {
      expect([await mailsLeave(), await mailsHeldWords(), await pressedMailsLeave('NEXUS_ENABLE_SHEET_MAIL')]).toEqual([true, null, true])
      expect(await sendsAs('"First Shop" <hello@shop.example>')).toEqual({ from: '"First Shop" <mail@post.shop.example>', replyTo: 'hello@shop.example' })
      expect(await sendsAs('First Shop <orders@post.shop.example>')).toEqual({ from: 'First Shop <orders@post.shop.example>' })
      expect((await sendEmail({ ...mail, from: '"First Shop" <hello@shop.example>' })).ok).toBe(true)
    })
    expect(first.mails[1]).toMatchObject({ from: '"First Shop" <mail@post.shop.example>', reply_to: 'hello@shop.example', key: KEY })
  })
  it('🔴 a test the service does not take starts nothing', async () => {
    await door('PUT', '/key', { key: KEY }); await door('PUT', '/domain', { name: 'post.shop.example' }); first.see('post.shop.example', { sending: true }); await door('POST', '/look', {})
    first.fault = { status: 403, message: 'The post.shop.example domain is not verified. Please, add and verify your domain' }
    expect((await door('POST', '/test', {})).body.error).toBe('Resend does not send for “post.shop.example” yet. Wait a little, then press again.')
    first.fault = 'silent'
    expect((await door('POST', '/test', {})).status).toBe(502)
    first.fault = null
    expect([(await row())!.startedAt, await inside(() => mailsLeave())]).toEqual([null, false])
  })
  it('🔴 two businesses: each sends with its own service, sees only its own page, and neither starts the other', async () => {
    await setUp()
    expect([await inside(() => mailsLeave()), await inside(() => mailsLeave(), SECOND), (await view({ second: true })).step]).toEqual([true, false, 'KEY'])
    await setUp(second, OTHER_KEY, { second: true })
    await inside(() => sendEmail(mail)); await inside(() => sendEmail(mail), SECOND)
    expect([first.mails.map((m) => m.key), second.mails.map((m) => m.from)]).toEqual([[KEY, KEY], ['Nexus <mail@post.second.example>', 'Nexus <mail@post.second.example>']])
    expect([(await view()).domain, (await view({ second: true })).domain]).toEqual(['post.shop.example', 'post.second.example'])
  })
  it('🔴 a line on the server stops everything (=0), and none is needed', async () => {
    vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', '')
    await setUp()
    expect(await inside(() => mailsLeave())).toBe(true)
    vi.stubEnv('NEXUS_ENABLE_SHEET_MAIL', '0')
    expect(await inside(() => pressedMailsLeave('NEXUS_ENABLE_SHEET_MAIL'))).toBe(false)
    vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', '0')
    const n = first.mails.length
    expect([await inside(() => mailsLeave()), await inside(() => mailsHeldWords()), (await inside(() => sendEmail(mail))).dryRun, first.mails.length - n]).toEqual([false, 'Sending mails is switched off on this server.', true, 0])
    expect((await door('POST', '/test', {})).body.error).toMatch(/does not let any mail out/)
  })
  it('🔴 the service refuses the key later: every page says so, and the step is "paste the key" again', async () => {
    await setUp()
    first.keys = {}
    expect((await inside(() => sendEmail(mail))).ok).toBe(false)
    expect([await inside(() => mailsLeave()), await inside(() => mailsHeldWords())]).toEqual([false, expect.stringContaining('does not take our key any more')])
    const page = await view()
    expect([page.step, page.key]).toEqual(['KEY', { set: true, refused: true }])
    // A new key of the same account: the domain and the yes stay.
    first.keys = { re_New_0123456789abcdefghijkl: 'full' }
    expect((await door('PUT', '/key', { key: 're_New_0123456789abcdefghijkl' })).body.mail).toMatchObject({ step: 'ON', domain: 'post.shop.example' })
    expect(await inside(() => mailsLeave())).toBe(true)
  })
  it('🔴 a key of another account that does not know the domain takes the yes back; "Take the key away" and "Stop" too', async () => {
    await setUp()
    expect((await door('PUT', '/key', { key: OTHER_KEY })).body.mail).toMatchObject({ step: 'DOMAIN', domain: null, startedAt: null })
    expect(await inside(() => mailsLeave())).toBe(false)
    await setUp()
    expect((await door('POST', '/stop', {})).body.mail).toMatchObject({ step: 'TEST', startedAt: null })
    expect(await inside(() => mailsLeave())).toBe(false)
    await door('POST', '/test', {})
    expect((await door('DELETE', '/key')).body.mail).toMatchObject({ step: 'KEY', key: { set: false }, domain: null })
    expect([(await row())!.credentials, await inside(() => mailsLeave())]).toEqual([null, false])
  })
})

describe('mails to buyers that nobody pressed for', () => {
  const orderOf = (id: string, deliveredAt: Date) => db().order.create({ data: { id, channel: 'SHOPIFY', channelOrderId: id, marketplace: 'IT', status: 'DELIVERED', currencyCode: 'EUR', totalPrice: '50.00', customerName: 'Anna Prova', customerEmail: `${id}@buyer.example`, shippingAddress: { countryCode: 'IT' }, deliveredAt, purchaseDate: deliveredAt } as never })
  const ask = (orderId: string) => db().reviewRequest.create({ data: { orderId, channel: 'SHOPIFY', marketplace: 'IT', status: 'SCHEDULED', scheduledFor: new Date(Date.now() - 1000) } as never })
  const DAY = 86_400_000

  it('🔴 a key that works does not start them; the switch is born off, and only an owner switches it on, after the mails work', async () => {
    expect((await door('PUT', '/buyers', { on: true })).body.error).toBe('First your own mails must work.')
    await setUp()
    expect([await inside(() => autoBuyerMailsOn()), (await view()).buyers]).toEqual([false, { on: false, since: null, held: null, byLine: false }])
    // Nor does a line of the server: with a mail service of its own a business starts them only on the page.
    vi.stubEnv('NEXUS_ENABLE_AUTO_BUYER_MAILS', '1')
    expect([await inside(() => autoBuyerMailsOn()), await inside(() => autoBuyerMailsOn(), SECOND)]).toEqual([false, true])
    vi.stubEnv('NEXUS_ENABLE_AUTO_BUYER_MAILS', '')
    expect(await door('PUT', '/buyers', { on: true }, { who: 'manager' })).toMatchObject({ status: 403, body: { error: 'Only an owner can switch this on.' } })
    expect((await door('PUT', '/buyers', { on: true })).body.mail.buyers.on).toBe(true)
    expect([await inside(() => autoBuyerMailsOn()), await inside(() => autoBuyerMailsOn(), SECOND)]).toEqual([true, false])
    vi.stubEnv('NEXUS_ENABLE_AUTO_BUYER_MAILS', '0')
    expect([await inside(() => autoBuyerMailsOn()), (await view()).buyers.held]).toEqual([false, 'The server does not allow it.'])
    vi.stubEnv('NEXUS_ENABLE_AUTO_BUYER_MAILS', '')
    // Off again is for everybody who may change the settings. A decision on the page stands above a line of the server.
    expect((await door('PUT', '/buyers', { on: false }, { who: 'manager' })).body.mail.buyers.on).toBe(false)
    vi.stubEnv('NEXUS_ENABLE_AUTO_BUYER_MAILS', '1')
    expect([await inside(() => autoBuyerMailsOn()), await inside(() => autoBuyerMailsOn(), SECOND)]).toEqual([false, true])
    // The Off stays, whatever happens to the key and the domain: else the line of the server would count again without a word.
    for (const press of [() => door('PUT', '/domain', { name: 'other.shop.example' }), () => door('PUT', '/key', { key: OTHER_KEY }), () => door('DELETE', '/key')]) { await press(); expect([(await row())!.buyerMails, await inside(() => autoBuyerMailsOn())]).toEqual([false, false]) }
  })
  it('🔴 requests that waited from before never go out in a wave: only parcels that came after the switch', async () => {
    await setUp()
    const before = first.mails.length
    await inside(async () => { await orderOf('old', new Date(Date.now() - 6 * DAY)); await ask('old'); await runReviewMailerOnce({ byItself: true }) })
    expect(first.mails.length).toBe(before)
    await inside(async () => { await orderOf('old2', new Date(Date.now() - 6 * DAY)); await ask('old2') })
    await door('PUT', '/buyers', { on: true })
    await inside(() => runReviewMailerOnce({ byItself: true }))
    expect([first.mails.length, (await inside(() => db().reviewRequest.findMany({ orderBy: { orderId: 'asc' } }))).map((r) => [r.orderId, r.status])]).toEqual([before, [['old', 'SKIPPED'], ['old2', 'SKIPPED']]])
    const { since } = await inside(() => buyerMailsByThemselves())
    await inside(async () => { await db().businessMail.updateMany({ data: { buyerMailsAt: new Date(since!.getTime() - 10 * DAY) } }); await orderOf('new', new Date(Date.now() - 6 * DAY)); await ask('new'); await runReviewMailerOnce({ byItself: true }) })
    expect(first.mails.slice(before).map((m) => m.to)).toEqual([['new@buyer.example']])
  })
})

describe('the mails of a login (password, new address) belong to no business', () => {
  it('🔴 the server cannot send: a business of that person does; somebody else learns nothing', async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    await db().userProfile.createMany({ data: [{ id: 'inside', email: 'in@second.example', displayName: 'In' }, { id: 'outside', email: 'out@other.example', displayName: 'Out' }] as never, skipDuplicates: true })
    await inside(() => db().workspaceMembership.createMany({ data: [{ id: 'm-in', workspaceId: SECOND, userId: 'inside', status: 'active' }] as never, skipDuplicates: true }), SECOND)
    expect([await loginMailsLeave(), await mailsLeaveFor('inside')]).toEqual([false, false])
    await setUp(second, OTHER_KEY, { second: true })
    expect([await loginMailsLeave(), await businessThatMailsFor('inside'), await businessThatMailsFor('outside'), await mailsLeaveFor('outside')]).toEqual([true, SECOND, null, false])
    const { sendPasswordResetEmail } = await import('../../email/auth-emails.js')
    const n = second.mails.length
    await sendPasswordResetEmail({ userId: 'inside', to: 'in@second.example', link: 'https://nexus.example/x', expiresAt: new Date() })
    expect(second.mails.slice(n).map((m) => [m.from, m.to])).toEqual([['Nexus <mail@post.second.example>', ['in@second.example']]])
    // The server can: it sends as before, and no business is asked.
    vi.stubEnv('RESEND_API_KEY', KEY); vi.stubEnv('NEXUS_EMAIL_FROM', 'mail@house.example')
    expect(await businessThatMailsFor('inside')).toBeNull()
  })
})
