/**
 * Round 36 — create-meta-message is a tool of the ads team: it writes to a person on Instagram or Messenger. Through Claude's door it now
 * keeps the two rules of every answer to a buyer: "Answers from Nexus go out" must be on for that channel, when it is asked for and when it
 * runs, and the person needs the right to write to buyers. The tool itself is not changed; its Meta calls are taken out here.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {},
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))

import { commitScheduledApproval, decideFleetApproval } from '../agent-fleet/approval-inbox.service.js'
import type { McpPrincipal } from '../mcp/mcp-auth.js'
import { runToolForClaude } from '../mcp/mcp-tool-call.js'
import { setNoApproval } from './claude-trust.service.js'
import { toolsFor, type UserPrincipal } from './call-tool.js'
import { getTool } from './tool-registry.js'
import type { AgentTool } from './tool-types.js'

const A = LEGACY_WORKSPACE_ID
const NAME = 'create-meta-message'
const ALL = [...Object.values(F), ...Object.values(FIELDS)] as string[]
const business = { workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const names = { A: '' }
let person = ''
const claude = (without: string[] = []): McpPrincipal => ({
  kind: 'user', userId: person, label: 'Mia Meta', permissions: { isOwner: false, permissions: new Set(ALL.filter((one) => !without.includes(one))) }, workspace: business,
  business: { id: A, name: names.A }, via: 'claude', oauthGrantId: 'grant-m', scopes: ['nexus.read', 'nexus.write', 'nexus.run'],
}) as unknown as McpPrincipal
async function call(tool: string, args: Record<string, unknown>, who = claude()) {
  const result = await runToolForClaude(who, getTool(tool)!, { ...args, business: names.A })
  return { isError: !!result.isError, answer: JSON.parse((result.content as Array<{ text: string }>)[0].text) }
}
const message = (over: Record<string, unknown> = {}) => ({ action: 'message', platform: 'instagram', personId: '123', text: 'Ciao!', why: 'an answer', ...over })
const way = (words: Record<string, boolean>) => inside(async () => {
  const ways = Object.fromEntries(Object.entries(words).map(([name, on]) => [name, { on, at: new Date(Date.now() - 60_000).toISOString(), by: person }]))
  await db().messageSettings.deleteMany({})
  await db().messageSettings.create({ data: { ways } as never })
})
const windowCloses = async (id: string) => {
  await inside(() => db().agentApproval.update({ where: { id }, data: { executeAfter: new Date(Date.now() - 1000) } }))
  return inside(() => commitScheduledApproval(id))
}

// The tool without Meta: what it would do is not asked here, only whether the door lets it.
const dry = vi.fn(async () => ({ ok: true, preview: { summary: 'Sends one message.' } }))
const sent = vi.fn(async () => ({ ok: true, data: { sent: true } }))
let was: AgentTool

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_OAUTH_ISSUER', 'https://web.example.test')
  for (const line of ['NEXUS_AI_KILL_SWITCH', 'NEXUS_MESSAGES_SENDING', 'NEXUS_ENABLE_MESSAGES', 'NEXUS_MESSAGES_LIVE_ROUTES']) vi.stubEnv(line, '')
  const role = await db().role.create({ data: { key: `META_${randomUUID().slice(0, 8)}`, name: 'Meta', description: 'test', isSystem: false, permissions: ALL } })
  person = (await db().userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: 'Mia Meta' } })).id
  await db().userRole.create({ data: { userId: person, roleId: role.id } })
  const member = await db().workspaceMembership.create({ data: { workspaceId: A, userId: person, status: 'active' } })
  await db().workspaceMemberRole.create({ data: { membershipId: member.id, roleId: role.id } })
  names.A = (await db().workspace.findUniqueOrThrow({ where: { id: A } })).name
  const tool = getTool(NAME)!
  was = { ...tool }
  Object.assign(tool, { handler: dry, execute: sent })
}, 180_000)
beforeEach(async () => {
  dry.mockClear(); sent.mockClear()
  await inside(async () => { await db().agentRun.deleteMany({}); await db().agentAutonomy.deleteMany({}); await db().messageSettings.deleteMany({}) })
  await inside(() => setNoApproval({ userId: person, label: 'Mia Meta', canManage: true }, { noApproval: true }))
})
afterAll(async () => { Object.assign(getTool(NAME)!, was); vi.unstubAllEnvs(); vi.unstubAllGlobals(); await database?.close() }, 30_000)

describe('🔴 the switch "Answers from Nexus go out"', () => {
  it('off (as it is born), on another channel, or switched off: refused in the words of answer-buyer, and Meta is not even read', async () => {
    for (const words of [{}, { MESSENGER: true }, { INSTAGRAM: false }]) {
      await way(words)
      const { isError, answer } = await call(NAME, message())
      expect(isError).toBe(true)
      expect(answer.error).toMatch(/^Answers from Nexus are off for Instagram\. An owner can switch them on in Messages › Settings, “Answers from Nexus go out”\./)
      expect(answer.error).toContain('Nothing was queued.')
    }
    await way({ INSTAGRAM: true })
    expect((await call(NAME, message({ platform: 'messenger' }))).answer.error).toMatch(/off for (Facebook )?Messenger/)
    expect(dry).not.toHaveBeenCalled()
    expect(await inside(() => db().agentApproval.count({}))).toBe(0)
  })
  it('it holds everything that reaches the person; handing a conversation over is none of it', async () => {
    for (const args of [message(), { action: 'private-reply', platform: 'instagram', commentId: '1', text: 'Ciao', why: 'x' }, { action: 'sender-action', platform: 'instagram', personId: '1', senderAction: 'seen', why: 'x' }, { action: 'creator-message', platform: 'instagram', creatorUsername: 'someone', text: 'Ciao', why: 'x' }]) {
      expect((await call(NAME, args)).isError, String(args.action)).toBe(true)
    }
    expect((await call(NAME, { action: 'handover', platform: 'instagram', personId: '1', handover: 'release', why: 'x' })).isError).toBe(false)
  })
  it('a step of a plan is refused the same way', async () => {
    const { isError, answer } = await call('submit-change-plan', { title: 'One message', steps: [{ tool: NAME, args: message() }] })
    expect(isError).toBe(true)
    expect(JSON.stringify(answer)).toContain('Answers from Nexus are off for Instagram')
  })
  it('on: it goes its way; switched off before it runs: nothing leaves', async () => {
    await way({ INSTAGRAM: true })
    const goes = await call(NAME, message())
    expect(goes.answer.status, JSON.stringify(goes.answer)).toBe('runs_by_rule')
    expect(await windowCloses(goes.answer.approvalId)).toMatchObject({ ok: true, status: 'executed' })
    expect(sent).toHaveBeenCalledTimes(1)
    const late = await call(NAME, message({ text: 'Ciao ancora!' }))
    await way({ INSTAGRAM: false })
    expect(await windowCloses(late.answer.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining('Answers from Nexus are off for Instagram') })
    expect(sent).toHaveBeenCalledTimes(1)
  })
})

describe('🔴 the right to write to buyers', () => {
  it('without messages.send it is not offered, not run, and not approved', async () => {
    await way({ INSTAGRAM: true })
    const poor = claude([F.messagesSend])
    expect(toolsFor(poor).map((tool) => tool.name)).not.toContain(NAME)
    expect(toolsFor(claude()).map((tool) => tool.name)).toContain(NAME)
    const { isError, answer } = await call(NAME, message(), poor)
    expect(isError).toBe(true)
    expect(answer.error).toBe('create-meta-message needs the messages.send permission.')
    expect(dry).not.toHaveBeenCalled()
    await inside(() => setNoApproval({ userId: person, label: 'Mia Meta', canManage: true }, { noApproval: false }))
    const waits = await call(NAME, message())
    expect(waits.answer.status).toBe('waiting_for_approval')
    expect(await inside(() => decideFleetApproval({ id: waits.answer.approvalId, decision: 'approve', actor: { ...poor, via: 'app' } as unknown as UserPrincipal }))).toMatchObject({ ok: false, error: expect.stringContaining('messages.send') })
  })
})
