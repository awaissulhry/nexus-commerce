/**
 * decide-automatic-drafts and run-automatic-messages on a REAL multi-connection PostgreSQL: Claude sends the same draft from two approvals at the
 * same moment, the same approval runs twice, a person presses Send beside it, somebody stops it, and a crowd of workers carries what stands there.
 * Still: ONE DRAFT, ONE MESSAGE, ONE CALL. An owner's yes that meets a change of the message at the same moment never lets the changed words go. And a
 * pause never frees more parcels than the person read.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway PostgreSQL); SKIPS without it. Listed in SUITES of scripts/run-real-postgres-tests.mjs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 })
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const wire = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock('../../gateway/ebay.js', async (original) => ({
  ...(await original<object>()),
  ebayGatewayFetch: vi.fn(async (input: { body: string }) => { wire.calls.push(JSON.parse(input.body).otherPartyUsername); await new Promise((done) => setTimeout(done, 30)); return new Response('{}', { status: 201 }) }),
}))

import { planAutomatic } from '../../messages/automation/planner.js'
import { runDue } from '../../messages/automation/runner.js'
import { createRule, readRules, readState, setMode } from '../../messages/automation/rule-store.js'
import { sendRun, stopOne } from '../../messages/automation/run-actions.js'
import { saveTexts } from '../../messages/automation/text-store.js'
import { deliver, messagesTick } from '../../messages/send.service.js'
import { switchWay } from '../../messages/way-switch.js'
import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'

const business = { workspaceId: 'nexus_legacy_workspace', actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const owner: UserPrincipal = { kind: 'user', userId: 'test-owner', label: 'Owner', permissions: { isOwner: true, permissions: new Set() }, workspace: business, via: 'claude' }
const HOUR = 3_600_000
/** Noon of a working day: the hours of the night are not the subject here. */
const NOW = new Date('2026-04-10T10:00:00.000Z')
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const settled = async (work: Promise<{ raw: { ok: boolean; error?: string } }>[]) => (await Promise.all(work.map((one) => one.then((out) => out.raw, (error: Error) => ({ ok: false, error: error.message })))))

