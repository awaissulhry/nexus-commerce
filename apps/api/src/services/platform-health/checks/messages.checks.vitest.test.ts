/** Platform health — the two message checks (messages.checks.ts): judges with made-up facts, and the reads on real SQL. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../../lib/queue.js', () => ({ addJobSafely: vi.fn(), buyerMessageSendQueue: {}, redis: null }))

import { judgeSilent, judgeStuck, messagesSilentCheck, messagesStuckCheck } from './messages.checks.js'

const NOW = new Date()
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000)
const ctx = { now: NOW, memo: <T,>(_key: string, read: () => Promise<T>) => read() }
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)

beforeAll(async () => { database = await formulaDatabase() }, 180_000)
afterAll(async () => { await database?.close() }, 30_000)

describe('judges', () => {
  it('all well, nothing set up, one silent, one refused', () => {
    const account = (tone: 'success' | 'warning' | 'danger' | 'neutral' | 'locked', words: string) => ({ channel: 'Amazon', name: 'Main', tone, words })
    expect(judgeSilent({ accounts: [] })).toMatchObject({ status: 'ok', message: 'No account is set up for messages yet.' })
    expect(judgeSilent({ accounts: [account('success', 'last mail 5 min ago'), account('locked', 'Read only'), account('neutral', 'No mail yet')] }).status).toBe('ok')
    expect(judgeSilent({ accounts: [account('success', 'x'), account('warning', 'Silent: last mail 3 days ago')] })).toMatchObject({ status: 'warn', message: expect.stringContaining('Amazon Main: Silent: last mail 3 days ago') })
    expect(judgeSilent({ accounts: [account('warning', 'x'), account('danger', 'Answer refused')] }).status).toBe('fail')
  })
  it('stuck: a send or a lost mail fails, a waiting mail warns', () => {
    const none = { sending: 0, oldestSendAt: null, waitingMails: 0, lostMails: 0 }
    expect([judgeStuck(none, NOW).status, judgeStuck({ ...none, waitingMails: 1 }, NOW).status, judgeStuck({ ...none, lostMails: 1 }, NOW).status, judgeStuck({ ...none, sending: 2, oldestSendAt: ago(9) }, NOW).status]).toEqual(['ok', 'warn', 'fail', 'fail'])
  })
})

it('reads the real rows: what is on, what is late', async () => {
  await inside(async () => {
    await database.client.messageSource.createMany({ data: [
      { kind: 'AMAZON_MAIL', sourceKey: 'a', label: 'Main', address: 'a@in.example.test', lastInAt: ago(60 * 72) }, { kind: 'SHOP_MAIL', sourceKey: 'b', label: 'Shop', isOn: false, lastFailureAt: ago(1) },
    ] })
    const thread = await database.client.buyerThread.create({ data: { channel: 'SHOPIFY', threadKey: 't' } as never })
    const message = (status: string, sendAfter: Date) => ({ threadId: thread.id, direction: 'OUT', channel: 'SHOPIFY', route: 'EMAIL', language: 'it', body: 'x', status, via: 'page', sendAfter })
    await database.client.buyerMessage.createMany({ data: [message('QUEUED', ago(20)), message('QUEUED', ago(1)), message('SENT', ago(90))] as never })
    const mail = (externalId: string, status: string, minutes: number) => ({ channel: 'MAIL', eventType: 'email.received', externalId, payload: {}, status, signatureOk: true, verifiedBy: 'resend_svix', createdAt: ago(minutes), nextAttemptAt: status === 'failed' ? NOW : null })
    await database.client.webhookEvent.createMany({ data: [mail('1', 'failed', 90), mail('2', 'failed', 5), mail('3', 'dlq', 60), mail('4', 'done', 600)] as never })
  })
  expect(await inside(() => messagesSilentCheck.gather(ctx))).toEqual({ accounts: [{ channel: 'Amazon', name: 'Main', tone: 'warning', words: 'Silent: last mail 3 days ago' }] })
  expect(await inside(() => messagesStuckCheck.gather(ctx))).toEqual({ sending: 1, oldestSendAt: ago(20), waitingMails: 1, lostMails: 1 })
})
