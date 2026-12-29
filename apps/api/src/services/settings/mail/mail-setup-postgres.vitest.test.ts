/**
 * Settings › Mail — several people (or one with quick fingers) press at the same moment, on a REAL multi-connection PostgreSQL. The mail
 * service is a made-up Resend that takes its time. Needs NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs); SKIPS without it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { MailAccount, mailWorld } from '../../../test-support/mail-account.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string] }) }))
vi.mock('../../../lib/queue.js', async () => (await import('../../../test-support/fake-queue-module.js')).fakeQueueModule())

const KEY = 're_Full_0123456789abcdefghij', NEW = 're_New_0123456789abcdefghijk'
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const actor = { id: null, email: 'me@shop.example' }
const many = <T>(n: number, work: (i: number) => Promise<T>) => Promise.allSettled(Array.from({ length: n }, (_, i) => inside(() => work(i))))
const done = (all: PromiseSettledResult<unknown>[]) => all.filter((one) => one.status === 'fulfilled').length
let account: MailAccount, slow = 0

describe.skipIf(!concurrentDatabaseUrl())(`the mail service, set up by several at once (needs ${CONCURRENT_PG_ENV})`, () => {
  beforeAll(async () => { database = await concurrentDatabase({ maxConnections: 16 }) }, 180_000)
  afterAll(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); await database?.close() }, 60_000)
  beforeEach(async () => {
    vi.stubEnv('NEXUS_CREDENTIAL_ENC_KEY', Buffer.alloc(32, 7).toString('base64')); vi.stubEnv('NEXUS_KMS_KEY_ID', ''); vi.stubEnv('NEXUS_PUBLIC_API_URL', 'https://api.nexus.example'); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', ''); vi.stubEnv('NEXUS_ENABLE_INBOUND_MAIL', '')
    account = new MailAccount('first', { [KEY]: 'full', [NEW]: 'full' }); slow = 5
    const world = mailWorld(account)
    vi.stubGlobal('fetch', async (...args: Parameters<typeof world>) => { await new Promise((next) => setTimeout(next, slow + Math.random() * 10)); return world(...args) })
    await inside(async () => { await database.client.businessMail.deleteMany() })
  })
  const row = () => inside(() => database.client.businessMail.findFirstOrThrow())
  const ready = async () => {
    const { saveKey, chooseDomain, look } = await import('./mail-setup.service.js')
    await inside(async () => { await saveKey(KEY, actor); await chooseDomain('post.shop.example', actor); account.see('post.shop.example', { sending: true }); await look({ pressed: true }) })
  }

  it('🔴 eight keys and eight domains at once: one row, one domain at the mail service', async () => {
    const { saveKey, chooseDomain } = await import('./mail-setup.service.js')
    expect(done(await many(8, () => saveKey(KEY, actor)))).toBe(8)
    expect(await inside(() => database.client.businessMail.count())).toBe(1)
    await many(8, () => chooseDomain('post.shop.example', actor))
    expect([account.domains.length, (await row()).domainId]).toEqual([1, account.domains[0].id])
  }, 60_000)

  it('🔴 six tests at once: one mail to the person, and one "yes" in the history', async () => {
    const { sendTest } = await import('./mail-setup.service.js')
    await ready()
    const lines = () => inside(() => database.client.auditLog.count({ where: { entityType: 'Settings', entityId: 'mail', after: { path: ['mailsOn'], equals: true } } })), before = await lines()
    const answers = await many(6, () => sendTest(actor))
    expect(answers.filter((one) => one.status === 'fulfilled' && one.value.started)).toHaveLength(1)
    expect([new Set(account.mails.map((mail) => mail.idempotency)).size <= 2, await lines() - before]).toEqual([true, 1])
  }, 60_000)

  it('🔴 a new key comes in while the test of the old one is on its way: the yes does not count for it', async () => {
    const { saveKey, sendTest } = await import('./mail-setup.service.js')
    await ready()
    slow = 120
    const test = inside(() => sendTest(actor))
    await new Promise((next) => setTimeout(next, 30))
    const before = (await row()).credentials
    slow = 0
    await inside(() => saveKey(NEW, actor))
    expect((await test).started).toBe(false)
    expect([(await row()).startedAt, (await row()).credentials === before]).toEqual([null, false])
  }, 60_000)

  it('🔴 six presses on "Make the mailbox": one webhook, and its secret is the one that is kept', async () => {
    const { sendTest } = await import('./mail-setup.service.js'), { startBox, internet } = await import('./mailbox.service.js'), { ownHookSecret } = await import('../../messages/sources/mail/own-box.js')
    internet.mailServers = async () => []
    await ready(); await inside(() => sendTest(actor))
    for (let round = 0; round < 2; round++) await many(6, () => startBox(actor))
    expect([account.hooks.length, account.domains.length, await inside(() => ownHookSecret())]).toEqual([1, 1, account.hooks[0].signing_secret])
  }, 60_000)
})