describe.skipIf(!concurrentDatabaseUrl())(`Claude and the automatic drafts, two at once (needs ${CONCURRENT_PG_ENV})`, () => {
  let connection = ''
  const messages = () => inside(() => db().buyerMessage.findMany({ select: { id: true, orderId: true, status: true } }))
  const due = () => inside(() => db().$executeRawUnsafe(`UPDATE "BuyerMessage" SET "sendAfter" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '1 second' WHERE status = 'QUEUED'`))
  const carry = async () => { await due(); const ids = (await messages()).filter((m) => m.status === 'QUEUED').map((m) => m.id); await Promise.all([...ids.flatMap((id) => [1, 2, 3].map(() => inside(() => deliver(id)))), inside(() => messagesTick()), inside(() => messagesTick())]) }
  const orders = (count: number) => inside(() => Promise.all(Array.from({ length: count }, async () => {
    const id = randomUUID()
    await db().order.create({ data: {
      id, channel: 'EBAY', channelOrderId: `TEST-${id.slice(0, 8)}`, marketplace: 'EBAY_DE', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: id, customerEmail: 'none', paidAt: new Date(), createdAt: new Date(), purchaseDate: new Date(), shipByDate: new Date(NOW.getTime() + 48 * HOUR), channelConnectionId: connection,
      ebayMetadata: { buyer: { username: id } }, shippingAddress: { name: 'Prova Persona', addressLine1: 'Teststr. 1', city: 'Teststadt', postalCode: '10115', countryCode: 'DE', phone: '1' }, items: { create: [{ sku: 'T', productId: 'cd-one', quantity: 1, price: '20.00', ebayMetadata: { legacyItemId: '110000000001' } }] },
    } as never })
    return id
  })))

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    database = await concurrentDatabase({ maxConnections: 24 })
    await inside(async () => {
      connection = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, authStatus: 'connected', grantedScopes: ['https://api.ebay.com/oauth/api_scope/commerce.message'] } as never })).id
      await db().product.create({ data: { id: 'cd-one', sku: 'CD-ONE', name: 'Giacca Prova', basePrice: '20.00', productType: 'OUTERWEAR' } as never })
    })
  }, 180_000)
  afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; await database?.close() })

  /** Six drafts of "order received" wait, and the channel is on. */
  let drafts: { runId: string; orderId: string }[] = []
  beforeEach(async () => {
    wire.calls.length = 0
    for (const name of ['NEXUS_ENABLE_MESSAGES', 'NEXUS_MESSAGES_LIVE_ROUTES', 'NEXUS_ENABLE_EBAY_MESSAGING', 'NEXUS_ENABLE_MESSAGE_AUTOMATION', 'NEXUS_ENABLE_MESSAGE_AUTOMATION_SEND', 'NEXUS_MESSAGES_SENDING']) vi.stubEnv(name, '')
    vi.setSystemTime(NOW)
    await inside(async () => {
      await db().order.deleteMany({}); await db().buyerThread.deleteMany({}); await db().messageRule.deleteMany({}); await db().messageSettings.deleteMany({})
      await setMode({ mode: 'DRAFT' }, 'test')
      await createRule({ kind: 'ORDER_RECEIVED', isOn: true, channels: ['EBAY'], delayMinutes: 0 }, 'test')
      await orders(6)
      await planAutomatic(at(1)); await runDue(at(2))
      await switchWay('EBAY', { on: true, readAt: new Date().toISOString() }, { actor: 'test', isOwner: true })
      await db().messageSettings.updateMany({ data: { ways: { EBAY: { on: true, at: at(-180).toISOString(), by: 'test' } } } })
      drafts = (await db().messageRuleRun.findMany({ where: { state: 'DRAFT' }, select: { id: true, orderId: true }, orderBy: { id: 'asc' } })).map((run) => ({ runId: run.id, orderId: run.orderId }))
    })
    expect(drafts).toHaveLength(6)
    vi.setSystemTime(at(3))
  })

  it('🔴 the same drafts from two approvals, the same approval twice, and a person’s own press at the same moment: one call for each', async () => {
    const several = { action: 'send-several', drafts: drafts.map((d) => d.runId) }
    const { raw } = await callTool(owner, 'decide-automatic-drafts', several)
    expect(raw).toMatchObject({ ok: true, preview: { totals: { sent: 6 } } })
    const go = (approvalId: string) => executeTool(owner, 'decide-automatic-drafts', several, { approvalId, approvedPreview: raw.preview, approvedByPerson: true, decidedVia: 'nexus' })
    await settled([go('ap-1'), go('ap-1'), go('ap-2'), go('ap-3')])
    await Promise.all(drafts.map(({ runId }) => inside(() => sendRun(runId, { actor: 'a-person', sendKey: `press-${runId}` })).catch(() => null)))
    await carry(); await carry()
    expect([...wire.calls].sort()).toEqual(drafts.map((d) => d.orderId).sort())
    const all = await messages()
    expect(all).toHaveLength(6)
    expect(all.every((m) => m.status === 'SENT')).toBe(true)
  })

  it('🔴 send and stop of the same draft at the same moment: it goes or it is stopped, never both, and never twice', async () => {
    for (const { runId } of drafts) {
      const args = { action: 'send', drafts: [runId] }
      const { raw } = await callTool(owner, 'decide-automatic-drafts', args)
      await Promise.all([
        executeTool(owner, 'decide-automatic-drafts', args, { approvalId: `ap-${runId}`, approvedPreview: raw.preview }).catch(() => null), executeTool(owner, 'decide-automatic-drafts', { action: 'stop', drafts: [runId] }, { approvalId: `st-${runId}` }).catch(() => null), inside(() => stopOne(runId, 'a-person')).catch(() => null),
      ])
    }
    await carry()
    const runs = await inside(() => db().messageRuleRun.findMany({ select: { state: true, orderId: true, messages: { select: { status: true } } } }))
    for (const run of runs) {
      const went = wire.calls.filter((to) => to === run.orderId).length
      expect(went).toBe(run.messages.some((m) => m.status === 'SENT') ? 1 : 0)
      if (run.state === 'SKIPPED') expect(went).toBe(0)
    }
  })

  it('🔴 an owner’s yes and a change of the words at the same moment: the new words never go by themselves', async () => {
    const rule = (await inside(() => readRules())).find((r) => r.kind === 'ORDER_RECEIVED')!
    for (let round = 0; round < 8; round++) {
      await inside(() => setMode({ mode: 'DRAFT' }, 'test'))
      // Drafts of the words as they stand now, so that there is something to read.
      vi.setSystemTime(at(10 + round * 10)); await orders(1); await inside(async () => { await planAutomatic(at(11 + round * 10)); await runDue(at(12 + round * 10)) }); vi.setSystemTime(at(13 + round * 10))
      const args = { action: 'by-itself', messages: [rule.id], perDay: 5 }
      const { raw } = await callTool(owner, 'run-automatic-messages', args)
      expect(raw.ok, raw.error).toBe(true)
      const [yes] = await Promise.all([
        settled([executeTool(owner, 'run-automatic-messages', args, { approvalId: `yes-${round}`, approvedPreview: raw.preview, approvedByPerson: true, decidedVia: 'nexus' })]), inside(() => saveTexts(rule.id, { level: 'ALL', texts: { de: { text: `Neue Worte ${round} zu {order number}.` } } }, 'test')),
      ])
      const now = (await inside(() => readRules())).find((r) => r.id === rule.id)!
      // Whoever was first: with the new words there is no yes. (The yes first → the change took it away; the change first → the yes was refused.)
      expect(now.sendYesAt, JSON.stringify(yes)).toBeNull()
      expect((await inside(() => readState())).automation === 'DRAFT' || yes[0].ok).toBe(true)
    }
  })

  it('🔴 a pause that a person approved for so many parcels, while the planner lets others wait at the same moment: never more go than was said', async () => {
    await inside(async () => { await db().order.deleteMany({}); await db().messageRule.deleteMany({}); await createRule({ kind: 'ADDRESS_CHECK', isOn: true, channels: ['EBAY'], delayMinutes: 0 }, 'test') })
    const waiting = () => inside(() => db().order.count({ where: { shipSnoozeRunId: { not: null } } }))
    const freed = () => inside(() => db().auditLog.count({ where: { action: 'order.wait.end' } }))
    const noNumber = async (count: number) => { const ids = await orders(count); await inside(() => db().order.updateMany({ where: { id: { in: ids } }, data: { shippingAddress: { name: 'Prova Persona', addressLine1: 'Teststrasse', city: 'Teststadt', postalCode: '10115', countryCode: 'DE', phone: '1' } } })) }
    let ran = 0, refused = 0
    for (let round = 0; round < 10; round++) {
      await inside(async () => { await setMode({ mode: 'DRAFT' }, 'test'); await db().order.deleteMany({}) })
      await noNumber(2)
      await inside(() => planAutomatic(at(3)))
      expect(await waiting()).toBe(2)
      const { raw } = await callTool(owner, 'stop-automatic-messages', { action: 'pause' })
      expect(raw).toMatchObject({ ok: true, preview: { totals: { parcelsThatShip: 2, withoutFullAddress: 2 } } })
      await noNumber(4)
      const before = await freed()
      const pause = async () => { await new Promise((done) => setTimeout(done, round * 6)); return executeTool(owner, 'stop-automatic-messages', { action: 'pause' }, { approvalId: `pause-${round}`, approvedPreview: raw.preview, approvedByPerson: true, decidedVia: 'nexus' }) }
      const [, out] = await Promise.all([inside(() => planAutomatic(at(3))), settled([pause()])])
      const went = await freed() - before
      if (out[0].ok) { ran++; expect(went).toBe(2); expect(await waiting()).toBe(0); expect((await inside(() => readState())).pausedAt).not.toBeNull() }
      else { refused++; expect(out[0].error).toMatch(/parcels would ship as ordered now, the request said 2/); expect(went).toBe(0); expect(await waiting()).toBe(6); expect((await inside(() => readState())).pausedAt).toBeNull() }
    }
    expect(ran + refused).toBe(10)
  })
})
